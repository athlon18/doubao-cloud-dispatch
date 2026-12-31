// 账号多通道线路解析：一个账号可以同时拥有多个「平台通道 × 独立设备身份」线路。
// 线路隔离粒度 = 账号 + profile：某条线路被 710022004 限流时，只冷却这条线路，
// 账号本身仍可用其它线路（如 iOS/Mac/Windows/Android）继续派发，绝不再整号熔断。
import { normalizeAccountIdentity } from './identity.mjs';

export const ACCOUNT_ROUTE_PROFILES = Object.freeze(['desktop', 'mac', 'ios', 'android']);

export function normalizeRouteProfile(value) {
  const profile = String(value || '').trim().toLowerCase();
  if (!profile || profile === 'auto') return '';
  if (!ACCOUNT_ROUTE_PROFILES.includes(profile)) {
    throw new Error(`invalid account route profile: ${profile} (allowed: ${ACCOUNT_ROUTE_PROFILES.join(', ')})`);
  }
  return profile;
}

function cleanText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

/** 归一化账号持久化的 routes 配置（只做结构校验，不展开默认账号字段）。 */
export function normalizeAccountRouteList(rawRoutes) {
  if (!Array.isArray(rawRoutes)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of rawRoutes) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const profile = normalizeRouteProfile(raw.profile || raw.identity?.profile || '');
    if (!profile || seen.has(profile)) continue;
    seen.add(profile);
    const identity = raw.identity !== undefined ? normalizeAccountIdentity(raw.identity) : null;
    if (identity?.profile && identity.profile !== profile) {
      throw new Error(`account route profile ${profile} does not match identity surface ${identity.surface} (profile ${identity.profile})`);
    }
    out.push({
      profile,
      label: cleanText(raw.label, 60),
      enabled: raw.enabled !== false,
      ...(identity ? { identity } : {}),
      ...(typeof raw.cookieHeader === 'string' && raw.cookieHeader.trim() ? { cookieHeader: raw.cookieHeader } : {}),
      ...(raw.offlineFile ? { offlineFile: cleanText(raw.offlineFile, 512) } : {}),
      ...(raw.clientPack ? { clientPack: cleanText(raw.clientPack, 120) } : {}),
    });
  }
  return out;
}

/**
 * 展开一个账号真正可派发的线路列表。
 * - 未配置 routes 的老账号：保持单线路（账号自身 profile/identity/cookie）。
 * - 配置了 routes：按声明顺序使用完整线路表；每条线路优先用自己的身份与 Cookie，
 *   同 profile 的线路可复用账号主 Cookie；移动端离线包使用自己的 offlineFile。
 */
export function resolveAccountRoutes(account = {}) {
  const baseProfile = normalizeRouteProfile(account.profile || account.identity?.profile || '') || '';
  const baseIdentity = account.identity && typeof account.identity === 'object' ? account.identity : null;
  const baseProfileKey = baseProfile || baseIdentity?.profile || '';
  const base = {
    profile: baseProfileKey,
    label: account.label || baseProfileKey || 'default',
    enabled: account.enabled !== false,
    identity: baseIdentity,
    cookieHeader: String(account.cookieHeader || ''),
    offlineFile: cleanText(account.offlineFile || baseIdentity?.offlineFile || '', 512),
    clientPack: cleanText(account.clientPack || baseIdentity?.clientPack || '', 120),
    source: 'account',
  };
  const explicit = Array.isArray(account.routes) ? account.routes : [];
  if (!explicit.length) return base.profile || base.cookieHeader || base.offlineFile ? [base] : [];
  const out = [];
  const seen = new Set();
  for (const raw of explicit) {
    if (!raw || typeof raw !== 'object' || raw.enabled === false) continue;
    const profile = normalizeRouteProfile(raw.profile || raw.identity?.profile || '');
    if (!profile || seen.has(profile)) continue;
    seen.add(profile);
    const identity = raw.identity && typeof raw.identity === 'object' ? raw.identity : (baseProfileKey === profile ? baseIdentity : null);
    const sameProfile = baseProfileKey === profile;
    const cookieHeader = typeof raw.cookieHeader === 'string' && raw.cookieHeader.trim()
      ? raw.cookieHeader
      : (sameProfile ? base.cookieHeader : '');
    const offlineFile = cleanText(raw.offlineFile || identity?.offlineFile || (sameProfile ? base.offlineFile : ''), 512);
    const clientPack = cleanText(raw.clientPack || identity?.clientPack || (sameProfile ? base.clientPack : ''), 120);
    out.push({
      profile,
      label: cleanText(raw.label, 60) || (sameProfile && account.label ? account.label : profile),
      enabled: account.enabled !== false,
      identity,
      cookieHeader,
      offlineFile,
      clientPack,
      source: 'route',
    });
  }
  return out;
}

export function routeAccountProfileKey(accountId, profile) {
  return `${String(accountId || '').trim()}:${String(profile || '').trim()}`;
}