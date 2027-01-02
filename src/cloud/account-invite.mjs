// 豆包「小豆邀请」活动接口：按账号读取/生成小豆邀请码与奖励摘要。
// 2027-01-02 实测确认请求必须走小豆独立 App 身份（com.larus.doubaom / aid=1068172 / nova_ai 15.9.0），
// 且 create/redeem 需要带 Android 动态签名；仅用主 App 身份或普通 fetch 会返回 INVITATION_DISABLED / RISK_REJECTED。
// 只读查询使用 {get_only:true}；只有显式点击“生成邀请码”才会传 {get_only:false}，避免后台刷新悄悄消耗邀请机会。
import fs from 'node:fs';
import https from 'node:https';
import zlib from 'node:zlib';
import { prepareAndroidOfflineRequest, chacha20XorAtByteOffset } from './android-offline.mjs';
import { generateAndroidKeyhubEeInfo } from './android-keyhub.mjs';
import { buildMobileQueryEntries } from './mobile-protocol.mjs';
import { resolveMobileOfflineFile } from './mobile-offline.mjs';

export const XIAODOU_INVITE_HOST = 'https://api-normal.doubao.com';
export const XIAODOU_INVITE_PATH = '/alice/ug/campaign/onboarding/invite_code/create/';
export const XIAODOU_INVITE_REDEEM_PATH = '/alice/ug/campaign/onboarding/invite_code/redeem/';
export const XIAODOU_INVITE_AID = '1068172';
export const XIAODOU_INVITE_APP_NAME = 'nova_ai';
export const XIAODOU_INVITE_VERSION_CODE = '15090040';
export const XIAODOU_INVITE_VERSION_NAME = '15.9.0';
export const XIAODOU_INVITE_UA = 'com.larus.doubaom/15090040 (Linux; U; Android 12; zh_CN; 2107119DC; Build/SKQ1.220213.001; Cronet/TTNetVersion:54e7c344 2026-11-26 QuicVersion:a02c7990 2026-11-23)';
export const XIAODOU_INVITE_KEYHUB_APP_ID = XIAODOU_INVITE_AID;
export const XIAODOU_INVITE_PACKAGE = 'com.larus.doubaom';
export const XIAODOU_INVITE_NO_CODE = 710010101;
export const XIAODOU_INVITE_NOT_ELIGIBLE = 625002011;
export const XIAODOU_INVITE_DISABLED_PLACEHOLDER = '------';

// 小豆活动签名请求的 ee.info 短票缓存（按 uid + manifest 设备标识隔离，避免每次列表刷新都重新握手）。
const androidInviteEeCache = new Map();

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function numOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeExpireAt(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '';
    const ms = n < 1e11 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) && d.getUTCFullYear() >= 2000 ? d.toISOString() : '';
  }
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : '';
}

export function xiaodouInviteQuery(account = {}) {
  const deviceId = String(account?.identity?.deviceId || account?.identity?.iid || account?.id || '').trim();
  const params = new URLSearchParams({
    aid: XIAODOU_INVITE_AID,
    real_aid: XIAODOU_INVITE_AID,
    app_name: XIAODOU_INVITE_APP_NAME,
    version_code: XIAODOU_INVITE_VERSION_CODE,
    version_name: XIAODOU_INVITE_VERSION_NAME,
    manifest_version_code: XIAODOU_INVITE_VERSION_CODE,
    update_version_code: XIAODOU_INVITE_VERSION_CODE,
    device_platform: 'android',
    os: 'android',
    os_version: '12',
    os_api: '31',
    device_type: '2107119DC',
    device_brand: 'Xiaomi',
    language: 'zh',
    region: 'CN',
    sys_region: 'CN',
    pkg_type: 'release_version',
    channel: 'official',
    ac: 'wifi',
    ssmix: 'a',
    resolution: '1080*2252',
    dpi: '443',
  });
  if (deviceId) params.set('device_id', deviceId);
  return params.toString();
}

