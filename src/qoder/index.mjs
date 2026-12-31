// Qoder 签到模块入口：独立限界上下文，向 DCD 管理后台提供状态、账号、登录、执行与日志能力。
// 不 import DCD 的豆包账号池 / 网关 / 管理端内部模块；所有 I/O 依赖均可注入用于契约测试。
import { QODER_STATUS, QODER_SITES, defaultQoderConfig } from './constants.mjs';
import { buildApiBaseForRealm } from './client.mjs';
import {
  QoderRegistry, QoderStateStore, QoderLogSink, qoderPaths, loadQoderConfig,
  normalizeRealm, accountMode,
} from './store.mjs';
import { QoderRunner } from './runner.mjs';
import { QoderScheduler } from './scheduler.mjs';
import { QoderLoginManager } from './device-login.mjs';
import { localDateKey, localDateTimeString } from './schedule.mjs';
import { maskCredential } from './redact.mjs';

function publicState(st) {
  if (!st || typeof st !== 'object') return {};
  const out = {
    last_success_date: st.last_success_date || '',
    last_campaign_key: st.last_campaign_key || '',
    last_claim_at: st.last_claim_at || '',
    last_attempt: st.last_attempt || '',
    last_status: st.last_status || '',
    last_message: st.last_message || '',
    last_quota: st.last_quota || '',
    consecutive_failures: Number(st.consecutive_failures || 0),
    total_success: Number(st.total_success || 0),
  };
  if (st.token && typeof st.token === 'object') {
    out.token = {
      access: maskCredential(st.token.access),
      refresh: maskCredential(st.token.refresh),
      expires_at: Number(st.token.expires_at || 0),
    };
  }
  return out;
}

