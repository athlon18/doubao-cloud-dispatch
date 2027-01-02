// Android 豆包 16.2.0（com.larus.nova 16020040, armeabi-v7a）离线请求层：
//   - ee.info 会话 key 派生（HMAC-SHA256 校验 + AES-128-CBC 解包）与 ChaCha20 载荷加解密
//   - 30 对原生签名 header blob 组装（每次刷新 nonce / trace / ticket / content-length）
//   - 本地私有 ARM32 Unicorn 签名 sidecar 的 stdio 调用与七头校验
//
// 本文件不包含真实 Cookie、Token、ee.info、KDF key 或快照页；敏感材料只放在 0600 会话包
// （mobile-android.json 的 android 字段）与本地私有 sidecar 目录，不入库、不打印。
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const ANDROID_SIGN_BLOB_HEADERS = Object.freeze([
  'cookie', 'x-omni-request', 'x-tt-request-tag', 'x-ss-req-ticket', 'x-vc-bdturing-sdk-version',
  'x-tt-e-b', 'agent-version', 'bd-ticket-guard-display-os-version', 'bd-ticket-guard-version',
  'bd-ticket-guard-ree-public-key', 'x-tt-passport-mfa-token', 'x-tt-token-supplement',
  'passport-sdk-settings', 'token-tlb-tag', 'bd-ticket-guard-client-data', 'sdk-version',
  'session-tlb-tag', 'bd-ticket-guard-iteration-version', 'x-tt-token', 'bd-ticket-guard-key-sign',
  'passport-sdk-version', 'content-type', 'content-length', 'x-tt-e-t', 'x-tt-e-p',
  'x-tt-cmcdv2', 'x-ss-dp', 'x-tt-trace-id', 'user-agent', 'accept-encoding',
]);

export const ANDROID_DYNAMIC_SIGN_HEADERS = Object.freeze([
  'X-Perseus', 'X-Medusa', 'X-Gorgon', 'X-Helios', 'X-Ladon', 'X-Argus', 'X-Khronos',
]);

export const DEFAULT_ANDROID_SIGNER_TIMEOUT_MS = 30000;

export class AndroidOfflineError extends Error {
  constructor(message, { code = null, details = null } = {}) {
    super(message);
    this.name = 'AndroidOfflineError';
    this.code = code;
    this.details = details || undefined;
  }
}

function b64Strict(value, expectedLength, label) {
  const text = String(value ?? '').replace(/\s+/g, '');
  if (!text) throw new Error(`${label} is empty`);
  const raw = Buffer.from(text, 'base64');
  if (raw.toString('base64').replace(/=+$/, '') !== text.replace(/=+$/, '')) {
    throw new Error(`${label} is not valid base64`);
  }
  if (expectedLength && raw.length !== expectedLength) {
    throw new Error(`${label} must decode to ${expectedLength} bytes, got ${raw.length}`);
  }
  return raw;
}

/**
 * ee.info `key`（Base64 96B = 16B IV + 48B AES-CBC 密文 + 32B HMAC tag）-> 32B ChaCha20 session key。
 * hmacKey / aesKey 是 16B manager key（敏感，来自 0600 会话包或本地私有工具）。
 */
export function deriveAndroidSessionKey(entryKeyB64, hmacKey, aesKey) {
  const raw = b64Strict(entryKeyB64, 96, 'ee.info key');
  if (!hmacKey || hmacKey.length !== 16) throw new Error('hmacKey must be 16 bytes');
  if (!aesKey || aesKey.length !== 16) throw new Error('aesKey must be 16 bytes');
  const iv = raw.subarray(0, 16);
  const body = raw.subarray(16, 64);
  const tag = raw.subarray(64, 96);
  const mac = crypto.createHmac('sha256', hmacKey).update(Buffer.concat([iv, body])).digest();
  if (mac.length !== tag.length || !crypto.timingSafeEqual(mac, tag)) {
    throw new Error('ee.info key HMAC verification failed');
  }
  const decipher = crypto.createDecipheriv('aes-128-cbc', aesKey, iv);
  // 显式关闭 Node 的自动去 padding，自己校验 PKCS#7（与真机/参考实现一致）。
  decipher.setAutoPadding(false);
  const padded = Buffer.concat([decipher.update(body), decipher.final()]);
  if (padded.length === 0) throw new Error('empty AES plaintext');
  const pad = padded[padded.length - 1];
  if (pad < 1 || pad > 16 || !padded.subarray(-pad).every((b) => b === pad)) {
    throw new Error('invalid PKCS#7 padding');
  }
  const key = padded.subarray(0, padded.length - pad);
  if (key.length !== 32) throw new Error(`session key must be 32 bytes, got ${key.length}`);
  return Buffer.from(key);
}

