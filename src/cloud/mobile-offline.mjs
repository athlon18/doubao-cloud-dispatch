// Android / iOS「脱机协议」通道：不驱动 App UI、不用 OCR、不依赖在线设备；
// 直接按原生客户端的 query/body/header 形态向 /chat/completion 发请求并读 SSE。
//
// 凭据来自一次性导出的移动会话包（600 权限，不进仓库）：
//   ~/.config/doubao-cloud-dispatch/mobile-ios.json
//   ~/.config/doubao-cloud-dispatch/mobile-android.json
// 会话包结构（version=1）：
//   {
//     profile: "ios" | "android",
//     endpoint: "https://api-normal.doubao.com/chat/completion",  // 可选，默认值见 DEFAULT_MOBILE_ENDPOINT
//     url: "https://.../chat/completion?...",                     // 可选：保留参考客户端 query 顺序/重复键
//     queryEntries: [["k","v"], ...],                              // 可选：没有 url 时用
//     identity: { uid, deviceId, iid, klinkEgdi, flowProcessId, ... },
//     headers: { Cookie: "...", ... },                             // 原生头快照（600 权限保存）
//     ticketGuard: { hmacKeyB64, tsSignRee },                     // iOS REE 动态签名材料（32B HMAC key + ticket 签名）
//     pbTemplateB64: "...",                                        // 可选：iOS Grace 16.2.1 PB 模板（base64，含 f12/f13/f14/f17）
//     android: {                                                   // Android 16.2.0 离线签名材料（全部敏感，仅 0600 本地）
//       eeInfo: [{id,key,ticket,expire,type}, ...],                // Android ee.info 条目（自动刷新线路由 keyhub 握手生成）
//       kdf: { hmacKeyB64, aesKeyB64 },                           // 16B manager key（HMAC-SHA256 / AES-128-CBC）
//       signer: { command: "python", args: [".../emu_sign_cli.py"], cwd: "...", timeoutMs: 30000 }
//     },
//     conversationId: ""                                           // 可选：续聊会话
//   }
// iOS 16.2.1 REE 的 bd-ticket-guard-client-data 已可本地按原生算法动态重算：
//   req_sign_ree = HMAC-SHA256(ree_ecdh_hmac, "ticket=<x-Tt-Token>&path=<path>&timestamp=<秒>")
//   req_content 固定为占位符 "ticket,path,timestamp"，tt-request-time 同步刷新。
// 提供 pbTemplateB64 时，iOS 请求还会离线重算 X-Helios / X-Medusa / X-Argus /
// X-Ladon / X-Khronos、Grace f13 与 PB f12/f14/f17，并追加 _rticket 选择 f13=12
// 分支；未提供时保持旧快照兼容路径，只动态重算 ticket guard。
// Android 提供 android 字段时：本地派生 ee.info 会话 key、ChaCha20 加密请求体、刷新
// nonce/trace/ticket/content-length 并组装 30 对签名 header blob，调用本地私有 ARM32
// Unicorn sidecar 离线生成七头（X-Perseus/X-Medusa/X-Gorgon/X-Helios/X-Ladon/X-Argus/X-Khronos），
// 响应流按字节偏移用同一 session key 与响应 x-tt-e-p 解密。缺 android 字段时保留旧快照路径
// （仅用于历史兼容/单元测试，不建议对生产服务使用）；缺材料会结构化失败，不伪造。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildMobilePayload, buildMobileHeaders, buildMobileQueryEntries, signIosTicketGuardHeaders } from './mobile-protocol.mjs';
import { signIosGraceRequest } from './ios-grace.mjs';
import { prepareAndroidOfflineRequest, validateAndroidMaterial, chacha20XorAtByteOffset } from './android-offline.mjs';
import { maybeAutoRefreshAndroidBundleFile } from './android-keyhub.mjs';
import { SseParser, ReplyAccumulator, findStreamError } from './sse.mjs';
import { DcdHttpError, DcdTimeoutError, clientAbortError } from './dispatch.mjs';
import { redactSensitiveText } from './redact.mjs';
import { resolveConfigDir } from './paths.mjs';

export const DEFAULT_MOBILE_ENDPOINT = 'https://api-normal.doubao.com/chat/completion';

export function parseBundleDateMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? (value < 1e11 ? value * 1000 : value) : null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n)) return null;
    return n < 1e11 ? n * 1000 : n;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

