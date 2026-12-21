// 豆包云派单容灾层：桌面协议 → Android / iOS 脱机协议通道自动降级。
// 设计约束：
//   1. 不会拿桌面/Web Cookie 去套 Android/iOS 原生 query/header —— 2026-12-19 实测跨端改参会掉登录态并触发 710022002。
//   2. 移动通道默认走「脱机会话包」直发原生 /chat/completion（src/cloud/mobile-offline.mjs），不驱动 UI、不做 OCR。
//   3. 710022004 默认按通道冷却（SQLite 动态策略可改），不污名化整个账号池；
//      710022002 等账号级限流由动态策略决定，短时间多账号同码失败会自动升级为通道熔断；
//      仅上游显式返回其他验证挑战时才标记为 verification；冷却中的账号/通道不再被请求。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { dispatch } from './dispatch.mjs';
import { createSigner } from './signer.mjs';
import { normalizeClientProfile } from './protocol.mjs';
import { missingMobileWireHeaders } from './mobile-protocol.mjs';
import { normalizeCookieInput } from './cookies.mjs';
import { dispatchMobileOffline, defaultMobileOfflineFile, loadMobileOfflineBundle, mobileBundleLifecycle } from './mobile-offline.mjs';
import { redactSensitiveText, safeErrorSnippet } from './redact.mjs';
import { channelForRequest, endpointForChannel, transportForChannel } from './channels.mjs';
import {
  riskListBlocks, riskGetBlock, riskMarkBlock, riskRecordFailure as riskRecordFailureDb, riskRecordSuccess,
  riskDeleteKeys, riskReplaceBlocks, getRiskPolicy as riskGetPolicyDb, saveRiskPolicy as riskSavePolicyDb, getRiskOverview as riskOverviewDb,
  riskListEvents, riskChannelStats,
} from './risk-ledger.mjs';

export const CLOUD_RECEIPT_SCHEMA_VERSION = 2;
export const RATE_LIMIT_CODES = Object.freeze([710022002, 710022004, 710012004, 429]);

// 客户端断开导致的中止：不计入限流台账、不切换账号/通道，直接结束整次请求。
export function clientAbortError(cause) {
  const err = new Error('client disconnected');
  err.name = 'AbortError';
  err.code = 'CLIENT_ABORTED';
  err.retryable = false;
  if (cause !== undefined) err.cause = cause;
  return err;
}
export const DEFAULT_FALLBACK_PROFILES = Object.freeze(['desktop', 'mac', 'ios', 'android']);
export const DEFAULT_RATE_LIMIT_BASE_MS = 60 * 1000;
export const MAX_RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;
export const GATEWAY_RATE_LIMIT_MIN_MS = 120 * 1000;
export const ACCOUNT_SCOPE_KEY_SUFFIX = '*';

export class CloudFailoverError extends Error {
  constructor(attempts, { rateLimited = false, code = null, kind = 'other', cause = null, subtype = '', verifyScene = '', logId = '' } = {}) {
    const safeAttempts = normalizeCloudAttempts(attempts);
    const parts = safeAttempts.map((a) => {
      if (a.status === 'ok') return `${a.profile}: ok`;
      if (a.status === 'skipped') return `${a.profile}: skipped(${a.reason || 'unavailable'})`;
      return `${a.profile}: failed(${a.code || a.kind || 'error'}${a.error ? ': ' + a.error.slice(0, 120) : ''})`;
    });
    const verification = kind === 'verification';
    const hint = verification
      ? ' 上游返回了显式验证挑战，已暂停该账号并停止自动重试；请确认上游状态后在管理后台手动恢复账号。'
      : (rateLimited ? ' 上游限流冷却中，请稍后重试或绑定 iOS 离线通道（~/.config/doubao-cloud-dispatch/mobile-ios.json 或 DCD_IOS_OFFLINE_PROFILE）。' : '');
    super(`云派单所有可用通道均失败：${parts.join('；') || '无 profile'}。${hint}`);
    this.name = 'CloudFailoverError';
    this.attempts = safeAttempts;
    this.rateLimited = rateLimited;
    this.verification = verification;
    this.code = code;
    this.kind = kind;
    this.subtype = subtype || '';
    this.verifyScene = verifyScene || '';
    this.logId = logId || '';
    this.retryable = !verification;
    this.riskRecorded = true;
    if (verification) this.statusCode = 403;
    else if (rateLimited) this.statusCode = 429;
    this.cause = cause || undefined;
  }
}

export class MobileBridgeError extends Error {
  constructor(message, { code = 'MOBILE_BRIDGE_ERROR', details = null } = {}) {
    super(message);
    this.name = 'MobileBridgeError';
    this.code = code;
    this.details = details;
  }
}

export function defaultRateLimitFile(env = process.env) {
  return env.DCD_RATE_LIMIT_FILE || path.join(os.homedir(), '.config', 'doubao-cloud-dispatch', 'risk-ledger.sqlite3');
}

export function normalizeCloudAttempt(attempt = {}) {
  const out = { profile: attempt.profile || '', status: attempt.status || 'failed' };
  if (Number.isFinite(Number(attempt.durationMs))) out.durationMs = Math.max(0, Math.round(Number(attempt.durationMs)));
  if (attempt.reason) out.reason = String(attempt.reason);
  if (attempt.rateLimited !== undefined) out.rateLimited = Boolean(attempt.rateLimited);
  if (attempt.kind) out.kind = String(attempt.kind);
  if (attempt.code !== undefined && attempt.code !== null) out.code = attempt.code;
  if (attempt.blockedUntil !== undefined && attempt.blockedUntil !== null) out.blockedUntil = attempt.blockedUntil;
  if (attempt.verification !== undefined) out.verification = Boolean(attempt.verification);
  if (attempt.subtype) out.subtype = String(attempt.subtype);
  if (attempt.scope) out.scope = String(attempt.scope);
  if (attempt.channel) out.channel = String(attempt.channel);
  if (attempt.file) out.file = String(attempt.file);
  if (attempt.error) out.error = safeErrorSnippet(attempt.error, 500);
  return out;
}

export function normalizeCloudAttempts(attempts) {
  return Array.isArray(attempts) ? attempts.map(normalizeCloudAttempt) : [];
}

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, Math.max(1, Math.round(ms)));
}

/**
 * 冷却台账跨进程互斥：加载/修改/临时文件+rename 必须串行，
 * 否则并发的 desktop / ios 限流会把对方刚写的 profile 覆盖掉。
 */