/** OpenSSL chacha20：16B IV = LE32 counter || 12B nonce。 */
export function chacha20Xor(key, nonce, counter, data) {
  if (key.length !== 32) throw new Error('ChaCha20 key must be 32 bytes');
  if (nonce.length !== 12) throw new Error('ChaCha20 nonce must be 12 bytes');
  const iv = Buffer.alloc(16);
  iv.writeUInt32LE(counter >>> 0, 0);
  Buffer.from(nonce).copy(iv, 4);
  const cipher = crypto.createCipheriv('chacha20', Buffer.from(key), iv);
  return Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]);
}

/** 响应流按字节偏移连续 XOR：counter=floor(offset/64), skip=offset%64。 */
export function chacha20XorAtByteOffset(key, nonce, byteOffset, data) {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0) throw new Error('invalid byteOffset');
  const blockIndex = Math.floor(byteOffset / 64);
  const skip = byteOffset % 64;
  const ks = chacha20Xor(key, nonce, blockIndex, Buffer.alloc(skip + data.length));
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[skip + i];
  return out;
}

export function buildAndroidHeaderBlob(entries) {
  return entries.map(([k, v]) => `${k}\r\n${v}`).join('\r\n');
}

export function parseCrlfHeaderBlob(text) {
  const s = String(text ?? '');
  if (!s) return {};
  const parts = s.split('\r\n');
  const out = {};
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i]) out[parts[i]] = parts[i + 1];
  }
  return out;
}

export function generateAndroidTraceId() {
  const a = crypto.randomBytes(8).toString('hex');
  const b = crypto.randomBytes(8).toString('hex');
  return `00-${a}${b}-${a}-01`;
}

function headerKey(headers, name) {
  const target = String(name).toLowerCase();
  return Object.keys(headers || {}).find((k) => k.toLowerCase() === target) || null;
}

function headerValue(headers, name) {
  const k = headerKey(headers, name);
  return k ? String(headers[k]) : '';
}

function setHeader(headers, name, value) {
  const existing = headerKey(headers, name);
  if (existing && existing !== name) delete headers[existing];
  headers[name] = String(value);
}

function freshRticketUrl(url, nowMs) {
  const s = String(url);
  if (/[?&]_rticket=\d+/.test(s)) return s.replace(/([?&]_rticket=)\d+/, `$1${Math.trunc(nowMs)}`);
  return s + (s.includes('?') ? '&' : '?') + `_rticket=${Math.trunc(nowMs)}`;
}

