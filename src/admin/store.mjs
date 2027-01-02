// 管理后台与 CLI 共用的本机配置存储。
// 所有文件默认位于 ~/.config/doubao-cloud-dispatch（可用 DCD_CONFIG_DIR 覆盖），权限 0600。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeCookieInput } from '../cloud/cookies.mjs';
import { normalizeAccountIdentity, publicIdentity, backfillClientIdentity } from '../cloud/identity.mjs';
import { normalizeAccountRouteList, normalizeRouteProfile, resolveAccountRoutes } from '../cloud/account-routes.mjs';
import { parseBundleDateMs } from '../cloud/mobile-offline.mjs';
import { buildIosBundleFromAccount, fetchAccountUidForSession, loadIosTemplateBundle, saveGeneratedIosBundle, uniqueIosBundleFileForAccount, IOS_TEMPLATE_FILE, IOS_MOBILE_USER_AGENT } from '../cloud/mobile-route-session.mjs';
import { buildAndroidBundleFromAccount, loadAndroidTemplateBundle, saveGeneratedAndroidBundle, uniqueAndroidBundleFileForAccount, ANDROID_TEMPLATE_FILE, ANDROID_MOBILE_USER_AGENT } from '../cloud/android-route-session.mjs';
import { riskImportLegacyJson } from '../cloud/risk-ledger.mjs';
import { APP_CONFIG_DIR_NAME, resolveConfigDir } from '../cloud/paths.mjs';
import {
  GATEWAY_PROFILES as VALID_PROFILES,
  GATEWAY_FALLBACK_PROFILES as FALLBACK_PROFILES,
  GATEWAY_ROUTING_STRATEGIES as ROUTING_STRATEGIES,
} from './config-constants.mjs';

export { APP_CONFIG_DIR_NAME, resolveConfigDir };
export const CONFIG_VERSION = 1;

export function configPaths(configDir = resolveConfigDir()) {
  const dir = path.resolve(configDir);
  return {
    dir,
    config: path.join(dir, 'config.json'),
    accounts: path.join(dir, 'accounts.json'),
    keys: path.join(dir, 'keys.json'),
    rateLimit: path.join(dir, 'risk-ledger.sqlite3'),
    legacyRateLimit: path.join(dir, 'rate-limit.json'),
    usage: path.join(dir, 'usage.json'),
    quota: path.join(dir, 'quota.json'),
    accountOverview: path.join(dir, 'account-overview.json'),
    versionMonitor: path.join(dir, 'version-monitor.json'),
  };
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* ignore */ }
}

function atomicWriteJson(file, value) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* ignore */ }
  fs.renameSync(tmp, file);
  return file;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return fallback;
    throw new Error(`cannot read ${path.basename(file)}: ${err.message}`);
  }
}

export function generateApiKey() {
  return `dcd_${crypto.randomBytes(32).toString('base64url')}`;
}

export function generateAdminToken() {
  return `dcd_admin_${crypto.randomBytes(32).toString('base64url')}`;
}

export function hashAdminToken(token, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(token), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyAdminToken(token, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(String(token || ''), parts[1], expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function normalizeBool(value, name) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'off'].includes(v)) return false;
  }
  throw new Error(`${name} must be a boolean`);
}