export function mobileBundleLifecycle(bundle, { now = Date.now() } = {}) {
  const capturedAtMs = parseBundleDateMs(bundle?.capturedAt);
  const expiresAtMs = parseBundleDateMs(bundle?.expiresAt);
  const ageMs = capturedAtMs === null ? null : Math.max(0, now - capturedAtMs);
  return {
    capturedAt: bundle?.capturedAt ?? null,
    expiresAt: bundle?.expiresAt ?? null,
    capturedAtMs,
    expiresAtMs,
    ageMs,
    ageDays: ageMs === null ? null : Math.round((ageMs / 86400000) * 100) / 100,
    expired: expiresAtMs !== null ? expiresAtMs <= now : false,
  };
}

export class MobileOfflineError extends Error {
  constructor(message, { code = null, status = null, body = null, details = null } = {}) {
    super(message);
    this.name = 'MobileOfflineError';
    this.code = code;
    this.status = status;
    this.body = body;
    this.details = details || undefined;
  }
}

export function defaultMobileOfflineFile(profile, env = process.env) {
  const key = `DCD_${String(profile).toUpperCase()}_OFFLINE_PROFILE`;
  if (env[key]) return env[key];
  if (env.DCD_MOBILE_OFFLINE_PROFILE) return env.DCD_MOBILE_OFFLINE_PROFILE;
  return path.join(resolveConfigDir(env), `mobile-${profile}.json`);
}

/** 相对 offlineFile 统一相对 DCD_CONFIG_DIR 解析，容器数据目录迁移后无需改账号配置。 */
export function resolveMobileOfflineFile(file, profile, env = process.env) {
  if (!file) return defaultMobileOfflineFile(profile, env);
  const raw = String(file);
  return path.isAbsolute(raw) ? raw : path.join(resolveConfigDir(env), raw);
}

function normalizeQueryEntries(profile, bundle, opts = {}) {
  if (Array.isArray(bundle.queryEntries) && bundle.queryEntries.length) {
    return bundle.queryEntries.map(([k, v]) => [String(k), String(v ?? '')]);
  }
  return buildMobileQueryEntries(profile, {
    ...(opts.queryOptions || {}),
    mobileIdentity: bundle.identity || {},
  }).map(([k, v]) => [String(k), String(v ?? '')]);
}

export function resolveMobileOfflineUrl(profile, bundle, opts = {}) {
  if (bundle.url) return String(bundle.url);
  const endpoint = String(bundle.endpoint || opts.endpoint || DEFAULT_MOBILE_ENDPOINT);
  const entries = normalizeQueryEntries(profile, bundle, opts);
  const qs = new URLSearchParams(entries).toString();
  if (!qs) return endpoint;
  return endpoint + (endpoint.includes('?') ? '&' : '?') + qs;
}

function mobileEndpointBase(bundle, endpoint) {
  if (bundle?.endpoint) return String(bundle.endpoint);
  if (endpoint) return String(endpoint);
  try {
    const u = new URL(String(bundle?.url || ''));
    return `${u.origin}${u.pathname}`;
  } catch {
    return DEFAULT_MOBILE_ENDPOINT;
  }
}

function decodeIosPbTemplateB64(value, { where = '' } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new MobileOfflineError(`ios 脱机会话包 pbTemplateB64 必须是非空 base64 字符串${where}`, { code: 'MOBILE_OFFLINE_PB_TEMPLATE_INVALID' });
  }
  const normalized = value.replace(/\s+/g, '');
  let raw;
  try { raw = Buffer.from(normalized, 'base64'); } catch { raw = null; }
  if (!raw || !raw.length || raw.toString('base64').replace(/=+$/, '') !== normalized.replace(/=+$/, '')) {
    throw new MobileOfflineError(`ios 脱机会话包 pbTemplateB64 不是有效 base64${where}`, { code: 'MOBILE_OFFLINE_PB_TEMPLATE_INVALID' });
  }
  if (raw.length < 209 || raw.length > 463) {
    throw new MobileOfflineError(
      `ios 脱机会话包 pbTemplateB64 解码后长度 ${raw.length} 不在 Grace 模板允许范围 209–463 字节${where}`,
      { code: 'MOBILE_OFFLINE_PB_TEMPLATE_INVALID' },
    );
  }
  return raw;
}

