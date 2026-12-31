// 后台离线会话包自检：定期检查 ios/android 线路的本地会话包生命周期，
// 在过期前/已过期时输出脱敏告警，并把最近一次结果挂到 /health 与 /api/admin/overview。
// 只读本地文件，不发起上游请求，不打印 Cookie/x-Tt-Token/PB 模板。
import fs from 'node:fs';
import { resolveMobileOfflineFile, mobileBundleLifecycle } from '../cloud/mobile-offline.mjs';
import { resolveAccountRoutes } from '../cloud/account-routes.mjs';

function parseMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function selfCheckConfig(env = process.env) {
  const enabledRaw = env.DCD_SELFCHECK;
  const enabled = !(enabledRaw === false || enabledRaw === 0 || enabledRaw === '0' || String(enabledRaw || '').toLowerCase() === 'off' || String(enabledRaw || '').toLowerCase() === 'false');
  return {
    enabled,
    initialDelayMs: parseMs(env.DCD_SELFCHECK_INITIAL_DELAY_MS, 10 * 1000),
    tickMs: parseMs(env.DCD_SELFCHECK_TICK_MS, 10 * 60 * 1000),
    expiringSoonDays: parseMs(env.DCD_BUNDLE_EXPIRING_SOON_DAYS, 3),
  };
}

function issueForRoute(account, route, { now, expiringSoonDays, env }) {
  if (route.profile !== 'ios' && route.profile !== 'android') return null;
  const file = resolveMobileOfflineFile(route.offlineFile, route.profile, env);
  const base = { accountId: account.id, label: account.label || account.id, profile: route.profile, file };
  let bundle;
  try {
    bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return { ...base, code: err?.code === 'ENOENT' ? 'MOBILE_OFFLINE_PROFILE_MISSING' : 'MOBILE_OFFLINE_PROFILE_UNREADABLE', severity: 'error' };
  }
  const lifecycle = mobileBundleLifecycle(bundle, { now });
  if (lifecycle.expired) {
    return { ...base, code: 'MOBILE_OFFLINE_PROFILE_EXPIRED', severity: 'error', expiresAt: bundle.expiresAt || null };
  }
  if (lifecycle.expiresAtMs !== null) {
    const remainingMs = lifecycle.expiresAtMs - now;
    if (remainingMs <= expiringSoonDays * 86400000) {
      return {
        ...base,
        code: 'MOBILE_OFFLINE_PROFILE_EXPIRING_SOON',
        severity: 'warning',
        expiresAt: bundle.expiresAt || null,
        remainingDays: Math.max(0, Math.round((remainingMs / 86400000) * 100) / 100),
      };
    }
  }
  return null;
}

export function createSelfCheckMonitor({
  store,
  logger = console,
  env = process.env,
  now = Date.now,
  timers = { setTimeout, clearInterval, setInterval },
  ...config
} = {}) {
  if (!store || typeof store.listAccounts !== 'function') throw new Error('createSelfCheckMonitor: store is required');
  const cfg = { ...selfCheckConfig(env), ...config };
  let started = false;
  let stopped = true;
  let startupTimer = null;
  let intervalTimer = null;
  let running = false;
  let lastReport = null;
  const lastLogged = new Map();

  async function runCycle({ trigger = 'timer' } = {}) {
    if (running) return { trigger, skipped: 'running', report: lastReport };
    running = true;
    const checkedAt = new Date(now()).toISOString();
    const issues = [];
    try {
      const listed = store.listAccounts() || [];
      for (const item of listed) {
        const account = typeof store.getAccount === 'function' ? (store.getAccount(item.id) || item) : item;
        if (!account || account.enabled === false) continue;
        for (const route of resolveAccountRoutes(account)) {
          let issue = null;
          try {
            issue = issueForRoute(account, route, { now: now(), expiringSoonDays: cfg.expiringSoonDays, env });
          } catch (err) {
            issue = { accountId: account.id, label: account.label || account.id, profile: route.profile, code: 'MOBILE_OFFLINE_PROFILE_UNREADABLE', severity: 'error' };
          }
          if (!issue) continue;
          issues.push(issue);
          const key = `${account.id}:${route.profile}:${issue.code}`;
          if (lastLogged.get(key) !== `${issue.code}:${issue.expiresAt || ''}`) {
            lastLogged.set(key, `${issue.code}:${issue.expiresAt || ''}`);
            const detail = issue.code === 'MOBILE_OFFLINE_PROFILE_EXPIRING_SOON'
              ? ` remainingDays=${issue.remainingDays}`
              : (issue.expiresAt ? ` expiresAt=${issue.expiresAt}` : '');
            logger?.warn?.(`[selfcheck] ${issue.code} account=${issue.accountId} profile=${issue.profile}${detail}`);
          }
        }
      }
      for (const key of [...lastLogged.keys()]) {
        if (!issues.some((i) => `${i.accountId}:${i.profile}:${i.code}` === key)) lastLogged.delete(key);
      }
      lastReport = {
        ok: issues.filter((i) => i.severity === 'error').length === 0,
        checkedAt,
        trigger,
        issueCount: issues.length,
        issues,
      };
      return { trigger, report: lastReport };
    } finally {
      running = false;
    }
  }

  function start() {
    if (started) return;
    started = true;
    stopped = false;
    const delay = Math.max(0, cfg.initialDelayMs);
    startupTimer = timers.setTimeout(() => {
      startupTimer = null;
      if (stopped) return;
      runCycle({ trigger: 'startup' }).catch((err) => logger?.warn?.(`[selfcheck] startup cycle failed: ${err?.message || err}`));
    }, delay);
    startupTimer?.unref?.();
    intervalTimer = timers.setInterval(() => {
      if (stopped) return;
      runCycle({ trigger: 'timer' }).catch((err) => logger?.warn?.(`[selfcheck] timer cycle failed: ${err?.message || err}`));
    }, Math.max(1000, cfg.tickMs));
    intervalTimer?.unref?.();
    logger?.info?.(`[selfcheck] scheduler started initialDelayMs=${Math.round(delay)} tickMs=${Math.round(cfg.tickMs)} expiringSoonDays=${cfg.expiringSoonDays}`);
  }

  function stop() {
    if (!started && stopped) return;
    stopped = true;
    started = false;
    if (startupTimer) { timers.clearTimeout?.(startupTimer); startupTimer = null; }
    if (intervalTimer) { timers.clearInterval?.(intervalTimer); intervalTimer = null; }
    logger?.info?.('[selfcheck] scheduler stopped');
  }

  return {
    start,
    stop,
    runCycle,
    getLastReport: () => lastReport,
    get started() { return started; },
  };
}