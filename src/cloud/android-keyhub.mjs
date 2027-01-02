// Android keyhub 握手与 ee.info 会话票据自动生成/刷新。
//
// 用途：Android 移动端线路不再依赖从真机导出的 ee.info。账号已有登录 Cookie（sessionid 作为
// x-Tt-Token）时，DCD 向 keyhub.zijieapi.com/handshake 发起一次纯协议握手：客户端临时生成
// P-256 密钥对并用私钥对请求体做 ECDSA-SHA256 签名，拿到服务端公钥后做 ECDH，再用
// HKDF-SHA256（salt=client_random||server_random，info 为两段 16 字节 ASCII 标签）分别派生
// 短票（ticket，type1，3h）与长票（ticket_long，type2，72h）的 32B ChaCha20 会话密钥，
// 按 App 的 ee.info 本地 key 格式（IV||AES-128-CBC||HMAC-SHA256）封装成条目。
//
// 本文件不包含任何账号 Cookie、隐私材料或固定密钥；KDF 管理密钥由调用方从 0600 会话包读取。
// 握手请求不携带 Cookie / X-Tt-Token；响应中的票据只写入 0600 线路文件，绝不打印。
import crypto from 'node:crypto';
import fs from 'node:fs';

export const KEYHUB_HANDSHAKE_URL = 'https://keyhub.zijieapi.com/handshake';
export const KEYHUB_APP_ID = '482431';
export const KEYHUB_ANDROID_UA = 'com.larus.nova/16050030 (Linux; U; Android 12; zh_CN; 2107119DC; Build/SKQ1.220213.001; Cronet/TTNetVersion:8f7db098 2026-12-17 QuicVersion:60b95cb4 2026-12-15)';
// 两段 HKDF info 是 libsscronet 中的 16 字节 ASCII 标签（不是 hex 解码字节）。
export const ANDROID_KEYHUB_INFO_SHORT = '4e30514609050cd3';
export const ANDROID_KEYHUB_INFO_LONG = 'cab4ac74f61b5835';
export const ANDROID_EE_CHAT_ID_SUFFIX = '+chat_complet';
export const ANDROID_EE_LONG_ID = '6a15c5844fffc436';
export const ANDROID_EE_DEFAULT_SHORT_EXP_SEC = 10800;
export const ANDROID_EE_DEFAULT_LONG_EXP_SEC = 259200;
export const ANDROID_EE_REFRESH_MARGIN_MS = 12 * 60 * 60 * 1000;

export class AndroidKeyhubError extends Error {
  constructor(message, { code = 'ANDROID_KEYHUB_FAILED', statusCode = 502, details = null } = {}) {
    super(message);
    this.name = 'AndroidKeyhubError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details || undefined;
  }
}

function toBuffer(value, label) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  throw new AndroidKeyhubError(`${label} 必须是 Buffer 或 base64 字符串`, { code: 'ANDROID_KEYHUB_MATERIAL_INVALID' });
}

function b64Strict(value, expectedLength, label) {
  const text = String(value ?? '').replace(/\s+/g, '');
  if (!text) throw new AndroidKeyhubError(`${label} 为空`, { code: 'ANDROID_KEYHUB_RESPONSE_INVALID' });
  const raw = Buffer.from(text, 'base64');
  if (raw.toString('base64').replace(/=+$/, '') !== text.replace(/=+$/, '')) {
    throw new AndroidKeyhubError(`${label} 不是合法 base64`, { code: 'ANDROID_KEYHUB_RESPONSE_INVALID' });
  }
  if (expectedLength && raw.length !== expectedLength) {
    throw new AndroidKeyhubError(`${label} 长度应为 ${expectedLength} 字节（实际 ${raw.length}）`, { code: 'ANDROID_KEYHUB_RESPONSE_INVALID' });
  }
  return raw;
}

function rawPublicKeyFromKeyObject(publicKey) {
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(String(jwk.x || ''), 'base64url');
  const y = Buffer.from(String(jwk.y || ''), 'base64url');
  if (x.length !== 32 || y.length !== 32) {
    throw new AndroidKeyhubError('本地 P-256 公钥导出失败', { code: 'ANDROID_KEYHUB_LOCAL_KEY_INVALID' });
  }
  return Buffer.concat([Buffer.from([4]), x, y]);
}