function buildMobileOfflineRequestForUrl(profile, bundle, targetUrl, {
  text = '只回复 OK',
  conversationId,
  lastSectionId,
  lastMessageIndex,
  needCreateConversation,
  payloadOptions,
  allowBundleConversation = false,
  nowMs = Date.now(),
} = {}) {
  const requestedConversationId = typeof conversationId === 'string' ? conversationId.trim() : '';
  const capturedConversationId = typeof bundle.conversationId === 'string' ? bundle.conversationId.trim() : '';
  // 会话包只提供登录态/设备身份；其中抓包时带入的 conversationId 属于用户官方客户端会话
  // （例如「主对话」）。默认绝不复用，必须由调用方显式传入或新建会话。
  const activeConversationId = requestedConversationId || (allowBundleConversation ? capturedConversationId : '');
  const usingCapturedConversation = Boolean(!requestedConversationId && activeConversationId && activeConversationId === capturedConversationId);
  const payloadOpts = {
    ...(payloadOptions || {}),
    nowMs,
    mobileIdentity: bundle.identity || {},
  };
  delete payloadOpts.conversationId;
  delete payloadOpts.useBundleConversation;
  if (activeConversationId) payloadOpts.conversationId = activeConversationId;
  if (lastSectionId !== undefined && lastSectionId !== null && lastSectionId !== '') payloadOpts.lastSectionId = lastSectionId;
  if (lastMessageIndex !== undefined && lastMessageIndex !== null) payloadOpts.lastMessageIndex = lastMessageIndex;
  if (needCreateConversation !== undefined) payloadOpts.needCreateConversation = needCreateConversation === true;
  if (usingCapturedConversation) {
    if (payloadOpts.lastSectionId === undefined && bundle.lastSectionId) payloadOpts.lastSectionId = bundle.lastSectionId;
    if (payloadOpts.lastMessageIndex === undefined && bundle.lastMessageIndex !== undefined) payloadOpts.lastMessageIndex = bundle.lastMessageIndex;
  } else {
    // 新建/显式指定会话时，不继承抓包会话包里的旧游标，否则可能把旧会话的 section/index 带过去。
    const hadPayloadSection = Boolean(payloadOptions && Object.prototype.hasOwnProperty.call(payloadOptions, 'lastSectionId'));
    const hadPayloadIndex = Boolean(payloadOptions && Object.prototype.hasOwnProperty.call(payloadOptions, 'lastMessageIndex'));
    if (lastSectionId === undefined || lastSectionId === null || lastSectionId === '') {
      if (!hadPayloadSection) delete payloadOpts.lastSectionId;
    }
    if (lastMessageIndex === undefined || lastMessageIndex === null) {
      if (!hadPayloadIndex) delete payloadOpts.lastMessageIndex;
    }
  }
  if (payloadOpts.needCreateConversation === undefined) {
    payloadOpts.needCreateConversation = activeConversationId
      ? (usingCapturedConversation ? bundle.needCreateConversation !== false : false)
      : true;
  }
  const payload = buildMobilePayload(profile, String(text || '只回复 OK'), payloadOpts);
  let headers = buildMobileHeaders(profile, { mobileHeaders: bundle.headers });
  if (profile === 'ios') {
    const requestPath = (() => { try { return new URL(targetUrl).pathname || '/chat/completion'; } catch { return '/chat/completion'; } })();
    headers = signIosTicketGuardHeaders(headers, {
      requestPath,
      nowMs,
      hmacKeyB64: bundle.ticketGuard?.hmacKeyB64,
      tsSignRee: bundle.ticketGuard?.tsSignRee,
      ticket: bundle.ticketGuard?.ticket || undefined,
    });
  }
  headers['accept-encoding'] = headers['accept-encoding'] || 'identity';
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) headers['accept'] = 'application/json';
  let body = JSON.stringify(payload);
  let requestUrl = targetUrl;
  let iosGraceMeta = null;
  let androidWire = null;
  if (profile === 'ios' && bundle.pbTemplateB64 !== undefined && bundle.pbTemplateB64 !== null && bundle.pbTemplateB64 !== '') {
    const signed = signIosGraceRequest({
      url: requestUrl,
      headers,
      body,
      pbTemplate: decodeIosPbTemplateB64(String(bundle.pbTemplateB64)),
      nowMs,
    });
    requestUrl = signed.url;
    headers = signed.headers;
    body = signed.body.toString('utf8');
    iosGraceMeta = {
      kh: signed.kh,
      suffix: signed.suffix,
      f13Hex: signed.f13.toString('hex'),
      f14Hex: signed.f14.toString('hex'),
      pbLength: signed.pb.length,
    };
  }
  if (profile === 'android' && bundle.android !== undefined && bundle.android !== null) {
    const prepared = prepareAndroidOfflineRequest({
      bundle,
      payloadJson: body,
      url: requestUrl,
      headers,
      nowMs,
    });
    requestUrl = prepared.url;
    headers = prepared.headers;
    body = prepared.body;
    androidWire = prepared.android;
    // 把仅限本进程使用的 Android 传输状态挂到 Buffer 的非枚举 Symbol 上，避免破坏 dispatch 的公共函数签名。
    Object.defineProperty(body, Symbol.for('dcd.androidWire'), { value: androidWire, enumerable: false, configurable: true });
  }
  return {
    url: requestUrl,
    headers,
    payload,
    body,
    ...(iosGraceMeta ? { iosGrace: iosGraceMeta } : {}),
    ...(androidWire ? { android: androidWire } : {}),
  };
}

