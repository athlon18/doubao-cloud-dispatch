#!/usr/bin/env node
// 把一次性抓到的 Android / iOS 原生工作请求导入为「脱机会话包」（0600，不入库）。
// 仅支持离线协议重放/续聊，不驱动 UI、不做 OCR。
// 用法：
//   node scripts/import-mobile-offline.mjs --profile ios --capture /path/ios_capture.json \
//     [--body /path/chat-body.json] [--ticket-guard /path/ios-ticket-material.json] [--key-index 0] \
//     [--pb-template /path/ios_grace_pb.json] \
//     [--expires-at <ISO8601> | --ttl-days <n>] [--captured-at <ISO8601>]
//   node scripts/import-mobile-offline.mjs --profile android --capture /path/android_full.json \
//     [--android-material /path/android-offline-material.json]
// 抓包需包含最终 URL、完整 header 值（含 Cookie）与 body；只有 headerNames 的拦截层日志无法导入。
// capture 支持：{req:{url,headers}}、{url,headers}、Frida 事件数组（取最后一条含 hdr 的 headers/url）、
//               {events:[...]}、{payload:{data:{url,headers}}}；body 可来自 --body 或 capture.body。
// --pb-template 接受原始 PB（hex/base64）、{"pb":"<hex>"} JSON 或含 pbTemplateB64 的 JSON；
// 写入会话包前会校验长度并保持 0600 权限，模板本身不包含 Cookie。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  saveMobileOfflineBundle,
  loadMobileOfflineBundle,
  validateMobileOfflineBundle,
  parseBundleDateMs,
  DEFAULT_MOBILE_ENDPOINT,
} from '../src/cloud/mobile-offline.mjs';

const HOP_BY_HOP = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'expect', 'te', 'proxy-connection', 'keep-alive',
]);

export function parseAppleHeaders(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line === '{' || line === '}') continue;
    const m = line.match(/^"?([^"=]+)"?\s*=\s*(.*?);?$/);
    if (!m) continue;
    let v = m[2].trim();
    if (v.endsWith(';')) v = v.slice(0, -1).trim();
    if (v.startsWith('"') && v.endsWith('"')) {
      try { v = JSON.parse(v); } catch { v = v.slice(1, -1); }
    }
    out[m[1].trim()] = v;
  }
  return out;
}

