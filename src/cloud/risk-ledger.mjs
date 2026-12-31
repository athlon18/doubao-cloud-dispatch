// 风控台账（SQLite）：账号+通道线路级冷却、原始事件与延迟/流量遥测。
// 设计目标：
//   - 每个账号 × 通道使用独立设备/会话线路，710022004 等限流默认只冷却「当前账号的当前通道线路」，
//     不整号熔断、不封整条通道、不全池连坐；
//   - 默认不做跨账号通道熔断（sharedFailureThreshold=1 关闭自动升级），避免一号异常拖死所有备用；
//   - 冷却参数、通道并发/节流、事件保留期可在 DB/管理台调整。
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { redactSensitiveText, safeErrorSnippet } from './redact.mjs';
import { channelBlockKey, endpointForChannel, transportForChannel } from './channels.mjs';

export const RISK_POLICY_KEY = 'policy';
export const DEFAULT_RISK_POLICY = Object.freeze({
  version: 1,
  enabled: true,
  codeScopes: Object.freeze({
    '710022004': 'profile',
    '710022002': 'account',
    '710012004': 'account',
    '429': 'account',
  }),
  sharedFailureThreshold: 1,
  correlationWindowMs: 15000,
  accountCooldownBaseMs: 120000,
  accountCooldownMaxMs: 900000,
  channelCooldownBaseMs: 120000,
  channelCooldownMaxMs: 900000,
  cooldownMultiplier: 2,
  maxConcurrentPerChannel: 2,
  channelMinIntervalMs: 0,
  eventRetentionDays: 14,
  autoClearAccountsOnShared: true,
});

const VALID_SCOPES = new Set(['channel', 'account', 'profile', 'off']);
export const RISK_POLICY_INT_LIMITS = Object.freeze({
  sharedFailureThreshold: [1, 100],
  correlationWindowMs: [1000, 3600000],
  accountCooldownBaseMs: [1000, 86400000],
  accountCooldownMaxMs: [1000, 86400000],
  channelCooldownBaseMs: [1000, 86400000],
  channelCooldownMaxMs: [1000, 86400000],
  cooldownMultiplier: [1, 10],
  maxConcurrentPerChannel: [1, 100],
  channelMinIntervalMs: [0, 600000],
  eventRetentionDays: [1, 365],
});

