// 管理后台与 CLI 共用的本机配置存储。
// 所有文件默认位于 ~/.config/doubao-cloud-dispatch（可用 DCD_CONFIG_DIR 覆盖），权限 0600。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeCookieInput } from '../cloud/cookies.mjs';

export const APP_CONFIG_DIR_NAME = 'doubao-cloud-dispatch';
export const CONFIG_VERSION = 1;

export function resolveConfigDir(env = process.env) {
  if (env.DCD_CONFIG_DIR) return path.resolve(env.DCD_CONFIG_DIR);
  return path.join(env.HOME || os.homedir(), '.config', APP_CONFIG_DIR_NAME);
}

export function configPaths(configDir = resolveConfigDir()) {
  const dir = path.resolve(configDir);
  return {
    dir,
    config: path.join(dir, 'config.json'),
    accounts: path.join(dir, 'accounts.json'),
    keys: path.join(dir, 'keys.json'),
    rateLimit: path.join(dir, 'rate-limit.json'),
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

const VALID_PROFILES = ['auto', 'desktop', 'mac', 'ios', 'android'];
const FALLBACK_PROFILES = ['desktop', 'mac', 'ios', 'android'];
const ROUTING_STRATEGIES = ['round_robin', 'priority'];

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
  if (patch.profile !== undefined) {
    const profile = cleanString(patch.profile, 20).toLowerCase() || 'auto';
    if (!VALID_PROFILES.includes(profile)) throw new Error(`invalid profile: ${profile} (allowed: ${VALID_PROFILES.join(', ')})`);
    out.profile = profile;
  }
  if (patch.fallbackProfiles !== undefined) out.fallbackProfiles = normalizeFallbackProfiles(patch.fallbackProfiles);
  if (patch.timeoutSec !== undefined) {
    const timeoutSec = Number(patch.timeoutSec);
    if (!Number.isFinite(timeoutSec) || timeoutSec < 1 || timeoutSec > 86400) throw new Error('timeoutSec must be 1-86400');
    out.timeoutSec = Math.max(1, Math.round(timeoutSec));
  }
  for (const key of ['streamEnabled', 'nonStreamEnabled', 'chatStreamIncludeUsage', 'failoverEnabled', 'enableResponses', 'enableChatCompletions', 'enableAnthropic']) {
    if (patch[key] !== undefined) out[key] = normalizeBool(patch[key], key);
  }
  if (patch.streamKeepaliveMs !== undefined) out.streamKeepaliveMs = normalizeInt(patch.streamKeepaliveMs, 'streamKeepaliveMs', 0, 300000);
  if (patch.maxAccountAttempts !== undefined) out.maxAccountAttempts = normalizeInt(patch.maxAccountAttempts, 'maxAccountAttempts', 0, 100);
  if (patch.cooldownSec !== undefined) out.cooldownSec = normalizeInt(patch.cooldownSec, 'cooldownSec', 0, 86400);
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
    timeoutSec: Number.parseInt(env.DOUBAO_GATEWAY_TIMEOUT_SEC || env.DCD_TIMEOUT_SEC || '600', 10) || 600,
    streamEnabled: true,
    nonStreamEnabled: true,
    streamKeepaliveMs: 15000,
    chatStreamIncludeUsage: false,
    routingStrategy: 'round_robin',
    failoverEnabled: true,
    maxAccountAttempts: 0,
    cooldownSec: 0,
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
    cookieHeader: String(raw.cookieHeader || ''),
    enabled: raw.enabled !== false,
    primary: Boolean(raw.primary),
    priority: Number.isFinite(Number(raw.priority)) ? Math.round(Number(raw.priority)) : index,
    profile: normalizeAccountProfile(raw.profile),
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
    return accounts
      .filter((a) => a.enabled && a.cookieHeader)
      .sort((a, b) => (Number(b.primary) - Number(a.primary)) || (a.priority - b.priority) || String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  function getEnabledAccounts() {
    return sortedEnabledAccounts();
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
      enabled: account.enabled,
      primary: account.primary,
      priority: account.priority,
      profile: account.profile || '',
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

  function addAccount({ label, cookie, enabled = true, primary = false, priority, profile } = {}) {
    const normalized = normalizeCookieInput(cookie);
    const accounts = loadAccountsFile();
    if (!accounts.length) primary = true;
    const now = new Date().toISOString();
    const entry = normalizeAccount({
      id: `acc_${crypto.randomBytes(5).toString('hex')}`,
      label: cleanString(label, 80) || `账号 ${accounts.length + 1}`,
      cookieHeader: normalized.header,
      enabled: enabled !== false,
      primary: Boolean(primary),
      priority: priority ?? (accounts.reduce((m, a) => Math.max(m, a.priority), -1) + 1),
      profile: normalizeAccountProfile(profile),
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
    if (patch.label !== undefined) entry.label = cleanString(patch.label, 80) || entry.label;
    if (patch.enabled !== undefined) entry.enabled = Boolean(patch.enabled);
    if (patch.cookie !== undefined) {
      const normalized = normalizeCookieInput(patch.cookie);
      entry.cookieHeader = normalized.header;
    }
    if (patch.priority !== undefined && Number.isFinite(Number(patch.priority))) entry.priority = Math.round(Number(patch.priority));
    if (patch.profile !== undefined) entry.profile = normalizeAccountProfile(patch.profile);
    if (patch.primary === true) {
      for (const a of accounts) a.primary = a.id === id;
      entry.enabled = true;
    }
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
    return { removed: removed.map((a) => a.id) };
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

  return {
    configDir: paths.dir,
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
    removeAccount,
    reorderAccounts,
    batchUpdateAccounts,
    batchRemoveAccounts,
    listKeys,
    addKey,
    updateKey,
    removeKey,
    enabledApiKeys,
  };
}