function buildRebuiltMobileUrl(profile, bundle, { queryOptions, endpoint } = {}) {
  const baseEndpoint = mobileEndpointBase(bundle, endpoint);
  const entries = buildMobileQueryEntries(profile, {
    ...(queryOptions || {}),
    mobileIdentity: bundle.identity || {},
  }).map(([k, v]) => [String(k), String(v ?? '')]);
  const qs = new URLSearchParams(entries).toString();
  return qs ? baseEndpoint + (baseEndpoint.includes('?') ? '&' : '?') + qs : baseEndpoint;
}

/**
 * 用与 dispatchMobileOffline 相同的本地构造逻辑生成请求预览，不发网络请求。
 * rebuildQuery=true 时强制使用 buildMobileQueryEntries 重建 query（用于与参考客户端抓包对比）；
 * 默认 false 与 dispatch 运行时一致（优先使用 bundle.url / queryEntries）。
 * 返回对象包含敏感 header 值，调用方只能用于本机 diff，禁止直接打印。
 * Android 启用离线签名时会调用本地 sidecar，并返回仅限本进程使用的 android.sessionKey。
 */
export function buildMobileOfflineRequestPreview(profile, bundle, {
  text = '只回复 OK',
  conversationId,
  lastSectionId,
  lastMessageIndex,
  needCreateConversation,
  payloadOptions,
  allowBundleConversation = false,
  queryOptions,
  endpoint,
  nowMs = Date.now(),
  rebuildQuery = false,
} = {}) {
  if (profile !== 'ios' && profile !== 'android') throw new Error(`mobile offline profile must be ios/android, got: ${profile}`);
  if (!bundle || typeof bundle !== 'object') throw new Error('buildMobileOfflineRequestPreview: bundle is required');
  const targetUrl = rebuildQuery
    ? buildRebuiltMobileUrl(profile, bundle, { queryOptions, endpoint })
    : resolveMobileOfflineUrl(profile, bundle, { queryOptions, endpoint });
  return buildMobileOfflineRequestForUrl(profile, bundle, targetUrl, {
    text, conversationId, lastSectionId, lastMessageIndex, needCreateConversation,
    payloadOptions, allowBundleConversation, nowMs,
  });
}