function clampInt(value, [min, max], name) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be an integer ${min}-${max}`);
  }
  return n;
}

export function normalizeRiskPolicy(input = {}, base = DEFAULT_RISK_POLICY) {
  const merged = { ...DEFAULT_RISK_POLICY, ...base, ...input };
  const out = {
    version: 1,
    enabled: merged.enabled !== false,
    codeScopes: {},
    sharedFailureThreshold: merged.sharedFailureThreshold,
    correlationWindowMs: merged.correlationWindowMs,
    accountCooldownBaseMs: merged.accountCooldownBaseMs,
    accountCooldownMaxMs: merged.accountCooldownMaxMs,
    channelCooldownBaseMs: merged.channelCooldownBaseMs,
    channelCooldownMaxMs: merged.channelCooldownMaxMs,
    cooldownMultiplier: merged.cooldownMultiplier,
    maxConcurrentPerChannel: merged.maxConcurrentPerChannel,
    channelMinIntervalMs: merged.channelMinIntervalMs,
    eventRetentionDays: merged.eventRetentionDays,
    autoClearAccountsOnShared: merged.autoClearAccountsOnShared !== false,
  };
  for (const [k, lim] of Object.entries(RISK_POLICY_INT_LIMITS)) out[k] = clampInt(out[k], lim, k);
  const rawScopes = merged.codeScopes;
  if (!rawScopes || typeof rawScopes !== 'object' || Array.isArray(rawScopes)) {
    throw new Error('codeScopes must be an object like {"710022004":"channel"}');
  }
  for (const [code, scopeRaw] of Object.entries(rawScopes)) {
    const codeKey = String(code).trim();
    if (!codeKey) continue;
    const scope = String(scopeRaw || '').trim().toLowerCase();
    if (!VALID_SCOPES.has(scope)) throw new Error(`invalid code scope for ${codeKey}: ${scopeRaw} (allowed: channel, account, profile, off)`);
    out.codeScopes[codeKey] = scope;
  }
  if (!Object.keys(out.codeScopes).length) out.codeScopes = { ...DEFAULT_RISK_POLICY.codeScopes };
  return out;
}

export function resolveRiskDbFile(file, env = process.env) {
  const raw = String(file || '').trim();
  if (!raw) return env.DCD_RATE_LIMIT_FILE || path.join(env.DCD_CONFIG_DIR ? path.resolve(env.DCD_CONFIG_DIR) : path.join(env.HOME || '.', '.config', 'doubao-cloud-dispatch'), 'risk-ledger.sqlite3');
  if (/\.(sqlite3|sqlite|db)$/i.test(raw)) return raw;
  return `${raw}.sqlite3`;
}

function openDb(file) {
  const dbFile = resolveRiskDbFile(file);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbFile);
  try { fs.chmodSync(dbFile, 0o600); } catch { /* ignore */ }
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS risk_blocks (
      key TEXT PRIMARY KEY,
      scope TEXT NOT NULL DEFAULT 'profile',
      account_id TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL DEFAULT '',
      code INTEGER,
      kind TEXT NOT NULL DEFAULT '',
      subtype TEXT NOT NULL DEFAULT '',
      verify_scene TEXT NOT NULL DEFAULT '',
      log_id TEXT NOT NULL DEFAULT '',
      requires_manual_verification INTEGER NOT NULL DEFAULT 0,
      strikes INTEGER NOT NULL DEFAULT 1,
      cooldown_ms INTEGER NOT NULL DEFAULT 0,
      blocked_until INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      marked_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS risk_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      account_id TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL DEFAULT '',
      endpoint TEXT NOT NULL DEFAULT '',
      transport TEXT NOT NULL DEFAULT '',
      code INTEGER,
      http_status INTEGER,
      kind TEXT NOT NULL DEFAULT '',
      subtype TEXT NOT NULL DEFAULT '',
      verify_scene TEXT NOT NULL DEFAULT '',
      decision_from TEXT NOT NULL DEFAULT '',
      decision_type TEXT NOT NULL DEFAULT '',
      log_id TEXT NOT NULL DEFAULT '',
      latency_ms INTEGER,
      response_bytes INTEGER,
      outcome TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_risk_events_at ON risk_events(at);
    CREATE INDEX IF NOT EXISTS idx_risk_events_channel ON risk_events(channel, at);
    CREATE INDEX IF NOT EXISTS idx_risk_events_code ON risk_events(code, profile, channel, at);
    CREATE TABLE IF NOT EXISTS risk_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS risk_policies (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  return { db, dbFile };
}

function withDb(file, fn) {
  const { db, dbFile } = openDb(file);
  try { return fn(db, dbFile); } finally { try { db.close(); } catch { /* ignore */ } }
}

function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

function readPolicyInDb(db, { seed = true } = {}) {
  const row = db.prepare('SELECT value_json FROM risk_policies WHERE key = ?').get(RISK_POLICY_KEY);
  if (row?.value_json) {
    try { return normalizeRiskPolicy(JSON.parse(row.value_json), DEFAULT_RISK_POLICY); } catch { /* fall through */ }
  }
  const policy = normalizeRiskPolicy(DEFAULT_RISK_POLICY, DEFAULT_RISK_POLICY);
  if (seed) {
    db.prepare('INSERT OR REPLACE INTO risk_policies (key, value_json, updated_at) VALUES (?, ?, ?)')
      .run(RISK_POLICY_KEY, JSON.stringify(policy), Date.now());
  }
  return policy;
}

export function getRiskPolicy(file) {
  return withDb(file, (db) => readPolicyInDb(db));
}

export function saveRiskPolicy(file, patch = {}) {
  return withDb(file, (db) => tx(db, () => {
    const prev = readPolicyInDb(db);
    const next = normalizeRiskPolicy(patch, prev);
    db.prepare('INSERT OR REPLACE INTO risk_policies (key, value_json, updated_at) VALUES (?, ?, ?)')
      .run(RISK_POLICY_KEY, JSON.stringify(next), Date.now());
    return next;
  }));
}

function rowToBlock(row) {
  if (!row) return null;
  return {
    key: row.key,
    scope: row.scope || 'profile',
    accountId: row.account_id || '',
    profile: row.profile || '',
    channel: row.channel || '',
    code: row.code == null ? null : Number(row.code),
    kind: row.kind || '',
    subtype: row.subtype || '',
    verifyScene: row.verify_scene || '',
    logId: row.log_id || '',
    requiresManualVerification: Number(row.requires_manual_verification) === 1,
    strikes: Number(row.strikes) || 1,
    cooldownMs: Number(row.cooldown_ms) || 0,
    blockedUntil: Number(row.blocked_until) || 0,
    reason: row.reason || '',
    markedAt: Number(row.marked_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function riskGetBlock(file, key) {
  return withDb(file, (db) => rowToBlock(db.prepare('SELECT * FROM risk_blocks WHERE key = ?').get(String(key || ''))));
}

export function riskListBlocks(file) {
  return withDb(file, (db) => {
    const rows = db.prepare('SELECT * FROM risk_blocks ORDER BY marked_at DESC').all();
    return Object.fromEntries(rows.map((row) => [row.key, rowToBlock(row)]));
  });
}

function writeBlock(db, block) {
  db.prepare(`
    INSERT OR REPLACE INTO risk_blocks (
      key, scope, account_id, profile, channel, code, kind, subtype, verify_scene, log_id,
      requires_manual_verification, strikes, cooldown_ms, blocked_until, reason, marked_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    block.key, block.scope || 'profile', block.accountId || '', block.profile || '', block.channel || '',
    block.code == null || block.code === '' ? null : Number(block.code), block.kind || '',
    block.subtype || '', block.verifyScene || '', block.logId || '',
    block.requiresManualVerification ? 1 : 0, Number(block.strikes) || 1,
    Number(block.cooldownMs) || 0, Number(block.blockedUntil) || 0,
    safeErrorSnippet(redactSensitiveText(String(block.reason || '')), 300),
    Number(block.markedAt) || Date.now(), Number(block.updatedAt) || Date.now(),
  );
}