function publicKeyFromRaw(raw) {
  if (!raw || raw.length !== 65 || raw[0] !== 4) {
    throw new AndroidKeyhubError('keyhub 返回的 key_share.pubkey 不是 65 字节非压缩 P-256 公钥', { code: 'ANDROID_KEYHUB_RESPONSE_INVALID' });
  }
  return crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  });
}

/** 按 App 的 ee.info key 格式封装：96B = iv(16) || AES-128-CBC(PKCS7(sessionKey)) || HMAC-SHA256。 */
export function encryptAndroidEeKey(sessionKey, hmacKey, aesKey) {
  const sk = toBuffer(sessionKey, 'sessionKey');
  const hmac = toBuffer(hmacKey, 'hmacKey');
  const aes = toBuffer(aesKey, 'aesKey');
  if (sk.length !== 32) throw new AndroidKeyhubError('sessionKey 必须是 32 字节', { code: 'ANDROID_KEYHUB_MATERIAL_INVALID' });
  if (hmac.length !== 16 || aes.length !== 16) throw new AndroidKeyhubError('KDF 管理密钥必须是 16 字节', { code: 'ANDROID_KEYHUB_MATERIAL_INVALID' });
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-128-cbc', aes, iv);
  const body = Buffer.concat([cipher.update(sk), cipher.final()]);
  const tag = crypto.createHmac('sha256', hmac).update(Buffer.concat([iv, body])).digest();
  return Buffer.concat([iv, body, tag]).toString('base64');
}

function hkdf32(sharedSecret, salt, infoAscii) {
  return Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from(infoAscii, 'ascii'), 32));
}

/** 构造一次 keyhub 握手请求（导出用于单测签名与字段顺序校验）。 */
export function buildKeyhubHandshakeRequest({ did, nowMs = Date.now(), appId = KEYHUB_APP_ID, userAgent = KEYHUB_ANDROID_UA } = {}) {
  const deviceId = String(did ?? '').trim();
  const appIdText = String(appId ?? '').trim() || KEYHUB_APP_ID;
  if (!deviceId) throw new AndroidKeyhubError('生成 Android ee.info 需要设备标识 did', { code: 'ANDROID_KEYHUB_DID_REQUIRED', statusCode: 400 });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const clientRandom = crypto.randomBytes(32);
  const trace = crypto.randomBytes(16).toString('hex');
  const payload = {
    app_id: appIdText,
    cipher_suites: [4097],
    did: deviceId,
    key_shares: [{ curve: 'secp256r1', pubkey: rawPublicKeyFromKeyObject(publicKey).toString('base64') }],
    random: clientRandom.toString('base64'),
    version: 2,
  };
  const bodyText = JSON.stringify(payload);
  const signature = crypto.sign('sha256', Buffer.from(bodyText, 'utf8'), privateKey).toString('base64');
  const headers = {
    'x-tt-s-sign': signature,
    'content-type': 'application/json',
    'x-tt-request-tag': 's=0;p=0',
    'x-tt-trace-id': `00-${trace}-${trace.slice(0, 16)}-01`,
    'user-agent': String(userAgent || KEYHUB_ANDROID_UA),
    'accept-encoding': 'gzip, deflate, br',
    'x-neptune': '-8|50:51:59:30:40:47:49:31:39',
  };
  return { payload, bodyText, headers, privateKey, publicKey, clientRandom, nowMs };
}

/**
 * 发起一次 keyhub 握手并生成 ee.info 条目。
 * @returns {Promise<{entries: Array<object>, meta: object}>}
 */