export function validateMobileOfflineBundle(profile, parsed, { file = '' } = {}) {
  if (profile !== 'ios' && profile !== 'android') throw new Error(`mobile offline profile must be ios/android, got: ${profile}`);
  const where = file ? `：${file}` : '';
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MobileOfflineError(`${profile} 脱机会话包不是 JSON 对象${where}`, { code: 'MOBILE_OFFLINE_PROFILE_INVALID', details: { profile, file: file || undefined } });
  }
  if (parsed.profile && parsed.profile !== profile) {
    throw new MobileOfflineError(`${profile} 脱机会话包 profile 不匹配：${parsed.profile}`, { code: 'MOBILE_OFFLINE_PROFILE_MISMATCH', details: { profile, file: file || undefined } });
  }
  if (!parsed.headers || typeof parsed.headers !== 'object' || Array.isArray(parsed.headers) || !Object.keys(parsed.headers).length) {
    throw new MobileOfflineError(`${profile} 脱机会话包缺少 headers 快照${where}`, { code: 'MOBILE_OFFLINE_PROFILE_INVALID', details: { profile, file: file || undefined } });
  }
  const headerNames = Object.keys(parsed.headers);
  const cookieName = headerNames.find((k) => k.toLowerCase() === 'cookie');
  if (!cookieName || !String(parsed.headers[cookieName] ?? '').trim()) {
    throw new MobileOfflineError(`${profile} 脱机会话包缺少 Cookie 登录态${where}`, { code: 'MOBILE_OFFLINE_COOKIE_MISSING', details: { profile, file: file || undefined } });
  }
  if (profile === 'ios') {
    const tg = parsed.ticketGuard;
    if (!tg || typeof tg !== 'object' || !tg.hmacKeyB64 || !tg.tsSignRee) {
      throw new MobileOfflineError(`ios 脱机会话包缺少 ticketGuard 签名材料（hmacKeyB64/tsSignRee）${where}`, { code: 'MOBILE_OFFLINE_TICKET_GUARD_MISSING', details: { profile, file: file || undefined } });
    }
    let key;
    try { key = Buffer.from(String(tg.hmacKeyB64), 'base64'); } catch { key = null; }
    if (!key || key.length !== 32) {
      throw new MobileOfflineError(`ios 脱机会话包 ticketGuard.hmacKeyB64 不是 32 字节 base64 key${where}`, { code: 'MOBILE_OFFLINE_TICKET_GUARD_INVALID', details: { profile, file: file || undefined } });
    }
    if (parsed.pbTemplateB64 !== undefined && parsed.pbTemplateB64 !== null && parsed.pbTemplateB64 !== '') {
      decodeIosPbTemplateB64(String(parsed.pbTemplateB64), { where });
    }
  }
  if (profile === 'android' && parsed.android !== undefined && parsed.android !== null) {
    try {
      validateAndroidMaterial(parsed.android);
    } catch (e) {
      throw new MobileOfflineError(`${e.message}${where}`, { code: e.code || 'MOBILE_OFFLINE_ANDROID_MATERIAL_MISSING', details: { profile, file: file || undefined, ...(e.details || {}) } });
    }
  }
  for (const field of ['capturedAt', 'expiresAt']) {
    if (parsed[field] !== undefined && parsed[field] !== null && parsed[field] !== '') {
      if (parseBundleDateMs(parsed[field]) === null) {
        throw new MobileOfflineError(`${profile} 脱机会话包 ${field} 不是有效时间（需 ISO8601 或 epoch）${where}`, { code: 'MOBILE_OFFLINE_PROFILE_INVALID', details: { profile, file: file || undefined, field } });
      }
    }
  }
  const capturedMs = parseBundleDateMs(parsed.capturedAt);
  const expiresMs = parseBundleDateMs(parsed.expiresAt);
  if (capturedMs !== null && expiresMs !== null && expiresMs <= capturedMs) {
    throw new MobileOfflineError(`${profile} 脱机会话包 expiresAt 必须晚于 capturedAt${where}`, { code: 'MOBILE_OFFLINE_PROFILE_INVALID', details: { profile, file: file || undefined } });
  }
  return { ...parsed, profile, ...(file ? { file } : {}) };
}

export function loadMobileOfflineBundle(profile, { file, env = process.env, now = Date.now(), allowExpired = false } = {}) {
  if (profile !== 'ios' && profile !== 'android') throw new Error(`mobile offline profile must be ios/android, got: ${profile}`);
  const target = resolveMobileOfflineFile(file, profile, env);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (e) {
    if (e?.code === 'ENOENT') {
      throw new MobileOfflineError(`缺少 ${profile} 脱机会话包：${target}（可用 DCD_${profile.toUpperCase()}_OFFLINE_PROFILE 指定）`, { code: 'MOBILE_OFFLINE_PROFILE_MISSING', details: { profile, file: target } });
    }
    throw new MobileOfflineError(`${profile} 脱机会话包读取失败：${target}：${e.message}`, { code: 'MOBILE_OFFLINE_PROFILE_INVALID', details: { profile, file: target } });
  }
  const bundle = validateMobileOfflineBundle(profile, parsed, { file: target });
  const lifecycle = mobileBundleLifecycle(bundle, { now });
  if (lifecycle.expired && !allowExpired) {
    throw new MobileOfflineError(
      `${profile} 脱机会话包已过期（expiresAt=${bundle.expiresAt}）：${target}`,
      { code: 'MOBILE_OFFLINE_PROFILE_EXPIRED', details: { profile, file: target, capturedAt: bundle.capturedAt || null, expiresAt: bundle.expiresAt || null } },
    );
  }
  return bundle;
}