export function createQoderService({
  configDir, fetchImpl = globalThis.fetch, logger = console, now = Date.now,
  pollIntervalMs = 1500, homeDir = '', sleepImpl = null, timers = {},
} = {}) {
  if (!configDir) throw new Error('createQoderService: configDir is required');
  const paths = qoderPaths(configDir);
  let cfg = defaultQoderConfig();
  const loadWarnings = [];
  try {
    cfg = loadQoderConfig(paths.config);
  } catch (err) {
    loadWarnings.push(`Qoder 配置读取失败，已回退默认配置：${err?.message || err}`);
  }
  const logSink = new QoderLogSink({ file: paths.log, logger, maxLines: 240 });
  for (const w of loadWarnings) logSink.warn(w);
  const stateStore = new QoderStateStore(paths.state, logger);
  let runner = null;
  const registry = new QoderRegistry({
    file: paths.accounts, logger,
    onChange: (accounts) => { if (runner) runner.accountsCache = accounts; },
  });
  const logins = new QoderLoginManager({
    cfg, fetchImpl, dataDir: paths.dir, logger, homeDir, pollIntervalMs, now,
    onGranted: (authorized) => {
      const name = registry.grant(authorized);
      // 加号即验证：新账号入库后立即异步试签一次（当日已领会自动跳过）
      if (runner) {
        runner.runAll({ filter: name, force: false }).catch((err) => logSink.warn(`新账号试签失败（${name}）: ${err?.message || err}`));
      }
      return name;
    },
  });
  runner = new QoderRunner({
    cfg, registry, stateStore, logger: logSink, fetchImpl, now,
    ...(sleepImpl ? { sleepImpl } : {}),
  });
  const scheduler = new QoderScheduler({ cfg, runner, logger: logSink, now, timers });

  function apiBaseFor(realm) {
    return buildApiBaseForRealm(cfg, normalizeRealm(realm));
  }

  function statusView() {
    const nowMs = now();
    const today = localDateKey(nowMs, cfg.timezone);
    const stateSnap = stateStore.snapshot();
    const views = registry.views().map((view) => {
      const st = stateSnap.accounts?.[view.name] || {};
      return {
        ...view,
        state: publicState(st),
        today_done: st.last_success_date === today,
      };
    });
    return {
      today,
      now: localDateTimeString(nowMs, cfg.timezone),
      timezone: cfg.timezone,
      cron: cfg.schedule.cron,
      api_base: cfg.api_base,
      running: runner.isRunning(),
      accounts: views,
      results: runner.lastResults(),
    };
  }

  function addAccount(body = {}) {
    const realm = normalizeRealm(body.realm);
    const raw = {
      name: String(body.name || '').trim(),
      pat: String(body.pat || '').trim(),
      token: String(body.token || '').trim(),
      refresh_token: String(body.refresh_token || '').trim(),
      realm,
      api_base: apiBaseFor(realm),
      source: 'manual',
    };
    if (accountMode(raw) === 'none') throw new Error('请填写 PAT 或访问令牌');
    if (raw.pat) raw.source = 'pat';
    if (raw.token.startsWith('dt-') || raw.refresh_token.startsWith('drt-')) raw.token_kind = 'device';
    const saved = registry.upsert(raw);
    logSink.info(`面板添加账号：${saved.name}（${accountMode(saved)}，${realm}）`);
    return { ok: true, name: saved.name, message: '账号已保存' };
  }

  function addRequestAccount(body = {}) {
    // 供 CLI/迁移导入浏览器抓包模板使用，管理后台表单不暴露该入口。
    const realm = normalizeRealm(body.realm);
    const request = body.request && typeof body.request === 'object' ? { ...body.request } : null;
    if (!request || !Object.keys(request).length) throw new Error('缺少 request 请求模板');
    const raw = {
      name: String(body.name || '').trim(), refresh_token: String(body.refresh_token || '').trim(),
      realm, api_base: apiBaseFor(realm), source: 'import', request,
      ...(body.uid ? { uid: body.uid } : {}), ...(body.nickname ? { nickname: body.nickname } : {}),
    };
    const saved = registry.upsert(raw);
    logSink.info(`导入抓包账号：${saved.name}（${accountMode(saved)}）`);
    return { ok: true, name: saved.name, message: '账号已保存' };
  }

  function deleteAccount(name) {
    registry.delete(name);
    logSink.info(`面板删除账号：${name}`);
    return { ok: true };
  }

  function toggleAccount(name, disabled) {
    registry.setDisabled(name, disabled === true);
    logSink.info(`面板${disabled ? '停用' : '启用'}账号：${name}`);
    return { ok: true };
  }

  function renameAccount(name, newName) {
    const clean = String(newName || '').trim();
    registry.rename(name, clean);
    stateStore.rename(name, clean);
    logSink.info(`面板重命名账号：${name} -> ${clean}`);
    return { ok: true };
  }

  function loginSites() {
    return [
      { id: 'cn', name: '国内版 qoder.com.cn' },
      { id: 'intl', name: '国际版 qoder.com' },
    ];
  }

  async function loginStart(body = {}) {
    const sess = await logins.startResponse(body.realm, body.name);
    logSink.info(`开始网页登录：state=${sess.state} realm=${sess.realm}`);
    return sess;
  }

  function loginStatus(state) { return logins.status(state); }

  function loginCancel(state) { return { ok: logins.cancel(state) }; }

  async function loginQr(state) { return logins.qrBuffer(state); }

  async function runNow({ account = '', force = false, dryRun = false, wait = false } = {}) {
    const filter = String(account || '').trim();
    if (wait) {
      const results = await runner.runAll({ filter, force, dryRun });
      return { ok: true, results };
    }
    runner.runAll({ filter, force, dryRun }).catch((err) => logSink.warn(`手动签到执行失败: ${err?.message || err}`));
    return { ok: true, message: `已触发：${filter || '全部账号'}，请稍后刷新查看结果` };
  }

  function start() { scheduler.start(); }
  function stop() { scheduler.stop(); logins.stopAll(); }
  function close() { stop(); }

  return {
    cfg, paths, logSink, stateStore, registry, runner, scheduler, logins,
    statusView, addAccount, addRequestAccount, deleteAccount, toggleAccount, renameAccount,
    loginSites, loginStart, loginStatus, loginCancel, loginQr,
    runNow,
    results: () => runner.lastResults(),
    logs: () => logSink.tail(150),
    start, stop, close,
  };
}

export { QODER_STATUS, QODER_SITES };