export function withRateLimitLock(file, fn, { timeoutMs = 5000, staleMs = 15000 } = {}) {
  const lockFile = `${file}.lock`;
  const started = Date.now();
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let fd = null;
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  for (;;) {
    try {
      fd = fs.openSync(lockFile, 'wx', 0o600);
      try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token })); } catch { /* ignore */ }
      break;
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
      try {
        const st = fs.statSync(lockFile);
        let stale = Date.now() - st.mtimeMs > staleMs;
        if (!stale) {
          try {
            const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
            if (raw?.pid && raw.pid !== process.pid) {
              try { process.kill(Number(raw.pid), 0); } catch (pe) {
                if (pe?.code === 'ESRCH') stale = true;
              }
            }
          } catch { /* 锁文件尚未写完或损坏，按 mtime 判断 */ }
        }
        if (stale) { try { fs.unlinkSync(lockFile); } catch { /* ignore */ } continue; }
      } catch { /* 锁刚被释放，重试 */ }
      if (Date.now() - started > timeoutMs) throw new Error(`rate-limit ledger lock timeout: ${lockFile}`);
      sleepSync(8 + Math.floor(Math.random() * 17));
    }
  }
  try {
    return fn();
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    try {
      const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (raw?.token === token) fs.unlinkSync(lockFile);
    } catch { /* 锁已被陈旧回收，不误删新持有者的锁 */ }
  }
}

export function loadRateLimitState(file = defaultRateLimitFile()) {
  return { version: 1, profiles: riskListBlocks(file) };
}

export function saveRateLimitState(state, file = defaultRateLimitFile()) {
  riskReplaceBlocks(file, state?.profiles || {});
  return file;
}

function isRecordActive(rec, now) {
  if (!rec) return false;
  if (rec.requiresManualVerification === true) return true;
  return (Number(rec.blockedUntil) || 0) > now;
}

function blockedView(rec, now) {
  const manual = rec.requiresManualVerification === true;
  const until = Number(rec.blockedUntil) || 0;
  return {
    ...rec,
    blockedUntil: manual ? null : until,
    remainingMs: manual ? null : Math.max(0, until - now),
    requiresManualVerification: manual,
  };
}

export function isProfileBlocked(profile, { file, now = Date.now(), accountId = '', channel = '' } = {}) {
  const blocks = riskListBlocks(file);
  const keys = [];
  if (accountId) keys.push(`${accountId}:${ACCOUNT_SCOPE_KEY_SUFFIX}`, `${accountId}:${profile}`);
  else keys.push(profile);
  if (channel) keys.push(`channel:${channel}`);
  for (const key of keys) {
    const rec = blocks[key];
    if (isRecordActive(rec, now)) return blockedView(rec, now);
  }
  return null;
}

/** 账号自身是否被挂起（验证或账号级限流）；通道级熔断不会污染账号。 */
export function getAccountBlock(accountId, { file, now = Date.now() } = {}) {
  if (!accountId) return null;
  const blocks = riskListBlocks(file);
  const exact = blocks[`${accountId}:${ACCOUNT_SCOPE_KEY_SUFFIX}`];
  if (isRecordActive(exact, now)) return blockedView(exact, now);
  const prefix = `${accountId}:`;
  for (const [key, rec] of Object.entries(blocks)) {
    if (key.startsWith(prefix) && !key.startsWith('channel:') && isRecordActive(rec, now)) return blockedView(rec, now);
  }
  return null;
}

export function getChannelBlock(channel, { file, now = Date.now() } = {}) {
  if (!channel) return null;
  const rec = riskGetBlock(file, `channel:${channel}`);
  return isRecordActive(rec, now) ? blockedView(rec, now) : null;
}

export function markProfileRateLimited(profile, info, {
  file, now = Date.now(), cooldownMs, accountId = '', env = process.env, cooldownSec = 0,
  scope = '', channel = '', key = '',
} = {}) {
  return withRateLimitLock(file, () => riskMarkBlock(file, {
    profile, info, now, cooldownMs, accountId, env, cooldownSec, scope, channel, key,
  }));
}

/** 按动态策略记录失败事件与冷却；返回实际作用域（account / channel / profile）。 */
export function recordRiskFailure(options = {}) {
  const file = options.file || defaultRateLimitFile(options.env || process.env);
  return withRateLimitLock(file, () => riskRecordFailureDb(file, { ...options, file }));
}

export function recordRiskSuccess(options = {}) {
  const file = options.file || defaultRateLimitFile(options.env || process.env);
  return riskRecordSuccess(file, options);
}

export function clearProfileBlock(profile, { file, accountId = '', includeVerification = false, channel = '' } = {}) {
  return withRateLimitLock(file, () => {
    const blocks = riskListBlocks(file);
    const keys = accountId ? [`${accountId}:${ACCOUNT_SCOPE_KEY_SUFFIX}`, `${accountId}:${profile}`] : [profile];
    if (channel) keys.push(`channel:${channel}`);
    const targets = [];
    for (const key of keys) {
      const rec = blocks[key];
      if (!rec) continue;
      // 自动清理（请求成功）绝不能解除人工验证挂起；只有后台显式清除才可以。
      if (!includeVerification && rec.requiresManualVerification === true) continue;
      targets.push(key);
    }
    return riskDeleteKeys(file, targets) > 0;
  });
}

/** 清除任意一条冷却记录。 */
export function clearCooldownEntry(key, { file = defaultRateLimitFile() } = {}) {
  const target = String(key || '').trim();
  if (!target) throw new Error('cooldown key is required');
  return withRateLimitLock(file, () => riskDeleteKeys(file, [target]) > 0);
}

/** 管理台批量清除：按 key / scope / 全部；只删本地台账。 */
export function clearRiskBlocks({ file = defaultRateLimitFile(), all = false, key = '', scope = '' } = {}) {
  return withRateLimitLock(file, () => {
    const blocks = riskListBlocks(file);
    const targets = Object.entries(blocks)
      .filter(([k, rec]) => {
        if (all) return true;
        if (key) return k === key;
        if (scope) return (rec.scope || '') === scope || (scope === 'channel' && k.startsWith('channel:')) || (scope === 'account' && k.endsWith(':*'));
        return false;
      })
      .map(([k]) => k);
    return riskDeleteKeys(file, targets);
  });
}

export function getRiskPolicy(file = defaultRateLimitFile()) { return riskGetPolicyDb(file); }
export function saveRiskPolicy(patch = {}, { file = defaultRateLimitFile() } = {}) { return riskSavePolicyDb(file, patch); }
export function getRiskOverview({ file = defaultRateLimitFile(), now = Date.now(), limit = 100 } = {}) {
  const raw = riskOverviewDb(file, { now, limit });
  return {
    ...raw,
    events: riskListEvents(file, { limit }),
    channels: riskChannelStats(file, { now }),
    summary: {
      policyEnabled: raw.policy?.enabled !== false,
      activeChannelBlocks: Object.values(raw.blocks || {}).filter((r) => r.scope === 'channel' && isRecordActive(r, now)).length,
      activeAccountBlocks: Object.values(raw.blocks || {}).filter((r) => r.scope === 'account' && isRecordActive(r, now)).length,
      manualVerifications: Object.values(raw.blocks || {}).filter((r) => r.requiresManualVerification === true).length,
    },
  };
}