export function selectAndroidEeEntry(bundle, { nowMs = Date.now() } = {}) {
  const android = bundle?.android;
  if (!android || typeof android !== 'object') {
    throw new AndroidOfflineError('android 脱机会话包缺少 android 签名材料（eeInfo/kdf/signer）', { code: 'MOBILE_OFFLINE_ANDROID_MATERIAL_MISSING' });
  }
  const entries = Array.isArray(android.eeInfo) ? android.eeInfo.filter((e) => e && typeof e === 'object') : [];
  if (!entries.length) {
    throw new AndroidOfflineError('android.eeInfo 为空：需要账号登录态握手生成或刷新 ee.info 条目', { code: 'MOBILE_OFFLINE_ANDROID_MATERIAL_MISSING' });
  }
  let hmacKey; let aesKey;
  try {
    hmacKey = b64Strict(android.kdf?.hmacKeyB64, 16, 'android.kdf.hmacKeyB64');
    aesKey = b64Strict(android.kdf?.aesKeyB64, 16, 'android.kdf.aesKeyB64');
  } catch (e) {
    throw new AndroidOfflineError(`android KDF 材料无效：${e.message}`, { code: 'MOBILE_OFFLINE_ANDROID_KDF_INVALID' });
  }
  const uid = String(bundle?.identity?.uid ?? '').trim();
  const headerTicket = headerValue(bundle?.headers || {}, 'x-tt-e-t');
  const nowSec = Math.floor(nowMs / 1000);
  const isExpired = (e) => {
    const expire = Number(e.expire);
    return Number.isFinite(expire) && expire > 0 && expire < nowSec - 30;
  };
  const usable = entries.filter((e) => e.key && e.ticket);
  let expiredCandidate = null;
  const pick = (pred) => {
    const hit = usable.find(pred);
    if (!hit) return null;
    if (isExpired(hit)) {
      if (!expiredCandidate) expiredCandidate = hit;
      return null;
    }
    return hit;
  };
  // 优先用短票 chat_complet 条目；短票过期后自动回落到仍未过期的长票 type2 条目，避免 3h 后直接失败。
  const entry = (uid && pick((e) => String(e.id || '') === `${uid}+chat_complet`))
    || (uid && pick((e) => String(e.id || '').startsWith(`${uid}+chat_comp`)))
    || (headerTicket && pick((e) => String(e.ticket || '') === headerTicket))
    || pick((e) => Number(e.type) === 1 && /chat_complet/i.test(String(e.id || '')))
    || pick((e) => Number(e.type) === 2);
  if (!entry) {
    if (entries.some((e) => e.key && e.ticket) && !usable.length) {
      throw new AndroidOfflineError('android.eeInfo 条目缺少 key/ticket', { code: 'MOBILE_OFFLINE_ANDROID_EE_ENTRY_MISSING' });
    }
    if (expiredCandidate) {
      const expire = Number(expiredCandidate.expire);
      throw new AndroidOfflineError(`android ee.info 条目已过期（expire=${expire}）`, { code: 'MOBILE_OFFLINE_ANDROID_EE_EXPIRED' });
    }
    throw new AndroidOfflineError('android.eeInfo 中找不到 chat_complet 条目或 key/ticket 不完整', { code: 'MOBILE_OFFLINE_ANDROID_EE_ENTRY_MISSING' });
  }
  let sessionKey;
  try {
    sessionKey = deriveAndroidSessionKey(String(entry.key), hmacKey, aesKey);
  } catch (e) {
    throw new AndroidOfflineError(`android ee.info key 派生失败：${e.message}`, { code: 'MOBILE_OFFLINE_ANDROID_KDF_INVALID' });
  }
  return { entry, sessionKey };
}

