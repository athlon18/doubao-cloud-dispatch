// 豆包签到提供方：把 DCD 现有豆包账号池的签到（quotaOverview.syncCheckin + gateway checkinScheduler）
// 适配为通用签到中心里的一个 Provider，不迁移账号、不复制领取逻辑、不改变原有账号池页面/接口。
// 调度仍由网关既有的 checkinScheduler 负责（schedule.driver='gateway'），本适配器只读快照并提供手动触发。
import fs from 'node:fs';
import path from 'node:path';
import { localDayKey } from '../scheduler.mjs';

export const DOUBAO_CHECKIN_SCHEDULE = Object.freeze({
  timezone: 'Asia/Shanghai',
  reset_at: '00:00',
  run_at: '00:05',
  catch_up: true,
  driver: 'gateway',
  jitter_seconds: 20,
  account_gap_seconds: 3,
  note: '北京时间 00:00 换日，00:05 后后台调度检查；已签/无活动当天不重复请求',
});

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function summarizeAccount(account, snapshot) {
  const snap = asObject(snapshot) || {};
  const value = asObject(snap.value) || {};
  const auto = asObject(value.checkinAuto);
  const checkin = asObject(value.checkin) || asObject(snap.checkin);
  let state = String(auto?.state || '').trim();
  if (!state) {
    if (checkin?.checkedInToday === true) state = 'already';
    else if (checkin?.noTask === true) state = 'no_activity';
    else if (checkin?.authInvalid === true) state = 'auth_invalid';
    else if (checkin) state = 'unknown';
    else state = 'pending';
  }
  const todayDone = ['signed', 'already', 'claim_capped'].includes(state) || checkin?.checkedInToday === true;
  const failed = ['failed', 'claim_rejected', 'paused'].includes(state) || (state === 'unknown' && !todayDone);
  const LABEL = {
    signed: ['今日已签', 'ok'], already: ['今日已签', 'ok'], claim_capped: ['今日已签', 'ok'],
    no_activity: ['无活动', ''], unavailable: ['暂不可领', ''], pending: ['待签到', 'warn'],
    unknown: ['待确认', 'warn'], failed: ['失败', 'danger'], claim_rejected: ['领取被拒', 'danger'],
    paused: ['已暂停', 'warn'], auth_invalid: ['登录失效', 'danger'],
  };
  const id = String(account.id || '');
  const label = String(account.label || account.nickname || account.id || '');
  const nickname = String(account.nickname || '');
  const message = String(auto?.error || value.checkinPausedReason || auto?.reason || '').replace(/\s+/g, ' ').slice(0, 160);
  const lastAttempt = auto?.at || value.checkinFetchedAt || snap.savedAt || '';
  const [statusLabel, statusTone] = LABEL[state] || [state || '待签到', ''];
  return {
    id,
    name: label,
    label,
    nickname,
    enabled: account.enabled !== false,
    disabled: account.enabled === false,
    primary: account.primary === true,
    profile: String(account.profile || ''),
    surface: String(account.surface || account.identity?.surface || ''),
    today_done: todayDone,
    state: state || 'pending',
    status_code: state || 'pending',
    status_label: todayDone ? '今日已签' : statusLabel,
    status_tone: todayDone ? 'ok' : statusTone,
    status_message: message,
    message,
    reward_amount: checkin?.rewardAmount ?? auto?.rewardAmount ?? null,
    last_reward: checkin?.rewardAmount ?? auto?.rewardAmount ?? null,
    continuous_days: checkin?.continuousDays ?? null,
    streak_days: checkin?.continuousDays ?? null,
    balance: null,
    total_success: 0,
    consecutive_failures: 0,
    facts: [
      nickname && nickname !== label ? { label: '昵称', value: nickname } : null,
      account.profile ? { label: '档案', value: account.profile } : null,
      account.surface || account.identity?.surface ? { label: '端', value: account.surface || account.identity?.surface } : null,
    ].filter(Boolean),
    activity: null,
    balance_detail: null,
    actions: ['run'],
    last_attempt: lastAttempt,
    next_attempt_at: auto?.nextAttemptAt || value.checkinNextAttemptAt || '',
    failed,
  };
}

function summarizeStats(accounts) {
  return {
    total: accounts.length,
    enabled: accounts.filter((a) => a.enabled).length,
    signed: accounts.filter((a) => a.today_done).length,
    pending: accounts.filter((a) => !a.today_done && ['pending', 'unknown'].includes(a.state)).length,
    failed: accounts.filter((a) => a.failed).length,
    no_activity: accounts.filter((a) => a.state === 'no_activity').length,
    unavailable: accounts.filter((a) => a.state === 'unavailable').length,
    auth_invalid: accounts.filter((a) => a.state === 'auth_invalid').length,
  };
}

