// WorkBuddy 签到模块入口：独立限界上下文，向 DCD 提供状态、账号、授权登录、执行与日志能力。
// 与 Qoder 模块同构：不依赖豆包账号池/网关，所有 I/O 可注入用于契约测试；数据独立存 data/workbuddy/。
import {
  WORKBUDDY_SCHEDULE, WORKBUDDY_STATUS, normalizeRegion, productForRegion,
} from './constants.mjs';
import {
  WorkBuddyRegistry, WorkBuddyStateStore, WorkBuddyLogSink, workbuddyPaths, loadWorkBuddyConfig,
  publicAccountState,
} from './store.mjs';
import { WorkBuddyLoginManager } from './login.mjs';
import { executeWorkBuddyAccount } from './runner.mjs';
import { localDateKey, localDateTimeString } from './time.mjs';
import { WORKBUDDY_APP_VERSION, WORKBUDDY_CLI_VERSION, WORKBUDDY_ENDPOINTS } from './constants.mjs';

export function createWorkBuddyService({
  configDir, fetchImpl = globalThis.fetch, logger = console, now = Date.now,
  pollIntervalMs = 2000, timeoutMs = 300000, sleepImpl = null,
} = {}) {
  if (!configDir) throw new Error('createWorkBuddyService: configDir is required');
  const paths = workbuddyPaths(configDir);
  const cfg = loadWorkBuddyConfig(paths.config);
  const logSink = new WorkBuddyLogSink({ file: paths.log, logger, maxLines: 240 });
  const registry = new WorkBuddyRegistry({ file: paths.accounts, logger, onChange: null });
  const stateStore = new WorkBuddyStateStore(paths.state, logger);
  let running = false;
  let results = [];
  let lastManual = null;
  let lastScheduled = null;
  let activeTask = null;

  const sleep = sleepImpl || ((ms) => new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  }));

  const logins = new WorkBuddyLoginManager({
    fetchImpl, logger: logSink, pollIntervalMs, timeoutMs, onGranted: (auth) => {
      const name = registry.grant(auth);
      logSink.info(`网页授权添加账号：${name}（${normalizeRegion(auth.region)}）`);
      return name;
    },
  });

  function publicResult(res) {
    return {
      account: res.account,
      region: res.region,
      region_name: res.region_name,
      status: res.status,
      message: res.message,
      credit: Number(res.credit || 0),
      streak_days: res.streak_days ?? null,
      balance: res.balance ?? null,
      balance_detail: res.balance_detail || null,
      activity: res.activity || null,
      refreshed: res.refreshed === true,
      today_checked_in: res.today_checked_in === true,
      at: res.at || '',
    };
  }

  function tokenSummary(view, nowMs) {
    const expiresAt = view.access_expires_at || '';
    const exp = Date.parse(expiresAt);
    if (!expiresAt) return view.refreshable ? '未标注有效期 · 可自动续期' : '未标注有效期';
    if (Number.isFinite(exp) && exp <= nowMs) {
      return view.refreshable ? '访问令牌已过期 · 可自动续期' : '访问令牌已过期 · 需重新登录';
    }
    return `有效至 ${expiresAt.replace('T', ' ').replace(/\.\d+Z$|Z$/, ' UTC')}`;
  }

  function canonicalAccount(view, st, nowMs) {
    const pub = publicAccountState(st);
    const activity = pub.last_activity || null;
    const balanceDetail = pub.last_balance_detail || null;
    const statusCode = pub.last_status || '';
    const todayDone = st.last_success_date === todayKeyOf(nowMs);
    let statusLabel = statusCode || '未执行';
    let statusTone = '';
    if (todayDone) { statusLabel = statusCode === 'CLAIMED' ? '已领取' : '今日已签'; statusTone = 'ok'; }
    else if (statusCode === 'CLAIMED' || statusCode === 'ALREADY_CLAIMED') { statusLabel = '今日已签'; statusTone = 'ok'; }
    else if (statusCode === 'NEEDS_LOGIN') { statusLabel = '需重新登录'; statusTone = 'danger'; }
    else if (statusCode === 'FAILED') { statusLabel = '失败'; statusTone = 'danger'; }
    else if (statusCode === 'NO_ACTIVITY') { statusLabel = '无活动'; statusTone = 'warn'; }
    else if (statusCode === 'DRY_RUN') { statusLabel = '预演'; statusTone = ''; }
    else if (!statusCode) { statusLabel = view.disabled ? '已停用' : '待签到'; statusTone = view.disabled ? '' : 'warn'; }
    const facts = [
      { label: '账号类型', value: view.account_type_name || '未标注' },
      view.user_id ? { label: 'UID', value: view.user_id } : null,
      view.enterprise_name || view.enterprise_id ? { label: '企业', value: view.enterprise_name || view.enterprise_id } : null,
      view.phone_masked ? { label: '手机号', value: view.phone_masked } : null,
      { label: '域名', value: view.domain || '-' },
      { label: '令牌', value: tokenSummary(view, nowMs) },
      { label: '刷新令牌', value: view.refreshable ? `可续期${view.refresh_expires_at ? `（至 ${view.refresh_expires_at.slice(0, 10)}）` : ''}` : '不可用' },
    ].filter(Boolean);
    return {
      id: view.name,
      name: view.name,
      nickname: view.nickname,
      region: view.region,
      region_name: view.region_name,
      channel: view.source_name,
      credential: view.credential,
      disabled: view.disabled,
      enabled: !view.disabled,
      today_done: todayDone,
      status_code: statusCode,
      status_label: statusLabel,
      status_tone: statusTone,
      status_message: pub.last_message || '',
      last_attempt: pub.last_attempt || '',
      last_reward: pub.last_reward ?? null,
      streak_days: pub.streak_days ?? null,
      balance: pub.last_balance ?? null,
      total_success: pub.total_success,
      consecutive_failures: pub.consecutive_failures,
      facts,
      activity,
      balance_detail: balanceDetail,
      token: {
        domain: view.domain,
        token_type: view.token_type,
        access_expires_at: view.access_expires_at,
        refresh_expires_at: view.refresh_expires_at,
        last_refresh_at: view.last_refresh_at,
        token_expired: view.token_expired,
        refreshable: view.refreshable,
      },
      actions: ['run', ...(statusCode === 'NEEDS_LOGIN' ? ['login'] : []), 'toggle', 'rename', 'delete'],
      ...view,
      state: pub,
    };
  }

  function todayKeyOf(nowMs) {
    return localDateKey(nowMs, cfg.timezone || 'Asia/Shanghai');
  }

  function uiDescriptor() {
    return {
      schema_version: 1,
      brand: 'WorkBuddy',
      icon: 'workbuddy',
      account_label: 'WorkBuddy 账号',
      account_description: '腾讯 WorkBuddy 每日签到（国内版 www.workbuddy.cn / 国际版 www.workbuddy.ai）：每日 00:05 自动领取；凭证只保存在服务端 workbuddy/accounts.json（0600），页面仅显示脱敏值。',
      account_empty_text: '还没有 WorkBuddy 账号。点击右上角「网页登录添加」授权，或「手动添加令牌」粘贴访问令牌开始。',
      login_title: '网页登录添加 WorkBuddy 账号',
      login_help: '用浏览器打开授权链接或用 WorkBuddy App 扫码；登录页显示 WorkBuddy 官方品牌。授权完成后会自动读取账号信息、企业与令牌有效期并保存。',
      manual_title: '手动添加 WorkBuddy 令牌',
      regions: loginSites(),
      capabilities: {
        accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
        dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
      },
      form_fields: ['name', 'region', 'access_token', 'refresh_token', 'user_id', 'enterprise_id'],
      detail_sections: ['activity', 'balance', 'token', 'facts'],
    };
  }

  function statusView() {
    const nowMs = now();
    const timezone = cfg.timezone || 'Asia/Shanghai';
    const today = localDateKey(nowMs, timezone);
    const snap = stateStore.snapshot();
    const accounts = registry.views(nowMs).map((view) => {
      const st = snap.accounts?.[view.name] || {};
      const pub = publicAccountState(st);
      const canonical = canonicalAccount(view, st, nowMs);
      return {
        ...view,
        ...canonical,
        state: pub,
        today_done: st.last_success_date === today || canonical.today_done,
      };
    });
    const enabled = accounts.filter((a) => !a.disabled);
    const stats = {
      total: accounts.length,
      enabled: enabled.length,
      today_done: enabled.filter((a) => a.today_done).length,
      needs_login: enabled.filter((a) => a.state.last_status === WORKBUDDY_STATUS.NEEDS_LOGIN).length,
      failed: enabled.filter((a) => a.state.last_status === WORKBUDDY_STATUS.FAILED).length,
    };
    return {
      provider: 'workbuddy',
      provider_id: productForRegion('cn').providerId,
      title: 'WorkBuddy 签到',
      brand: 'WorkBuddy',
      client: { app_version: WORKBUDDY_APP_VERSION, cli_version: WORKBUDDY_CLI_VERSION },
      capabilities: uiDescriptor().capabilities,
      ui: uiDescriptor(),
      today,
      now: localDateTimeString(nowMs, timezone),
      timezone,
      schedule: {
        ...WORKBUDDY_SCHEDULE,
        account_gap_seconds: cfg.account_gap_seconds,
      },
      running,
      accounts,
      stats,
      results: results.map(publicResult),
      last_manual: lastManual,
      last_scheduled: lastScheduled,
    };
  }

  function addAccount(body = {}) {
    const region = normalizeRegion(body.region);
    const raw = {
      name: String(body.name || '').trim(),
      region,
      access_token: String(body.access_token || body.token || '').trim(),
      refresh_token: String(body.refresh_token || '').trim(),
      access_expires_at: String(body.access_expires_at || body.expires_at || '').trim(),
      refresh_expires_at: String(body.refresh_expires_at || '').trim(),
      domain: String(body.domain || '').trim(),
      token_type: String(body.token_type || '').trim(),
      user_id: String(body.user_id || '').trim(),
      enterprise_id: String(body.enterprise_id || '').trim(),
      enterprise_name: String(body.enterprise_name || '').trim(),
      nickname: String(body.nickname || '').trim(),
      account_type: String(body.account_type || '').trim(),
      phone_masked: String(body.phone_masked || body.phone_number || '').trim(),
      avatar_url: String(body.avatar_url || '').trim(),
      uin: String(body.uin || '').trim(),
      source: String(body.source || 'manual') === 'import' ? 'import' : 'manual',
    };
    if (!raw.name) throw new Error('请填写账号名称');
    if (!raw.access_token) throw new Error('请填写访问令牌 access_token');
    const saved = registry.upsert(raw);
    logSink.info(`面板添加账号：${saved.name}（${region}）`);
    return { ok: true, name: saved.name, message: '账号已保存' };
  }

  function deleteAccount(name) {
    const clean = String(name || '').trim();
    registry.delete(clean);
    stateStore.delete(clean);
    results = results.filter((r) => r.account !== clean);
    logSink.info(`面板删除账号：${clean}`);
    return { ok: true };
  }

  function toggleAccount(name, disabled) {
    registry.setDisabled(String(name || '').trim(), disabled === true);
    logSink.info(`面板${disabled === true ? '停用' : '启用'}账号：${String(name || '').trim()}`);
    return { ok: true };
  }

  function renameAccount(name, newName) {
    const oldName = String(name || '').trim();
    const clean = String(newName || '').trim();
    registry.rename(oldName, clean);
    stateStore.rename(oldName, clean);
    results = results.map((r) => (r.account === oldName ? { ...r, account: clean } : r));
    if (lastManual?.results) lastManual = { ...lastManual, results: lastManual.results.map((r) => (r.account === oldName ? { ...r, account: clean } : r)) };
    if (lastScheduled?.results) lastScheduled = { ...lastScheduled, results: lastScheduled.results.map((r) => (r.account === oldName ? { ...r, account: clean } : r)) };
    logSink.info(`面板重命名账号：${oldName} -> ${clean}`);
    return { ok: true };
  }

  function loginSites() {
    return ['cn', 'intl'].map((id) => {
      const product = productForRegion(id);
      return {
        id,
        name: `${product.name}（${product.apiDomain}）`,
        endpoint: product.endpoint,
        platform: product.platform,
        app_version: product.appVersion,
        cli_version: product.cliVersion,
      };
    });
  }

  async function loginStart(body = {}) {
    const sess = await logins.startResponse(body.region, body.name);
    logSink.info(`开始网页登录：state=${sess.state} region=${sess.region}`);
    return sess;
  }

  function loginStatus(state) { return logins.status(state); }
  function loginCancel(state) { return { ok: logins.cancel(state) }; }
  async function loginQr(state) { return logins.qrBuffer(state); }

  async function executeAccounts({ filter = '', dryRun = false, trigger = 'manual', nowMs = now() } = {}) {
    const all = registry.list();
    let targets;
    if (filter) {
      const found = all.find((a) => a.name.toLowerCase() === filter.toLowerCase());
      if (!found) throw new Error(`账号 ${JSON.stringify(filter)} 不存在`);
      targets = [found];
    } else {
      targets = all.filter((a) => !a.disabled);
    }
    if (!targets.length) {
      const stamp = localDateTimeString(nowMs, cfg.timezone);
      return {
        ok: true, results: [],
        summary: { claimed: 0, already_claimed: 0, no_activity: 0, needs_login: 0, failed: 0, total: 0 },
        message: '没有启用的 WorkBuddy 账号', at: stamp,
      };
    }
    running = true;
    const out = [];
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const account = targets[i];
        const res = await executeWorkBuddyAccount({
          account, stateStore, log: logSink, fetchImpl, nowMs,
          timezone: cfg.timezone, timeoutMs: cfg.timeout_seconds * 1000, dryRun,
          onCredentialUpdated: (updated) => registry.updateTokens(updated.name, {
            accessToken: updated.access_token,
            refreshToken: updated.refresh_token,
            expiresAt: updated.access_expires_at,
            refreshExpiresAt: updated.refresh_expires_at,
            domain: updated.domain,
            tokenType: updated.token_type,
          }, new Date(nowMs).toISOString()),
          onAccountUpdated: (updated) => registry.updateProfile(updated.name, updated),
        });
        out.push(publicResult(res));
        if (i < targets.length - 1 && cfg.account_gap_seconds > 0) {
          await sleep(cfg.account_gap_seconds * 1000);
        }
      }
    } finally {
      running = false;
    }
    const summary = {
      total: out.length,
      claimed: out.filter((r) => r.status === WORKBUDDY_STATUS.CLAIMED).length,
      already_claimed: out.filter((r) => r.status === WORKBUDDY_STATUS.ALREADY_CLAIMED).length,
      no_activity: out.filter((r) => r.status === WORKBUDDY_STATUS.NO_ACTIVITY).length,
      needs_login: out.filter((r) => r.status === WORKBUDDY_STATUS.NEEDS_LOGIN).length,
      failed: out.filter((r) => r.status === WORKBUDDY_STATUS.FAILED).length,
      dry_run: out.filter((r) => r.status === WORKBUDDY_STATUS.DRY_RUN).length,
    };
    const stamp = localDateTimeString(nowMs, cfg.timezone);
    results = out;
    const record = { at: stamp, trigger, filter, dry_run: dryRun === true, results: out, summary };
    if (trigger === 'scheduled') lastScheduled = record; else lastManual = record;
    return { ok: true, results: out, summary, at: stamp };
  }

  function summarizeOutcome(summary, totalAccounts) {
    if (!totalAccounts) return { outcome: 'needs_login', message: '没有启用的 WorkBuddy 账号' };
    if (summary.failed > 0) {
      return {
        outcome: 'failed',
        message: `WorkBuddy 签到失败 ${summary.failed}/${summary.total}（成功 ${summary.claimed}，已签 ${summary.already_claimed}，需登录 ${summary.needs_login}）`,
      };
    }
    if (summary.needs_login > 0) {
      return {
        outcome: 'needs_login',
        message: `WorkBuddy 有 ${summary.needs_login} 个账号登录失效，需要重新登录或更新令牌`,
      };
    }
    if (summary.claimed > 0) {
      return {
        outcome: 'claimed',
        message: `WorkBuddy 签到成功 ${summary.claimed}/${summary.total}（已签 ${summary.already_claimed}，无活动 ${summary.no_activity}）`,
      };
    }
    if (summary.already_claimed > 0) {
      return {
        outcome: 'already_claimed',
        message: `WorkBuddy 今日已签到 ${summary.already_claimed}/${summary.total}（无活动 ${summary.no_activity}）`,
      };
    }
    if (summary.no_activity > 0) {
      return { outcome: 'no_activity', message: 'WorkBuddy 当前没有可参与的签到活动' };
    }
    return { outcome: 'failed', message: 'WorkBuddy 本轮没有产生有效结果' };
  }

  async function runNow({ account = '', force = false, dryRun = false, wait = false } = {}) {
    const filter = String(account || '').trim();
    if (activeTask) {
      return { ok: true, running: true, message: '已有签到任务在执行，请稍后刷新查看结果' };
    }
    const task = executeAccounts({ filter, dryRun, trigger: 'manual', nowMs: now() });
    activeTask = task;
    if (wait) {
      try {
        const res = await task;
        return { ...res, running: false, force: force === true };
      } finally {
        activeTask = null;
      }
    }
    task.catch((err) => logSink.warn(`手动签到执行失败: ${err?.message || err}`));
    task.then(() => { if (activeTask === task) activeTask = null; }, () => { if (activeTask === task) activeTask = null; });
    return { ok: true, running: true, message: `已触发：${filter || '全部启用账号'}，请稍后刷新查看结果` };
  }

  async function runScheduled({ dayKey = '', schedule = null, nowMs = now() } = {}) {
    if (activeTask) {
      return { ok: false, outcome: 'busy', message: '已有 WorkBuddy 签到任务在执行，下一轮再试' };
    }
    const enabled = registry.list().filter((a) => !a.disabled);
    if (!enabled.length) {
      return { ok: true, outcome: 'needs_login', message: '没有启用的 WorkBuddy 账号' };
    }
    const task = executeAccounts({ filter: '', dryRun: false, trigger: 'scheduled', nowMs });
    activeTask = task;
    try {
      const res = await task;
      const agg = summarizeOutcome(res.summary, enabled.length);
      return {
        ok: agg.outcome !== 'failed', outcome: agg.outcome, message: agg.message,
        day_key: dayKey, results: res.results,
      };
    } finally {
      if (activeTask === task) activeTask = null;
    }
  }

  function start() { /* 调度交给通用 hub 调度器，无需内部定时器 */ }
  function stop() { logins.stopAll(); }
  function close() { stop(); }

  return {
    cfg, paths, logSink, stateStore, registry, logins,
    statusView, addAccount, deleteAccount, toggleAccount, renameAccount,
    loginSites, loginStart, loginStatus, loginCancel, loginQr,
    runNow, runScheduled,
    results: () => results.map(publicResult),
    logs: () => logSink.tail(150),
    start, stop, close,
  };
}

export { WORKBUDDY_STATUS };