function parseRetryAfterMs(err) {
  if (!err) return null;
  if (Number.isFinite(Number(err.retryAfterMs)) && Number(err.retryAfterMs) > 0) return Number(err.retryAfterMs);
  const raw = err.retryAfter;
  if (raw != null && String(raw).trim() !== '') {
    const s = String(raw).trim();
    if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
    const t = Date.parse(s);
    if (Number.isFinite(t)) return Math.max(1000, t - Date.now());
  }
  const reset = err.rateLimitReset;
  if (reset != null && /^\d+$/.test(String(reset))) {
    const n = Number(reset);
    const ms = n > 1e12 ? n : n * 1000;
    if (ms > Date.now()) return ms - Date.now();
  }
  const text = [err.message, typeof err.body === 'string' ? err.body : ''].join('\n');
  const m = text.match(/retry[-_ ]?after["'\s:=]+(\d+)/i);
  if (m) return Number(m[1]) * 1000;
  return null;
}

function parseQuotedJsonString(text, quoteIdx) {
  if (text[quoteIdx] !== '"') return null;
  let escaped = false;
  for (let i = quoteIdx + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') {
      try { return { value: JSON.parse(text.slice(quoteIdx, i + 1)), end: i + 1 }; } catch { return null; }
    }
  }
  return null;
}

function extractBalancedObject(text, startIdx) {
  if (text[startIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return null;
}

function parseDecisionValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  let s = String(value ?? '').trim();
  for (let i = 0; i < 4; i += 1) {
    if (!s) return null;
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === 'string') { s = parsed.trim(); continue; }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* 尝试逐层去转义 */ }
    if (s.includes('\\"')) {
      s = s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      continue;
    }
    break;
  }
  return null;
}

function looseDecisionFields(text) {
  const norm = String(text ?? '').replace(/\\+"/g, '"');
  const pick = (names) => {
    for (const name of names) {
      const m = norm.match(new RegExp(`"${name}"\\s*:\\s*"([^"]+)"`, 'i'));
      if (m) return m[1];
    }
    return '';
  };
  return {
    from: pick(['from', 'source']),
    type: pick(['type', 'decision_type']),
    subtype: pick(['subtype']),
    verify_scene: pick(['verify_scene', 'verifyScene']),
    log_id: pick(['log_id', 'logId']),
    code: pick(['code']),
  };
}

/**
 * 解析豆包 710022004 / 710012004 错误帧里的 shark_admin decision。
 * 真实帧里的 extra.decision 是「JSON 字符串里再套一层 JSON」，且可能在日志里被二次转义；
 * 这里同时兼容字符串、对象、旧版 decision_type/source 形态。
 */
export function parseSharkDecision(input) {
  const text = String(input ?? '');
  const candidates = [];
  const re = /"decision"\s*:\s*/g;
  let m;
  while ((m = re.exec(text))) {
    const idx = re.lastIndex;
    if (text[idx] === '"') {
      const q = parseQuotedJsonString(text, idx);
      if (q) {
        const parsed = parseDecisionValue(q.value);
        candidates.push(parsed || looseDecisionFields(q.value));
        re.lastIndex = q.end;
      }
    } else if (text[idx] === '{') {
      const raw = extractBalancedObject(text, idx);
      if (raw) {
        candidates.push(parseDecisionValue(raw) || looseDecisionFields(raw));
        re.lastIndex = idx + raw.length;
      }
    }
  }
  const fallback = looseDecisionFields(text);
  if (!candidates.length && (fallback.from || fallback.type || fallback.subtype || fallback.verify_scene)) candidates.push(fallback);
  for (const raw of candidates) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const field = (names) => {
      for (const n of names) if (d[n] != null && String(d[n]).trim() !== '') return String(d[n]).trim();
      return '';
    };
    const out = {
      from: field(['from', 'source']),
      type: field(['type', 'decision_type']),
      subtype: field(['subtype']),
      verifyScene: field(['verify_scene', 'verifyScene']),
      logId: field(['log_id', 'logId']),
      code: field(['code']),
    };
    if (out.from || out.type || out.subtype || out.verifyScene) return out;
  }
  if (fallback.from || fallback.type || fallback.subtype || fallback.verify_scene) {
    return {
      from: fallback.from, type: fallback.type, subtype: fallback.subtype,
      verifyScene: fallback.verify_scene, logId: fallback.log_id, code: fallback.code,
    };
  }
  return null;
}