function computePolicyCooldownMs(policy, scope, strikes, info = {}, { cooldownMs, cooldownSec, env = {} } = {}) {
  if (info.kind === 'verification' || info.verification === true) return 0;
  const explicit = Number(cooldownMs);
  if (Number.isFinite(explicit) && explicit > 0) return Math.min(explicit, 24 * 3600 * 1000);
  const r = Number(info.retryAfterMs);
  if (Number.isFinite(r) && r > 0) return Math.min(Math.max(r, 1000), 24 * 3600 * 1000);
  const configured = Number(cooldownSec);
  const envSec = Number(env?.DCD_RATE_LIMIT_COOLDOWN_SEC);
  const base = scope === 'channel'
    ? Math.max(1000, Number(policy.channelCooldownBaseMs) || DEFAULT_RISK_POLICY.channelCooldownBaseMs)
    : (Number.isFinite(configured) && configured > 0)
      ? Math.round(configured * 1000)
      : (Number.isFinite(envSec) && envSec > 0)
        ? Math.round(envSec * 1000)
        : Math.max(1000, Number(policy.accountCooldownBaseMs) || DEFAULT_RISK_POLICY.accountCooldownBaseMs);
  const max = scope === 'channel'
    ? Math.max(base, Number(policy.channelCooldownMaxMs) || DEFAULT_RISK_POLICY.channelCooldownMaxMs)
    : Math.max(base, Number(policy.accountCooldownMaxMs) || DEFAULT_RISK_POLICY.accountCooldownMaxMs);
  const mult = Math.max(1, Number(policy.cooldownMultiplier) || 2);
  const n = Math.max(1, Math.min(20, Math.trunc(Number(strikes)) || 1));
  return Math.min(Math.round(base * Math.pow(mult, n - 1)), max);
}

function baseBlockFields(info = {}) {
  return {
    code: info.code ?? null,
    kind: info.kind || (info.verification ? 'verification' : 'rate_limit'),
    subtype: info.subtype || '',
    verifyScene: info.verifyScene || info.verify_scene || '',
    logId: info.logId || info.log_id || '',
    reason: safeErrorSnippet(redactSensitiveText(String(info.message || '')), 300),
  };
}

