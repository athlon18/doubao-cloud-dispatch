// 账号池可用性摘要：让 /health 与后台能明确区分「账号总数」和「真正可派发账号数」。
// 只看本地风控台账与本地离线包生命周期，不发起任何上游请求。
// 关键：710022004 按「账号+通道线路」冷却，只废掉一条线路，账号仍有其它可用线路时算可用。
import fs from 'node:fs';
import { resolveMobileOfflineFile, parseBundleDateMs } from '../cloud/mobile-offline.mjs';
import { getAccountBlock, isProfileBlocked } from '../cloud/failover.mjs';
import { channelForRequest } from '../cloud/channels.mjs';
import { resolveAccountRoutes } from '../cloud/account-routes.mjs';

function isActive(rec, now) {
  if (!rec) return false;
  if (rec.requiresManualVerification === true) return true;
  return (Number(rec.blockedUntil) || 0) > now;
}

/** 返回某账号每条线路的可用状态，供 /health、后台与管理接口共用。 */
function mobileBundleExpiryBlock(route, now, env = process.env) {
  if (route.profile !== 'ios' && route.profile !== 'android') return null;
  const target = resolveMobileOfflineFile(route.offlineFile, route.profile, env);
  try {
    const bundle = JSON.parse(fs.readFileSync(target, 'utf8'));
    const expiresMs = parseBundleDateMs(bundle?.expiresAt);
    if (expiresMs === null || expiresMs > now) return null;
    return {
      code: 'MOBILE_OFFLINE_PROFILE_EXPIRED',
      scope: 'route',
      reason: 'offline_profile_expired',
      blockedUntil: Number.MAX_SAFE_INTEGER,
      expiresAt: bundle.expiresAt,
    };
  } catch {
    // 文件缺失/损坏由派发阶段按 MOBILE_OFFLINE_PROFILE_* 失败关闭，这里只补充可见的过期状态。
    return null;
  }
}

export function accountRouteStates(account, { file, now = Date.now(), env = process.env } = {}) {
  const accountBlock = getAccountBlock(account.id, { file, now });
  const routes = resolveAccountRoutes(account).map((route) => {
    const channel = channelForRequest(route.profile, { accountIdentity: route.identity });
    const ledgerBlock = accountBlock || isProfileBlocked(route.profile, { file, now, accountId: account.id, channel });
    const block = ledgerBlock && isActive(ledgerBlock, now) ? ledgerBlock : mobileBundleExpiryBlock(route, now, env);
    return {
      profile: route.profile,
      label: route.label,
      channel,
      blocked: Boolean(block && isActive(block, now)),
      block: block && isActive(block, now) ? block : null,
    };
  });
  return { accountBlock, routes };
}

/** 账号是否已无任何可派发线路（人工挂起、账号级冷却，或所有线路都在冷却）。 */
export function isAccountCooling(account, { file, now = Date.now() } = {}) {
  const { accountBlock, routes } = accountRouteStates(account, { file, now });
  if (accountBlock && isActive(accountBlock, now)) return true;
  if (!routes.length) return true;
  return routes.every((route) => route.blocked);
}

/** 线路级可用性摘要：统计启用账号下每条线路的正常 / 冷却 / 人工验证挂起数量。 */
export function summarizeRouteAvailability(store, { now = Date.now(), file, env = process.env } = {}) {
  const listed = store && typeof store.listAccounts === 'function' ? store.listAccounts() : [];
  const accounts = listed.map((a) => (typeof store.getAccount === 'function' ? (store.getAccount(a.id) || a) : a));
  const rateLimitFile = file || store?.paths?.rateLimit;
  let totalRoutes = 0;
  let usableRoutes = 0;
  let blockedRoutes = 0;
  let manualVerificationRoutes = 0;
  for (const account of accounts) {
    if (account.enabled === false) continue;
    let states = { accountBlock: null, routes: [] };
    try { states = accountRouteStates(account, { file: rateLimitFile, now, env }); } catch { /* ignore */ }
    for (const route of states.routes) {
      totalRoutes += 1;
      if (route.blocked) {
        blockedRoutes += 1;
        if (route.block?.requiresManualVerification === true) manualVerificationRoutes += 1;
      } else {
        usableRoutes += 1;
      }
    }
  }
  return { totalRoutes, usableRoutes, blockedRoutes, manualVerificationRoutes };
}

export function summarizeAccountAvailability(store, { now = Date.now(), file, env = process.env } = {}) {
  const listed = store && typeof store.listAccounts === 'function' ? store.listAccounts() : [];
  const accounts = listed.map((a) => (typeof store.getAccount === 'function' ? (store.getAccount(a.id) || a) : a));
  const rateLimitFile = file || store?.paths?.rateLimit;
  let enabled = 0;
  let disabled = 0;
  let parked = 0;
  let usable = 0;
  let manualVerification = 0;
  let coolingDown = 0;
  let channelBlocked = 0;
  for (const account of accounts) {
    if (account.enabled === false) { disabled += 1; continue; }
    let states = { accountBlock: null, routes: [] };
    try { states = accountRouteStates(account, { file: rateLimitFile, now, env }); } catch { /* ignore */ }
    const { accountBlock, routes } = states;
    // 账号仍留在池里但所有线路都停用 = 主动挂起、不承担网关流量，
    // 单独计数，不混入冷却/故障，也不触发“全部账号不可用”的红色告警。
    if (!routes.length) { parked += 1; continue; }
    enabled += 1;
    if (accountBlock?.requiresManualVerification === true) { manualVerification += 1; continue; }
    if (accountBlock && isActive(accountBlock, now)) { coolingDown += 1; continue; }
    if (routes.every((r) => r.blocked)) {
      coolingDown += 1;
      if (routes.some((r) => r.block?.scope === 'channel')) channelBlocked += 1;
      continue;
    }
    usable += 1;
  }
  const total = accounts.length;
  return {
    total,
    enabled,
    disabled,
    parked,
    usable,
    available: usable,
    manualVerification,
    coolingDown,
    channelBlocked,
    allUnavailable: enabled > 0 && usable === 0,
  };
}
