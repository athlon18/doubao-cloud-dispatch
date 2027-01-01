// iOS 移动端线路会话生成器。
// 输入是账号池中已经通过扫码/手机验证码登录得到的账号 Cookie；不要求再次扫码或导入「真机离线包」。
// 原理：x-Tt-Token 就是该账号 Cookie 中的 sessionid；iPad 端请求模板（pbTemplateB64 /
// ticketGuard / 原生安全头）为所有账号共用，按账号替换登录态与移动端设备身份后即可生成该账号的
// mobile-ios-<suffix>.json（0600）。签名算法与请求构造仍复用 mobile-offline/ios-grace。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeCookieInput } from './cookies.mjs';
import { buildMobileQueryEntries } from './mobile-protocol.mjs';
import { parseBundleDateMs, saveMobileOfflineBundle, validateMobileOfflineBundle } from './mobile-offline.mjs';

export const IOS_TEMPLATE_FILE = 'mobile-ios.json';
export const IOS_ROUTE_TTL_DAYS = 30;
export const IOS_MOBILE_USER_AGENT = 'Grace 16.2.1 rv:16020101 (iPad; iPadOS 15.7.7; zh_CN) Cronet';
const ACCOUNT_INFO_URL = 'https://www.doubao.com/passport/account/info/v2/?aid=582478';
const ACCOUNT_INFO_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

function genNumericId(length = 16) {
  const n = Math.max(1, Math.trunc(Number(length) || 16));
  let out = String(crypto.randomInt(1, 10));
  for (let i = 1; i < n; i++) out += String(crypto.randomInt(0, 10));
  return out;
}

function headerValue(headers, name) {
  const wanted = String(name).toLowerCase();
  const hit = Object.entries(headers || {}).find(([k]) => String(k).toLowerCase() === wanted);
  return hit ? String(hit[1] ?? '') : '';
}

function setHeader(headers, name, value) {
  const wanted = String(name).toLowerCase();
  for (const k of Object.keys(headers)) {
    if (String(k).toLowerCase() === wanted) delete headers[k];
  }
  headers[name] = String(value);
}

/** 从账号 Cookie 中取登录 sessionid（优先 sessionid，其次 sessionid_ss）。 */
export function sessionIdFromCookieHeader(cookieHeader) {
  let normalized;
  try { normalized = normalizeCookieInput(cookieHeader); } catch { normalized = null; }
  const cookies = normalized?.cookies || {};
  const sid = String(cookies.sessionid || cookies.sessionid_ss || '').trim();
  return { sessionId: sid, cookies, header: normalized?.header || String(cookieHeader || '').trim() };
}

/**
 * 用账号现有登录 Cookie 读取账号 UID（/passport/account/info/v2）。
 * 只返回数字 UID 与脱敏字段，不打印/落盘任何 Cookie。
 */