export function riskMarkBlock(file, {
  profile = '', info = {}, now = Date.now(), cooldownMs, accountId = '', env = process.env,
  cooldownSec = 0, scope = '', channel = '', key = '', policy = null,
} = {}) {
  return withDb(file, (db) => tx(db, () => {
    const pol = policy || readPolicyInDb(db);
    const isVerification = info.kind === 'verification' || info.verification === true;
    let scopeName = scope || (isVerification ? (accountId ? 'account' : (profile ? 'profile' : 'channel')) : (accountId ? 'account' : 'profile'));
    if (scopeName === 'channel' && !channel) scopeName = accountId ? 'account' : 'profile';
    const blockKey = key || (scopeName === 'channel' ? channelBlockKey(channel) : (accountId ? (scopeName === 'profile' && profile ? `${accountId}:${profile}` : `${accountId}:*`) : profile || channel));
    const prev = rowToBlock(db.prepare('SELECT * FROM risk_blocks WHERE key = ?').get(blockKey));
    if (isVerification) {
      const block = {
        ...baseBlockFields({ ...info, kind: 'verification' }),
        key: blockKey, scope: scopeName, accountId, profile, channel,
        requiresManualVerification: true, strikes: prev?.strikes || 1,
        cooldownMs: 0, blockedUntil: 0, markedAt: prev?.markedAt || now, updatedAt: now,
      };
      writeBlock(db, block);
      return block;
    }
    if (prev?.requiresManualVerification === true) return prev;
    const strikes = prev?.kind === 'rate_limit' ? Math.min((Number(prev.strikes) || 1) + 1, 20) : 1;
    const cd = computePolicyCooldownMs(pol, scopeName, strikes, info, { cooldownMs, cooldownSec, env });
    const block = {
      ...baseBlockFields(info),
      key: blockKey, scope: scopeName, accountId, profile, channel,
      requiresManualVerification: false, strikes, cooldownMs: cd, blockedUntil: now + cd,
      markedAt: now, updatedAt: now,
    };
    writeBlock(db, block);
    return block;
  }));
}