// 规范化小豆邀请接口响应，兼容驼峰/下划线字段，不把未知字段透传给前端。
export function normalizeXiaodouInviteResponse(json) {
  const root = asObject(json);
  const data = asObject(root.data);
  const summary = asObject(data.rewardSummary ?? data.reward_summary);
  const rawCode = String(data.code ?? '').trim();
  const resultCode = String(data.resultCode ?? data.result_code ?? '').trim();
  // 官方接口用 6 个短横线占位表示该账号当前不下发邀请码（result_code=INVITATION_DISABLED），
  // 不把占位符当成真实邀请码展示，也不要把它误判为“待生成”。
  const codeAvailable = Boolean(rawCode) && rawCode !== XIAODOU_INVITE_DISABLED_PLACEHOLDER;
  return {
    code: codeAvailable ? rawCode : '',
    code_available: codeAvailable,
    invitation_disabled: resultCode === 'INVITATION_DISABLED',
    expire_at: normalizeExpireAt(data.expireAt ?? data.expire_at),
    icon_url: String(data.iconUrl ?? data.icon_url ?? '').trim(),
    max_uses: numOrNull(data.maxUses ?? data.max_uses),
    remain: numOrNull(data.remain),
    result_code: resultCode,
    points_per_invite: numOrNull(summary.pointsPerInvite ?? summary.points_per_invite),
    total_granted_points: numOrNull(summary.totalGrantedPoints ?? summary.total_granted_points),
    share_title: String(data.shareTitle ?? data.share_title ?? '').trim(),
    share_subtitle: String(data.shareSubtitle ?? data.share_subtitle ?? '').trim(),
    share_text: String(data.shareText ?? data.share_text ?? '').trim(),
    share_url: String(data.shareUrl ?? data.share_url ?? '').trim(),
  };
}

export class XiaodouInviteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'XiaodouInviteError';
    this.code = code;
  }
}

// 从粘贴内容提取 6 位小豆邀请码：兼容纯邀请码、M- 分享 ID、官方分享链接与整段分享文案。
export function normalizeXiaodouInviteCodeInput(value) {
  const text = String(value ?? '').trim();
  if (!text) throw new XiaodouInviteError('XIAODOU_CODE_INVALID', '请输入小豆邀请码');
  let candidate = '';
  const urlMatch = text.match(/activity\.doubao\.com\/ug\/invite-share\/([A-Za-z0-9-]+)/i);
  if (urlMatch) candidate = urlMatch[1];
  if (!candidate && /^[A-Za-z0-9-]{6,20}$/.test(text)) candidate = text;
  if (!candidate) {
    const labelled = text.match(/(?:邀请码|invite\s*code)\s*[:：]?\s*([A-Za-z0-9-]{6,20})/i);
    if (labelled) candidate = labelled[1];
  }
  if (!candidate) {
    const bare = text.match(/(?<![A-Za-z0-9])(?:M-)?([A-Za-z0-9]{6})(?![A-Za-z0-9])/);
    if (bare) candidate = bare[1];
  }
  const code = String(candidate || '').trim().replace(/^M-/i, '').toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    throw new XiaodouInviteError('XIAODOU_CODE_INVALID', '邀请码格式不正确，应为 6 位字母数字');
  }
  return code;
}

function replaceInviteHeader(headers, name, value) {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name.toLowerCase()) delete headers[key];
  }
  headers[name] = String(value);
}