export async function generateAndroidKeyhubEeInfo({
  did,
  uid,
  hmacKeyB64,
  aesKeyB64,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
  timeoutMs = 15000,
  appId = KEYHUB_APP_ID,
  userAgent = KEYHUB_ANDROID_UA,
} = {}) {
  const realUid = String(uid ?? '').trim();
  if (!/^\d{5,24}$/.test(realUid)) {
    throw new AndroidKeyhubError('生成 Android ee.info 需要有效账号 UID', { code: 'ANDROID_KEYHUB_UID_INVALID', statusCode: 400 });
  }
  const hmacKey = toBuffer(hmacKeyB64, 'hmacKeyB64');
  const aesKey = toBuffer(aesKeyB64, 'aesKeyB64');
  if (hmacKey.length !== 16 || aesKey.length !== 16) {
    throw new AndroidKeyhubError('Android KDF 材料长度无效', { code: 'ANDROID_KEYHUB_MATERIAL_INVALID' });
  }
  if (typeof fetchImpl !== 'function') throw new AndroidKeyhubError('fetchImpl 不可用', { code: 'ANDROID_KEYHUB_FETCH_UNAVAILABLE' });

  const prepared = buildKeyhubHandshakeRequest({ did, nowMs, appId, userAgent });
  let res;
  try {
    res = await fetchImpl(KEYHUB_HANDSHAKE_URL, {
      method: 'POST',
      headers: prepared.headers,
      body: prepared.bodyText,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch (err) {
    throw new AndroidKeyhubError(`keyhub 握手请求失败：${String(err?.message || err).slice(0, 160)}`, { code: 'ANDROID_KEYHUB_NETWORK_ERROR' });
  }
  let text = '';
  try { text = await res.text(); } catch { text = ''; }
  if (res.status !== 200) {
    throw new AndroidKeyhubError(`keyhub 握手返回 HTTP ${res.status}`, { code: 'ANDROID_KEYHUB_HTTP_ERROR', details: { status: res.status } });
  }
  let obj;
  try { obj = JSON.parse(text); } catch {
    throw new AndroidKeyhubError('keyhub 握手响应不是 JSON', { code: 'ANDROID_KEYHUB_RESPONSE_INVALID' });
  }
  const serverPubRaw = b64Strict(obj?.key_share?.pubkey, 65, 'key_share.pubkey');
  const serverRandom = b64Strict(obj?.random, 32, 'random');
  const ticket = String(obj?.ticket ?? '').trim();
  const ticketLong = String(obj?.ticket_long ?? '').trim();
  if (!ticket || !ticketLong) {
    throw new AndroidKeyhubError('keyhub 响应缺少 ticket 或 ticket_long', { code: 'ANDROID_KEYHUB_RESPONSE_INVALID' });
  }
  let shared;
  try {
    shared = crypto.diffieHellman({ privateKey: prepared.privateKey, publicKey: publicKeyFromRaw(serverPubRaw) });
  } catch {
    throw new AndroidKeyhubError('keyhub ECDH 共享密钥派生失败', { code: 'ANDROID_KEYHUB_ECDH_FAILED' });
  }
  const salt = Buffer.concat([prepared.clientRandom, serverRandom]);
  const keyShort = hkdf32(shared, salt, ANDROID_KEYHUB_INFO_SHORT);
  const keyLong = hkdf32(shared, salt, ANDROID_KEYHUB_INFO_LONG);
  const nowSec = Math.floor(Number(nowMs) / 1000);
  const shortExpSec = Number(obj?.ticket_exp) > 0 ? Math.trunc(Number(obj.ticket_exp)) : ANDROID_EE_DEFAULT_SHORT_EXP_SEC;
  const longExpSec = Number(obj?.ticket_long_exp) > 0 ? Math.trunc(Number(obj.ticket_long_exp)) : ANDROID_EE_DEFAULT_LONG_EXP_SEC;
  const entries = [
    {
      id: `${realUid}${ANDROID_EE_CHAT_ID_SUFFIX}`,
      type: 1,
      ticket,
      r_exp: shortExpSec,
      expire: nowSec + shortExpSec,
      key: encryptAndroidEeKey(keyShort, hmacKey, aesKey),
    },
    {
      id: ANDROID_EE_LONG_ID,
      type: 2,
      ticket: ticketLong,
      r_exp: longExpSec,
      expire: nowSec + longExpSec,
      key: encryptAndroidEeKey(keyLong, hmacKey, aesKey),
    },
  ];
  return {
    entries,
    meta: {
      did: String(did),
      uidHint: realUid.slice(-4),
      shortExpSec,
      longExpSec,
      expiresAt: new Date((nowSec + longExpSec) * 1000).toISOString(),
    },
  };
}

function parseDateMs(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const raw = String(value).trim();
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return n < 1e12 ? n * 1000 : n;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function androidEeEntries(bundle) {
  const raw = bundle?.android?.eeInfo;
  return Array.isArray(raw) ? raw.filter((e) => e && typeof e === 'object') : [];
}

export function androidEeMaxExpireMs(bundle) {
  let max = null;
  for (const entry of androidEeEntries(bundle)) {
    if (!entry.key || !entry.ticket) continue;
    const expire = Number(entry.expire);
    if (!Number.isFinite(expire) || expire <= 0) continue;
    const ms = expire * 1000;
    if (max === null || ms > max) max = ms;
  }
  return max;
}

export function hasUsableAndroidEeEntry(bundle, { now = Date.now() } = {}) {
  const nowSec = Math.floor(Number(now) / 1000);
  return androidEeEntries(bundle).some((entry) => {
    if (!entry.key || !entry.ticket) return false;
    const expire = Number(entry.expire);
    return !Number.isFinite(expire) || expire <= 0 || expire > nowSec - 30;
  });
}

export function needsAndroidEeRefresh(bundle, { now = Date.now(), marginMs = ANDROID_EE_REFRESH_MARGIN_MS } = {}) {
  if (bundle?.android?.autoRefresh !== true) return false;
  const maxExpireMs = androidEeMaxExpireMs(bundle);
  if (maxExpireMs === null) return true;
  return maxExpireMs <= Number(now) + Math.max(0, Number(marginMs) || 0);
}

/** 用 keyhub 重新握手并替换 bundle.android.eeInfo；只更新票据，不改线路 expiresAt/登录态。 */
export async function refreshAndroidBundleEe(bundle, { fetchImpl = globalThis.fetch, now = Date.now(), timeoutMs = 15000 } = {}) {
  if (!bundle || typeof bundle !== 'object') throw new AndroidKeyhubError('缺少 Android 线路 bundle', { code: 'ANDROID_KEYHUB_BUNDLE_INVALID', statusCode: 400 });
  const uid = String(bundle?.identity?.uid ?? '').trim();
  const did = String(bundle?.identity?.deviceId ?? '').trim();
  const kdf = bundle?.android?.kdf || {};
  const { entries, meta } = await generateAndroidKeyhubEeInfo({
    did,
    uid,
    hmacKeyB64: kdf.hmacKeyB64,
    aesKeyB64: kdf.aesKeyB64,
    fetchImpl,
    nowMs: now,
    timeoutMs,
  });
  bundle.android.eeInfo = entries;
  bundle.android.eeRefreshedAt = new Date(Number(now)).toISOString();
  return { refreshed: true, entries, meta };
}

/**
 * dispatch 前调用的自动刷新入口：仅当 bundle.android.autoRefresh === true 且 ee.info 临近/已经过期时触发。
 * 刷新失败时，只要现有条目仍可派发就继续用旧条目；否则向上抛错，避免悄悄发必失败请求。
 */
export async function maybeAutoRefreshAndroidBundleFile(filePath, { fetchImpl = globalThis.fetch, now = Date.now(), timeoutMs = 15000 } = {}) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
  if (!raw || raw.profile !== 'android' || raw?.android?.autoRefresh !== true) return null;
  const routeExpiresMs = parseDateMs(raw.expiresAt);
  if (routeExpiresMs !== null && routeExpiresMs <= Number(now)) return null;
  if (!needsAndroidEeRefresh(raw, { now })) return null;
  try {
    await refreshAndroidBundleEe(raw, { fetchImpl, now, timeoutMs });
  } catch (err) {
    if (hasUsableAndroidEeEntry(raw, { now })) return { refreshed: false, error: err };
    throw err;
  }
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* ignore */ }
  fs.renameSync(tmp, filePath);
  return { refreshed: true };
}