export function normalizeHeaders(h) {
  if (!h) return {};
  if (typeof h === 'string') {
    const s = h.trim();
    if (s.startsWith('{') || s.startsWith('[')) {
      try { return normalizeHeaders(JSON.parse(s)); } catch { /* Apple NSDictionary 文本 */ }
    }
    return filterHeaders(parseAppleHeaders(s));
  }
  if (Array.isArray(h)) {
    const out = {};
    for (const pair of h) {
      if (Array.isArray(pair) && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
      else if (pair && typeof pair === 'object' && 'name' in pair && 'value' in pair) out[String(pair.name)] = String(pair.value);
    }
    return filterHeaders(out);
  }
  if (typeof h === 'object') {
    return filterHeaders(Object.fromEntries(Object.entries(h).map(([k, v]) => [String(k), String(v)])));
  }
  return {};
}

function filterHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (HOP_BY_HOP.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out;
}

function collectEvents(capture) {
  if (Array.isArray(capture)) return capture;
  if (Array.isArray(capture?.events)) return capture.events;
  if (Array.isArray(capture?.items)) return capture.items;
  return [];
}

function fromFlatObject(obj) {
  if (obj?.req?.url) return { url: String(obj.req.url), headers: normalizeHeaders(obj.req.headers) };
  if (obj?.request?.url) return { url: String(obj.request.url), headers: normalizeHeaders(obj.request.headers ?? obj.request.header) };
  if (obj?.url && obj?.headers) return { url: String(obj.url), headers: normalizeHeaders(obj.headers) };
  return null;
}

export function extractUrlAndHeaders(capture) {
  const direct = fromFlatObject(capture);
  if (direct?.url) return direct;
  const events = collectEvents(capture);
  let found = null;
  for (const ev of events) {
    const x = fromFlatObject(ev);
    if (x?.url) found = x;
  }
  if (found) return found;
  // Android hook envelope: { payload: { data: { url, headers } } }
  const d = capture?.payload?.data || capture?.data || capture?.request;
  if (d?.url) {
    if (!d.headers) throw new Error('抓包只有 headerNames/没有 header 值，需要包含完整 header 值的最终请求抓包');
    return { url: String(d.url), headers: normalizeHeaders(d.headers) };
  }
  throw new Error('无法识别抓包格式：需要 {url, headers}、iOS {req:{url,headers}} 或含 hdr 事件的抓包数组');
}

export function extractBodyFromCapture(capture) {
  if (capture?.body !== undefined) return capture.body;
  if (capture?.req?.body !== undefined) return capture.req.body;
  const events = collectEvents(capture);
  let found;
  for (const ev of events) {
    if (ev?.body !== undefined) found = ev.body;
    else if (ev?.req?.body !== undefined) found = ev.req.body;
  }
  return found;
}

export function parseBodyState(body) {
  if (body === undefined || body === null || body === '') return {};
  let obj = body;
  if (typeof body === 'string') {
    try { obj = JSON.parse(body); } catch { return {}; }
  }
  if (!obj || typeof obj !== 'object') return {};
  const cm = obj.client_meta && typeof obj.client_meta === 'object' ? obj.client_meta : {};
  const state = {};
  if (cm.conversation_id) state.conversationId = String(cm.conversation_id);
  if (cm.last_section_id) state.lastSectionId = String(cm.last_section_id);
  if (cm.last_message_index !== undefined && cm.last_message_index !== null && Number.isFinite(Number(cm.last_message_index))) {
    state.lastMessageIndex = Number(cm.last_message_index);
  }
  const ncc = obj?.option?.need_create_conversation ?? obj?.need_create_conversation;
  if (ncc !== undefined) state.needCreateConversation = Boolean(ncc);
  return state;
}

function headerValue(headers, name) {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) if (k.toLowerCase() === target) return String(v);
  return '';
}

function tsSignReeFromHeaders(headers) {
  const b64 = headerValue(headers, 'bd-ticket-guard-client-data');
  if (!b64) return '';
  try {
    const cd = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    return typeof cd.ts_sign_ree === 'string' ? cd.ts_sign_ree : '';
  } catch { return ''; }
}

export function extractTicketGuard({ capture, headers, ticketMaterial, keyIndex = 0 } = {}) {
  const source = ticketMaterial || capture?.ticketGuard;
  if (!source || typeof source !== 'object') return null;
  let hmacKeyB64 = source.hmacKeyB64 ? String(source.hmacKeyB64) : '';
  if (!hmacKeyB64 && Array.isArray(source.hmacKeysB64)) {
    const idx = Number(keyIndex);
    hmacKeyB64 = String(source.hmacKeysB64[idx] || '');
  }
  const tsSignRee = String(source.tsSignRee || tsSignReeFromHeaders(headers) || '');
  if (!hmacKeyB64 || !tsSignRee) return null;
  return {
    algorithm: String(source.algorithm || 'HMAC-SHA256'),
    keyType: String(source.keyType || 'REE'),
    hmacKeyB64,
    tsSignRee,
  };
}

function identityFromUrl(url) {
  const q = new URL(url).searchParams;
  return {
    uid: q.get('uid') || '',
    deviceId: q.get('device_id') || '',
    iid: q.get('iid') || '',
    klinkEgdi: q.get('klink_egdi') || '',
    flowProcessId: q.get('flow_process_id') || '',
  };
}