function sanitizeRunResult(result) {
  const r = asObject(result) || {};
  return {
    account_id: String(r.accountId || r.account_id || r.id || ''),
    ok: r.ok === true,
    state: String(r.state || '').slice(0, 40),
    error: String(r.error || r.reason || '').replace(/\s+/g, ' ').slice(0, 160),
    next_attempt_at: String(r.nextAttemptAt || ''),
  };
}

export function createDoubaoCheckinService({ configDir = '', logger = console, store = null, now = Date.now } = {}) {
  let bound = { store, quotaOverview: null, checkinScheduler: null };
  let manualRun = null;
  let lastManual = null;
  const service = {
    bind(runtime = {}) {
      if (runtime.store) bound.store = runtime.store;
      if (runtime.quotaOverview) bound.quotaOverview = runtime.quotaOverview;
      if (runtime.checkinScheduler) bound.checkinScheduler = runtime.checkinScheduler;
      return service;
    },
    start() { /* 豆包调度由网关既有 checkinScheduler 负责，避免双调度重复请求 */ },
    stop() {},
    close() {},
    isRunning() {
      return Boolean(manualRun) || bound.checkinScheduler?.running === true;
    },
    statusView() {
      let accounts = [];
      let snapshots = {};
      try { accounts = bound.store?.listAccounts?.() || []; } catch (err) { logger?.warn?.(`[checkin:doubao] list accounts failed: ${err?.message || err}`); }
      try { snapshots = bound.store?.getAllAccountOverviewSnapshots?.() || {}; } catch (err) { logger?.warn?.(`[checkin:doubao] load overview failed: ${err?.message || err}`); }
      const ms = now();
      const items = accounts.map((account) => summarizeAccount(account, snapshots[account.id]));
      return {
        provider: 'doubao',
        title: '豆包签到',
        ok: true,
        today: localDayKey(ms, DOUBAO_CHECKIN_SCHEDULE.timezone),
        timezone: DOUBAO_CHECKIN_SCHEDULE.timezone,
        schedule: DOUBAO_CHECKIN_SCHEDULE,
        running: service.isRunning(),
        scheduler: {
          driver: 'gateway',
          started: bound.checkinScheduler?.started === true,
          available: Boolean(bound.checkinScheduler && bound.quotaOverview),
        },
        stats: summarizeStats(items),
        accounts: items,
        last_manual: lastManual,
        results: Array.isArray(lastManual?.results) ? lastManual.results : [],
        updated_at: new Date(ms).toISOString(),
      };
    },
    accounts() {
      return service.statusView().accounts;
    },
    logs() {
      if (!bound.checkinScheduler) return '';
      try {
        const file = configDir ? path.join(configDir, 'data', 'checkin.log') : '';
        if (file && fs.existsSync(file)) return fs.readFileSync(file, 'utf8').split('\n').slice(-150).join('\n');
      } catch { /* ignore */ }
      return '';
    },
    async runNow({ accountId = '', force = true, wait = false } = {}) {
      if (!bound.store || !bound.quotaOverview?.syncCheckin) {
        const err = new Error('豆包签到执行需在网关进程内触发，请使用管理后台或 POST /api/admin/checkin/doubao/run');
        err.statusCode = 503;
        throw err;
      }
      const target = String(accountId || '').trim();
      if (target) {
        const account = bound.store.resolveAccountRef?.(target) || bound.store.getAccount?.(target);
        if (!account) {
          const err = new Error(`未找到豆包账号：${target}`);
          err.statusCode = 404;
          throw err;
        }
        const raw = await bound.quotaOverview.syncCheckin(account, { force: force !== false, allowClaim: true, nowMs: now() });
        const item = sanitizeRunResult({ ...raw, accountId: account.id });
        lastManual = { at: new Date(now()).toISOString(), count: 1, results: [{ ...item, label: account.label || account.id }] };
        return { ok: item.ok, running: false, account_id: account.id, result: item, results: lastManual.results };
      }
      if (manualRun) return { ok: true, running: true, message: '豆包签到正在执行，请稍后刷新' };
      let task;
      task = (async () => {
        try {
          let rawResults = [];
          if (typeof bound.checkinScheduler?.runCycle === 'function') {
            const cycle = await bound.checkinScheduler.runCycle({ trigger: 'manual', force: force !== false });
            rawResults = Array.isArray(cycle?.results) ? cycle.results : [];
          } else {
            for (const safe of bound.store.listAccounts() || []) {
              const account = bound.store.getAccount?.(safe.id);
              if (!account) continue;
              try {
                const raw = await bound.quotaOverview.syncCheckin(account, { force: force !== false, allowClaim: true, nowMs: now() });
                rawResults.push({ ...raw, accountId: account.id });
              } catch (err) {
                rawResults.push({ accountId: account.id, ok: false, state: 'failed', error: String(err?.message || err) });
              }
            }
          }
          const labelById = new Map((bound.store.listAccounts?.() || []).map((a) => [a.id, a.label || a.id]));
          const results = rawResults.map((r) => {
            const item = sanitizeRunResult(r);
            return { ...item, label: labelById.get(item.account_id) || item.account_id };
          });
          lastManual = { at: new Date(now()).toISOString(), count: results.length, results };
          return lastManual;
        } finally {
          if (manualRun === task) manualRun = null;
        }
      })();
      manualRun = task;
      if (wait) return task;
      return { ok: true, running: true, message: '已触发豆包签到，请稍后刷新' };
    },
  };
  return service;
}

