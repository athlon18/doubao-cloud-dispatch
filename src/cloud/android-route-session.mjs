// Android 移动端线路会话生成器。
// 与 iOS 线路同源思路：账号池里已通过扫码/手机验证码登录的 Cookie 就是移动端登录态，sessionid
// 作为 x-Tt-Token；设备身份（deviceId/iid）按线路独立生成，请求 query 按新身份重建。Android
// 的 ee.info 不再从真机导出，而是实时调用 keyhub 握手按账号 UID 生成短票 + 长票条目，并交给
// 部署机上的原生动态签名侧车生成七个动态头。生成结果写入独立 mobile-android-<suffix>.json（0600）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeCookieInput } from './cookies.mjs';
import { buildMobileQueryEntries } from './mobile-protocol.mjs';
import { parseBundleDateMs, saveMobileOfflineBundle, validateMobileOfflineBundle } from './mobile-offline.mjs';
import { fetchAccountUidForSession, sessionIdFromCookieHeader } from './mobile-route-session.mjs';
import { generateAndroidKeyhubEeInfo } from './android-keyhub.mjs';

export const ANDROID_TEMPLATE_FILE = 'mobile-android.json';
export const ANDROID_ROUTE_TTL_DAYS = 30;
export const ANDROID_MOBILE_USER_AGENT = 'com.larus.nova/16020040 (Linux; U; Android 12; zh_CN; 2107119DC; Build/SKQ1.220213.001; Cronet/TTNetVersion:54e7c344 2026-11-26 QuicVersion:a02c7990 2026-11-23)';

function genNumericId(length = 16) {
  const n = Math.max(1, Math.trunc(Number(length) || 16));
  let out = String(crypto.randomInt(1, 10));
  for (let i = 1; i < n; i++) out += String(crypto.randomInt(0, 10));
  return out;
}

function headerKey(headers, name) {
  const wanted = String(name).toLowerCase();
  return Object.keys(headers || {}).find((k) => String(k).toLowerCase() === wanted) || null;
}

function headerValue(headers, name) {
  const k = headerKey(headers, name);
  return k ? String(headers[k] ?? '') : '';
}

function setHeader(headers, name, value) {
  const existing = headerKey(headers, name);
  if (existing && existing !== name) delete headers[existing];
  headers[name] = String(value ?? '');
}

function decode16B(value, label) {
  const text = String(value ?? '').replace(/\s+/g, '');
  const raw = Buffer.from(text, 'base64');
  if (!text || raw.length !== 16) throw new Error(`${label} 必须是 16 字节 base64`);
  return raw;
}

/** 读取共享 Android 签名模板（默认 config 目录的 mobile-android.json）。 */
export function loadAndroidTemplateBundle(configDir, { templateFile = ANDROID_TEMPLATE_FILE } = {}) {
  const file = path.basename(String(templateFile || ANDROID_TEMPLATE_FILE));
  if (!/^mobile-android[A-Za-z0-9._-]*\.json$/.test(file)) throw new Error('Android 模板文件名不合法');
  const abs = path.join(configDir, file);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (err) {
    throw Object.assign(new Error(`缺少 Android 签名模板 ${file}：${err?.code === 'ENOENT' ? '文件不存在' : String(err?.message || err)}`), { statusCode: 409 });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error(`Android 签名模板 ${file} 不是 JSON 对象`), { statusCode: 409 });
  }
  if (parsed.profile && parsed.profile !== 'android') {
    throw Object.assign(new Error(`模板 ${file} 不是 Android 会话包`), { statusCode: 400 });
  }
  if (!parsed.headers || typeof parsed.headers !== 'object' || Array.isArray(parsed.headers)) {
    throw Object.assign(new Error(`Android 签名模板 ${file} 缺少 headers 快照`), { statusCode: 409 });
  }
  try {
    decode16B(parsed?.android?.kdf?.hmacKeyB64, 'android.kdf.hmacKeyB64');
    decode16B(parsed?.android?.kdf?.aesKeyB64, 'android.kdf.aesKeyB64');
  } catch (err) {
    throw Object.assign(new Error(`Android 签名模板 ${file} 的 KDF 材料无效：${err.message}`), { statusCode: 409 });
  }
  const signer = parsed?.android?.signer;
  if (!signer || typeof signer !== 'object' || Array.isArray(signer) || !String(signer.command || '').trim()) {
    throw Object.assign(new Error(`Android 签名模板 ${file} 缺少原生签名侧车配置（android.signer）`), { statusCode: 409 });
  }
  if (signer.args !== undefined && !Array.isArray(signer.args)) {
    throw Object.assign(new Error(`Android 签名模板 ${file} 的 android.signer.args 必须是数组`), { statusCode: 409 });
  }
  return parsed;
}

export function buildAndroidQueryUrlFromIdentity(templateBundle, identity) {
  const endpoint = String(templateBundle?.endpoint || '').trim() || (() => {
    try {
      const u = new URL(String(templateBundle?.url || ''));
      return `${u.origin}${u.pathname}`;
    } catch {
      return 'https://api0-normal-gl.doubao.com/chat/completion';
    }
  })();
  const entries = buildMobileQueryEntries('android', { mobileIdentity: identity }).map(([k, v]) => [String(k), String(v ?? '')]);
  const qs = new URLSearchParams(entries).toString();
  return qs ? `${endpoint}?${qs}` : endpoint;
}

/**
 * 用共享 Android 模板 + 账号当前登录态生成 Android 线路 bundle。
 * - 账号 Cookie 的 sessionid 作为 x-Tt-Token；Cookie 本身写入 Cookie 头。
 * - 每条线路生成独立 deviceId/iid，并用该 deviceId 向 keyhub 握手生成该账号的 ee.info 短/长票。
 * - 模板里的旧 Cookie、旧 ee.info、旧 query 不会带入新线路。
 */