export function normalizePbTemplateInput(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value).toString('base64');
  }
  if (value && typeof value === 'object') {
    for (const key of ['pbTemplateB64', 'pb', 'pbHex', 'hex', 'data']) {
      if (value[key] !== undefined && value[key] !== null && value[key] !== '') return normalizePbTemplateInput(value[key]);
    }
    throw new Error('pb template JSON 需要包含 pb（hex）或 pbTemplateB64 字段');
  }
  if (typeof value !== 'string') throw new Error('pb template 必须是 Buffer、hex/base64 字符串或 JSON 对象');
  const text = value.trim();
  if (!text) throw new Error('pb template 为空');
  if (text.startsWith('{')) {
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    if (parsed) return normalizePbTemplateInput(parsed);
  }
  if (/^[0-9a-fA-F]+$/.test(text) && text.length % 2 === 0) {
    return Buffer.from(text, 'hex').toString('base64');
  }
  const normalized = text.replace(/\s+/g, '');
  const raw = Buffer.from(normalized, 'base64');
  if (!raw.length || raw.toString('base64').replace(/=+$/, '') !== normalized.replace(/=+$/, '')) {
    throw new Error('pb template 不是合法 hex 或 base64');
  }
  return raw.toString('base64');
}

export function buildBundleFromCapture({
  profile,
  capture,
  body,
  ticketMaterial,
  pbTemplate,
  androidMaterial,
  keyIndex = 0,
  conversationId,
  lastSectionId,
  lastMessageIndex,
  needCreateConversation,
  capturedAt,
  expiresAt,
  ttlDays,
  now = Date.now(),
} = {}) {
  if (profile !== 'ios' && profile !== 'android') throw new Error('--profile must be ios or android');
  const { url, headers } = extractUrlAndHeaders(capture);
  if (!Object.keys(headers).length) throw new Error('抓包 headers 为空，无法生成脱机会话包');
  if (!headerValue(headers, 'cookie')) throw new Error('抓包缺少 Cookie 头，无法生成带登录态的脱机会话包');
  const u = new URL(url);
  const captureMeta = capture && typeof capture === 'object' && !Array.isArray(capture) ? capture : {};
  const captureTime = capturedAt !== undefined && capturedAt !== '' ? capturedAt : (captureMeta.capturedAt || new Date(now).toISOString());
  const bundle = {
    version: 1,
    profile,
    endpoint: u.origin + u.pathname || DEFAULT_MOBILE_ENDPOINT,
    url,
    identity: identityFromUrl(url),
    headers,
    capturedAt: captureTime,
  };
  const explicitExpiry = expiresAt !== undefined && expiresAt !== '' ? expiresAt : captureMeta.expiresAt;
  if (explicitExpiry !== undefined && explicitExpiry !== null && explicitExpiry !== '') {
    bundle.expiresAt = explicitExpiry;
  } else if (ttlDays !== undefined && ttlDays !== '' && Number(ttlDays) > 0) {
    const baseMs = parseBundleDateMs(captureTime) ?? now;
    bundle.expiresAt = new Date(baseMs + Number(ttlDays) * 86400000).toISOString();
  }
  if (profile === 'ios') {
    const ticketGuard = extractTicketGuard({ capture, headers, ticketMaterial, keyIndex });
    if (!ticketGuard) {
      throw new Error('iOS 脱机会话包需要 ticketGuard：请用 --ticket-guard 提供 hmacKeyB64/tsSignRee，或提供含 hmacKeysB64 的签名材料 + 抓包里的 bd-ticket-guard-client-data');
    }
    bundle.ticketGuard = ticketGuard;
    if (pbTemplate !== undefined && pbTemplate !== null && pbTemplate !== '') {
      bundle.pbTemplateB64 = normalizePbTemplateInput(pbTemplate);
    }
  }
  if (profile === 'android' && androidMaterial !== undefined && androidMaterial !== null) {
    bundle.android = androidMaterial;
  }
  const state = {
    ...parseBodyState(body !== undefined ? body : extractBodyFromCapture(capture)),
  };
  if (conversationId !== undefined && conversationId !== '') state.conversationId = String(conversationId);
  if (lastSectionId !== undefined && lastSectionId !== '') state.lastSectionId = String(lastSectionId);
  if (lastMessageIndex !== undefined && lastMessageIndex !== '' && Number.isFinite(Number(lastMessageIndex))) state.lastMessageIndex = Number(lastMessageIndex);
  if (needCreateConversation !== undefined) state.needCreateConversation = Boolean(needCreateConversation);
  Object.assign(bundle, state);
  validateMobileOfflineBundle(profile, bundle);
  return bundle;
}