export function loadAndroidInviteBundle(account, env = process.env) {
  // 线路 enabled 只控制网关是否派发流量；小豆活动签名属于后台能力，
  // 线路停用后仍沿用该账号已保存的 Android 离线包，避免退回纯 HTTP 身份被风控拒绝。
  const routes = Array.isArray(account?.routes) ? account.routes : [];
  const route = routes.find((item) => item && item.profile === 'android' && item.offlineFile)
    || ((account?.profile === 'android' || account?.identity?.profile === 'android') && account?.offlineFile
      ? { profile: 'android', offlineFile: account.offlineFile } : null);
  if (!route?.offlineFile) return null;
  try {
    const file = resolveMobileOfflineFile(route.offlineFile, 'android', env);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function signerManifestPath(bundle, env = process.env) {
  if (env.DCD_ANDROID_SIGNER_MANIFEST) return String(env.DCD_ANDROID_SIGNER_MANIFEST).trim();
  const args = Array.isArray(bundle?.android?.signer?.args) ? bundle.android.signer.args.map(String) : [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--manifest' && args[i + 1]) return args[i + 1];
    if (args[i].startsWith('--manifest=')) return args[i].slice('--manifest='.length);
  }
  return '';
}

function readSignerBootstrapIdentity(bundle, env = process.env) {
  const manifest = signerManifestPath(bundle, env);
  if (!manifest) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    const deviceId = String(parsed?.bootstrap?.deviceId ?? '').trim();
    const installId = String(parsed?.bootstrap?.installId ?? '').trim();
    return { ...(deviceId ? { deviceId } : {}), ...(installId ? { iid: installId } : {}) };
  } catch {
    return {};
  }
}

function buildSignedInviteIdentity(bundle, env = process.env) {
  return { ...(bundle?.identity || {}), ...readSignerBootstrapIdentity(bundle, env) };
}

function canSignInviteBundle(bundle) {
  return Boolean(bundle && bundle.android && bundle.android.kdf && bundle.android.signer
    && /^\d{5,24}$/.test(String(bundle.identity?.uid || '')));
}

async function androidInviteEeInfo(bundle, { fetchImpl, nowMs = Date.now() }) {
  const uid = String(bundle.identity.uid);
  const did = String(bundle.identity.deviceId || '');
  const cacheKey = `${uid}:${did}:${XIAODOU_INVITE_KEYHUB_APP_ID}`;
  const nowSec = Math.floor(nowMs / 1000);
  const cached = androidInviteEeCache.get(cacheKey);
  if (Array.isArray(cached) && cached.some((e) => Number(e.type) === 1 && Number(e.expire) > nowSec + 300)) {
    return cached.map((entry) => ({ ...entry }));
  }
  const generated = await generateAndroidKeyhubEeInfo({
    did,
    uid,
    hmacKeyB64: bundle.android.kdf.hmacKeyB64,
    aesKeyB64: bundle.android.kdf.aesKeyB64,
    fetchImpl,
    nowMs,
    timeoutMs: 15000,
    appId: XIAODOU_INVITE_KEYHUB_APP_ID,
    userAgent: XIAODOU_INVITE_UA,
  });
  const entries = generated.entries.map((entry) => ({ ...entry }));
  androidInviteEeCache.set(cacheKey, entries);
  if (androidInviteEeCache.size > 32) {
    androidInviteEeCache.delete(androidInviteEeCache.keys().next().value);
  }
  return entries.map((entry) => ({ ...entry }));
}

function buildSignedInviteUrl(bundle, path, nowMs = Date.now()) {
  const map = new Map(buildMobileQueryEntries('android', { mobileIdentity: bundle.identity, rticket: nowMs })
    .map(([key, value]) => [key, String(value ?? '')]));
  for (const [key, value] of Object.entries({
    aid: XIAODOU_INVITE_AID,
    real_aid: XIAODOU_INVITE_AID,
    app_name: XIAODOU_INVITE_APP_NAME,
    version_code: XIAODOU_INVITE_VERSION_CODE,
    version_name: XIAODOU_INVITE_VERSION_NAME,
    manifest_version_code: XIAODOU_INVITE_VERSION_CODE,
    update_version_code: XIAODOU_INVITE_VERSION_CODE,
  })) map.set(key, value);
  const qs = [...map].map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');
  return `${XIAODOU_INVITE_HOST}${path}?${qs}`;
}

function postPreparedInviteJson(prepared, { timeoutMs = 20000 } = {}) {
  const target = new URL(prepared.url);
  return new Promise((resolve, reject) => {
    const req = https.request({
      protocol: 'https:',
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: 'POST',
      headers: prepared.headers,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          req.destroy(new XiaodouInviteError('XIAODOU_BAD_RESPONSE', '小豆邀请接口响应体过大'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          let buf = Buffer.concat(chunks);
          const nonce = res.headers['x-tt-e-p'];
          if (nonce && buf.length) {
            buf = chacha20XorAtByteOffset(prepared.android.sessionKey, Buffer.from(String(nonce).trim(), 'base64'), 0, buf);
          }
          const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
          if (buf.length && encoding === 'br') buf = zlib.brotliDecompressSync(buf);
          else if (buf.length && encoding === 'gzip') buf = zlib.gunzipSync(buf);
          else if (buf.length && encoding === 'deflate') buf = zlib.inflateSync(buf);
          const status = Number(res.statusCode || 0);
          if (status < 200 || status >= 300) {
            reject(new XiaodouInviteError('XIAODOU_HTTP', `小豆邀请接口 HTTP ${status}`));
            return;
          }
          let json = null;
          try { json = buf.length ? JSON.parse(buf.toString('utf8')) : null; } catch { /* 非 JSON */ }
          if (!json || typeof json !== 'object') {
            reject(new XiaodouInviteError('XIAODOU_BAD_RESPONSE', '小豆邀请接口返回无法解析'));
            return;
          }
          resolve(json);
        } catch (err) {
          reject(err instanceof XiaodouInviteError ? err : new XiaodouInviteError('XIAODOU_DECRYPT', `小豆邀请响应解密失败：${err?.message || err}`));
        }
      });
    });
    req.setTimeout(Math.max(1000, Number(timeoutMs) || 20000), () => {
      req.destroy(new XiaodouInviteError('XIAODOU_NETWORK', '小豆邀请接口连接超时'));
    });
    req.on('error', (err) => {
      reject(err instanceof XiaodouInviteError ? err : new XiaodouInviteError('XIAODOU_NETWORK', `小豆邀请接口连接失败：${err?.message || err}`));
    });
    req.end(prepared.body);
  });
}