function normalizeInt(value, name, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer ${min}-${max}`);
  return n;
}

export function isAutoAccountLabel(label) {
  const s = String(label || '').trim();
  return !s || /^账号\s*\d+$/u.test(s) || /^account-\d+$/i.test(s);
}

function normalizeAccountProfile(value) {
  const profile = cleanString(value, 20).toLowerCase();
  if (!profile) return '';
  if (!VALID_PROFILES.includes(profile)) throw new Error(`invalid account profile: ${profile} (allowed: ${VALID_PROFILES.join(', ')})`);
  return profile;
}

function cleanString(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function normalizeFallbackProfiles(value) {
  if (value == null || value === '') return [];
  const raw = Array.isArray(value) ? value : String(value).split(',');
  const out = [];
  for (const item of raw) {
    const p = String(item || '').trim().toLowerCase();
    if (!p) continue;
    if (p === 'auto' || !FALLBACK_PROFILES.includes(p)) {
      throw new Error(`invalid fallback profile: ${p} (allowed: ${FALLBACK_PROFILES.join(', ')})`);
    }
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

function normalizeFallbackModels(value) {
  if (value == null || value === '') return [];
  const raw = Array.isArray(value) ? value : String(value).split(',');
  const out = [];
  for (const item of raw) {
    const id = cleanString(item, 160);
    if (!id) continue;
    if (!out.includes(id)) out.push(id);
  }
  if (out.length > 20) throw new Error('fallbackModels supports at most 20 models');
  return out;
}

function validateGatewayPatch(patch = {}) {
  const out = {};
  if (patch.host !== undefined) {
    const host = cleanString(patch.host, 255);
    if (!host) throw new Error('host cannot be empty');
    out.host = host;
  }
  if (patch.port !== undefined) {
    const port = Number(patch.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port must be 1-65535');
    out.port = port;
  }
  if (patch.defaultModel !== undefined) out.defaultModel = cleanString(patch.defaultModel, 160);
  if (patch.fallbackModels !== undefined) out.fallbackModels = normalizeFallbackModels(patch.fallbackModels);
  if (patch.profile !== undefined) {
    const profile = cleanString(patch.profile, 20).toLowerCase() || 'auto';
    if (!VALID_PROFILES.includes(profile)) throw new Error(`invalid profile: ${profile} (allowed: ${VALID_PROFILES.join(', ')})`);
    out.profile = profile;
  }
  if (patch.fallbackProfiles !== undefined) out.fallbackProfiles = normalizeFallbackProfiles(patch.fallbackProfiles);
  if (patch.timeoutSec !== undefined) {
    const timeoutSec = Number(patch.timeoutSec);
    if (!Number.isFinite(timeoutSec) || timeoutSec < 0 || timeoutSec > 86400) throw new Error('timeoutSec must be 0-86400');
    out.timeoutSec = Math.round(timeoutSec);
  }
  if (patch.firstByteTimeoutSec !== undefined) out.firstByteTimeoutSec = normalizeInt(patch.firstByteTimeoutSec, 'firstByteTimeoutSec', 0, 600);
  if (patch.streamIdleTimeoutSec !== undefined) out.streamIdleTimeoutSec = normalizeInt(patch.streamIdleTimeoutSec, 'streamIdleTimeoutSec', 0, 600);
  if (patch.zeroQuotaWeight !== undefined) {
    const n = Number(patch.zeroQuotaWeight);
    if (!Number.isFinite(n) || n < 0 || n > 20) throw new Error('zeroQuotaWeight must be 0-20');
    out.zeroQuotaWeight = Math.round(n * 100) / 100;
  }
  for (const key of ['streamEnabled', 'nonStreamEnabled', 'chatStreamIncludeUsage', 'failoverEnabled', 'sessionStickyEnabled', 'contextReuseEnabled', 'enableResponses', 'enableChatCompletions', 'enableAnthropic']) {
    if (patch[key] !== undefined) out[key] = normalizeBool(patch[key], key);
  }
  if (patch.streamKeepaliveMs !== undefined) out.streamKeepaliveMs = normalizeInt(patch.streamKeepaliveMs, 'streamKeepaliveMs', 0, 300000);
  if (patch.maxAccountAttempts !== undefined) out.maxAccountAttempts = normalizeInt(patch.maxAccountAttempts, 'maxAccountAttempts', 0, 100);
  if (patch.cooldownSec !== undefined) out.cooldownSec = normalizeInt(patch.cooldownSec, 'cooldownSec', 0, 86400);
  if (patch.accountMinIntervalMs !== undefined) out.accountMinIntervalMs = normalizeInt(patch.accountMinIntervalMs, 'accountMinIntervalMs', 0, 600000);
  if (patch.maxBodyMb !== undefined) out.maxBodyMb = normalizeInt(patch.maxBodyMb, 'maxBodyMb', 1, 200);
  if (patch.routingStrategy !== undefined) {
    const strategy = cleanString(patch.routingStrategy, 30).toLowerCase();
    if (!ROUTING_STRATEGIES.includes(strategy)) throw new Error(`invalid routingStrategy: ${strategy} (allowed: ${ROUTING_STRATEGIES.join(', ')})`);
    out.routingStrategy = strategy;
  }
  return out;
}

function defaultGatewayConfig(env = process.env) {
  let fallbackProfiles = [];
  try { fallbackProfiles = normalizeFallbackProfiles(env.DCD_FALLBACK_PROFILES || ''); } catch { fallbackProfiles = []; }
  return {
    host: env.HOST || '127.0.0.1',
    port: Number.parseInt(env.PORT || '18787', 10) || 18787,
    defaultModel: String(env.DOUBAO_GATEWAY_MODEL || env.DCD_MODEL_KEY || '').split(',')[0].trim(),
    profile: env.DOUBAO_GATEWAY_PROFILE || env.DCD_CLIENT_PROFILE || 'auto',
    fallbackProfiles,
    fallbackModels: (() => {
      try { return normalizeFallbackModels(env.DCD_FALLBACK_MODELS || env.DOUBAO_GATEWAY_FALLBACK_MODELS || ''); } catch { return []; }
    })(),
    timeoutSec: Math.max(0, Number.parseInt(env.DOUBAO_GATEWAY_TIMEOUT_SEC || env.DCD_TIMEOUT_SEC || '0', 10) || 0),
    firstByteTimeoutSec: (() => {
      const n = Number(env.DCD_FIRST_BYTE_TIMEOUT_SEC);
      return Number.isFinite(n) && n >= 0 ? n : 45;
    })(),
    streamIdleTimeoutSec: (() => {
      const n = Number(env.DCD_STREAM_IDLE_TIMEOUT_SEC);
      return Number.isFinite(n) && n >= 0 ? n : 60;
    })(),
    zeroQuotaWeight: (() => {
      const n = Number(env.DCD_ZERO_QUOTA_WEIGHT);
      return Number.isFinite(n) && n >= 0 ? n : 0.1;
    })(),
    streamEnabled: true,
    nonStreamEnabled: true,
    streamKeepaliveMs: 15000,
    chatStreamIncludeUsage: false,
    routingStrategy: 'round_robin',
    failoverEnabled: true,
    sessionStickyEnabled: true,
    contextReuseEnabled: true,
    maxAccountAttempts: 0,
    cooldownSec: 0,
    accountMinIntervalMs: (() => {
      const n = Number(env.DCD_ACCOUNT_MIN_INTERVAL_MS);
      return Number.isFinite(n) && n >= 0 ? Math.round(n) : 1200;
    })(),
    enableResponses: true,
    enableChatCompletions: true,
    enableAnthropic: true,
    maxBodyMb: 20,
  };
}

function normalizeAccount(raw, index = 0) {
  if (!raw || typeof raw !== 'object') throw new Error(`account[${index}] must be an object`);
  return {
    id: cleanString(raw.id, 64) || `acc_${crypto.randomBytes(5).toString('hex')}`,
    label: cleanString(raw.label, 80) || `account-${index + 1}`,
    nickname: cleanString(raw.nickname, 80),
    cookieHeader: String(raw.cookieHeader || ''),
    enabled: raw.enabled !== false,
    primary: Boolean(raw.primary),
    priority: Number.isFinite(Number(raw.priority)) ? Math.round(Number(raw.priority)) : index,
    profile: normalizeAccountProfile(raw.profile || raw.identity?.profile || ''),
    identity: normalizeAccountIdentity(raw.identity),
    offlineFile: cleanString(raw.offlineFile, 512),
    routes: normalizeAccountRouteList(raw.routes),
    autoCheckin: false,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
  };
}

function normalizeKey(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || !raw.key) throw new Error(`key[${index}] is invalid`);
  return {
    id: cleanString(raw.id, 64) || `key_${crypto.randomBytes(5).toString('hex')}`,
    label: cleanString(raw.label, 80) || `key-${index + 1}`,
    key: String(raw.key),
    enabled: raw.enabled !== false,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.createdAt || new Date().toISOString(),
  };
}

export function createAdminStore({ configDir, env = process.env } = {}) {
  const paths = configPaths(configDir ? path.resolve(configDir) : resolveConfigDir(env));

  function loadRawConfig() {
    return readJson(paths.config, null);
  }

  function hasStoredConfig() {
    return fs.existsSync(paths.config);
  }

  function getConfig() {
    const raw = loadRawConfig();
    const defaults = { version: CONFIG_VERSION, gateway: defaultGatewayConfig(env), admin: { tokenHash: '', sessionSecret: '' } };
    if (!raw || typeof raw !== 'object') return defaults;
    return {
      version: raw.version || CONFIG_VERSION,
      gateway: { ...defaults.gateway, ...(raw.gateway || {}) },
      admin: { ...defaults.admin, ...(raw.admin || {}) },
    };
  }

  function saveConfig(config) {
    atomicWriteJson(paths.config, { version: CONFIG_VERSION, gateway: config.gateway, admin: config.admin });
    return getConfig();
  }

  function getGatewayConfig() {
    const cfg = getConfig();
    return {
      ...cfg.gateway,
      fallbackProfiles: Array.isArray(cfg.gateway.fallbackProfiles) ? cfg.gateway.fallbackProfiles : [],
      fallbackModels: Array.isArray(cfg.gateway.fallbackModels) ? cfg.gateway.fallbackModels : [],
    };
  }

  function saveGatewayConfig(patch = {}) {
    const cfg = getConfig();
    const nextGateway = { ...cfg.gateway, ...validateGatewayPatch(patch) };
    return saveConfig({ ...cfg, gateway: nextGateway }).gateway;
  }

  function adminConfigured() {
    return Boolean(getConfig().admin.tokenHash);
  }

  function setAdminToken(token = generateAdminToken()) {
    const value = String(token || '').trim();
    if (value.length < 12) throw new Error('admin token must be at least 12 characters');
    const cfg = getConfig();
    cfg.admin = { tokenHash: hashAdminToken(value), sessionSecret: crypto.randomBytes(32).toString('hex') };
    saveConfig(cfg);
    return value;
  }

  function verifyAdmin(token) {
    return verifyAdminToken(token, getConfig().admin.tokenHash);
  }

  function sessionSecret() {
    const cfg = getConfig();
    if (cfg.admin.sessionSecret) return cfg.admin.sessionSecret;
    const secret = crypto.randomBytes(32).toString('hex');
    cfg.admin.sessionSecret = secret;
    saveConfig(cfg);
    return secret;
  }

  function createSessionToken(ttlSec = 24 * 3600) {
    const exp = Math.floor(Date.now() / 1000) + Math.max(300, Number(ttlSec) || 86400);
    const nonce = crypto.randomBytes(8).toString('hex');
    const payload = `${exp}.${nonce}`;
    const sig = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
    return `v1.${payload}.${sig}`;
  }

  function verifySessionToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return false;
    const exp = Number(parts[1]);
    if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
    const payload = `${parts[1]}.${parts[2]}`;
    const expected = crypto.createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
    const actual = parts[3];
    try {
      const a = Buffer.from(expected);
      const b = Buffer.from(actual);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch { return false; }
  }

  // ---- 云账号池（Cookie） ------------------------------------------------
  function loadAccountsFile() {
    const raw = readJson(paths.accounts, { version: 1, accounts: [] });
    const list = Array.isArray(raw?.accounts) ? raw.accounts : [];
    return list.map((item, i) => normalizeAccount(item, i));
  }

  function saveAccounts(accounts) {
    atomicWriteJson(paths.accounts, { version: 1, accounts });
  }

  function sortedEnabledAccounts(accounts = loadAccountsFile()) {
    // 网关只选择「账号启用且有至少一条启用线路」的账号；所有线路都停用代表挂起在池里、不接流量，
    // 仍可正常参与签到、活动查询等后台能力，避免被网关选中后因无可用线路把整池请求打挂。
    return accounts
      .filter((a) => a.enabled && a.cookieHeader && resolveAccountRoutes(a).length > 0)
      .sort((a, b) => (Number(b.primary) - Number(a.primary)) || (a.priority - b.priority) || String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  function getEnabledAccounts() {
    return sortedEnabledAccounts();
  }

  const ROUTE_DEFAULT_LABELS = { mac: 'Mac 官方通道', ios: 'iOS 离线通道', android: 'Android 离线通道', desktop: '桌面官方通道' };

  function baseExplicitRoute(entry) {
    const profile = entry.profile || entry.identity?.profile || '';
    if (!profile) return null;
    return {
      profile,
      label: ROUTE_DEFAULT_LABELS[profile] || profile,
      enabled: true,
      ...(entry.identity ? { identity: entry.identity } : {}),
      ...(entry.offlineFile ? { offlineFile: entry.offlineFile } : {}),
    };
  }

  /** 列出 config 目录下已导入的 iOS / Android 脱机会话包（只返回脱敏摘要与占用账号，绝不返回 Cookie/设备码/签名材料）。 */
  function listMobileOfflineBundles() {
    let files = [];
    try { files = fs.readdirSync(paths.dir); } catch { files = []; }
    const accounts = loadAccountsFile();
    const usedBy = new Map();
    for (const a of accounts) {
      for (const r of Array.isArray(a.routes) ? a.routes : []) {
        const file = cleanString(r?.offlineFile, 512);
        if (!file) continue;
        if (!usedBy.has(file)) usedBy.set(file, []);
        usedBy.get(file).push({ id: a.id, label: a.label || a.id });
      }
    }
    const nowMs = Date.now();
    const out = [];
    for (const file of files) {
      if (!/^mobile-(ios|android)[A-Za-z0-9._-]*\.json$/.test(file)) continue;
      let bundle = null;
      let error = '';
      try { bundle = JSON.parse(fs.readFileSync(path.join(paths.dir, file), 'utf8')); } catch { error = '文件不是合法 JSON'; }
      const declared = String(bundle?.profile || '').toLowerCase();
      const fallback = file.startsWith('mobile-ios') ? 'ios' : 'android';
      const profile = declared === 'ios' || declared === 'android' ? declared : fallback;
      const expiresMs = parseBundleDateMs(bundle?.expiresAt);
      out.push({
        file,
        profile,
        valid: Boolean(bundle && (declared === 'ios' || declared === 'android' || !declared)),
        error,
        capturedAt: cleanString(bundle?.capturedAt, 80),
        expiresAt: cleanString(bundle?.expiresAt, 80),
        expired: expiresMs !== null && expiresMs <= nowMs,
        hasExpiry: expiresMs !== null,
        usedBy: usedBy.get(file) || [],
      });
    }
    out.sort((a, b) => b.file.localeCompare(a.file));
    return out;
  }

  /**
   * 用账号当前登录态一键生成/刷新 iOS 线路。
   * 不再要求管理员导入「真机离线包」：账号的登录 Cookie（sessionid）就是移动端 x-Tt-Token，
   * iPad 端签名模板由 config/mobile-ios.json 共享；生成后写入独立 mobile-ios-<suffix>.json（0600）。
   * 若账号已有 iOS 线路，仅刷新该线路自己的离线文件，不覆盖共享模板 mobile-ios.json。
   */
  async function generateIosRouteFromAccount(id, { label = '', fetchImpl = globalThis.fetch, now = Date.now(), ttlDays = 30 } = {}) {
    const accounts = loadAccountsFile();
    const entry = accounts.find((a) => a.id === id);
    if (!entry) throw Object.assign(new Error('account not found'), { statusCode: 404 });
    const normalizedAccount = normalizeCookieInput(entry.cookieHeader || '');
    if (!normalizedAccount.header) throw Object.assign(new Error('账号缺少登录态，请先扫码或手机验证码登录'), { statusCode: 400 });

    let list = Array.isArray(entry.routes) ? entry.routes.map((r) => ({ ...r })) : [];
    if (!list.length) {
      const base = baseExplicitRoute(entry);
      if (base) list = [base];
    }
    const existingIdx = list.findIndex((r) => r.profile === 'ios');
    const existing = existingIdx >= 0 ? list[existingIdx] : null;
    let offlineFile = cleanString(existing?.offlineFile, 512);
    if (!offlineFile || offlineFile === IOS_TEMPLATE_FILE) {
      offlineFile = uniqueIosBundleFileForAccount(entry.id, {
        configDir: paths.dir,
        usedBy: accounts.flatMap((a) => (Array.isArray(a.routes) ? a.routes : []).filter((r) => r.profile === 'ios' && a.id !== entry.id).map((r) => r.offlineFile).filter(Boolean)),
      });
    }
    const template = loadIosTemplateBundle(paths.dir);
    const uidResult = await fetchAccountUidForSession(normalizedAccount.header, { fetchImpl });
    const { bundle, uid, deviceId, iid } = await buildIosBundleFromAccount({
      templateBundle: template,
      cookieHeader: normalizedAccount.header,
      uid: uidResult.uid,
      fetchImpl,
      now,
      ttlDays,
    });
    saveGeneratedIosBundle(bundle, offlineFile, { env: { ...env, DCD_CONFIG_DIR: paths.dir } });
    let routeIdentity = null;
    try {
      routeIdentity = normalizeAccountIdentity({
        profile: 'ios', surface: 'ios', platform: 'ios',
        deviceId, iid, offlineFile, capturedAt: bundle.capturedAt || new Date(now).toISOString(),
        userAgent: IOS_MOBILE_USER_AGENT,
      });
    } catch { routeIdentity = null; }
    const defaultLabel = 'iOS 移动端通道';
    const nextRoute = {
      ...(existing || {}),
      profile: 'ios',
      label: cleanString(label, 60) || cleanString(existing?.label, 60) || defaultLabel,
      enabled: existing ? existing.enabled !== false : true,
      offlineFile,
      ...(routeIdentity ? { identity: routeIdentity } : {}),
    };
    if (existingIdx >= 0) list[existingIdx] = nextRoute;
    else {
      // 与现有多账号配置一致：iOS 线路优先，账号原有 Mac/桌面线路作为兜底。
      list.unshift(nextRoute);
    }
    entry.routes = normalizeAccountRouteList(list);
    entry.updatedAt = new Date().toISOString();
    saveAccounts(accounts);
    const safe = safeAccount(entry);
    return { account: safe, route: (safe.routes || []).find((r) => r.profile === 'ios') || null, generated: { profile: 'ios', offlineFile, uidHint: String(uid).slice(-4), deviceBound: Boolean(deviceId && iid) } };
  }

  /**
   * 用账号当前登录态一键生成/刷新 Android 线路。
   * 不要求「真机离线包」：账号 Cookie 的 sessionid 作为 X-Tt-Token，设备身份按线路独立生成，
   * ee.info 由 keyhub 实时握手按账号 UID 生成，签名交给部署机的原生动态侧车。生成结果写入独立
   * mobile-android-<suffix>.json（0600）；若已有 Android 线路只刷新其独立文件，不覆盖共享模板。
   */
  async function generateAndroidRouteFromAccount(id, { label = '', fetchImpl = globalThis.fetch, now = Date.now(), ttlDays = 30, timeoutMs = 15000 } = {}) {
    const accounts = loadAccountsFile();
    const entry = accounts.find((a) => a.id === id);
    if (!entry) throw Object.assign(new Error('account not found'), { statusCode: 404 });
    const normalizedAccount = normalizeCookieInput(entry.cookieHeader || '');
    if (!normalizedAccount.header) throw Object.assign(new Error('账号缺少登录态，请先扫码或手机验证码登录'), { statusCode: 400 });

    let list = Array.isArray(entry.routes) ? entry.routes.map((r) => ({ ...r })) : [];
    if (!list.length) {
      const base = baseExplicitRoute(entry);
      if (base) list = [base];
    }
    const existingIdx = list.findIndex((r) => r.profile === 'android');
    const existing = existingIdx >= 0 ? list[existingIdx] : null;
    let offlineFile = cleanString(existing?.offlineFile, 512);
    if (!offlineFile || offlineFile === ANDROID_TEMPLATE_FILE) {
      offlineFile = uniqueAndroidBundleFileForAccount(entry.id, {
        configDir: paths.dir,
        usedBy: accounts.flatMap((a) => (Array.isArray(a.routes) ? a.routes : []).filter((r) => r.profile === 'android' && a.id !== entry.id).map((r) => r.offlineFile).filter(Boolean)),
      });
    }
    const template = loadAndroidTemplateBundle(paths.dir);
    const uidResult = await fetchAccountUidForSession(normalizedAccount.header, { fetchImpl });
    const { bundle, uid, deviceId, iid } = await buildAndroidBundleFromAccount({
      templateBundle: template,
      cookieHeader: normalizedAccount.header,
      uid: uidResult.uid,
      fetchImpl,
      now,
      ttlDays,
      timeoutMs,
    });
    saveGeneratedAndroidBundle(bundle, offlineFile, { env: { ...env, DCD_CONFIG_DIR: paths.dir } });
    let routeIdentity = null;
    try {
      routeIdentity = normalizeAccountIdentity({
        profile: 'android', surface: 'android', platform: 'android',
        deviceId, iid, offlineFile, capturedAt: bundle.capturedAt || new Date(now).toISOString(),
        userAgent: ANDROID_MOBILE_USER_AGENT,
      });
    } catch { routeIdentity = null; }
    const defaultLabel = 'Android 移动端通道';
    const nextRoute = {
      ...(existing || {}),
      profile: 'android',
      label: cleanString(label, 60) || cleanString(existing?.label, 60) || defaultLabel,
      enabled: existing ? existing.enabled !== false : true,
      offlineFile,
      ...(routeIdentity ? { identity: routeIdentity } : {}),
    };
    if (existingIdx >= 0) list[existingIdx] = nextRoute;
    else {
      // iOS 已存在时排在 iOS 之后、原 Mac 之前；否则排在最前，保持移动端优先 + 官方通道兜底。
      const iosIdx = list.findIndex((r) => r.profile === 'ios');
      if (iosIdx >= 0) list.splice(iosIdx + 1, 0, nextRoute);
      else list.unshift(nextRoute);
    }
    entry.routes = normalizeAccountRouteList(list);
    entry.updatedAt = new Date().toISOString();
    saveAccounts(accounts);
    const safe = safeAccount(entry);
    return {
      account: safe,
      route: (safe.routes || []).find((r) => r.profile === 'android') || null,
      generated: {
        profile: 'android',
        offlineFile,
        uidHint: String(uid).slice(-4),
        deviceBound: Boolean(deviceId && iid),
        expiresAt: bundle.expiresAt,
      },
    };
  }

  function publicRouteSummary(account, route) {
    const profile = route.profile || route.identity?.profile || '';
    const baseProfile = account.profile || account.identity?.profile || '';
    const sameProfile = baseProfile === profile;
    const identity = route.identity || (sameProfile ? account.identity : null);
    const cookieHeader = route.cookieHeader || (sameProfile ? account.cookieHeader : '');
    const offlineFile = route.offlineFile || identity?.offlineFile || (sameProfile ? account.offlineFile : '');
    const rawLabel = route.label || '';
    const label = (!rawLabel || rawLabel === account.label || rawLabel === profile)
      ? (ROUTE_DEFAULT_LABELS[profile] || profile)
      : rawLabel;
    return {
      profile,
      label,
      enabled: route.enabled !== false,
      surface: identity?.surface || profile,
      identity: publicIdentity(identity),
      identityBound: Boolean(identity && (identity.deviceId || identity.fp)),
      hasCookie: Boolean(cookieHeader),
      offlineConfigured: Boolean(offlineFile),
      clientPack: route.clientPack || '',
    };
  }

  function safeRoutes(account) {
    // 管理端要展示全部已配置线路（含已停用的），便于说明与恢复；实际派发仍由 resolveAccountRoutes 过滤停用线路。
    const explicit = Array.isArray(account.routes) ? account.routes : [];
    if (explicit.length) return explicit.map((route) => publicRouteSummary(account, route));
    return resolveAccountRoutes(account).map((route) => publicRouteSummary(account, route));
  }

  function safeAccount(account) {
    let cookieCount = 0;
    let hasSession = false;
    try {
      const n = normalizeCookieInput(account.cookieHeader);
      cookieCount = Object.keys(n.cookies).length;
      hasSession = Boolean(n.cookies.sessionid || n.cookies.sessionid_ss);
    } catch { /* keep zero */ }
    return {
      id: account.id,
      label: account.label,
      nickname: account.nickname || '',
      enabled: account.enabled,
      primary: account.primary,
      priority: account.priority,
      profile: account.profile || '',
      surface: account.identity?.surface || '',
      identity: publicIdentity(account.identity),
      identityBound: Boolean(account.identity && (account.identity.deviceId || account.identity.fp)),
      // 一个账号可挂多条平台线路（账号+通道独立隔离）；只返回脱敏摘要，绝不带 Cookie / 设备码明文。
      routes: safeRoutes(account),
      autoCheckin: false,
      cookieCount,
      hasSession,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
    };
  }

  function accountSort(a, b) {
    return (Number(b.primary) - Number(a.primary)) || (a.priority - b.priority) || String(a.createdAt).localeCompare(String(b.createdAt));
  }

  function listAccounts() {
    return loadAccountsFile().sort(accountSort).map(safeAccount);
  }

  function getAccount(id) {
    return loadAccountsFile().find((a) => a.id === id) || null;
  }

  function resolveAccountRef(ref) {
    const needle = String(ref || '').trim();
    if (!needle) return null;
    const accounts = loadAccountsFile();
    return accounts.find((a) => a.id === needle) || accounts.find((a) => a.label === needle) || null;
  }

  function addAccount({ label, nickname = '', cookie, enabled = true, primary = false, priority, profile, identity, autoCheckin = false } = {}) {
    const normalized = normalizeCookieInput(cookie);
    const accounts = loadAccountsFile();
    if (!accounts.length) primary = true;
    const now = new Date().toISOString();
    const normalizedIdentity = normalizeAccountIdentity(identity);
    const normalizedProfile = normalizeAccountProfile(profile ?? normalizedIdentity?.profile ?? '');
    if (normalizedIdentity?.profile && normalizedProfile && normalizedProfile !== normalizedIdentity.profile) {
      throw new Error(`account profile ${normalizedProfile} does not match identity surface ${normalizedIdentity.surface} (profile ${normalizedIdentity.profile})`);
    }
    const entry = normalizeAccount({
      id: `acc_${crypto.randomBytes(5).toString('hex')}`,
      label: cleanString(label, 80) || cleanString(nickname, 80) || `账号 ${accounts.length + 1}`,
      nickname: cleanString(nickname, 80),
      cookieHeader: normalized.header,
      enabled: enabled !== false,
      primary: Boolean(primary),
      priority: priority ?? (accounts.reduce((m, a) => Math.max(m, a.priority), -1) + 1),
      profile: normalizedProfile,
      identity: normalizedIdentity,
      autoCheckin: false,
      createdAt: now,
      updatedAt: now,
    }, accounts.length);
    if (entry.primary) for (const a of accounts) a.primary = false;
    accounts.push(entry);
    saveAccounts(accounts);
    return safeAccount(entry);
  }

  function updateAccount(id, patch = {}) {
    const accounts = loadAccountsFile();
    const entry = accounts.find((a) => a.id === id);
    if (!entry) throw Object.assign(new Error('account not found'), { statusCode: 404 });
    if (patch.label !== undefined) {
      const nextLabel = cleanString(patch.label, 80);
      if (nextLabel) entry.label = nextLabel;
      else if (entry.nickname) entry.label = entry.nickname;
    }
    if (patch.enabled !== undefined) entry.enabled = Boolean(patch.enabled);
    if (patch.cookie !== undefined) {
      const normalized = normalizeCookieInput(patch.cookie);
      entry.cookieHeader = normalized.header;
    }
    if (patch.priority !== undefined && Number.isFinite(Number(patch.priority))) entry.priority = Math.round(Number(patch.priority));
    let nextIdentity = entry.identity || null;
    if (patch.identity !== undefined) nextIdentity = normalizeAccountIdentity(patch.identity);
    let nextProfile = entry.profile || '';
    if (patch.profile !== undefined) nextProfile = normalizeAccountProfile(patch.profile);
    if (nextIdentity?.profile) {
      if (nextProfile && nextProfile !== nextIdentity.profile) {
        throw new Error(`account profile ${nextProfile} does not match identity surface ${nextIdentity.surface} (profile ${nextIdentity.profile})`);
      }
      if (!nextProfile) nextProfile = nextIdentity.profile;
    }
    entry.identity = nextIdentity;
    entry.profile = nextProfile;
    if (patch.offlineFile !== undefined) entry.offlineFile = cleanString(patch.offlineFile, 512);
    if (patch.routes !== undefined) entry.routes = normalizeAccountRouteList(patch.routes);
    // 线路启停只改 enabled，沿用已持久化的身份/Cookie/离线包，避免前端回传脱敏对象把真实身份覆盖掉。
    if (patch.routeEnabled && typeof patch.routeEnabled === 'object') {
      const targetProfile = normalizeRouteProfile(patch.routeEnabled.profile);
      if (!targetProfile) throw Object.assign(new Error('routeEnabled.profile 不能为空'), { statusCode: 400 });
      const wantEnabled = patch.routeEnabled.enabled !== false;
      let list = Array.isArray(entry.routes) ? entry.routes.map((r) => ({ ...r })) : [];
      if (!list.length && (entry.profile || entry.identity?.profile) === targetProfile) {
        // 旧版单线路账号首次操作线路时，显式固化为一条 routes，保留原身份/离线包/同 profile Cookie 关系。
        const base = baseExplicitRoute(entry);
        if (base) list = [base];
      }
      const idx = list.findIndex((r) => r.profile === targetProfile);
      if (idx < 0) throw Object.assign(new Error(`账号未配置 ${targetProfile} 线路`), { statusCode: 404 });
      list[idx].enabled = wantEnabled;
      // 允许把全部线路都停用：该账号继续留在池里但不再承担网关流量（挂起），
      // 签到、活动查询等后台能力不受影响；getEnabledAccounts() 会自动跳过零启用线路账号。
      entry.routes = normalizeAccountRouteList(list);
    }
    // 为账号添加一条新线路：iOS/Android 必须选择该账号已导入且未过期的离线会话包；不把脱敏结果回传覆盖身份。
    if (patch.routeAdd && typeof patch.routeAdd === 'object') {
      const profile = normalizeRouteProfile(patch.routeAdd.profile);
      if (!profile) throw Object.assign(new Error('routeAdd.profile 不能为空'), { statusCode: 400 });
      let list = Array.isArray(entry.routes) ? entry.routes.map((r) => ({ ...r })) : [];
      if (!list.length) {
        const base = baseExplicitRoute(entry);
        if (base) list = [base];
      }
      const defaultLabel = ROUTE_DEFAULT_LABELS[profile] || profile;
      if (list.some((r) => r.profile === profile)) {
        throw Object.assign(new Error(`该账号已配置 ${defaultLabel}，无需重复添加`), { statusCode: 409 });
      }
      const label = cleanString(patch.routeAdd.label, 60) || defaultLabel;
      if (profile === 'ios' || profile === 'android') {
        const file = cleanString(patch.routeAdd.offlineFile, 256);
        if (!file || path.basename(file) !== file) throw Object.assign(new Error('offlineFile 必须是 config 目录下的离线包文件名'), { statusCode: 400 });
        const meta = listMobileOfflineBundles().find((b) => b.file === file && b.profile === profile);
        if (!meta || !meta.valid) throw Object.assign(new Error('脱机会话包不存在或格式无效'), { statusCode: 400 });
        if (meta.expired) throw Object.assign(new Error('脱机会话包已过期，请先用 scripts/import-mobile-offline.mjs 重新导入'), { statusCode: 400 });
        const other = (meta.usedBy || []).find((u) => u.id !== entry.id);
        if (other) throw Object.assign(new Error(`该脱机会话包已用于账号「${other.label}」，不能重复添加到其他账号，避免身份串台`), { statusCode: 409 });
        let rawBundle = null;
        try { rawBundle = JSON.parse(fs.readFileSync(path.join(paths.dir, file), 'utf8')); } catch { rawBundle = null; }
        const bi = rawBundle?.identity && typeof rawBundle.identity === 'object' ? rawBundle.identity : {};
        const headers = rawBundle?.headers && typeof rawBundle.headers === 'object' ? rawBundle.headers : {};
        const uaEntry = Object.entries(headers).find(([k]) => k.toLowerCase() === 'user-agent');
        let routeIdentity = null;
        try {
          routeIdentity = normalizeAccountIdentity({
            profile, surface: profile, platform: profile,
            deviceId: cleanString(bi.deviceId, 160),
            iid: cleanString(bi.iid, 160),
            offlineFile: file,
            ...(rawBundle?.capturedAt ? { capturedAt: String(rawBundle.capturedAt) } : {}),
            ...(uaEntry ? { userAgent: String(uaEntry[1]).slice(0, 500) } : {}),
          });
        } catch { routeIdentity = null; }
        list.push({
          profile, label, enabled: true, offlineFile: file,
          ...(routeIdentity ? { identity: routeIdentity } : {}),
        });
      } else {
        const baseProfile = entry.profile || entry.identity?.profile || '';
        if (baseProfile !== profile) {
          throw Object.assign(new Error(`账号当前绑定 ${baseProfile || '未知'} 身份，不能直接添加 ${defaultLabel}；请先绑定该端身份，或使用 iOS/Android 离线包`), { statusCode: 400 });
        }
        list.push({ profile, label, enabled: true });
      }
      entry.routes = normalizeAccountRouteList(list);
    }
    if (patch.autoCheckin !== undefined) entry.autoCheckin = false;
    if (patch.nickname !== undefined) entry.nickname = cleanString(patch.nickname, 80);
    if (patch.primary === true) {
      for (const a of accounts) a.primary = a.id === id;
      entry.enabled = true;
    }
    entry.updatedAt = new Date().toISOString();
    saveAccounts(accounts);
    return safeAccount(entry);
  }

  function applyAccountProfile(id, { nickname } = {}) {
    const nick = cleanString(nickname, 80);
    if (!nick) return null;
    const accounts = loadAccountsFile();
    const entry = accounts.find((a) => a.id === id);
    if (!entry) return null;
    entry.nickname = nick;
    if (isAutoAccountLabel(entry.label)) entry.label = nick;
    entry.updatedAt = new Date().toISOString();
    saveAccounts(accounts);
    return safeAccount(entry);
  }

  function removeAccount(id) {
    const accounts = loadAccountsFile();
    const idx = accounts.findIndex((a) => a.id === id);
    if (idx < 0) return false;
    const [removed] = accounts.splice(idx, 1);
    if (removed.primary) {
      const next = accounts.find((a) => a.enabled) || accounts[0];
      if (next) next.primary = true;
    }
    saveAccounts(accounts);
    removeAccountUsageEntries([id]);
    removeAccountQuotaSnapshots([id]);
    removeAccountOverviewSnapshots([id]);
    return true;
  }

  function reorderAccounts(ids = []) {
    const accounts = loadAccountsFile();
    const wanted = Array.isArray(ids) ? ids.map((x) => String(x || '').trim()).filter(Boolean) : [];
    if (wanted.length !== accounts.length || new Set(wanted).size !== accounts.length) {
      throw new Error('ids must include every account exactly once');
    }
    const byId = new Map(accounts.map((a) => [a.id, a]));
    if (wanted.some((id) => !byId.has(id))) throw new Error('ids contains unknown account');
    const now = new Date().toISOString();
    wanted.forEach((id, index) => {
      const entry = byId.get(id);
      entry.priority = index;
      entry.primary = index === 0;
      entry.updatedAt = now;
    });
    saveAccounts(accounts);
    return { accounts: accounts.sort(accountSort).map(safeAccount) };
  }

  function batchUpdateAccounts(ids = [], patch = {}) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean));
    if (!wanted.size) throw new Error('ids is required');
    const accounts = loadAccountsFile();
    const now = new Date().toISOString();
    let updated = 0;
    for (const entry of accounts) {
      if (!wanted.has(entry.id)) continue;
      if (patch.enabled !== undefined) entry.enabled = Boolean(patch.enabled);
      if (patch.profile !== undefined) entry.profile = normalizeAccountProfile(patch.profile);
      entry.updatedAt = now;
      updated += 1;
    }
    if (!updated) throw Object.assign(new Error('accounts not found'), { statusCode: 404 });
    saveAccounts(accounts);
    return { updated, accounts: accounts.sort(accountSort).map(safeAccount) };
  }

  function batchRemoveAccounts(ids = []) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean));
    if (!wanted.size) throw new Error('ids is required');
    const accounts = loadAccountsFile();
    const removed = accounts.filter((a) => wanted.has(a.id));
    if (!removed.length) throw Object.assign(new Error('accounts not found'), { statusCode: 404 });
    const remaining = accounts.filter((a) => !wanted.has(a.id));
    if (!remaining.some((a) => a.primary)) {
      const next = remaining.find((a) => a.enabled) || remaining[0];
      if (next) next.primary = true;
    }
    saveAccounts(remaining);
    if (removed.length) {
      removeAccountUsageEntries(removed.map((a) => a.id));
      removeAccountQuotaSnapshots(removed.map((a) => a.id));
      removeAccountOverviewSnapshots(removed.map((a) => a.id));
    }
    return { removed: removed.map((a) => a.id) };
  }

  // ---- 账号 Token 用量账本（按账号持久化到 usage.json） ------------------
  const USAGE_DAILY_KEEP = 64;
  const USAGE_RECENT_KEEP = 30;

  function loadUsageFile() {
    const raw = readJson(paths.usage, { version: 1, accounts: {} });
    const accounts = raw && typeof raw === 'object' && raw.accounts && typeof raw.accounts === 'object' ? raw.accounts : {};
    return { version: 1, accounts };
  }

  function saveUsageFile(data) {
    atomicWriteJson(paths.usage, data);
  }

  function nonNegInt(value) {
    const n = Math.round(Number(value) || 0);
    return n > 0 ? n : 0;
  }

  function normalizeUsageAccount(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const t = r.totals && typeof r.totals === 'object' ? r.totals : {};
    const totals = {
      requests: nonNegInt(t.requests),
      promptTokens: nonNegInt(t.promptTokens),
      completionTokens: nonNegInt(t.completionTokens),
      totalTokens: nonNegInt(t.totalTokens),
      promptChars: nonNegInt(t.promptChars),
      completionChars: nonNegInt(t.completionChars),
      lastUsedAt: t.lastUsedAt || null,
      lastModel: cleanString(t.lastModel, 160),
    };
    const daily = Array.isArray(r.daily)
      ? r.daily.filter((d) => d && typeof d === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || ''))).map((d) => ({
        date: String(d.date),
        requests: nonNegInt(d.requests),
        promptTokens: nonNegInt(d.promptTokens),
        completionTokens: nonNegInt(d.completionTokens),
        totalTokens: nonNegInt(d.totalTokens),
        promptChars: nonNegInt(d.promptChars),
        completionChars: nonNegInt(d.completionChars),
      }))
      : Object.entries(r.daily && typeof r.daily === 'object' ? r.daily : {}).map(([date, v]) => ({
        date,
        requests: nonNegInt(v?.requests),
        promptTokens: nonNegInt(v?.promptTokens),
        completionTokens: nonNegInt(v?.completionTokens),
        totalTokens: nonNegInt(v?.totalTokens),
      }));
    daily.sort((a, b) => a.date.localeCompare(b.date));
    const recent = Array.isArray(r.recent) ? r.recent.filter((x) => x && typeof x === 'object').map((x) => ({
      at: x.at || null,
      model: cleanString(x.model, 160),
      promptTokens: nonNegInt(x.promptTokens),
      completionTokens: nonNegInt(x.completionTokens),
      totalTokens: nonNegInt(x.totalTokens),
      promptChars: nonNegInt(x.promptChars),
      completionChars: nonNegInt(x.completionChars),
      durationMs: nonNegInt(x.durationMs),
    })) : [];
    return { totals, daily, recent };
  }

  /** 记录一次成功请求的 token 用量（估算值），返回更新后的账号用量。 */
  function recordAccountUsage(id, entry = {}) {
    const key = cleanString(id, 64);
    if (!key) throw new Error('account id is required');
    const data = loadUsageFile();
    const current = normalizeUsageAccount(data.accounts[key]);
    const at = entry.at && !Number.isNaN(new Date(entry.at).getTime()) ? new Date(entry.at).toISOString() : new Date().toISOString();
    const promptTokens = nonNegInt(entry.promptTokens);
    const completionTokens = nonNegInt(entry.completionTokens);
    const totalTokens = nonNegInt(entry.totalTokens || (promptTokens + completionTokens));
    const promptChars = nonNegInt(entry.promptChars);
    const completionChars = nonNegInt(entry.completionChars);
    const model = cleanString(entry.model, 160);
    const durationMs = nonNegInt(entry.durationMs);
    current.totals.requests += 1;
    current.totals.promptTokens += promptTokens;
    current.totals.completionTokens += completionTokens;
    current.totals.totalTokens += totalTokens;
    current.totals.promptChars = nonNegInt(current.totals.promptChars) + promptChars;
    current.totals.completionChars = nonNegInt(current.totals.completionChars) + completionChars;
    current.totals.lastUsedAt = at;
    current.totals.lastModel = model || current.totals.lastModel;
    const day = at.slice(0, 10);
    const dmap = Object.fromEntries(current.daily.map((d) => [d.date, d]));
    const d = dmap[day] || { date: day, requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, promptChars: 0, completionChars: 0 };
    d.requests += 1;
    d.promptTokens += promptTokens;
    d.completionTokens += completionTokens;
    d.totalTokens += totalTokens;
    d.promptChars = nonNegInt(d.promptChars) + promptChars;
    d.completionChars = nonNegInt(d.completionChars) + completionChars;
    dmap[day] = d;
    const keptDays = Object.keys(dmap).sort().slice(-USAGE_DAILY_KEEP);
    const daily = keptDays.map((k) => dmap[k]);
    const recent = [{ at, model, promptTokens, completionTokens, totalTokens, promptChars, completionChars, durationMs }, ...current.recent].slice(0, USAGE_RECENT_KEEP);
    data.accounts[key] = { totals: current.totals, daily, recent };
    saveUsageFile(data);
    return { totals: current.totals, daily, recent };
  }

  /** 读取账号用量（默认最近 30 天按日明细）。 */
  function getAccountUsage(id, { dailyLimit = 30, recentLimit = 20 } = {}) {
    const data = loadUsageFile();
    const usage = normalizeUsageAccount(data.accounts[cleanString(id, 64)]);
    return {
      totals: usage.totals,
      daily: usage.daily.slice(-Math.max(1, Number(dailyLimit) || 30)),
      recent: usage.recent.slice(0, Math.max(0, Number(recentLimit) || 0)),
    };
  }

  /** 列表页用轻量摘要。 */
  function getAccountUsageSummary(id) {
    const usage = getAccountUsage(id, { dailyLimit: 7, recentLimit: 0 });
    return { totals: usage.totals, daily: usage.daily };
  }

  function removeAccountUsageEntries(ids = []) {
    const data = loadUsageFile();
    let changed = false;
    for (const id of ids) {
      if (Object.prototype.hasOwnProperty.call(data.accounts, id)) {
        delete data.accounts[id];
        changed = true;
      }
    }
    if (changed) saveUsageFile(data);
  }

  // ---- 账号额度快照（供额度均衡路由与保活复用，持久化到 quota.json） ----
  function loadQuotaFile() {
    const raw = readJson(paths.quota, { version: 1, accounts: {} });
    const accounts = raw && typeof raw === 'object' && raw.accounts && typeof raw.accounts === 'object' ? raw.accounts : {};
    return { version: 1, accounts };
  }

  function saveQuotaFile(data) {
    atomicWriteJson(paths.quota, data);
  }

  function normalizeQuotaSnapshot(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const ok = r.ok === true;
    const n = Number(r.totalRemaining);
    const totalRemaining = ok && Number.isFinite(n) && n >= 0 ? n : null;
    const expMs = r.expiringAt ? Date.parse(String(r.expiringAt)) : NaN;
    const out = {
      ok,
      totalRemaining,
      expiringAt: ok && Number.isFinite(expMs) ? new Date(expMs).toISOString() : null,
      fetchedAt: r.fetchedAt && !Number.isNaN(Date.parse(String(r.fetchedAt)))
        ? new Date(String(r.fetchedAt)).toISOString()
        : new Date().toISOString(),
    };
    // 额度差值观测：新快照相对上一份成功快照的余额变化（扣减为负）。
    const prev = Number(r.previousTotalRemaining);
    const delta = Number(r.deltaFromPrevious);
    if (ok && totalRemaining !== null && r.previousTotalRemaining != null && Number.isFinite(prev)) out.previousTotalRemaining = prev;
    if (ok && totalRemaining !== null && r.deltaFromPrevious != null && Number.isFinite(delta)) out.deltaFromPrevious = delta;
    return out;
  }

  /** 保存单个账号最近一次成功的额度快照；失败结果不覆盖旧的成功快照。 */
  function saveAccountQuotaSnapshot(id, snapshot = {}) {
    const key = cleanString(id, 64);
    if (!key) throw new Error('account id is required');
    if (snapshot.ok !== true) return null;
    const data = loadQuotaFile();
    const prev = data.accounts[key] ? normalizeQuotaSnapshot(data.accounts[key]) : null;
    const value = normalizeQuotaSnapshot(snapshot);
    if (value.totalRemaining === null) return null;
    if (prev?.ok === true && prev.totalRemaining !== null) {
      value.previousTotalRemaining = prev.totalRemaining;
      value.deltaFromPrevious = value.totalRemaining - prev.totalRemaining;
    }
    data.accounts[key] = value;
    saveQuotaFile(data);
    return value;
  }

  function getAccountQuotaSnapshot(id) {
    const data = loadQuotaFile();
    const raw = data.accounts[cleanString(id, 64)];
    return raw ? normalizeQuotaSnapshot(raw) : null;
  }

  function getAllAccountQuotaSnapshots() {
    const data = loadQuotaFile();
    return Object.fromEntries(Object.entries(data.accounts).map(([id, raw]) => [id, normalizeQuotaSnapshot(raw)]));
  }

  function removeAccountQuotaSnapshots(ids = []) {
    const data = loadQuotaFile();
    let changed = false;
    for (const id of ids) {
      if (Object.prototype.hasOwnProperty.call(data.accounts, id)) {
        delete data.accounts[id];
        changed = true;
      }
    }
    if (changed) saveQuotaFile(data);
  }

  // ---- 账号页面快照（额度摘要 + 签到 + 详情缓存，重启后立即恢复展示） ----
  function loadAccountOverviewFile() {
    const raw = readJson(paths.accountOverview, { version: 1, accounts: {} });
    const accounts = raw && typeof raw === 'object' && raw.accounts && typeof raw.accounts === 'object' ? raw.accounts : {};
    return { version: 1, accounts };
  }

  function saveAccountOverviewSnapshot(id, entry) {
    const key = cleanString(id, 64);
    const obj = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
    if (!key || !obj) return null;
    try {
      if (JSON.stringify(obj).length > 256 * 1024) return null;
    } catch { return null; }
    const data = loadAccountOverviewFile();
    data.accounts[key] = { ...obj, savedAt: new Date().toISOString() };
    atomicWriteJson(paths.accountOverview, data);
    return data.accounts[key];
  }

  function getAllAccountOverviewSnapshots() {
    return loadAccountOverviewFile().accounts;
  }

  function removeAccountOverviewSnapshots(ids = []) {
    const data = loadAccountOverviewFile();
    let changed = false;
    for (const id of ids) {
      if (Object.prototype.hasOwnProperty.call(data.accounts, id)) {
        delete data.accounts[id];
        changed = true;
      }
    }
    if (changed) atomicWriteJson(paths.accountOverview, data);
  }

  // ---- 网关 API Keys -----------------------------------------------------
  function loadKeysFile() {
    const raw = readJson(paths.keys, { version: 1, keys: [], activeKeyId: '' });
    const keys = (Array.isArray(raw?.keys) ? raw.keys : []).map((k, i) => normalizeKey(k, i));
    return { version: 1, keys, activeKeyId: cleanString(raw.activeKeyId, 64) };
  }

  function saveKeysFile(store) {
    atomicWriteJson(paths.keys, store);
  }

  function listKeys() {
    return loadKeysFile();
  }

  function addKey({ label, key = generateApiKey(), enabled = true, active = true } = {}) {
    const data = loadKeysFile();
    const now = new Date().toISOString();
    const entry = normalizeKey({ id: `key_${crypto.randomBytes(5).toString('hex')}`, label: cleanString(label, 80) || `密钥 ${data.keys.length + 1}`, key, enabled: enabled !== false, createdAt: now, updatedAt: now }, data.keys.length);
    data.keys.push(entry);
    if (active) data.activeKeyId = entry.id;
    saveKeysFile(data);
    return entry;
  }

  function updateKey(id, patch = {}) {
    const data = loadKeysFile();
    const entry = data.keys.find((k) => k.id === id);
    if (!entry) throw Object.assign(new Error('key not found'), { statusCode: 404 });
    if (patch.label !== undefined) entry.label = cleanString(patch.label, 80) || entry.label;
    if (patch.enabled !== undefined) entry.enabled = Boolean(patch.enabled);
    if (patch.active === true && entry.enabled) data.activeKeyId = entry.id;
    entry.updatedAt = new Date().toISOString();
    saveKeysFile(data);
    return { key: entry, activeKeyId: data.activeKeyId };
  }

  function removeKey(id) {
    const data = loadKeysFile();
    const idx = data.keys.findIndex((k) => k.id === id);
    if (idx < 0) return false;
    data.keys.splice(idx, 1);
    if (data.activeKeyId === id) data.activeKeyId = data.keys[0]?.id || '';
    saveKeysFile(data);
    return true;
  }

  function enabledApiKeys() {
    return loadKeysFile().keys.filter((k) => k.enabled && k.key).map((k) => k.key);
  }

  // 旧 rate-limit.json 一次性迁移：保留人工验证挂起，丢弃会误伤整池的旧 710022004 瞬态账号冷却。
  try { riskImportLegacyJson(paths.legacyRateLimit, paths.rateLimit); } catch { /* 迁移失败不阻塞启动 */ }

  // 旧账号一次性的身份字段补全：把 web_id / tea_uuid 固化成真实持久值（必须在 return 前执行并落盘）。
  try {
    const raw = readJson(paths.accounts, { version: 1, accounts: [] });
    const list = Array.isArray(raw?.accounts) ? raw.accounts : [];
    let changed = false;
    for (const account of list) {
      if (!account || !account.identity || typeof account.identity !== 'object') continue;
      const patched = backfillClientIdentity(account.identity, { env });
      if (patched.changed && patched.identity) {
        account.identity = patched.identity;
        changed = true;
      }
    }
    if (changed) saveAccounts(list);
  } catch { /* 补全失败不阻塞启动，请求侧仍有兜底 */ }

  return {
    configDir: paths.dir,
    listMobileOfflineBundles,
    generateIosRouteFromAccount,
    generateAndroidRouteFromAccount,
    paths,
    hasStoredConfig,
    getConfig,
    getGatewayConfig,
    saveGatewayConfig,
    adminConfigured,
    setAdminToken,
    verifyAdmin,
    createSessionToken,
    verifySessionToken,
    listAccounts,
    listAccountsSafe: listAccounts,
    getAccount,
    getEnabledAccounts,
    resolveAccountRef,
    addAccount,
    updateAccount,
    applyAccountProfile,
    removeAccount,
    reorderAccounts,
    batchUpdateAccounts,
    batchRemoveAccounts,
    listKeys,
    addKey,
    updateKey,
    removeKey,
    enabledApiKeys,
    recordAccountUsage,
    getAccountUsage,
    getAccountUsageSummary,
    saveAccountQuotaSnapshot,
    getAccountQuotaSnapshot,
    getAllAccountQuotaSnapshots,
    saveAccountOverviewSnapshot,
    getAllAccountOverviewSnapshots,
    removeAccountOverviewSnapshots,
  };

}