export function classifyCloudFailure(err) {
  const text = [
    err?.message || String(err || ''),
    typeof err?.body === 'string' ? err.body : (err?.body ? JSON.stringify(err.body) : ''),
    err?.details ? JSON.stringify(err.details) : '',
  ].join('\n');
  const codes = new Set();
  for (const re of [/(?:error_code|errorCode|error code|code)["'\s:=(]+(\d{4,})/gi, /\b(7100\d{5})\b/g]) {
    let m;
    while ((m = re.exec(text))) { const n = Number(m[1]); if (Number.isFinite(n)) codes.add(n); }
  }
  if (Number.isFinite(Number(err?.code)) && Number(err.code) >= 1000) codes.add(Number(err.code));
  const status = Number(err?.status ?? err?.statusCode) || (text.match(/HTTP\s+(\d{3})/i) ? Number(RegExp.$1) : null);
  let code = null;
  for (const n of RATE_LIMIT_CODES) if (codes.has(n)) { code = n; break; }
  if (code == null && status === 429) code = 429;
  if (code == null && /710022002/.test(text)) code = 710022002;
  if (code == null && /710022004/.test(text)) code = 710022004;
  if (code == null && /710012004/.test(text)) code = 710012004;

  const decision = parseSharkDecision(text) || {};
  const decisionVerify = String(decision.type || '').toLowerCase() === 'verify';
  const sharkFrom = /shark_admin/i.test(String(decision.from || '')) || /shark_admin/i.test(text);
  const legacyVerify = /"decision_type"\s*:\s*"verify"|风险验证|安全验证|验证码|captcha|verify required/i.test(text.replace(/\\+"/g, '"'));
  // 710022004 的线上文案就是 rate limited；官方 Mac 客户端也会遇到并自行恢复，不能据此把账号永久挂起。
  const verification = code !== 710022004 && (decisionVerify || sharkFrom || legacyVerify);
  const gatewayBusy = code === 710022002 || /当前服务访问频繁|capacity_exceeded/i.test(text);
  const rateLimited = gatewayBusy || code === 710022004 || code === 710012004 || status === 429 ||
    /访问频繁|rate[ -]?limit|too many requests/i.test(text);
  const kind = verification ? 'verification' : (rateLimited ? 'rate_limit' : 'other');
  let retryAfterMs = parseRetryAfterMs(err);
  if (retryAfterMs == null) {
    const m = text.match(/(?:retry[-_ ]?after|retryAfterMs)["'\s:=]+(\d+)/i);
    if (m) retryAfterMs = Number(m[1]) > 1e11 ? Number(m[1]) : Number(m[1]) * (m[0].toLowerCase().includes('ms') ? 1 : 1000);
  }
  return {
    rateLimited: rateLimited || verification,
    verification,
    retryable: !verification,
    kind,
    code,
    status,
    subtype: decision.subtype || '',
    verifyScene: decision.verifyScene || '',
    logId: decision.logId || '',
    decision: (decision.from || decision.type || decision.subtype)
      ? { from: decision.from || '', type: decision.type || '', subtype: decision.subtype || '', verifyScene: decision.verifyScene || '', logId: decision.logId || '' }
      : null,
    retryAfterMs,
    message: redactSensitiveText(String(err?.message || err || '')),
  };
}

export function computeCooldownMs(info, env = process.env, overrideSec = 0, { strikes = 1 } = {}) {
  // 显式验证挑战没有自动冷却时长：由 markProfileRateLimited 写成手动挂起。
  if (info?.kind === 'verification' || info?.verification === true) return 0;
  if (info?.retryAfterMs && Number.isFinite(info.retryAfterMs) && info.retryAfterMs > 0) {
    return Math.min(Math.max(info.retryAfterMs, 5000), 24 * 3600 * 1000);
  }
  const configured = Number(overrideSec);
  const override = Number(env?.DCD_RATE_LIMIT_COOLDOWN_SEC);
  const base = (Number.isFinite(configured) && configured > 0) ? Math.round(configured * 1000)
    : (Number.isFinite(override) && override > 0) ? Math.round(override * 1000)
      : DEFAULT_RATE_LIMIT_BASE_MS;
  // 710022002 网关访问频繁 / 710022004 限流：首档至少 120s，之后随连续命中翻倍，封顶 15 分钟。
  const start = (info?.code === 710022002 || info?.code === 710022004)
    ? Math.max(base * 2, GATEWAY_RATE_LIMIT_MIN_MS)
    : base;
  const n = Math.max(1, Math.min(20, Math.trunc(Number(strikes)) || 1));
  return Math.min(Math.round(start * Math.pow(2, n - 1)), MAX_RATE_LIMIT_COOLDOWN_MS);
}

export function parseProfileList(value, env = process.env) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  const out = [];
  for (const x of raw) {
    const p = String(x || '').trim().toLowerCase();
    if (!p) continue;
    if (p === 'auto') throw new Error('fallback-profiles cannot contain "auto"');
    const n = normalizeClientProfile(p);
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

export function resolveProfileChain({ clientProfile, fallbackProfiles, env = process.env } = {}) {
  const explicit = normalizeClientProfile(clientProfile ?? env.DCD_CLIENT_PROFILE ?? 'auto');
  let chain;
  if (fallbackProfiles !== undefined && fallbackProfiles !== null) {
    const list = parseProfileList(fallbackProfiles, env);
    if (explicit === 'auto') {
      if (list.length) {
        chain = list;
      } else {
        const fromEnv = env.DCD_FALLBACK_PROFILES ? parseProfileList(env.DCD_FALLBACK_PROFILES, env) : [];
        chain = fromEnv.length ? fromEnv : [...DEFAULT_FALLBACK_PROFILES];
      }
    } else {
      chain = [explicit, ...list.filter((p) => p !== explicit)];
    }
  } else if (explicit === 'auto') {
    const fromEnv = env.DCD_FALLBACK_PROFILES ? parseProfileList(env.DCD_FALLBACK_PROFILES, env) : [];
    chain = fromEnv.length ? fromEnv : [...DEFAULT_FALLBACK_PROFILES];
  } else {
    chain = [explicit];
  }
  if (!chain.length) chain = ['desktop'];
  return { explicit, chain };
}

function checkCloudCookie(env = process.env) {
  const inline = env.DCD_COOKIE ? String(env.DCD_COOKIE).trim() : '';
  if (inline) {
    try {
      normalizeCookieInput(inline);
      return { ok: true, source: 'DCD_COOKIE' };
    } catch (e) {
      return { ok: false, source: 'DCD_COOKIE', error: e.message };
    }
  }
  const file = env.DCD_COOKIE_FILE || path.join(env.HOME || os.homedir(), '.config', 'doubao-cloud-dispatch', 'cookies.json');
  try {
    const text = fs.readFileSync(file, 'utf8');
    normalizeCookieInput(text);
    return { ok: true, source: 'file', file };
  } catch (e) {
    return {
      ok: false, source: 'file', file,
      error: e?.code === 'ENOENT' ? 'cookie_file_missing' : String(e?.message || e),
    };
  }
}

/**
 * 只读检查当前 cloud 容灾配置，不发起网络请求、不返回 cookie/header 内容。
 * 用于排查“为什么不走某条通道”“是不是还在冷却”。
 */
export function collectCloudStatus({ clientProfile, fallbackProfiles, env = process.env, rateLimitFile = defaultRateLimitFile(env), now = Date.now(), accountId = '' } = {}) {
  const { explicit, chain } = resolveProfileChain({ clientProfile, fallbackProfiles, env });
  const cookie = checkCloudCookie(env);
  const profiles = chain.map((profile) => {
    const channel = channelForRequest(profile);
    const blocked = isProfileBlocked(profile, { file: rateLimitFile, now, accountId, channel });
    const base = {
      profile,
      transport: profile === 'desktop' ? 'desktop-web'
        : profile === 'mac' ? 'desktop-mac-worklet'
          : profile === 'ios' ? 'ios-offline' : 'android-offline',
      blocked: Boolean(blocked),
      cooldown: blocked ? {
        code: blocked.code ?? null,
        kind: blocked.kind || null,
        blockedUntil: blocked.blockedUntil,
        remainingMs: blocked.remainingMs,
        requiresManualVerification: blocked.requiresManualVerification === true,
        subtype: blocked.subtype || '',
        verifyScene: blocked.verifyScene || '',
        logId: blocked.logId || '',
        strikes: blocked.strikes ?? null,
        reason: blocked.reason ? String(blocked.reason).slice(0, 300) : '',
      } : null,
    };
    if (profile === 'desktop' || profile === 'mac') {
      const issues = [];
      if (!cookie.ok) issues.push(cookie.error);
      const checks = { cookie };
      if (profile === 'mac') {
        const deviceIdConfigured = Boolean(String(env.DCD_CLIENT_DEVICE_ID || '').trim());
        const iidConfigured = Boolean(String(env.DCD_CLIENT_IID || '').trim());
        checks.macIdentity = { deviceIdConfigured, iidConfigured };
        if (!deviceIdConfigured) issues.push('mac_device_id_not_configured');
        if (!iidConfigured) issues.push('mac_iid_not_configured');
      }
      return { ...base, ready: cookie.ok, availableNow: cookie.ok && !blocked, issues, warnings: [], checks };
    }
    let bundle;
    try {
      bundle = loadMobileOfflineBundle(profile, { env, now, allowExpired: true });
    } catch (e) {
      return {
        ...base,
        ready: false,
        availableNow: false,
        issues: [e?.code || 'MOBILE_OFFLINE_PROFILE_INVALID'],
        warnings: [],
        checks: {
          bundle: {
            ok: false,
            file: e?.details?.file || defaultMobileOfflineFile(profile, env),
            code: e?.code || 'MOBILE_OFFLINE_PROFILE_INVALID',
            message: redactSensitiveText(String(e?.message || e)),
          },
        },
      };
    }
    const bundleFile = bundle.file || defaultMobileOfflineFile(profile, env);
    const lifecycle = mobileBundleLifecycle(bundle, { now });
    let mode = null;
    let permissionsOk = null;
    try {
      const st = fs.statSync(bundleFile);
      mode = (st.mode & 0o777).toString(8).padStart(3, '0');
      permissionsOk = (st.mode & 0o077) === 0;
    } catch { /* 文件可能刚好被移动，保持 unknown */ }
    const warnings = [];
    if (permissionsOk === false) warnings.push('bundle_permissions_not_0600');
    const maxAgeDays = Number(env.DCD_BUNDLE_MAX_AGE_DAYS);
    const staleDays = Number.isFinite(maxAgeDays) && maxAgeDays > 0 ? maxAgeDays : 7;
    if (lifecycle.ageDays !== null && lifecycle.ageDays > staleDays) warnings.push('bundle_snapshot_stale');
    const missingWireHeaders = missingMobileWireHeaders(profile, bundle.headers);
    if (missingWireHeaders.length) warnings.push('bundle_wire_headers_missing');
    const issues = lifecycle.expired ? ['MOBILE_OFFLINE_PROFILE_EXPIRED'] : [];
    return {
      ...base,
      ready: !lifecycle.expired,
      availableNow: !lifecycle.expired && !blocked,
      issues,
      warnings,
      checks: {
        bundle: {
          ok: true,
          file: bundleFile,
          profile: bundle.profile,
          mode,
          permissionsOk,
          hasTicketGuard: profile === 'ios' ? Boolean(bundle.ticketGuard) : undefined,
          capturedAt: bundle.capturedAt || null,
          expiresAt: bundle.expiresAt || null,
          ageSeconds: lifecycle.ageMs === null ? null : Math.round(lifecycle.ageMs / 1000),
          ageDays: lifecycle.ageDays,
          expired: lifecycle.expired,
          missingWireHeaders,
          warnings,
        },
      },
    };
  });
  return {
    schemaVersion: CLOUD_RECEIPT_SCHEMA_VERSION,
    platform: 'cloud-dispatch',
    runtime: 'cloud',
    generatedAt: new Date(now).toISOString(),
    requestedProfile: explicit,
    fallbackOrder: chain,
    recommendedProfile: profiles.find((p) => p.availableNow)?.profile || null,
    rateLimitFile,
    profiles,
  };
}

export function clearProfileCooldowns({ target = 'all', file = defaultRateLimitFile(), env = process.env } = {}) {
  const t = String(target || 'all').trim().toLowerCase();
  const allowed = ['desktop', 'mac', 'ios', 'android'];
  if (t !== 'all' && !allowed.includes(t)) {
    throw new Error(`invalid cooldown target: ${target} (expected all/desktop/mac/ios/android)`);
  }
  return withRateLimitLock(file, () => {
    const blocks = riskListBlocks(file);
    const keys = Object.keys(blocks);
    const cleared = keys.filter((p) => t === 'all' || p === t);
    if (cleared.length) riskDeleteKeys(file, cleared);
    return { cleared, file, target: t };
  });
}

export function resolveBridgeCommand(profile, env = process.env) {
  const key = `DCD_${String(profile).toUpperCase()}_BRIDGE_CMD`;
  let cmd = env[key] || env.DCD_MOBILE_BRIDGE_CMD || '';
  cmd = String(cmd).trim();
  if (!cmd) return null;
  if (cmd.startsWith('[')) {
    try {
      const arr = JSON.parse(cmd);
      if (Array.isArray(arr) && arr.length && arr.every((x) => typeof x === 'string')) {
        return { kind: 'args', cmd: arr[0], args: arr.slice(1), source: key };
      }
    } catch { /* 当作 shell 命令 */ }
  }
  return { kind: 'shell', cmd: '/bin/sh', args: ['-c', cmd], source: key };
}

function parseBridgeJson(stdout) {
  const trimmed = String(stdout || '').trim();
  if (!trimmed) return null;
  try {
    const x = JSON.parse(trimmed);
    if (x && typeof x === 'object') return x;
  } catch { /* 逐行回退 */ }
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const x = JSON.parse(lines[i]);
      if (x && typeof x === 'object') return x;
    } catch { /* ignore */ }
  }
  return null;
}

/**
 * 调设备桥执行原生 App 通道。
 * bridge 命令从 stdin 读到 JSON：
 *   {protocolVersion:1, profile, prompt, workspace, timeoutSec, conversationId}
 * 向 stdout 输出一行 JSON：
 *   {ok:true, text, conversationId?}  或  {ok:false, error, code?}
 */
export function callMobileBridge(profile, { text, workspace = '', timeoutSec = 0, conversationId = '', bridgeTimeoutMs } = {}, { env = process.env, spawnImpl = spawn } = {}) {
  const desc = resolveBridgeCommand(profile, env);
  if (!desc) {
    return Promise.reject(new MobileBridgeError(
      `${profile} 原生 App 通道未配置：缺少 DCD_${String(profile).toUpperCase()}_BRIDGE_CMD`, { code: 'MOBILE_BRIDGE_UNAVAILABLE' },
    ));
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const input = JSON.stringify({
      protocolVersion: 1, profile, prompt: String(text ?? ''), workspace: String(workspace ?? ''),
      timeoutSec: Number.isFinite(Number(timeoutSec)) ? Number(timeoutSec) : 0, conversationId: String(conversationId || ''),
      createdAt: new Date().toISOString(),
    });
    const maxOut = 1024 * 1024;
    let out = '';
    let errOut = '';
    let settled = false;
    let child;
    try {
      child = spawnImpl(desc.cmd, desc.args, { env, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    } catch (e) {
      reject(new MobileBridgeError(`启动 ${profile} 设备桥失败：${e.message}`, { code: 'MOBILE_BRIDGE_SPAWN_FAILED' }));
      return;
    }
    const explicitBridgeMs = Number.isFinite(Number(bridgeTimeoutMs)) && Number(bridgeTimeoutMs) > 0 ? Number(bridgeTimeoutMs) : 0;
    const effectiveTimeoutSec = Number(timeoutSec);
    const limitMs = explicitBridgeMs > 0
      ? explicitBridgeMs
      : (Number.isFinite(effectiveTimeoutSec) && effectiveTimeoutSec > 0 ? Math.max(30000, effectiveTimeoutSec * 1000 + 15000) : 0);
    const timer = limitMs > 0 ? setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 1000).unref?.();
      reject(new MobileBridgeError(`${profile} 设备桥超时（${limitMs}ms）`, { code: 'MOBILE_BRIDGE_TIMEOUT' }));
    }, limitMs) : null;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(val);
    };
    child.stdout?.on('data', (d) => { if (out.length < maxOut) out += String(d); });
    child.stderr?.on('data', (d) => { if (errOut.length < maxOut) errOut += String(d); });
    child.on('error', (e) => {
      finish(reject, new MobileBridgeError(`启动 ${profile} 设备桥失败：${e.message}`, { code: 'MOBILE_BRIDGE_SPAWN_FAILED' }));
    });
    child.on('close', (code, signal) => {
      const elapsed = Date.now() - started;
      if (code !== 0) {
        const data = parseBridgeJson(out);
        const msg = data?.error || data?.message || errOut.trim().slice(0, 400) || out.trim().slice(0, 400) ||
          `设备桥退出异常 code=${code}${signal ? ' signal=' + signal : ''}`;
        finish(reject, new MobileBridgeError(`${profile} 设备桥失败：${redactSensitiveText(msg)}`, { code: data?.code || 'MOBILE_BRIDGE_EXIT', details: { exitCode: code, signal, stdout: redactSensitiveText(out.slice(0, 1000)), stderr: redactSensitiveText(errOut.slice(0, 1000)) } }));
        return;
      }
      const data = parseBridgeJson(out);
      if (!data) {
        finish(reject, new MobileBridgeError(`${profile} 设备桥输出不是 JSON：${out.trim().slice(0, 300) || '（空）'}`, { code: 'MOBILE_BRIDGE_BAD_OUTPUT', details: { stdout: out.slice(0, 1000), stderr: errOut.slice(0, 1000) } }));
        return;
      }
      const ok = data.ok === true || data.status === 'completed' || data.status === 'ok';
      if (!ok || data.ok === false) {
        finish(reject, new MobileBridgeError(`${profile} 设备桥返回失败：${data.error || data.message || 'unknown error'}`, { code: data.code || 'MOBILE_BRIDGE_FAILED', details: data }));
        return;
      }
      const reply = data.reply && typeof data.reply === 'object' ? data.reply : data;
      const replyText = reply.text ?? reply.brief ?? reply.message ?? data.result?.text ?? '';
      finish(resolve, {
        ok: true,
        profile,
        profileKind: 'mobile-bridge',
        text: String(replyText).trim(),
        brief: reply.brief || '',
        conversationId: data.conversationId || reply.conversationId || '',
        sectionId: data.sectionId || reply.sectionId || '',
        lastMessageIndex: data.lastMessageIndex ?? reply.lastMessageIndex ?? null,
        events: data.events || {},
        durationMs: elapsed,
        bridge: desc.source,
      });
    });
    try {
      child.stdin?.end(input);
    } catch (e) {
      finish(reject, new MobileBridgeError(`写入 ${profile} 设备桥 stdin 失败：${e.message}`, { code: 'MOBILE_BRIDGE_STDIN_FAILED' }));
    }
  });
}

function summarizeErr(err) {
  if (!err) return '';
  return safeErrorSnippet(err, 500);
}

/**
 * 自动容灾派单：
 *   --client-profile auto（默认）按 DCD_FALLBACK_PROFILES/默认 desktop,ios,android 依次尝试；
 *   显式 desktop/android/ios 时只走该通道（也可额外传 fallbackProfiles 开启后备）。
 */
export async function dispatchWithFallback(options = {}) {
  const {
    dispatchImpl = dispatch,
    offlineImpl = dispatchMobileOffline,
    offlineFile,
    bridgeImpl = callMobileBridge,
    spawnImpl,
    env = process.env,
    clientProfile,
    fallbackProfiles,
    conversationProfile,
    accountId = '',
    rateLimitFile = defaultRateLimitFile(env),
    now = Date.now(),
    noCooldown = false,
    cooldownSec = 0,
    workspace = '',
    timeoutSec,
    bridgeTimeoutMs,
    signal,
    ...dispatchArgs
  } = options;
  const { text, conversationId, lastSectionId, lastMessageIndex, needCreateConversation, payloadOptions, onEvent } = dispatchArgs;
  if (!text || !String(text).trim()) throw new Error('dispatchWithFallback: text is required');
  const { explicit, chain } = resolveProfileChain({ clientProfile, fallbackProfiles, env });
  const attempts = [];
  let sawRateLimit = false;
  let lastRateInfo = null;
  let lastBlockedInfo = null;
  let lastError = null;

  for (const profile of chain) {
    if (signal?.aborted) throw clientAbortError(signal.reason);
    const channel = channelForRequest(profile, {
      useSamanthaChat: dispatchArgs.useSamanthaChat === true,
      accountIdentity: dispatchArgs.accountIdentity || null,
    });
    const blocked = isProfileBlocked(profile, { file: rateLimitFile, now, accountId, channel });
    if (blocked) {
      if (!lastBlockedInfo) {
        lastBlockedInfo = {
          rateLimited: true,
          kind: blocked.kind || 'rate_limit',
          code: blocked.code ?? null,
          subtype: blocked.subtype || '',
          verifyScene: blocked.verifyScene || '',
          logId: blocked.logId || '',
        };
      }
      attempts.push({
        profile, status: 'skipped', reason: blocked.requiresManualVerification ? 'manual_verification' : 'cooldown',
        code: blocked.code ?? null, kind: blocked.kind, blockedUntil: blocked.blockedUntil,
        verification: blocked.requiresManualVerification === true, subtype: blocked.subtype || '', durationMs: 0,
        scope: blocked.scope || '', channel,
      });
      continue;
    }
    const attemptStarted = Date.now();
    let attemptEmittedText = false;
    const attemptOnEvent = typeof onEvent === 'function'
      ? (ev) => {
          const textLen = typeof ev?.state?.text === 'string' ? ev.state.text.length : 0;
          if (textLen > 0) attemptEmittedText = true;
          try { onEvent(ev); } catch { /* ignore callback errors */ }
        }
      : undefined;
    if (profile === 'desktop' || profile === 'mac') {
      try {
        const res = await dispatchImpl({
          ...dispatchArgs,
          ...(attemptOnEvent ? { onEvent: attemptOnEvent } : {}),
          ...(signal ? { signal } : {}),
          clientProfile: profile,
        });
        clearProfileBlock(profile, { file: rateLimitFile, accountId, channel });
        try { recordRiskSuccess({ file: rateLimitFile, now, accountId, profile, channel, latencyMs: Date.now() - attemptStarted, responseBytes: Buffer.byteLength(String(res?.text || ''), 'utf8'), endpoint: endpointForChannel(channel), transport: transportForChannel(channel) }); } catch { /* 台账遥测失败不影响请求 */ }
        return { ...res, profile, profileKind: profile === 'mac' ? 'desktop-mac' : 'desktop-web', attempts: normalizeCloudAttempts([...attempts, { profile, status: 'ok', durationMs: Date.now() - attemptStarted }]) };
      } catch (err) {
        if (signal?.aborted || err?.code === 'CLIENT_ABORTED') throw clientAbortError(err);
        lastError = err;
        const cls = classifyCloudFailure(err);
        attempts.push({ profile, status: 'failed', durationMs: Date.now() - attemptStarted, rateLimited: cls.rateLimited, kind: cls.kind, code: cls.code, error: summarizeErr(err).slice(0, 500) });
        if (cls.rateLimited) {
          sawRateLimit = true;
          lastRateInfo = cls;
          try {
            recordRiskFailure({
              file: rateLimitFile, now, accountId, profile, channel, cls, env, cooldownSec,
              latencyMs: Date.now() - attemptStarted,
              responseBytes: Number.isFinite(Number(err?.responseBytes)) ? Number(err.responseBytes) : null,
              endpoint: err?.endpoint || endpointForChannel(channel),
              transport: err?.transport || transportForChannel(channel),
              message: err?.message || '',
              noBlock: noCooldown,
            });
          } catch { /* 台账写入失败不掩盖原始错误 */ }
          try { err.riskRecorded = true; } catch { /* ignore */ }
          if (attemptEmittedText) {
            // 已向客户端转发增量内容后不能再切换通道重发整段回复。
            try { err.attempts = normalizeCloudAttempts(attempts); } catch { /* ignore */ }
            throw err;
          }
          if (cls.verification) {
            // 账号级人机验证：不换 profile、不自动重试，立刻交给账号池换健康账号。
            throw new CloudFailoverError(attempts, {
              rateLimited: true, code: cls.code, kind: 'verification', cause: err,
              subtype: cls.subtype, verifyScene: cls.verifyScene, logId: cls.logId,
            });
          }
          continue;
        }
        // 认证失败/网络错误不是限流，不掩盖原错误
        if (explicit !== 'auto' && chain.length === 1) { try { err.attempts = normalizeCloudAttempts(attempts); } catch { /* ignore */ } throw err; }
        throw err;
      }
    }
    // android / ios -> 脱机协议通道（不依赖设备/UI/OCR）；仅在显式配置了外部设备桥兜底时才尝试桥
    let err = null;
    let bridgeAttempted = false;
    try {
      // 只有明确属于该移动端协议的会话状态才允许带入离线通道；桌面端 conversationId
      // 绝不能泄漏给 iOS/Android 协议。未带会话状态时由离线通道新建独立会话。
      const offlineConversationState = (conversationId && String(conversationProfile || '').trim().toLowerCase() === profile)
        ? {
            conversationId,
            ...(lastSectionId ? { lastSectionId } : {}),
            ...(lastMessageIndex !== undefined && lastMessageIndex !== null ? { lastMessageIndex } : {}),
            needCreateConversation: needCreateConversation === true,
          }
        : {};
      const res = await offlineImpl(profile, {
        text, workspace, timeoutSec,
        ...offlineConversationState,
        timeoutMs: timeoutSec > 0 ? timeoutSec * 1000 : 0,
        payloadOptions, file: offlineFile || dispatchArgs.accountIdentity?.offlineFile, env,
        persistState: false,
        ...(attemptOnEvent ? { onEvent: attemptOnEvent } : {}),
        ...(signal ? { signal } : {}),
      }, { env });
      clearProfileBlock(profile, { file: rateLimitFile, accountId, channel });
      try { recordRiskSuccess({ file: rateLimitFile, now, accountId, profile, channel, latencyMs: Date.now() - attemptStarted, responseBytes: Buffer.byteLength(String(res?.text || ''), 'utf8'), endpoint: endpointForChannel(channel), transport: transportForChannel(channel) }); } catch { /* ignore */ }
      return { ...res, ok: true, profile, attempts: normalizeCloudAttempts([...attempts, { profile, status: 'ok', durationMs: Date.now() - attemptStarted }]) };
    } catch (e) {
      err = e;
      if (signal?.aborted || err?.code === 'CLIENT_ABORTED') throw clientAbortError(err);
      if (err?.code === 'MOBILE_OFFLINE_PROFILE_MISSING' && resolveBridgeCommand(profile, env)) {
        bridgeAttempted = true;
        try {
          const res = await bridgeImpl(profile, {
            text, workspace, timeoutSec, conversationId, bridgeTimeoutMs,
          }, { env, spawnImpl });
          clearProfileBlock(profile, { file: rateLimitFile, accountId, channel });
          return { ...res, ok: true, profile, attempts: normalizeCloudAttempts([...attempts, { profile, status: 'ok', durationMs: Date.now() - attemptStarted }]) };
        } catch (bridgeErr) {
          err = bridgeErr;
        }
      }
    }
    {
      const cls = classifyCloudFailure(err);
      const missingOffline = !bridgeAttempted && (err?.code === 'MOBILE_OFFLINE_PROFILE_MISSING' || err?.code === 'MOBILE_BRIDGE_UNAVAILABLE');
      const expiredOffline = err?.code === 'MOBILE_OFFLINE_PROFILE_EXPIRED';
      attempts.push({
        profile,
        status: (missingOffline || expiredOffline) ? 'skipped' : 'failed',
        durationMs: Date.now() - attemptStarted,
        ...((missingOffline || expiredOffline) ? {
          reason: missingOffline
            ? (err?.code === 'MOBILE_OFFLINE_PROFILE_MISSING' ? 'offline_profile_missing' : 'bridge_unavailable')
            : 'offline_profile_expired',
          file: defaultMobileOfflineFile(profile, env),
        } : {}),
        rateLimited: cls.rateLimited, kind: cls.kind, code: cls.code || err?.code || undefined,
        error: summarizeErr(err).slice(0, 500),
      });
      if (cls.rateLimited) {
        sawRateLimit = true; lastRateInfo = cls;
        try {
          recordRiskFailure({
            file: rateLimitFile, now, accountId, profile, channel, cls, env, cooldownSec,
            latencyMs: Date.now() - attemptStarted,
            responseBytes: Number.isFinite(Number(err?.responseBytes)) ? Number(err.responseBytes) : null,
            endpoint: err?.endpoint || endpointForChannel(channel),
            transport: err?.transport || transportForChannel(channel),
            message: err?.message || '',
            noBlock: noCooldown,
          });
        } catch { /* ignore */ }
        try { err.riskRecorded = true; } catch { /* ignore */ }
        if (attemptEmittedText) {
          try { err.attempts = normalizeCloudAttempts(attempts); } catch { /* ignore */ }
          throw err;
        }
        if (cls.verification) {
          throw new CloudFailoverError(attempts, {
            rateLimited: true, code: cls.code, kind: 'verification', cause: err,
            subtype: cls.subtype, verifyScene: cls.verifyScene, logId: cls.logId,
          });
        }
        continue;
      }
      if (attemptEmittedText) {
        try { err.attempts = normalizeCloudAttempts(attempts); } catch { /* ignore */ }
        throw err;
      }
      if (explicit !== 'auto' && chain.length === 1) { try { err.attempts = normalizeCloudAttempts(attempts); } catch { /* ignore */ } throw err; }
      lastError = err;
      continue;
    }
  }
  const finalInfo = lastRateInfo || lastBlockedInfo;
  const ce = new CloudFailoverError(attempts, {
    rateLimited: sawRateLimit || Boolean(finalInfo?.rateLimited),
    code: finalInfo?.code ?? null,
    kind: finalInfo?.kind || 'other',
    subtype: finalInfo?.subtype || '',
    verifyScene: finalInfo?.verifyScene || '',
    logId: finalInfo?.logId || '',
    cause: lastError,
  });
  throw ce;
}

/**
 * 显式 opt-in 探测：逐个 profile 发一条小请求并返回各自结果/耗时。
 * 不会由 --cloud-status 自动触发；只有命令行显式传 --probe 才会调用。
 * 默认尊重冷却台账（冷却中的通道记为 skipped）；每个通道最多一次探测，不互相 fallback。
 */
export async function probeCloudProfiles({
  profiles = DEFAULT_FALLBACK_PROFILES,
  text = '只回复 OK',
  timeoutSec = 30,
  env = process.env,
  rateLimitFile = defaultRateLimitFile(env),
  now = Date.now(),
  dispatchArgs = {},
  dispatchImpl = dispatch,
  offlineImpl = dispatchMobileOffline,
  bridgeImpl = callMobileBridge,
  spawnImpl = spawn,
  signerFactory = null,
  noCooldown = false,
} = {}) {
  const list = Array.from(new Set((profiles || []).map((p) => normalizeClientProfile(p)).filter(Boolean)));
  const results = [];
  const { conversationId: _ignoredConversationId, ...safeDispatchArgs } = dispatchArgs || {};
  const timeoutMs = Math.max(1000, Number(timeoutSec || 30) * 1000);
  for (const profile of list) {
    const channel = channelForRequest(profile);
    const blocked = isProfileBlocked(profile, { file: rateLimitFile, now, channel });
    if (blocked) {
      results.push(normalizeCloudAttempt({
        profile, status: 'skipped', reason: blocked.requiresManualVerification ? 'manual_verification' : 'cooldown',
        code: blocked.code ?? null, kind: blocked.kind, blockedUntil: blocked.blockedUntil, rateLimited: true, durationMs: 0,
      }));
      continue;
    }
    const started = Date.now();
    if (profile === 'desktop' || profile === 'mac') {
      let signer = null;
      try {
        if (dispatchImpl === dispatch) {
          const makeSigner = signerFactory || ((p) => createSigner(p === 'mac' ? { platform: 'mac' } : {}));
          signer = await makeSigner(profile);
        }
        const res = await dispatchImpl({
          ...safeDispatchArgs,
          text,
          clientProfile: profile,
          ...(signer ? { signer } : {}),
          timeoutMs,
        });
        clearProfileBlock(profile, { file: rateLimitFile, channel });
        results.push(normalizeCloudAttempt({
          profile, status: 'ok', durationMs: Date.now() - started,
          kind: profile === 'mac' ? 'desktop-mac' : 'desktop-web',
          code: null,
        }));
        results[results.length - 1].conversationId = res.conversationId || null;
        results[results.length - 1].replyPreview = redactSensitiveText(String(res.text || '')).slice(0, 120);
      } catch (err) {
        const cls = classifyCloudFailure(err);
        if (cls.rateLimited) { try { recordRiskFailure({ file: rateLimitFile, now, profile, channel, cls, env, latencyMs: Date.now() - started, responseBytes: err?.responseBytes, message: err?.message || '', noBlock: noCooldown }); } catch { /* ignore */ } }
        results.push(normalizeCloudAttempt({
          profile, status: 'failed', durationMs: Date.now() - started,
          rateLimited: cls.rateLimited, kind: cls.kind, code: cls.code ?? err?.code ?? null,
          error: summarizeErr(err),
        }));
      } finally {
        try { signer?.close?.(); } catch { /* ignore */ }
      }
      continue;
    }
    if (profile === 'ios' || profile === 'android') {
      const offlineFile = env[`DCD_${profile.toUpperCase()}_OFFLINE_PROFILE`] || env.DCD_MOBILE_OFFLINE_PROFILE || undefined;
      let err = null;
      let bridgeAttempted = false;
      try {
        const res = await offlineImpl(profile, {
          text, workspace: safeDispatchArgs.workspace || '', timeoutSec,
          timeoutMs, file: offlineFile, env,
        }, { env });
        clearProfileBlock(profile, { file: rateLimitFile, channel });
        results.push(normalizeCloudAttempt({
          profile, status: 'ok', durationMs: Date.now() - started, kind: 'mobile-offline', code: null,
        }));
        results[results.length - 1].conversationId = res.conversationId || null;
        results[results.length - 1].replyPreview = redactSensitiveText(String(res.text || '')).slice(0, 120);
      } catch (e) {
        err = e;
        if (err?.code === 'MOBILE_OFFLINE_PROFILE_MISSING' && resolveBridgeCommand(profile, env)) {
          bridgeAttempted = true;
          try {
            const res = await bridgeImpl(profile, {
              text, workspace: safeDispatchArgs.workspace || '', timeoutSec,
              conversationId: undefined, bridgeTimeoutMs: dispatchArgs?.bridgeTimeoutMs,
            }, { env, spawnImpl });
            clearProfileBlock(profile, { file: rateLimitFile, channel });
            results.push(normalizeCloudAttempt({
              profile, status: 'ok', durationMs: Date.now() - started, kind: 'mobile-bridge', code: null,
            }));
            results[results.length - 1].replyPreview = redactSensitiveText(String(res.text || '')).slice(0, 120);
          } catch (bridgeErr) { err = bridgeErr; }
        }
      }
      if (results.length && results[results.length - 1].profile === profile && results[results.length - 1].status === 'ok') continue;
      const cls = classifyCloudFailure(err);
      if (cls.rateLimited) { try { recordRiskFailure({ file: rateLimitFile, now, profile, channel, cls, env, latencyMs: Date.now() - started, responseBytes: err?.responseBytes, message: err?.message || '', noBlock: noCooldown }); } catch { /* ignore */ } }
      const missing = !bridgeAttempted && (err?.code === 'MOBILE_OFFLINE_PROFILE_MISSING' || err?.code === 'MOBILE_BRIDGE_UNAVAILABLE');
      const expired = err?.code === 'MOBILE_OFFLINE_PROFILE_EXPIRED';
      const skippedReason = missing
        ? (err?.code === 'MOBILE_OFFLINE_PROFILE_MISSING' ? 'offline_profile_missing' : 'bridge_unavailable')
        : expired ? 'offline_profile_expired' : null;
      results.push(normalizeCloudAttempt({
        profile, status: skippedReason ? 'skipped' : 'failed', durationMs: Date.now() - started,
        ...(skippedReason ? { reason: skippedReason, file: defaultMobileOfflineFile(profile, env) } : {}),
        rateLimited: cls.rateLimited, kind: cls.kind, code: cls.code || err?.code || null,
        error: summarizeErr(err),
      }));
      continue;
    }
    results.push(normalizeCloudAttempt({ profile, status: 'skipped', reason: 'unknown_profile', durationMs: 0 }));
  }
  return results;
}