function isInviteSigningUnavailableError(err) {
  const code = String(err?.code || '');
  return code.startsWith('ANDROID_KEYHUB') || code.startsWith('MOBILE_OFFLINE') || code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES';
}

async function postSignedAndroidInviteJson(account, {
  path, body, bundle, fetchImpl = globalThis.fetch, timeoutMs = 20000, nowMs = Date.now(), env = process.env,
} = {}) {
  const cookie = String(account?.cookieHeader || '').trim();
  if (!cookie) throw new XiaodouInviteError('XIAODOU_COOKIE_MISSING', '账号缺少豆包登录 Cookie，请重新登录账号');
  const identity = buildSignedInviteIdentity(bundle, env);
  const signedBundle = {
    ...bundle,
    identity,
    headers: { ...(bundle.headers || {}) },
    android: { ...bundle.android },
  };
  signedBundle.identity.uid = String(bundle.identity.uid);
  signedBundle.android.eeInfo = await androidInviteEeInfo(signedBundle, { fetchImpl, nowMs });
  replaceInviteHeader(signedBundle.headers, 'Cookie', cookie);
  let sessionId = '';
  for (const part of cookie.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim().toLowerCase() === 'sessionid') {
      sessionId = part.slice(at + 1).trim();
      break;
    }
  }
  if (sessionId) replaceInviteHeader(signedBundle.headers, 'X-Tt-Token', sessionId);
  replaceInviteHeader(signedBundle.headers, 'X-SS-DP', XIAODOU_INVITE_AID);
  replaceInviteHeader(signedBundle.headers, 'User-Agent', XIAODOU_INVITE_UA);
  const url = buildSignedInviteUrl(signedBundle, path, nowMs);
  const prepared = prepareAndroidOfflineRequest({
    bundle: signedBundle,
    payloadJson: JSON.stringify(body),
    url,
    headers: signedBundle.headers,
    nowMs,
  });
  return postPreparedInviteJson(prepared, { timeoutMs });
}

async function postXiaodouInviteJson(account, {
  path, body, fetchImpl = globalThis.fetch, timeoutMs = 20000, env = process.env, nowMs = Date.now(),
} = {}) {
  const cookie = String(account?.cookieHeader || '').trim();
  if (!cookie) throw new XiaodouInviteError('XIAODOU_COOKIE_MISSING', '账号缺少豆包登录 Cookie，请重新登录账号');
  const androidBundle = loadAndroidInviteBundle(account, env);
  if (canSignInviteBundle(androidBundle)) {
    try {
      return await postSignedAndroidInviteJson(account, { path, body, bundle: androidBundle, fetchImpl, timeoutMs, nowMs, env });
    } catch (err) {
      if (err instanceof XiaodouInviteError) throw err;
      if (!isInviteSigningUnavailableError(err)) throw err;
      // 签名材料/签名进程不可用时回退到纯 HTTP 身份请求，让调用方看到服务端真实返回。
    }
  }
  const url = `${XIAODOU_INVITE_HOST}${path}?${xiaodouInviteQuery(account)}`;
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 20000))
    : undefined;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'agw-js-conv': 'str',
        Cookie: cookie,
        'User-Agent': XIAODOU_INVITE_UA,
      },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    throw new XiaodouInviteError('XIAODOU_NETWORK', `小豆邀请接口连接失败：${err?.message || err}`);
  }
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) throw new XiaodouInviteError('XIAODOU_HTTP', `小豆邀请接口 HTTP ${res.status}`);
  if (!json || typeof json !== 'object') throw new XiaodouInviteError('XIAODOU_BAD_RESPONSE', '小豆邀请接口返回无法解析');
  return json;
}

