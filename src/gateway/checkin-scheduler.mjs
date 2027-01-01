// 后台签到调度器：只负责「什么时候该查/该领」，具体判断、纯 HTTP 脱机签名领取与落盘由 syncCheckin 负责。
// 设计目标：
// - 每天自动检查一次，已签/无活动/暂不可领/今日已可签并领取后当天不再反复打上游，下一次检查排到次日 00:05 之后；
// - 启用与停用账号都参与签到（停用只停止网关路由与请求，不影响后台自动签到）；
// - 账号冷却时只延后查询，冷却恢复后的下个 tick 重查；
// - 读取/提交失败按退避重试，不会每个 tick 都轰炸上游；
// - 全程纯 HTTP 脱机签名（bdms SDK 生成 a_bogus），不启动浏览器、不请求客户端、不抓包；
// - 定时器 unref，不阻止进程退出。

function parseMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function createCheckinScheduler({
  listAccounts,
  syncCheckin,
  logger = console,
  initialDelayMs = parseMs(process.env.DCD_CHECKIN_INITIAL_DELAY_MS, 5 * 1000),
  tickMs = parseMs(process.env.DCD_CHECKIN_TICK_MS, 60 * 1000),
  jitterMs = parseMs(process.env.DCD_CHECKIN_JITTER_MS, 20 * 1000),
  accountGapMs = parseMs(process.env.DCD_CHECKIN_ACCOUNT_GAP_MS, 3000),
  random = Math.random,
  timers = { setTimeout, clearTimeout, setInterval, clearInterval },
  sleepFn = (ms) => new Promise((resolve) => timers.setTimeout(resolve, ms)),
  now = Date.now,
} = {}) {
  if (typeof listAccounts !== 'function') throw new Error('createCheckinScheduler: listAccounts is required');
  if (typeof syncCheckin !== 'function') throw new Error('createCheckinScheduler: syncCheckin is required');

  let started = false;
  let stopped = true;
  let startupTimer = null;
  let intervalTimer = null;
  let running = false;
  let lastCycle = null;
  const lastLogKey = new Map();

  function maybeLogTransition(accountId, result) {
    const key = `${result?.state || '-'}:${result?.pending === true ? 'pending' : 'settled'}:${result?.error || ''}`;
    if (lastLogKey.get(accountId) === key) return;
    lastLogKey.set(accountId, key);
    if (result?.skipped) return;
    logger?.info?.(`[checkin] account=${accountId} state=${result?.state || '-'} pending=${result?.pending === true} next=${result?.nextAttemptAt || '-'}${result?.error ? ` error=${result.error}` : ''}`);
  }

  async function runCycle({ trigger = 'timer', force = false } = {}) {
    if (running) return { trigger, skipped: 'running', results: [] };
    running = true;
    const results = [];
    try {
      let accounts = [];
      try { accounts = listAccounts() || []; } catch (err) {
        logger?.warn?.(`[checkin] list accounts failed: ${err?.message || err}`);
        return { trigger, results, error: String(err?.message || err) };
      }
      const candidates = accounts.filter((account) => account && account.id);
      for (let i = 0; i < candidates.length; i += 1) {
        const account = candidates[i];
        let result;
        try {
          result = await syncCheckin(account, { force: force === true, nowMs: now() });
        } catch (err) {
          result = { ok: false, state: 'failed', pending: true, error: String(err?.message || err).slice(0, 160) };
          logger?.warn?.(`[checkin] account=${account.id} cycle error: ${result.error}`);
        }
        if (!result || typeof result !== 'object') result = { ok: false, state: 'failed', pending: true };
        maybeLogTransition(account.id, result);
        results.push({ accountId: account.id, ...result });
        // 真正访问过上游的账号之间稍微错开，降低同 IP 同时请求的指纹特征。
        if (!result.skipped && i < candidates.length - 1 && accountGapMs > 0) {
          const gap = accountGapMs + Math.floor(Math.max(0, jitterMs) * 0.1 * random());
          await sleepFn(gap);
        }
      }
      if (trigger !== 'manual') {
        lastCycle = { at: new Date(now()).toISOString(), trigger, count: results.length, results: results.map((r) => ({ ...r })) };
      }
      return { trigger, results };
    } finally {
      running = false;
    }
  }

  function start() {
    if (started) return;
    started = true;
    stopped = false;
    const delay = Math.max(0, initialDelayMs + Math.floor(Math.max(0, jitterMs) * random()));
    startupTimer = timers.setTimeout(() => {
      startupTimer = null;
      if (stopped) return;
      runCycle({ trigger: 'startup' }).catch((err) => logger?.warn?.(`[checkin] startup cycle failed: ${err?.message || err}`));
    }, delay);
    startupTimer?.unref?.();
    intervalTimer = timers.setInterval(() => {
      if (stopped) return;
      runCycle({ trigger: 'timer' }).catch((err) => logger?.warn?.(`[checkin] timer cycle failed: ${err?.message || err}`));
    }, Math.max(1000, tickMs));
    intervalTimer?.unref?.();
    logger?.info?.(`[checkin] scheduler started initialDelayMs=${Math.round(delay)} tickMs=${Math.round(Math.max(1000, tickMs))} accountGapMs=${accountGapMs}`);
  }

  function stop() {
    if (!started && stopped) return;
    stopped = true;
    started = false;
    if (startupTimer) { timers.clearTimeout(startupTimer); startupTimer = null; }
    if (intervalTimer) { timers.clearInterval(intervalTimer); intervalTimer = null; }
    logger?.info?.('[checkin] scheduler stopped');
  }

  return {
    start,
    stop,
    runCycle,
    get started() { return started; },
    get running() { return running; },
    get lastCycle() { return lastCycle; },
  };
}

export function checkinSchedulerConfig(cfg = {}, env = process.env) {
  const nested = cfg?.checkinScheduler && typeof cfg.checkinScheduler === 'object' ? cfg.checkinScheduler : {};
  const enabledRaw = nested.enabled ?? cfg?.checkinSchedulerEnabled ?? env.DCD_CHECKIN_SCHEDULER;
  const enabled = !(enabledRaw === false || enabledRaw === 0 || enabledRaw === '0' || String(enabledRaw || '').toLowerCase() === 'off' || String(enabledRaw || '').toLowerCase() === 'false');
  return {
    enabled,
    initialDelayMs: parseMs(nested.initialDelayMs ?? cfg?.checkinInitialDelayMs ?? env.DCD_CHECKIN_INITIAL_DELAY_MS, 5 * 1000),
    tickMs: parseMs(nested.tickMs ?? cfg?.checkinTickMs ?? env.DCD_CHECKIN_TICK_MS, 60 * 1000),
    jitterMs: parseMs(nested.jitterMs ?? cfg?.checkinJitterMs ?? env.DCD_CHECKIN_JITTER_MS, 20 * 1000),
    accountGapMs: parseMs(nested.accountGapMs ?? cfg?.checkinAccountGapMs ?? env.DCD_CHECKIN_ACCOUNT_GAP_MS, 3000),
  };
}