function fail(sendJson, res, status, message) {
  return sendJson(res, status, { ok: false, error: { message }, message });
}

function methodNotAllowed(sendJson, res) {
  return sendJson(res, 405, { error: { message: 'method not allowed' } });
}

export async function handleDoubaoAdmin({ service, req, res, sub = '', url, readBody, sendJson }) {
  if (!service) return fail(sendJson, res, 503, '豆包签到提供方未启用');
  const method = req.method || 'GET';
  try {
    if (method === 'GET' && (sub === '' || sub === '/status')) return sendJson(res, 200, service.statusView());
    if (method === 'GET' && sub === '/accounts') {
      const view = service.statusView();
      return sendJson(res, 200, { accounts: view.accounts, stats: view.stats, today: view.today, schedule: view.schedule });
    }
    if (method === 'GET' && sub === '/logs') return sendJson(res, 200, { logs: service.logs() });
    if (sub === '/run') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = (await readBody(req)) || {};
      const result = await service.runNow({
        accountId: body.account_id || body.account || url.searchParams.get('account') || '',
        force: body.force !== false,
        wait: body.wait === true,
      });
      return sendJson(res, 200, result);
    }
    return fail(sendJson, res, 404, 'not found');
  } catch (err) {
    return fail(sendJson, res, err?.statusCode || 400, String(err?.message || err));
  }
}

export async function runDoubaoCli({ service, action = 'status', flags = {}, positional = [], stdout, ArgError }) {
  if (!service) throw new Error('豆包签到提供方未启用');
  if (action === 'status') {
    const view = service.statusView();
    if (flags.json) {
      stdout(JSON.stringify(view, null, 2));
    } else {
      stdout(`豆包签到 ${view.today} (${view.timezone})  换日=${view.schedule.reset_at} 执行=${view.schedule.run_at} 驱动=${view.schedule.driver}  运行中=${view.running ? 'yes' : 'no'}`);
      if (!view.accounts.length) stdout('  (尚无豆包账号)');
      for (const a of view.accounts) {
        const tag = a.today_done ? 'today:done' : (a.failed ? 'today:attention' : 'today:pending');
        stdout(`  ${a.label}  [${a.enabled ? 'enabled' : 'disabled'} ${tag}]  state=${a.state}${a.reward_amount != null ? ` +${a.reward_amount}` : ''}  ${a.message || ''}`);
      }
    }
    return 0;
  }
  if (action === 'run') {
    const accountId = flags.account && flags.account !== true ? String(flags.account) : (positional[2] || '');
    const result = await service.runNow({ accountId, force: flags.force !== false, wait: flags.wait === true });
    stdout(JSON.stringify(result, null, 2));
    return 0;
  }
  throw new ArgError(`unknown doubao action: ${action}`);
}

export const doubaoCheckinProvider = {
  id: 'doubao',
  title: '豆包签到',
  short_title: '豆包',
  description: '豆包账号池每日签到状态总览与手动触发（复用既有账号池签到调度）',
  icon: 'checkin',
  capabilities: {
    accounts: true, manual_token: false, oauth_login: false, run: true, run_account: true,
    dry_run: false, logs: true, toggle: false, rename: false, delete: false, copy_logs: false,
  },
  schedule: DOUBAO_CHECKIN_SCHEDULE,
  createService(ctx = {}) {
    return createDoubaoCheckinService({
      configDir: ctx.configDir || '',
      logger: ctx.logger || console,
      store: ctx.store || null,
      now: ctx.now || Date.now,
    });
  },
  admin: { handle: (args) => handleDoubaoAdmin(args) },
  cli: { run: (args) => runDoubaoCli(args) },
};