export async function fetchAccountUidForSession(cookieHeader, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
} = {}) {
  const normalized = normalizeCookieInput(cookieHeader);
  if (!normalized.header) throw Object.assign(new Error('账号缺少登录 Cookie，请先扫码或手机验证码登录'), { statusCode: 400 });
  let res;
  try {
    res = await fetchImpl(ACCOUNT_INFO_URL, {
      method: 'GET',
      headers: {
        'User-Agent': ACCOUNT_INFO_UA,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.doubao.com/',
        Cookie: normalized.header,
      },
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch (err) {
    throw Object.assign(new Error(`读取账号 UID 失败：${String(err?.message || err).slice(0, 160)}`), { statusCode: 502 });
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  const data = json?.data || {};
  const uid = String(data.user_id_str ?? data.user_id ?? data.uid ?? '').trim();
  if (res.status !== 200 || !uid || !/^\d{5,24}$/.test(uid)) {
    const desc = data.description || data.message || json?.message || '';
    throw Object.assign(new Error(`账号登录态无效或已过期，请先扫码或手机验证码登录后再生成 iOS 线路${desc ? `（${String(desc).slice(0, 80)}）` : ''}`), { statusCode: 400 });
  }
  return { uid };
}

export function buildIosQueryUrlFromIdentity(templateBundle, identity) {
  const endpoint = String(templateBundle?.endpoint || '').trim() || (() => {
    try { const u = new URL(String(templateBundle?.url || '')); return `${u.origin}${u.pathname}`; } catch { return 'https://api-normal.doubao.com/chat/completion'; }
  })();
  const entries = buildMobileQueryEntries('ios', { mobileIdentity: identity }).map(([k, v]) => [String(k), String(v ?? '')]);
  const qs = new URLSearchParams(entries).toString();
  return qs ? `${endpoint}?${qs}` : endpoint;
}

/**
 * 以共享 iPad 签名模板 + 账号当前登录态生成 iOS 线路 bundle。
 * - 模板提供 pbTemplateB64、ticketGuard、全部原生安全头（不含模板账号的登录态）。
 * - 账号提供 Cookie/sessionid 与真实 UID；设备 deviceId/iid 为每个线路单独随机生成。
 * - 不复制模板账号的 Cookie/x-Tt-Token；url 按新身份重建，避免 query 与身份串台。
 */
export async function buildIosBundleFromAccount({
  templateBundle,
  cookieHeader,
  uid,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  ttlDays = IOS_ROUTE_TTL_DAYS,
} = {}) {
  if (!templateBundle || typeof templateBundle !== 'object') throw new Error('缺少 iOS 签名模板（mobile-ios.json）');
  if (!templateBundle.pbTemplateB64 || !templateBundle.ticketGuard?.hmacKeyB64 || !templateBundle.ticketGuard?.tsSignRee) {
    throw new Error('iOS 签名模板不完整：缺少 pbTemplateB64 或 ticketGuard 材料');
  }
  const { sessionId, header } = sessionIdFromCookieHeader(cookieHeader);
  if (!sessionId) throw Object.assign(new Error('账号 Cookie 中没有 sessionid，请先扫码或手机验证码登录'), { statusCode: 400 });
  let realUid = String(uid || '').trim();
  if (!realUid) realUid = (await fetchAccountUidForSession(header, { fetchImpl })).uid;
  if (!/^\d{5,24}$/.test(realUid)) throw Object.assign(new Error('账号 UID 格式无效，无法生成 iOS 线路'), { statusCode: 400 });

  const bundle = JSON.parse(JSON.stringify(templateBundle));
  const templateIdentity = bundle.identity && typeof bundle.identity === 'object' ? bundle.identity : {};
  const deviceId = genNumericId(16);
  const iid = genNumericId(16);
  const identity = {
    ...templateIdentity,
    uid: realUid,
    deviceId,
    iid,
  };
  bundle.profile = 'ios';
  bundle.identity = identity;
  bundle.headers = bundle.headers && typeof bundle.headers === 'object' ? bundle.headers : {};
  // 每个账号只替换登录态与账号身份；ticketGuard/pbTemplate/安全头继续使用共享模板。
  setHeader(bundle.headers, 'Cookie', header);
  setHeader(bundle.headers, 'X-SS-Cookie', header);
  setHeader(bundle.headers, 'x-Tt-Token', sessionId);
  setHeader(bundle.headers, 'x-tt-token-supplement', '');
  // 模板可能带 main 账号的 query，必须按新身份重建，不能沿用。
  delete bundle.url;
  delete bundle.queryEntries;
  bundle.endpoint = String(templateBundle.endpoint || '').trim() || (() => {
    try { const u = new URL(String(templateBundle.url || '')); return `${u.origin}${u.pathname}`; } catch { return 'https://api-normal.doubao.com/chat/completion'; }
  })();
  bundle.url = buildIosQueryUrlFromIdentity(bundle, identity);
  const nowMs = Number(now);
  const expiresMs = nowMs + Math.max(1, Number(ttlDays) || IOS_ROUTE_TTL_DAYS) * 86400000;
  if (!bundle.capturedAt) bundle.capturedAt = new Date(nowMs).toISOString();
  bundle.generatedAt = new Date(nowMs).toISOString();
  bundle.expiresAt = new Date(expiresMs).toISOString();
  setHeader(bundle.headers, 'doubao_device_type', 'iPad5,3');
  setHeader(bundle.headers, 'doubao_device_platform', 'ipad');
  setHeader(bundle.headers, 'doubao_device_brand', 'iPhone');
  setHeader(bundle.headers, 'doubao_os_version', '15.7.7');
  setHeader(bundle.headers, 'User-Agent', IOS_MOBILE_USER_AGENT);
  return { bundle, uid: realUid, deviceId, iid, sessionIdLength: sessionId.length };
}

/** 读取共享 iOS 签名模板（默认 config 目录的 mobile-ios.json）。 */
export function loadIosTemplateBundle(configDir, { templateFile = IOS_TEMPLATE_FILE } = {}) {
  const file = path.basename(String(templateFile || IOS_TEMPLATE_FILE));
  const abs = path.join(configDir, file);
  if (!/^mobile-ios[A-Za-z0-9._-]*\.json$/.test(file)) throw new Error('iOS 模板文件名不合法');
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (err) {
    throw Object.assign(new Error(`缺少 iOS 签名模板 ${file}：${err?.code === 'ENOENT' ? '文件不存在' : String(err?.message || err)}`), { statusCode: 409 });
  }
  // 模板自身的 expiresAt 不作为新线路的到期时间；只校验签名材料完整。
  if (parsed?.profile && parsed.profile !== 'ios') throw Object.assign(new Error(`模板 ${file} 不是 iOS 会话包`), { statusCode: 400 });
  return parsed;
}

export function uniqueIosBundleFileForAccount(accountId, { configDir, usedBy = [] } = {}) {
  const raw = String(accountId || '').replace(/^acc_/, '');
  const suffix = raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || crypto.randomBytes(4).toString('hex');
  let file = `mobile-ios-${suffix}.json`;
  const used = new Set((usedBy || []).map((u) => String(u || '')));
  const exists = (f) => {
    try { return fs.existsSync(path.join(configDir, f)); } catch { return false; }
  };
  if (file === IOS_TEMPLATE_FILE || used.has(file) || exists(file)) {
    file = `mobile-ios-${suffix}-${crypto.randomBytes(3).toString('hex')}.json`;
  }
  return file;
}

/** 写盘前统一校验；校验失败不会覆盖现有文件。 */
export function saveGeneratedIosBundle(bundle, file, { env = process.env } = {}) {
  if (!/^mobile-ios[A-Za-z0-9._-]*\.json$/.test(String(file || ''))) throw new Error('iOS 线路文件名不合法');
  validateMobileOfflineBundle('ios', bundle, { file });
  // 到期时间必须是未来时间，避免生成即过期。
  if (parseBundleDateMs(bundle?.expiresAt) !== null && parseBundleDateMs(bundle.expiresAt) <= Date.now()) {
    throw new Error('生成的 iOS 线路已过期，请检查系统时间');
  }
  return saveMobileOfflineBundle(bundle, { file, env });
}