function parseArgs(argv) {
  const out = { file: '', keyIndex: 0 };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--profile') out.profile = argv[++i];
    else if (t === '--capture') out.capture = argv[++i];
    else if (t === '--out') out.file = argv[++i];
    else if (t === '--body') out.bodyFile = argv[++i];
    else if (t === '--ticket-guard') out.ticketGuardFile = argv[++i];
    else if (t === '--pb-template') out.pbTemplateFile = argv[++i];
    else if (t === '--android-material') out.androidMaterialFile = argv[++i];
    else if (t === '--key-index') out.keyIndex = Number(argv[++i]);
    else if (t === '--conversation-id') out.conversationId = argv[++i];
    else if (t === '--last-section-id') out.lastSectionId = argv[++i];
    else if (t === '--last-message-index') out.lastMessageIndex = argv[++i];
    else if (t === '--need-create-conversation') out.needCreateConversation = true;
    else if (t === '--no-need-create-conversation') out.needCreateConversation = false;
    else if (t === '--captured-at') out.capturedAt = argv[++i];
    else if (t === '--expires-at') out.expiresAt = argv[++i];
    else if (t === '--ttl-days') out.ttlDays = Number(argv[++i]);
    else if (t === '--help' || t === '-h') out.help = true;
    else throw new Error(`unknown argument: ${t}`);
  }
  return out;
}

function readJsonMaybe(file) {
  if (!file) return undefined;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.profile || !args.capture) {
    console.error('usage: import-mobile-offline.mjs --profile ios|android --capture <capture.json> [--body <body.json>] [--ticket-guard <material.json>] [--pb-template <pb-hex-or-json>] [--key-index 0] [--out <bundle.json>] [--captured-at <ISO8601>] [--expires-at <ISO8601>] [--ttl-days <n>]');
    process.exit(args.help ? 0 : 2);
  }
  const capture = readJsonMaybe(args.capture);
  const body = readJsonMaybe(args.bodyFile);
  const ticketMaterial = readJsonMaybe(args.ticketGuardFile);
  const pbTemplate = args.pbTemplateFile ? fs.readFileSync(args.pbTemplateFile, 'utf8') : undefined;
  const androidMaterial = readJsonMaybe(args.androidMaterialFile);
  const bundle = buildBundleFromCapture({
    profile: args.profile,
    capture,
    body,
    ticketMaterial,
    pbTemplate,
    androidMaterial,
    keyIndex: args.keyIndex,
    conversationId: args.conversationId,
    lastSectionId: args.lastSectionId,
    lastMessageIndex: args.lastMessageIndex,
    needCreateConversation: args.needCreateConversation,
    capturedAt: args.capturedAt,
    expiresAt: args.expiresAt,
    ttlDays: args.ttlDays,
  });
  const file = saveMobileOfflineBundle(bundle, { file: args.file || undefined });
  // 回读校验一次，确认写盘内容与 0600 权限都能被运行时加载。
  const loaded = loadMobileOfflineBundle(args.profile, { file, allowExpired: true });
  const stat = fs.statSync(file);
  console.log(JSON.stringify({
    ok: true,
    profile: loaded.profile,
    file,
    mode: (stat.mode & 0o777).toString(8),
    headers: Object.keys(loaded.headers).length,
    hasCookie: Boolean(headerValue(loaded.headers, 'cookie')),
    hasTicketGuard: Boolean(loaded.ticketGuard?.hmacKeyB64 && loaded.ticketGuard?.tsSignRee),
    hasPbTemplate: Boolean(loaded.pbTemplateB64),
    hasAndroidMaterial: Boolean(loaded.android?.eeInfo?.length && loaded.android?.kdf && loaded.android?.signer),
    conversationId: loaded.conversationId || '',
    lastMessageIndex: loaded.lastMessageIndex ?? null,
    needCreateConversation: loaded.needCreateConversation ?? null,
    capturedAt: loaded.capturedAt || null,
    expiresAt: loaded.expiresAt || null,
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch (e) { console.error('import failed: ' + e.message); process.exit(1); }
}