function insertEvent(db, event) {
  const info = event || {};
  const res = db.prepare(`
    INSERT INTO risk_events (
      at, account_id, profile, channel, endpoint, transport, code, http_status, kind, subtype,
      verify_scene, decision_from, decision_type, log_id, latency_ms, response_bytes, outcome, message, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(info.at) || Date.now(), info.accountId || '', info.profile || '', info.channel || '',
    info.endpoint || endpointForChannel(info.channel), info.transport || transportForChannel(info.channel),
    info.code == null || info.code === '' ? null : Number(info.code),
    Number.isFinite(Number(info.httpStatus)) ? Number(info.httpStatus) : null,
    info.kind || '', info.subtype || '', info.verifyScene || '',
    info.decisionFrom || info.decision?.from || '', info.decisionType || info.decision?.type || '',
    info.logId || '', Number.isFinite(Number(info.latencyMs)) ? Math.max(0, Math.round(Number(info.latencyMs))) : null,
    Number.isFinite(Number(info.responseBytes)) ? Math.max(0, Math.round(Number(info.responseBytes))) : null,
    info.outcome || '', safeErrorSnippet(redactSensitiveText(String(info.message || '')), 500),
    info.meta && typeof info.meta === 'object' ? JSON.stringify(info.meta).slice(0, 4000) : '',
  );
  return Number(res.lastInsertRowid) || 0;
}

function pruneEvents(db, now, policy) {
  const cutoff = now - Math.max(1, Number(policy.eventRetentionDays) || 14) * 86400000;
  db.prepare('DELETE FROM risk_events WHERE at < ?').run(cutoff);
}

function clearRecentAccountBlocksForCode(db, code, now, windowMs) {
  if (code == null) return 0;
  const since = now - Math.max(1000, windowMs || 15000);
  const res = db.prepare("DELETE FROM risk_blocks WHERE scope = 'account' AND code = ? AND requires_manual_verification = 0 AND marked_at >= ?")
    .run(Number(code), since);
  return Number(res.changes) || 0;
}

/**
 * 记录一次失败事件并按策略落冷却：
 *   - channel 作用域：该场景/通道统一冷却，不污染任何账号；
 *   - account 作用域：默认只冷却当前账号；仅当策略显式把 sharedFailureThreshold 调回 >1 时，
 *     才可能在 correlationWindowMs 内按多账号同码失败升级通道熔断。
 */
export function riskRecordFailure(file, {
  now = Date.now(), accountId = '', profile = '', channel = '', cls = {}, env = process.env,
  latencyMs = null, responseBytes = null, endpoint = '', transport = '', message = '', noBlock = false,
  cooldownMs, cooldownSec = 0,
} = {}) {
  return withDb(file, (db) => tx(db, () => {
    const policy = readPolicyInDb(db);
    const code = cls.code ?? null;
    const kind = cls.kind || (cls.verification ? 'verification' : 'rate_limit');
    const outcome = kind === 'verification' ? 'verification' : (cls.rateLimited ? 'rate_limit' : 'other');
    const eventId = insertEvent(db, {
      at: now, accountId, profile, channel, endpoint: endpoint || endpointForChannel(channel),
      transport: transport || transportForChannel(channel), code,
      httpStatus: cls.status ?? cls.statusCode ?? null, kind, subtype: cls.subtype || '',
      verifyScene: cls.verifyScene || '', decision: cls.decision || null, logId: cls.logId || '',
      latencyMs, responseBytes, outcome, message,
    });
    pruneEvents(db, now, policy);
    if (!policy.enabled || noBlock || outcome === 'other') return { eventId, block: null, scope: null, escalated: false, policy };
    const verification = kind === 'verification';
    let scope = verification ? 'account' : (policy.codeScopes[String(code)] || policy.codeScopes.default || 'account');
    if (scope === 'off') return { eventId, block: null, scope: 'off', escalated: false, policy };

    if (!verification && scope === 'channel' && channel) {
      const block = riskMarkBlockInDb(db, policy, {
        profile, info: cls, now, accountId: '', channel, scope: 'channel', env, cooldownSec, cooldownMs,
      });
      if (policy.autoClearAccountsOnShared) clearRecentAccountBlocksForCode(db, code, now, policy.correlationWindowMs);
      return { eventId, block, scope: 'channel', escalated: false, policy };
    }

    if (!verification && scope !== 'channel' && channel && Number(policy.sharedFailureThreshold) > 1 && code != null) {
      const since = now - Math.max(1000, Number(policy.correlationWindowMs) || 15000);
      const row = db.prepare(`
        SELECT COUNT(DISTINCT account_id) AS n FROM risk_events
        WHERE at >= ? AND at <= ? AND code = ? AND profile = ? AND channel = ?
          AND account_id != '' AND kind = 'rate_limit'
      `).get(since, now, Number(code), profile || '', channel || '');
      const distinct = Number(row?.n) || 0;
      if (distinct >= Number(policy.sharedFailureThreshold)) {
        const block = riskMarkBlockInDb(db, policy, {
          profile, info: cls, now, accountId: '', channel, scope: 'channel', env, cooldownSec, cooldownMs,
        });
        if (policy.autoClearAccountsOnShared) clearRecentAccountBlocksForCode(db, code, now, policy.correlationWindowMs);
        return { eventId, block, scope: 'channel', escalated: true, distinctAccounts: distinct, policy };
      }
    }

    const finalScope = verification ? 'account' : (scope === 'profile' ? 'profile' : 'account');
    const block = riskMarkBlockInDb(db, policy, {
      profile, info: cls, now, accountId, channel: finalScope === 'profile' ? channel : '', scope: finalScope, env, cooldownSec, cooldownMs,
      verified: verification,
    });
    return { eventId, block, scope: block.scope, escalated: false, policy };
  }));
}

// 事务内版本：复用同一连接，避免嵌套打开 SQLite。
function riskMarkBlockInDb(db, policy, { profile, info, now, accountId, channel, scope, env, cooldownSec, cooldownMs }) {
  const isVerification = info.kind === 'verification' || info.verification === true;
  let scopeName = scope;
  if (scopeName === 'channel' && !channel) scopeName = accountId ? 'account' : 'profile';
  const blockKey = scopeName === 'channel'
    ? channelBlockKey(channel)
    : (accountId ? (scopeName === 'profile' && profile ? `${accountId}:${profile}` : `${accountId}:*`) : profile);
  const prev = rowToBlock(db.prepare('SELECT * FROM risk_blocks WHERE key = ?').get(blockKey));
  if (isVerification) {
    const block = {
      ...baseBlockFields({ ...info, kind: 'verification' }),
      key: blockKey, scope: scopeName, accountId, profile, channel: '',
      requiresManualVerification: true, strikes: prev?.strikes || 1,
      cooldownMs: 0, blockedUntil: 0, markedAt: prev?.markedAt || now, updatedAt: now,
    };
    writeBlock(db, block);
    return block;
  }
  if (prev?.requiresManualVerification === true) return prev;
  const strikes = prev?.kind === 'rate_limit' ? Math.min((Number(prev.strikes) || 1) + 1, 20) : 1;
  const cd = computePolicyCooldownMs(policy, scopeName, strikes, info, { cooldownMs, cooldownSec, env });
  const block = {
    ...baseBlockFields(info),
    key: blockKey, scope: scopeName, accountId, profile, channel: channel || '',
    requiresManualVerification: false, strikes, cooldownMs: cd, blockedUntil: now + cd,
    markedAt: now, updatedAt: now,
  };
  writeBlock(db, block);
  return block;
}

export function riskRecordSuccess(file, {
  now = Date.now(), accountId = '', profile = '', channel = '', latencyMs = null, responseBytes = null,
  endpoint = '', transport = '', message = '',
} = {}) {
  return withDb(file, (db) => tx(db, () => {
    const policy = readPolicyInDb(db);
    const eventId = insertEvent(db, {
      at: now, accountId, profile, channel, endpoint: endpoint || endpointForChannel(channel),
      transport: transport || transportForChannel(channel), latencyMs, responseBytes,
      outcome: 'success', message,
    });
    pruneEvents(db, now, policy);
    return { eventId, policy };
  }));
}

export function riskDeleteKeys(file, keys = []) {
  const list = Array.from(new Set((keys || []).map((k) => String(k || '').trim()).filter(Boolean)));
  if (!list.length) return 0;
  return withDb(file, (db) => tx(db, () => {
    let changed = 0;
    const stmt = db.prepare('DELETE FROM risk_blocks WHERE key = ?');
    for (const key of list) changed += Number(stmt.run(key).changes) || 0;
    return changed;
  }));
}

export function riskReplaceBlocks(file, blocks = {}, now = Date.now()) {
  return withDb(file, (db) => tx(db, () => {
    db.exec('DELETE FROM risk_blocks');
    for (const [key, rec] of Object.entries(blocks || {})) {
      if (!rec || typeof rec !== 'object') continue;
      const scope = rec.scope || (key.startsWith('channel:') ? 'channel' : (key.endsWith(':*') ? 'account' : 'profile'));
      writeBlock(db, {
        ...rec, key, scope,
        accountId: rec.accountId || (scope === 'account' && key.endsWith(':*') ? key.slice(0, -2) : ''),
        profile: rec.profile || '', channel: rec.channel || (scope === 'channel' ? key.replace(/^channel:/, '') : ''),
        markedAt: rec.markedAt || now, updatedAt: now,
      });
    }
    return Object.keys(blocks || {}).length;
  }));
}

export function riskImportLegacyJson(legacyFile, dbFile) {
  const rawPath = String(legacyFile || '').trim();
  if (!rawPath || !fs.existsSync(rawPath)) return { imported: 0, skipped: 0, reason: 'missing' };
  return withDb(dbFile, (db) => tx(db, () => {
    const meta = db.prepare('SELECT value FROM risk_meta WHERE key = ?').get('legacy_imported');
    if (meta) return { imported: 0, skipped: 0, reason: 'already' };
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(rawPath, 'utf8')); } catch { return { imported: 0, skipped: 0, reason: 'invalid' }; }
    let imported = 0;
    let skipped = 0;
    const now = Date.now();
    for (const [key, rec] of Object.entries(parsed?.profiles || {})) {
      // 仅迁移人工验证挂起；旧的 rate_limit 整号冷却属于瞬态且有误伤，不再继承。
      if (rec?.requiresManualVerification !== true) { skipped += 1; continue; }
      const scope = rec.scope || (key.endsWith(':*') ? 'account' : 'profile');
      writeBlock(db, {
        ...rec, key, scope,
        accountId: rec.accountId || (scope === 'account' && key.endsWith(':*') ? key.slice(0, -2) : ''),
        profile: rec.profile || '', channel: '',
        markedAt: rec.markedAt || now, updatedAt: now,
      });
      imported += 1;
    }
    db.prepare('INSERT OR REPLACE INTO risk_meta (key, value) VALUES (?, ?)').run('legacy_imported', String(now));
    return { imported, skipped, reason: 'ok' };
  }));
}

export function riskListEvents(file, { limit = 100, accountId = '', channel = '', outcome = '' } = {}) {
  return withDb(file, (db) => {
    const where = [];
    const args = [];
    if (accountId) { where.push('account_id = ?'); args.push(accountId); }
    if (channel) { where.push('channel = ?'); args.push(channel); }
    if (outcome) { where.push('outcome = ?'); args.push(outcome); }
    const sql = `SELECT * FROM risk_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY at DESC, id DESC LIMIT ?`;
    args.push(Math.max(1, Math.min(1000, Number(limit) || 100)));
    return db.prepare(sql).all(...args).map((r) => ({
      id: r.id, at: new Date(r.at).toISOString(), atMs: r.at,
      accountId: r.account_id || '', profile: r.profile || '', channel: r.channel || '',
      endpoint: r.endpoint || '', transport: r.transport || '',
      code: r.code == null ? null : Number(r.code), httpStatus: r.http_status,
      kind: r.kind || '', subtype: r.subtype || '', verifyScene: r.verify_scene || '',
      decisionFrom: r.decision_from || '', decisionType: r.decision_type || '', logId: r.log_id || '',
      latencyMs: r.latency_ms, responseBytes: r.response_bytes, outcome: r.outcome || '',
      message: r.message || '',
    }));
  });
}

export function riskChannelStats(file, { now = Date.now(), windowMs = 24 * 3600 * 1000 } = {}) {
  return withDb(file, (db) => {
    const since = now - Math.max(60000, Number(windowMs) || 24 * 3600 * 1000);
    const rows = db.prepare(`
      SELECT channel, COUNT(*) AS total,
        SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) AS successes,
        SUM(CASE WHEN outcome = 'rate_limit' THEN 1 ELSE 0 END) AS rate_limited,
        SUM(CASE WHEN outcome = 'verification' THEN 1 ELSE 0 END) AS verifications,
        SUM(CASE WHEN outcome NOT IN ('success') THEN 1 ELSE 0 END) AS failures,
        AVG(latency_ms) AS avg_latency_ms,
        AVG(response_bytes) AS avg_response_bytes,
        MAX(at) AS last_event_at
      FROM risk_events WHERE at >= ? GROUP BY channel ORDER BY last_event_at DESC
    `).all(since);
    const blocks = db.prepare("SELECT * FROM risk_blocks WHERE scope = 'channel'").all().map(rowToBlock);
    const blockByChannel = Object.fromEntries(blocks.map((b) => [b.channel, b]));
    return rows.map((r) => {
      const channel = r.channel || 'unknown';
      const last = db.prepare('SELECT * FROM risk_events WHERE channel = ? ORDER BY at DESC, id DESC LIMIT 1').get(channel);
      const block = blockByChannel[channel] || null;
      const active = Boolean(block && (block.requiresManualVerification || Number(block.blockedUntil) > now));
      return {
        channel,
        endpoint: endpointForChannel(channel),
        transport: transportForChannel(channel),
        total: Number(r.total) || 0,
        successes: Number(r.successes) || 0,
        failures: Number(r.failures) || 0,
        rateLimited: Number(r.rate_limited) || 0,
        verifications: Number(r.verifications) || 0,
        avgLatencyMs: r.avg_latency_ms == null ? null : Math.round(Number(r.avg_latency_ms)),
        avgResponseBytes: r.avg_response_bytes == null ? null : Math.round(Number(r.avg_response_bytes)),
        lastEventAt: r.last_event_at ? new Date(r.last_event_at).toISOString() : null,
        lastOutcome: last?.outcome || '',
        lastCode: last?.code == null ? null : Number(last.code),
        lastKind: last?.kind || '',
        lastSubtype: last?.subtype || '',
        lastVerifyScene: last?.verify_scene || '',
        lastLatencyMs: last?.latency_ms == null ? null : Number(last.latency_ms),
        lastResponseBytes: last?.response_bytes == null ? null : Number(last.response_bytes),
        lastAccountId: last?.account_id || '',
        block: block ? {
          ...block,
          active,
          remainingMs: block.requiresManualVerification ? null : Math.max(0, block.blockedUntil - now),
        } : null,
        activeBlock: active ? block : null,
      };
    });
  });
}

export function getRiskOverview(file, { now = Date.now(), limit = 100 } = {}) {
  const policy = getRiskPolicy(file);
  const blocks = riskListBlocks(file);
  const channels = riskChannelStats(file, { now });
  const events = riskListEvents(file, { limit });
  return { policy, blocks, channels, events };
}