export function saveMobileOfflineBundle(bundle, { file, env = process.env } = {}) {
  const profile = bundle?.profile;
  if (profile !== 'ios' && profile !== 'android') throw new Error('saveMobileOfflineBundle: profile must be ios/android');
  const target = resolveMobileOfflineFile(file, profile, env);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(bundle, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, target);
  return target;
}

/**
 * 用脱机会话包发一次原生 /chat/completion 请求。
 * @param {'ios'|'android'} profile
 * @param {{text:string, conversationId?:string, timeoutMs?:number, fetchImpl?:Function, env?:object, file?:string, payloadOptions?:object, queryOptions?:object, endpoint?:string, onEvent?:Function}} args
 */
export async function dispatchMobileOffline(profile, {
  text,
  conversationId,
  lastSectionId,
  lastMessageIndex,
  needCreateConversation,
  timeoutMs = 180000,
  fetchImpl = globalThis.fetch,
  env = process.env,
  file,
  payloadOptions,
  allowBundleConversation = false,
  queryOptions,
  endpoint,
  onEvent,
  captureRaw = false,
  persistState = false,
  now = Date.now(),
  signal,
} = {}) {
  if (!text || !String(text).trim()) throw new Error('dispatchMobileOffline: text is required');
  if (profile === 'android') {
    // 自动刷新：账号线路的 ee.info 临近/已经过期时先向 keyhub 重新握手并写回 0600 线路文件；
    // 手工导入且未标记 autoRefresh 的历史会话包不受影响。
    const targetFile = resolveMobileOfflineFile(file, profile, env);
    await maybeAutoRefreshAndroidBundleFile(targetFile, { fetchImpl, now });
  }
  const bundle = loadMobileOfflineBundle(profile, { file, env, now });
  const targetUrl = resolveMobileOfflineUrl(profile, bundle, { queryOptions, endpoint });
  const { url: requestUrl, headers, body } = buildMobileOfflineRequestForUrl(profile, bundle, targetUrl, {
    text: String(text), conversationId, lastSectionId, lastMessageIndex, needCreateConversation,
    payloadOptions, allowBundleConversation, nowMs: Date.now(),
  });
  const androidWire = body?.[Symbol.for('dcd.androidWire')] || null;

  const startedAt = Date.now();
  const ac = new AbortController();
  const onExternalAbort = () => { try { ac.abort(signal?.reason); } catch { /* ignore */ } };
  if (signal) {
    if (signal.aborted) onExternalAbort();
    else signal.addEventListener?.('abort', onExternalAbort, { once: true });
  }
  const timer = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? setTimeout(() => ac.abort(new Error('mobile-offline-timeout')), Number(timeoutMs))
    : null;
  const acc = new ReplyAccumulator();
  let raw = '';
  let status = 0;
  try {
    const resp = await fetchImpl(requestUrl, {
      method: 'POST',
      headers,
      body,
      signal: ac.signal,
    });
    status = resp.status;
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new DcdHttpError(status, errBody, requestUrl, resp.headers);
    }
    // Android 响应流若带 x-tt-e-p，则与请求共用同一 ee.info session key，按字节偏移连续解密。
    let respNonce = null;
    if (androidWire) {
      const h = resp.headers?.get?.('x-tt-e-p');
      if (h) {
        respNonce = Buffer.from(String(h).trim(), 'base64');
        if (respNonce.length !== 12) {
          throw new MobileOfflineError('android response x-tt-e-p is not 12-byte base64 nonce', { code: 'MOBILE_OFFLINE_ANDROID_RESPONSE_NONCE_INVALID', status });
        }
      }
    }
    let respOffset = 0;
    const maybeDecrypt = (buf) => {
      if (!respNonce) return buf;
      const out = chacha20XorAtByteOffset(androidWire.sessionKey, respNonce, respOffset, buf);
      respOffset += buf.length;
      return out;
    };
    const parser = new SseParser((ev) => {
      acc.consume(ev);
      if (typeof onEvent === 'function') { try { onEvent({ ...ev, state: acc.state }); } catch { /* ignore */ } }
    });
    const decoder = new TextDecoder('utf-8');
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const rawChunk = Buffer.from(value);
          const chunk = decoder.decode(maybeDecrypt(rawChunk), { stream: true });
          raw += chunk;
          parser.push(chunk);
        }
      } catch (e) {
        if (signal?.aborted) throw clientAbortError(e);
        if (ac.signal.aborted) throw new DcdTimeoutError(timeoutMs, acc.state);
        throw e;
      } finally {
        try { reader.releaseLock?.(); } catch { /* ignore */ }
      }
      const tail = decoder.decode();
      if (tail) { raw += tail; parser.push(tail); }
    } else if (respNonce) {
      const rawBuf = Buffer.from(await resp.arrayBuffer());
      const plainBuf = maybeDecrypt(rawBuf);
      raw = decoder.decode(plainBuf);
      parser.push(raw);
    } else {
      raw = await resp.text();
      parser.push(raw);
    }
    parser.end();

    const st = acc.state;
    if (!st.events.SSE_ACK) {
      const streamErr = findStreamError(raw);
      if (streamErr) {
        throw new MobileOfflineError(
          `mobile-offline ${profile}: ${streamErr.code} ${redactSensitiveText(streamErr.message)}`,
          { code: streamErr.code, status, body: redactSensitiveText(raw), details: { profile, error_code: streamErr.code, error_msg: redactSensitiveText(streamErr.message) } },
        );
      }
      throw new MobileOfflineError(
        `mobile-offline ${profile}: response had no SSE_ACK; status=${status} body=${redactSensitiveText(String(raw).slice(0, 300))}`,
        { code: 'MOBILE_OFFLINE_NO_ACK', status, body: redactSensitiveText(raw), details: { profile } },
      );
    }
    if (persistState && bundle.file) {
      let changed = false;
      const next = { ...bundle };
      delete next.file;
      if (st.conversationId && next.conversationId !== st.conversationId) { next.conversationId = st.conversationId; changed = true; }
      if (st.sectionId && next.lastSectionId !== st.sectionId) { next.lastSectionId = st.sectionId; changed = true; }
      if (st.lastMessageIndex !== null && st.lastMessageIndex !== undefined && next.lastMessageIndex !== st.lastMessageIndex) {
        next.lastMessageIndex = st.lastMessageIndex; changed = true;
      }
      if (next.needCreateConversation !== false) { next.needCreateConversation = false; changed = true; }
      if (changed) {
        try { saveMobileOfflineBundle(next, { file: bundle.file }); } catch { /* 状态回写失败不影响本次回复，但下次会沿用旧游标 */ }
      }
    }
    return {
      ok: true,
      status,
      durationMs: Date.now() - startedAt,
      profile,
      profileKind: 'mobile-offline',
      conversationId: st.conversationId,
      sectionId: st.sectionId,
      questionId: st.questionId,
      localMessageId: st.localMessageId,
      messageId: st.messageId,
      messageIndex: st.messageIndex,
      assistantMessageIndex: st.assistantMessageIndex,
      lastMessageIndex: st.lastMessageIndex,
      text: st.text.trim() || st.brief || '',
      brief: st.brief,
      toolCalls: st.toolCalls,
      finishReason: st.finishReason,
      done: st.done,
      events: st.events,
      ...(captureRaw ? { raw } : {}),
      ...(androidWire ? {
        android: {
          eeEntryId: androidWire.eeEntryId,
          requestNonceB64: androidWire.requestNonceB64,
          requestTicket: androidWire.requestTicket,
          traceId: androidWire.traceId,
          wireBodyLength: androidWire.wireBodyLength,
          responseEncrypted: Boolean(respNonce),
          signedHeaders: androidWire.signedHeaders,
        },
      } : {}),
    };
  } catch (e) {
    if (e && typeof e === 'object') {
      if (!Number.isFinite(Number(e.responseBytes))) e.responseBytes = Buffer.byteLength(raw || '', 'utf8');
      if (!Number.isFinite(Number(e.latencyMs))) e.latencyMs = Date.now() - startedAt;
      if (!e.endpoint) e.endpoint = '/chat/completion';
      if (!e.transport) e.transport = 'mobile-offline';
      if (!e.httpStatus && status) e.httpStatus = status;
    }
    if (signal?.aborted || e?.code === 'CLIENT_ABORTED') throw clientAbortError(e);
    if (e instanceof MobileOfflineError || e instanceof DcdHttpError || e instanceof DcdTimeoutError) throw e;
    if (ac.signal.aborted) throw new DcdTimeoutError(timeoutMs, acc.state);
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onExternalAbort);
  }
}