export async function buildAndroidBundleFromAccount({
  templateBundle,
  cookieHeader,
  uid,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  ttlDays = ANDROID_ROUTE_TTL_DAYS,
  timeoutMs = 15000,
} = {}) {
  if (!templateBundle || typeof templateBundle !== 'object') throw new Error('缺少 Android 签名模板（mobile-android.json）');
  if (!templateBundle.headers || typeof templateBundle.headers !== 'object') throw new Error('Android 签名模板缺少 headers 快照');
  if (!templateBundle?.android?.kdf?.hmacKeyB64 || !templateBundle?.android?.kdf?.aesKeyB64) {
    throw new Error('Android 签名模板缺少 KDF 材料（android.kdf）');
  }
  if (!templateBundle?.android?.signer?.command) throw new Error('Android 签名模板缺少原生签名侧车配置（android.signer）');
  const normalizedCookie = normalizeCookieInput(cookieHeader || '');
  const { sessionId, header } = sessionIdFromCookieHeader(normalizedCookie.header || cookieHeader);
  if (!sessionId) throw Object.assign(new Error('账号 Cookie 中没有 sessionid，请先扫码或手机验证码登录'), { statusCode: 400 });
  if (!normalizedCookie.header) throw Object.assign(new Error('账号缺少登录 Cookie，请先扫码或手机验证码登录'), { statusCode: 400 });
  let realUid = String(uid || '').trim();
  if (!realUid) realUid = (await fetchAccountUidForSession(normalizedCookie.header, { fetchImpl })).uid;
  if (!/^\d{5,24}$/.test(realUid)) throw Object.assign(new Error('账号 UID 格式无效，无法生成 Android 线路'), { statusCode: 400 });

  const bundle = JSON.parse(JSON.stringify(templateBundle));
  const templateIdentity = bundle.identity && typeof bundle.identity === 'object' ? bundle.identity : {};
  const deviceId = genNumericId(16);
  const iid = genNumericId(16);
  const identity = { ...templateIdentity, uid: realUid, deviceId, iid };
  bundle.version = 1;
  bundle.profile = 'android';
  bundle.identity = identity;
  bundle.headers = bundle.headers && typeof bundle.headers === 'object' ? bundle.headers : {};
  setHeader(bundle.headers, 'Cookie', normalizedCookie.header);
  setHeader(bundle.headers, 'X-Tt-Token', sessionId);
  // 移除模板可能残留的旧 query，按新身份重建，避免 uid/device_id 与身份串台。
  delete bundle.url;
  delete bundle.queryEntries;
  delete bundle.queryOptions;
  bundle.endpoint = String(templateBundle.endpoint || '').trim() || (() => {
    try {
      const u = new URL(String(templateBundle.url || ''));
      return `${u.origin}${u.pathname}`;
    } catch {
      return 'https://api0-normal-gl.doubao.com/chat/completion';
    }
  })();
  bundle.url = buildAndroidQueryUrlFromIdentity(bundle, identity);
  // 清空模板可能带入的旧会话游标，线路首次派发重新建会话。
  bundle.conversationId = '';
  bundle.lastSectionId = '';
  bundle.lastMessageIndex = 0;
  bundle.needCreateConversation = false;

  const nowMs = Number(now);
  const ee = await generateAndroidKeyhubEeInfo({
    did: deviceId,
    uid: realUid,
    hmacKeyB64: templateBundle.android.kdf.hmacKeyB64,
    aesKeyB64: templateBundle.android.kdf.aesKeyB64,
    fetchImpl,
    nowMs,
    timeoutMs,
  });
  bundle.android = {
    ...templateBundle.android,
    eeInfo: ee.entries,
    autoRefresh: true,
    eeRefreshedAt: new Date(nowMs).toISOString(),
  };
  delete bundle.android.template;
  bundle.capturedAt = new Date(nowMs).toISOString();
  bundle.generatedAt = new Date(nowMs).toISOString();
  const expiresMs = nowMs + Math.max(1, Number(ttlDays) || ANDROID_ROUTE_TTL_DAYS) * 86400000;
  bundle.expiresAt = new Date(expiresMs).toISOString();
  return { bundle, uid: realUid, deviceId, iid, sessionIdLength: sessionId.length, expiresAt: bundle.expiresAt, eeMeta: ee.meta };
}

export function uniqueAndroidBundleFileForAccount(accountId, { configDir, usedBy = [] } = {}) {
  const raw = String(accountId || '').replace(/^acc_/, '');
  const suffix = raw.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || crypto.randomBytes(4).toString('hex');
  let file = `mobile-android-${suffix}.json`;
  const used = new Set((usedBy || []).map((u) => String(u || '')));
  const exists = (f) => {
    try { return fs.existsSync(path.join(configDir, f)); } catch { return false; }
  };
  if (file === ANDROID_TEMPLATE_FILE || used.has(file) || exists(file)) {
    file = `mobile-android-${suffix}-${crypto.randomBytes(3).toString('hex')}.json`;
  }
  return file;
}

/** 写盘前统一校验；校验失败不会覆盖现有文件。 */
export function saveGeneratedAndroidBundle(bundle, file, { env = process.env } = {}) {
  if (!/^mobile-android[A-Za-z0-9._-]*\.json$/.test(String(file || ''))) throw new Error('Android 线路文件名不合法');
  validateMobileOfflineBundle('android', bundle, { file });
  if (parseBundleDateMs(bundle?.expiresAt) !== null && parseBundleDateMs(bundle.expiresAt) <= Date.now()) {
    throw new Error('生成的 Android 线路已过期，请检查系统时间');
  }
  return saveMobileOfflineBundle(bundle, { file, env });
}