function signerConfig(android) {
  const s = android?.signer;
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    throw new AndroidOfflineError('android.signer 未配置：需要本地离线签名 sidecar 的 command/args', { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_MISSING' });
  }
  const command = String(s.command || process.env.DCD_ANDROID_SIGNER_COMMAND || '').trim();
  if (!command) {
    throw new AndroidOfflineError('android.signer.command 为空（可用 DCD_ANDROID_SIGNER_COMMAND 指定）', { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_MISSING' });
  }
  const args = Array.isArray(s.args) ? s.args.map((v) => String(v)) : [];
  const timeoutMs = Number.isFinite(Number(s.timeoutMs)) && Number(s.timeoutMs) > 0 ? Number(s.timeoutMs) : DEFAULT_ANDROID_SIGNER_TIMEOUT_MS;
  return { command, args, cwd: s.cwd ? String(s.cwd) : undefined, timeoutMs };
}

function normalizeSignedHeaders(payload) {
  let rawHeaders = null;
  if (typeof payload === 'string') {
    rawHeaders = parseCrlfHeaderBlob(payload);
  } else if (payload && typeof payload === 'object') {
    if (payload.headers && typeof payload.headers === 'object' && !Array.isArray(payload.headers)) rawHeaders = payload.headers;
    else if (typeof payload.headerBlob === 'string') rawHeaders = parseCrlfHeaderBlob(payload.headerBlob);
    else if (typeof payload.blob === 'string') rawHeaders = parseCrlfHeaderBlob(payload.blob);
  }
  if (!rawHeaders) throw new AndroidOfflineError('android signer 输出不是合法的 headers JSON 或 CRLF blob', { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_FAILED' });
  const byLower = {};
  for (const [k, v] of Object.entries(rawHeaders)) byLower[String(k).toLowerCase()] = String(v ?? '');
  const out = {};
  const missing = [];
  for (const name of ANDROID_DYNAMIC_SIGN_HEADERS) {
    const v = byLower[name.toLowerCase()];
    if (!v) missing.push(name);
    else out[name] = v;
  }
  if (missing.length) {
    throw new AndroidOfflineError(`android signer 输出缺少动态头：${missing.join(', ')}`, { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_FAILED', details: { missing } });
  }
  if (!/^\d{9,12}$/.test(out['X-Khronos'])) {
    throw new AndroidOfflineError('android signer 输出的 X-Khronos 不是 Unix 秒', { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_FAILED' });
  }
  return out;
}

export function runAndroidSigner({ android, url, headerBlob, nowMs = Date.now() }) {
  const cfg = signerConfig(android);
  const input = JSON.stringify({ url: String(url), headerBlob: String(headerBlob), nowMs: Number(nowMs) });
  const r = spawnSync(cfg.command, cfg.args, {
    input,
    cwd: cfg.cwd,
    timeout: cfg.timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (r.error) {
    const reason = r.error.code === 'ETIMEDOUT' ? 'timeout' : (r.error.code || 'spawn_error');
    throw new AndroidOfflineError(`android signer 启动/执行失败：${reason}`, { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_FAILED', details: { reason } });
  }
  if (r.status !== 0) {
    let detail = String(r.stderr || r.stdout || '').replace(/\s+/g, ' ').slice(0, 240);
    try {
      const parsed = JSON.parse(String(r.stdout || '').trim());
      if (parsed && parsed.error) detail = `${parsed.error}${parsed.reason ? ':' + parsed.reason : ''}`;
    } catch { /* keep plain detail */ }
    throw new AndroidOfflineError(`android signer 退出码 ${r.status}${detail ? `：${detail}` : ''}`, { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_FAILED', details: { status: r.status } });
  }
  let parsed;
  const stdout = String(r.stdout || '').trim();
  try { parsed = JSON.parse(stdout); } catch { parsed = stdout; }
  return normalizeSignedHeaders(parsed);
}

/**
 * 生成 Android 离线请求：重写 _rticket、加密 body、组装 30 对 header blob、调用 sidecar 生成七头，
 * 并同步更新真正发出的 HTTP headers。返回的 sessionKey 仅用于同一次请求的响应流解密。
 */
export function prepareAndroidOfflineRequest({ bundle, payloadJson, url, headers, nowMs = Date.now() }) {
  const android = bundle?.android;
  const { entry, sessionKey } = selectAndroidEeEntry(bundle, { nowMs });
  const plain = Buffer.from(String(payloadJson), 'utf8');
  const nonce = crypto.randomBytes(12);
  const nonceB64 = nonce.toString('base64');
  const wireBody = chacha20Xor(sessionKey, nonce, 0, plain);
  const freshUrl = freshRticketUrl(url, nowMs);
  const traceId = generateAndroidTraceId();
  const requestTicket = String(Math.trunc(nowMs) + 1);

  const sourceHeaders = { ...(headers || {}) };
  const lower = {};
  for (const [k, v] of Object.entries(sourceHeaders)) {
    if (v !== undefined && v !== null) lower[k.toLowerCase()] = String(v);
  }
  lower['x-omni-request'] = lower['x-omni-request'] || '1';
  lower['x-tt-request-tag'] = lower['x-tt-request-tag'] || 't=1;n=0;s=0;p=0';
  lower['x-vc-bdturing-sdk-version'] = lower['x-vc-bdturing-sdk-version'] || '4.1.1.cn';
  lower['x-tt-e-b'] = lower['x-tt-e-b'] || '1';
  lower['agent-version'] = lower['agent-version'] || 'old';
  lower['sdk-version'] = lower['sdk-version'] || '2';
  lower['x-tt-cmcdv2'] = lower['x-tt-cmcdv2'] || 'pi=3';
  lower['x-ss-dp'] = lower['x-ss-dp'] || '482431';
  lower['accept-encoding'] = lower['accept-encoding'] || 'gzip, deflate, br';
  lower['content-type'] = lower['content-type'] || 'application/json; encoding=utf-8';
  lower['user-agent'] = lower['user-agent'] || 'Doubao/16.2.0 (Linux; Android 12; 2107119DC)';
  lower['x-tt-e-t'] = String(entry.ticket);
  lower['x-tt-e-p'] = nonceB64;
  lower['x-ss-req-ticket'] = requestTicket;
  lower['x-tt-trace-id'] = traceId;
  lower['content-length'] = String(wireBody.length);

  const pairs = [];
  const missing = [];
  for (const name of ANDROID_SIGN_BLOB_HEADERS) {
    const value = lower[name];
    if (value === undefined || value === null || value === '') { missing.push(name); continue; }
    pairs.push([name, value]);
  }
  if (missing.length) {
    throw new AndroidOfflineError(`android 签名 header 快照缺少字段：${missing.join(', ')}`, { code: 'MOBILE_OFFLINE_ANDROID_HEADER_MISSING', details: { missing } });
  }
  const headerBlob = buildAndroidHeaderBlob(pairs);
  const signed = runAndroidSigner({ android, url: freshUrl, headerBlob, nowMs });

  const outHeaders = { ...sourceHeaders };
  for (const [name, value] of Object.entries(signed)) setHeader(outHeaders, name, value);
  setHeader(outHeaders, 'x-tt-e-t', String(entry.ticket));
  setHeader(outHeaders, 'x-tt-e-p', nonceB64);
  setHeader(outHeaders, 'x-ss-req-ticket', requestTicket);
  setHeader(outHeaders, 'x-tt-trace-id', traceId);
  setHeader(outHeaders, 'accept-encoding', lower['accept-encoding']);
  setHeader(outHeaders, 'content-type', lower['content-type']);
  setHeader(outHeaders, 'user-agent', lower['user-agent']);
  // fetch 自己按 Buffer 长度设置 Content-Length；不要保留抓包里的旧值。
  const clKey = headerKey(outHeaders, 'content-length');
  if (clKey) delete outHeaders[clKey];

  const androidMeta = {
    requestNonceB64: nonceB64,
    requestTicket,
    traceId,
    eeEntryId: String(entry.id || ''),
    signedHeaders: signed,
    wireBodyLength: wireBody.length,
  };
  // sessionKey 只在同进程内供响应流解密使用，不参与 JSON 序列化/日志输出。
  Object.defineProperty(androidMeta, 'sessionKey', { value: sessionKey, enumerable: false });
  return {
    url: freshUrl,
    headers: outHeaders,
    body: wireBody,
    android: androidMeta,
  };
}

export function validateAndroidMaterial(android) {
  if (android === undefined || android === null) return null;
  if (typeof android !== 'object' || Array.isArray(android)) {
    throw new AndroidOfflineError('android 会话包字段必须是对象', { code: 'MOBILE_OFFLINE_PROFILE_INVALID' });
  }
  const ee = android.eeInfo;
  if (!Array.isArray(ee) || !ee.length) {
    throw new AndroidOfflineError('android.eeInfo 必须是非空数组', { code: 'MOBILE_OFFLINE_ANDROID_MATERIAL_MISSING' });
  }
  for (const entry of ee) {
    if (!entry || typeof entry !== 'object' || !entry.key || !entry.ticket) {
      throw new AndroidOfflineError('android.eeInfo 条目缺少 key/ticket', { code: 'MOBILE_OFFLINE_ANDROID_MATERIAL_MISSING' });
    }
  }
  try {
    b64Strict(android.kdf?.hmacKeyB64, 16, 'android.kdf.hmacKeyB64');
    b64Strict(android.kdf?.aesKeyB64, 16, 'android.kdf.aesKeyB64');
  } catch (e) {
    throw new AndroidOfflineError(`android KDF 材料无效：${e.message}`, { code: 'MOBILE_OFFLINE_ANDROID_KDF_INVALID' });
  }
  const s = android.signer;
  if (!s || typeof s !== 'object' || Array.isArray(s) || (!s.command && !process.env.DCD_ANDROID_SIGNER_COMMAND)) {
    throw new AndroidOfflineError('android.signer 必须包含 command/args（或设置 DCD_ANDROID_SIGNER_COMMAND）', { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_MISSING' });
  }
  if (s.args !== undefined && !Array.isArray(s.args)) {
    throw new AndroidOfflineError('android.signer.args 必须是数组', { code: 'MOBILE_OFFLINE_ANDROID_SIGNER_MISSING' });
  }
  return android;
}