// 拉取/生成小豆邀请码。默认 getOnly=true 只读查询；返回 unavailable 表示当前账号暂无可生成邀请码。
export async function fetchXiaodouInvite(account, {
  fetchImpl = globalThis.fetch, getOnly = true, timeoutMs = 20000, env = process.env, nowMs = Date.now(),
} = {}) {
  const json = await postXiaodouInviteJson(account, {
    path: XIAODOU_INVITE_PATH,
    body: { get_only: getOnly !== false },
    fetchImpl,
    timeoutMs,
    env,
    nowMs,
  });
  const apiCode = Number(json.code ?? 0);
  const message = String(json.msg || json.message || '').replace(/\s+/g, ' ').trim();
  if (apiCode === XIAODOU_INVITE_NO_CODE) {
    return { unavailable: true, api_code: apiCode, reason: 'not_enabled', message: message || '当前账号暂无可生成的邀请码', invite: null };
  }
  if (apiCode === XIAODOU_INVITE_NOT_ELIGIBLE) {
    return { unavailable: true, api_code: apiCode, reason: 'not_eligible', message: message || '邀请码功能暂不可用', invite: null };
  }
  if (apiCode !== 0) {
    throw new XiaodouInviteError('XIAODOU_API', message || `小豆邀请接口失败（code ${apiCode}）`);
  }
  const invite = normalizeXiaodouInviteResponse(json);
  if (invite.invitation_disabled || !invite.code_available) {
    const resultCode = invite.result_code || 'INVITATION_DISABLED';
    let reason = 'invitation_disabled';
    let defaultMessage = `正式接口未下发邀请码（${resultCode}）`;
    if (resultCode === 'RISK_REJECTED') {
      reason = 'risk_rejected';
      defaultMessage = '官方接口风控拒绝（RISK_REJECTED），请稍后重试或核对账号登录态与设备身份';
    } else if (resultCode === 'INVITE_CODE_EXHAUSTED') {
      reason = 'invite_code_exhausted';
      defaultMessage = '官方接口返回邀请名额已用完（INVITE_CODE_EXHAUSTED）';
    }
    return {
      unavailable: true,
      restricted: true,
      api_code: 0,
      reason,
      message: message || defaultMessage,
      invite,
    };
  }
  return { unavailable: false, api_code: 0, reason: 'ok', message: message || 'OK', invite };
}

// 使用他人邀请码完成小豆 onboarding 兑换；成功后重新查询活动接口即可看到本账号的最新资格/邀请码状态。
export async function redeemXiaodouInvite(account, codeInput, {
  fetchImpl = globalThis.fetch, timeoutMs = 20000, env = process.env, nowMs = Date.now(),
} = {}) {
  const code = normalizeXiaodouInviteCodeInput(codeInput);
  const json = await postXiaodouInviteJson(account, {
    path: XIAODOU_INVITE_REDEEM_PATH,
    body: { code },
    fetchImpl,
    timeoutMs,
    env,
    nowMs,
  });
  const apiCode = Number(json.code ?? 0);
  const rootMessage = String(json.msg || json.message || '').replace(/\s+/g, ' ').trim();
  if (apiCode !== 0) {
    throw new XiaodouInviteError('XIAODOU_REDEEM_API', rootMessage || `小豆邀请码兑换失败（code ${apiCode}）`);
  }
  const data = asObject(json.data);
  const success = data.success === true;
  const resultCode = String(data.resultCode ?? data.result_code ?? '').trim();
  const message = String(data.msg || data.message || rootMessage || '').replace(/\s+/g, ' ').trim();
  if (!success) {
    throw new XiaodouInviteError('XIAODOU_REDEEM_FAILED', message || `小豆邀请码兑换失败${resultCode ? `（${resultCode}）` : ''}`);
  }
  return {
    ok: true,
    code,
    result_code: resultCode || 'OK',
    reward_offer_visible: data.rewardOfferVisible === true || data.reward_offer_visible === true,
    message: message || '邀请码兑换成功',
  };
}
