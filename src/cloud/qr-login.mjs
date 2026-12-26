// 豆包网页扫码登录：拉取二维码、轮询状态、登录成功后提取 cookie 并交给账号池保存。
// 整个过程由管理后端在服务端完成，浏览器只拿到二维码图片和状态，不会接触 Cookie 明文。
// 扫码请求按官方 passport SDK（页面 JS）的算法补齐 sign / qs / x-tt-passport-aid-sign，
// 并复用现有 signer.mjs 的 bdms 签名器追加 a_bogus；不启动无头浏览器。
import crypto from 'node:crypto';
import { normalizeCookieInput } from './cookies.mjs';
import { createSigner, MAC_UA } from './signer.mjs';
import { freshClientIdentity, normalizeAccountIdentity, profileForSurface, publicIdentity, defaultSurfaceForProfile, backfillClientIdentity, CLIENT_SURFACES } from './identity.mjs';

const BASE_URL = 'https://www.doubao.com';
const PASSPORT_HOST = 'https://accounts.doubao.com';
const AID = '497858';
// 豆包网页 passport SDK 初始化使用的公开 appKey（来自页面 chat.js 的 sdk 配置）。
const PASSPORT_APP_KEY = '2094abfcccefaeaffd24c622475fba10';
// 2026-12-26 新版客户端实包核对：entry-main/main.js 中 W="4.1.5-beta.0"（passport_jssdk_type=normal）。
const PASSPORT_JSSDK_VERSION = '4.1.5-beta.0';
const PASSPORT_JSSDK_TYPE = 'normal';
// sec_sdk_build_version 实包值为 4.0.17；p_ca_real 在新版客户端中改为从 vcs setting 的 h5_resources
// （captcha.zip URL）动态解析。2026-12-27 实测设置接口 https://vcs.zijieapi.com/vc/setting
// (repoId=579047&aid=582478) 返回 captcha.zip URL 版本 1.0.0.1138；旧值 1.0.0.1105 已过期，
// 扫码手机确认阶段会触发 error_code=2156（服务繁忙，请重启客户端或重装后重试）。
const CAPTCHA_BUILD_VERSION = '4.0.17';
const CAPTCHA_REAL_VERSION = process.env.DCD_CAPTCHA_REAL_VERSION || '1.0.0.1138';
const REFERER = `${BASE_URL}/`;
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
// 豆包桌面客户端（Mac/Windows App）扫码通道使用的 UA；客户端通道走 www.doubao.com 的 passport 接口，
// 不依赖网页端匿名会话（biz_auth）和 bdms 签名。
const CLIENT_USER_AGENT = MAC_UA;
// 豆包 2 macOS 客户端（Worklet Web Runtime）的公共 query 参数。扫码登录虽走 passport，
// 但必须带上与真实客户端一致的桌面形态、渠道与 fp=verify_<deviceId> 风控豁免标识，
// 否则上游会把登录会话识别成普通 Chrome 网页并从手机确认端拦截。
const CLIENT_APP_AID = '582478';
const CLIENT_DEFAULTS = CLIENT_SURFACES['mac-client'];
const CLIENT_PC_VERSION = CLIENT_DEFAULTS.pcVersion;
const CLIENT_CHROMIUM_VERSION = CLIENT_DEFAULTS.chromiumVersion;
const CLIENT_RUNTIME_VERSION = CLIENT_DEFAULTS.runtimeVersion;
const CLIENT_MAC_CHANNEL = CLIENT_DEFAULTS.channel;
const POLL_TIMEOUT_MS = 120000;
const MAX_SESSIONS = 20;
const MAX_DIAGNOSTICS = 40;

const BASE_HEADERS = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
  'Referer': REFERER,
  'Origin': BASE_URL,
  'sec-ch-ua-platform': '"macOS"',
  'sec-ch-ua': '"Google Chrome";v="147", "Chromium";v="147", "Not:A-Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
};

const BIZ_CLIENT_ID = 'cli_a872ee858eae100e';

const te = new TextEncoder();

function cookieHeader(cookies) {
  return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
}

function absorbSetCookies(headers, cookies) {
  let list = [];
  if (typeof headers?.getSetCookie === 'function') list = headers.getSetCookie();
  else if (typeof headers?.raw === 'function') list = headers.raw()['set-cookie'] || [];
  else {
    const single = typeof headers?.get === 'function' ? headers.get('set-cookie') : '';
    if (single) list = [single];
  }
  for (const raw of list || []) {
    const part = String(raw || '').split(';', 1)[0].trim();
    const i = part.indexOf('=');
    if (i > 0) cookies[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
}

function parseJsonSafe(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function qrStatusFrom(json) {
  return json?.data && typeof json.data === 'object' ? json.data : (json || {});
}

function xor5Hex(value) {
  const bytes = te.encode(String(value));
  let out = '';
  for (const b of bytes) out += (b ^ 5).toString(16);
  return out;
}

// 与 passport SDK 的 encryptParams(J4) 一致：列表内字段做 XOR5 hex 编码，并写入 mix_mode/fixed_mix_mode。
export function passportMixModeData(data = {}, fields = []) {
  const out = { mix_mode: 0, ...data };
  let mixed = 0;
  let fixed = 0;
  for (const field of fields) {
    if (out[field] !== undefined) {
      mixed |= 1;
      fixed |= 1;
      out[field] = xor5Hex(out[field]);
    }
  }
  out.mix_mode = mixed;
  out.fixed_mix_mode = fixed;
  return out;
}

function passportTs(nowMs) {
  const d = new Date(nowMs);
  return String(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0, 0) / 1000);
}

function clientCommonParams(identity) {
  const deviceId = identity.deviceId;
  const iid = identity.iid;
  const fp = identity.fp || ('verify_' + deviceId);
  const legacyTea = identity.teaUuid && identity.iid && identity.teaUuid === identity.iid;
  return {
    device_id: deviceId,
    iid,
    version_code: identity.versionCode || '20800',
    language: 'zh',
    device_platform: 'web',
    doubao_device_platform: 'desktop',
    runtime: 'web',
    runtime_version: identity.runtimeVersion || CLIENT_RUNTIME_VERSION,
    pc_version: identity.pcVersion || CLIENT_PC_VERSION,
    doubao_pc_version: identity.pcVersion || CLIENT_PC_VERSION,
    chromium_version: identity.chromiumVersion || CLIENT_CHROMIUM_VERSION,
    channel: identity.channel || CLIENT_MAC_CHANNEL,
    client_platform: 'pc_client',
    tea_uuid: legacyTea ? deviceId : (identity.teaUuid || deviceId),
    web_id: identity.webId || deviceId,
    fp,
    region: 'CN',
    sys_region: 'CN',
    samantha_web: '1',
    'use-olympus-account': '1',
    pkg_type: 'release_version',
    web_platform: 'desktop',
  };
}

// 与 passport SDK 的 Saix.g 一致：按 key 排序取参数前 10 个 + 排序后的 data 计算 sign，qs 为前 10 个 key 的 XOR5 hex。
export function passportSignParams(params, appKey = PASSPORT_APP_KEY, data = {}) {
  const serialize = (obj) => Object.keys(obj).sort().map((k) => {
    const v = obj[k];
    return `${k}=${typeof v === 'object' && v !== null ? JSON.stringify(v) : v}`;
  }).join('&');
  const paramKeys = Object.keys(params).sort();
  const keys = paramKeys.slice(0, 10);
  const str = serialize(Object.fromEntries(keys.map((k) => [k, params[k]])));
  const dataStr = serialize(data || {});
  const sign = crypto.createHash('sha256').update(`${str}&${dataStr}&app_key=${appKey}`).digest('hex');
  return { sign, qs: xor5Hex(keys.join(',')) };
}

// 与 passport SDK 的 x-tt-passport-aid-sign 插件一致。
export function passportAidSign(ts, path, aid = AID, appKey = PASSPORT_APP_KEY) {
  const h = Buffer.from(String(ts), 'utf8');
  const d = Buffer.from(String(appKey), 'utf8');
  const derived = crypto.createHmac('sha256', h).update(d).digest('hex');
  const keyBytes = Buffer.from(derived, 'hex');
  const inner = crypto.createHmac('sha256', keyBytes).update(Buffer.from([1])).digest('hex');
  const f = Buffer.from(inner, 'hex');
  return crypto.createHmac('sha256', f).update(`aid=${aid}&path=${path}&ts=${ts}`).digest('hex');
}

// 与页面验证码 SDK 的 getFp() 生成规则一致，fp/verifyFp 在一次扫码会话内保持不变。
function generateVerifyFp() {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.split('');
  const prefix = Date.now().toString(36);
  const arr = [];
  arr[8] = arr[13] = arr[18] = arr[23] = '_';
  arr[14] = '4';
  for (let i = 0, r = 0; i < 36; i++) {
    if (!arr[i]) {
      r = 0 | Math.random() * chars.length;
      arr[i] = chars[i === 19 ? (3 & r) | 8 : r];
    }
  }
  return `verify_${prefix}_${arr.join('')}`;
}

function generateTraceId() {
  return crypto.randomBytes(4).toString('hex');
}

function b64urlJson(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

// 生成 DPoP 证明（ES256）。官方页面匿名会话初始化（biz_auth）会带这个 d_pop 参数，
// 上游校验通过后会下发 user_token / LARK_SUITE_ACCESS_TOKEN 匿名会话 cookie。
function createDpopKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  return { privateKey, jwk };
}

export function buildDpopToken(key, nowMs = Date.now()) {
  const header = {
    typ: 'dpop+jwt',
    alg: 'ES256',
    jwk: { crv: 'P-256', ext: true, key_ops: ['verify'], kty: 'EC', x: key.jwk.x, y: key.jwk.y },
  };
  const payload = {
    jti: crypto.randomUUID(),
    htm: '',
    htu: '',
    iat: Math.floor(nowMs / 1000),
    nonce: crypto.randomUUID(),
  };
  const signingInput = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), { key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${sig.toString('base64url')}`;
}

// account_sdk_source_info 对应官方 passport SDK 的浏览器信息插件；这里给出正常的桌面 Chrome 指纹。
function buildBrowserInfo(identity) {
  const now = Date.now();
  const isWindows = identity?.platform === 'windows';
  return {
    hardwareConcurrency: 8,
    webdriver: false,
    chromedriver: false,
    shelldriver: false,
    plugins: 5,
    innerHeight: 945,
    innerWidth: 1920,
    outerHeight: 1040,
    outerWidth: 1920,
    webgl: {
      vendor: isWindows ? 'Google Inc. (NVIDIA)' : 'Google Inc. (Apple)',
      renderer: isWindows
        ? 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)'
        : 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
    },
    automation: { s: '', c: '', p: '', s1: '', c1: '', p1: '' },
    performance: {
      timeOrigin: now,
      usedJSHeapSize: 100112256,
      navigationTiming: {
        decodedBodySize: 609570,
        entryType: 'navigation',
        initiatorType: 'navigation',
        name: 'https://www.doubao.com/chat/',
        renderBlockingStatus: 'non-blocking',
        serverTiming: 'cdn-cache,edge,origin,inner,bd-edenx-server-loader-chat_page,bd-edenx-server-loader-chat_layout,bd-edenx-server-loader,bd-edenx-server-ssr-render-html,bd-edenx-server-handle-request',
        guleStart: 'none',
        guleDuration: 'none',
      },
    },
    browser: {
      t: String(now).split('').reverse().join(''),
      bit_protocol: '',
      bit_helper: false,
    },
  };
}

/**
 * 创建扫码登录会话管理器。
 * @param {object} opts
 * @param {(payload: {label:string, accountId:string, enabled:boolean, primary:boolean, cookieHeader:string}) => object} opts.onConfirmed
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {() => number} [opts.now]
 * @param {number} [opts.timeoutMs]
 * @param {{sign: Function, ua?: string}|false|null} [opts.signer] 注入签名器；false 时退回旧版未签名请求（仅测试用），null 时按需创建 signer.mjs
 * @param {object} [opts.signerOptions] 传给 createSigner 的参数
 */
export function createQrLoginManager({
  onConfirmed,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = POLL_TIMEOUT_MS,
  logger = null,
  signer: injectedSigner = null,
  signerOptions = { platform: 'mac', ua: USER_AGENT },
  channel = 'client',
} = {}) {
  if (typeof onConfirmed !== 'function') throw new Error('createQrLoginManager: onConfirmed is required');
  const shortId = (id) => String(id || '').slice(0, 8);
  const cleanLogText = (v) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f]/g, '').trim().slice(0, 180);
  const logInfo = (msg) => { try { logger?.info?.(`[admin][qr] ${msg}`); } catch {} };
  const logWarn = (msg) => { try { (logger?.warn || logger?.error)?.call(logger, `[admin][qr] ${msg}`); } catch {} };
  if (typeof fetchImpl !== 'function') throw new Error('createQrLoginManager: fetch is unavailable');
  if (channel !== 'client' && channel !== 'web') throw new Error('createQrLoginManager: channel must be client or web');
  const sessions = new Map();
  const diagnosticEvents = [];

  function recordDiagnostic(session, event, extra = {}) {
    const entry = {
      at: new Date(now()).toISOString(),
      id: session?.id ? shortId(session.id) : '',
      event,
      status: session?.status || '',
      errorCode: extra.errorCode ?? session?.lastError?.code ?? null,
      description: cleanLogText(extra.description || session?.lastError?.description || '').slice(0, 200),
      surface: session?.identity?.surface || '',
      channel: session?.channel || '',
    };
    diagnosticEvents.push(entry);
    if (diagnosticEvents.length > MAX_DIAGNOSTICS) diagnosticEvents.splice(0, diagnosticEvents.length - MAX_DIAGNOSTICS);
  }

  function diagnostics(limit = 20) {
    const n = Math.max(1, Math.min(MAX_DIAGNOSTICS, Number(limit) || 20));
    return diagnosticEvents.slice(-n).reverse();
  }
  let autoSignerPromise = null;
  let dpopKey = null;
  // 每个扫码会话独立绑定一套客户端身份；仅在更新已有账号时复用该账号已存的身份。
  function resolveSessionIdentity({ identity, surface, accountProfile } = {}) {
    let base = null;
    try { base = normalizeAccountIdentity(identity); } catch { base = null; }
    const requestedSurface = surface && CLIENT_SURFACES[surface] ? surface : '';
    if (requestedSurface && base?.surface && requestedSurface !== base.surface) base = null; // 换端登录必须生成新身份
    const targetSurface = requestedSurface || (base?.surface && CLIENT_SURFACES[base.surface] ? base.surface : '') || defaultSurfaceForProfile(accountProfile);
    const normalizedSurface = CLIENT_SURFACES[targetSurface] ? targetSurface : 'mac-client';
    const fresh = freshClientIdentity(normalizedSurface, {
      deviceId: base?.deviceId || undefined,
      iid: base?.iid || undefined,
      webId: base?.webId || undefined,
      teaUuid: base?.teaUuid || undefined,
      webTabId: base?.webTabId || undefined,
      browserLanguage: base?.browserLanguage || undefined,
      now: now(),
    });
    if (!base) return fresh;
    const merged = normalizeAccountIdentity({
      ...fresh,
      ...base,
      surface: normalizedSurface,
      platform: base.platform || fresh.platform,
      profile: base.profile || fresh.profile,
      deviceId: base.deviceId || fresh.deviceId,
      iid: base.iid || fresh.iid,
      webId: base.webId || fresh.webId,
      teaUuid: base.teaUuid || fresh.teaUuid,
      webTabId: base.webTabId || fresh.webTabId,
      browserLanguage: base.browserLanguage || fresh.browserLanguage,
      fp: base.fp || fresh.fp,
      userAgent: base.userAgent || fresh.userAgent,
      channel: base.channel || fresh.channel,
      runtimeVersion: base.runtimeVersion || fresh.runtimeVersion,
      pcVersion: base.pcVersion || fresh.pcVersion,
      chromiumVersion: base.chromiumVersion || fresh.chromiumVersion,
      appId: base.appId || fresh.appId,
      versionCode: base.versionCode || fresh.versionCode,
      osType: base.osType ?? fresh.osType,
      terminalType: base.terminalType ?? fresh.terminalType,
      capturedAt: base.capturedAt || fresh.capturedAt,
    });
    return backfillClientIdentity(merged).identity;
  }

  async function resolveSigner() {
    if (injectedSigner === false) return null;
    if (injectedSigner && typeof injectedSigner.sign === 'function') return injectedSigner;
    if (!autoSignerPromise) {
      autoSignerPromise = Promise.resolve().then(() => createSigner(signerOptions)).catch((err) => {
        autoSignerPromise = null;
        throw err;
      });
    }
    return autoSignerPromise;
  }

  async function request(url, { cookies, extraHeaders = {}, followRedirects = false, timeout = 15000, method = 'GET', body = undefined, bareHeaders = false } = {}) {
    let current = url;
    const collected = {};
    let lastResponse = null;
    for (let hop = 0; hop < 10; hop++) {
      const merged = { ...cookies, ...collected };
      const headers = { ...(bareHeaders ? {} : BASE_HEADERS), ...extraHeaders };
      if (Object.keys(merged).length) headers.Cookie = cookieHeader(merged);
      let res;
      try {
        res = await fetchImpl(current, {
          method,
          headers,
          body: method === 'GET' || method === 'HEAD' ? undefined : body,
          redirect: 'manual',
          signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeout) : undefined,
        });
      } catch (err) {
        let safeUrl = '';
        try { const u = new URL(current); safeUrl = u.origin + u.pathname; } catch {}
        logWarn(`http error ${safeUrl}: ${cleanLogText(err?.message || err)}`);
        throw new Error(`扫码服务网络请求失败：${err?.message || err}`);
      }
      lastResponse = res;
      try { const u = new URL(current); logInfo(`http ${method} ${u.pathname} -> ${res.status}`); } catch {}
      absorbSetCookies(res.headers, collected);
      if (followRedirects && [301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.get('location');
        if (location) {
          current = new URL(location, current).href;
          continue;
        }
      }
      const text = await res.text();
      return { status: res.status, text, cookies: collected };
    }
    return { status: lastResponse?.status || 0, text: '', cookies: collected };
  }

  async function passportRequest(session, path, extraParams, activeSigner, opts = {}) {
    const method = opts.method || 'GET';
    const contentType = opts.contentType || 'application/json';
    const includeCaptchaParams = opts.includeCaptchaParams !== false;
    if (!activeSigner) {
      const query = new URLSearchParams({ ...extraParams, aid: AID }).toString();
      return request(`${BASE_URL}${path}?${query}`, {
        method,
        body: opts.body,
        cookies: session.cookies,
        extraHeaders: {
          'User-Agent': session.ua,
          'Content-Type': contentType,
          'x-tt-passport-csrf-token': session.csrfToken,
        },
      });
    }
    const ts = passportTs(now());
    const params = {
      ...extraParams,
      passport_jssdk_version: PASSPORT_JSSDK_VERSION,
      passport_jssdk_type: PASSPORT_JSSDK_TYPE,
      is_from_ttaccountsdk: 1,
      aid: AID,
      language: 'zh',
      account_app_language: 'zh-CN',
      ts,
      ...(includeCaptchaParams ? {
        p_ca: CAPTCHA_BUILD_VERSION,
        p_ca_real: CAPTCHA_REAL_VERSION,
        fp: session.fp,
        verifyFp: session.fp,
      } : {}),
      multi_login: 1,
      account_sdk_source: 'web',
      account_sdk_source_info: session.browserInfoEncoded,
      biz_trace_id: session.traceId,
      device_platform: 'web',
      os_type: 2,
      terminal_type: 2,
    };
    const { sign, qs } = passportSignParams(params);
    const all = { ...params, sign, qs };
    const query = Object.entries(all)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    const headers = {
      'User-Agent': session.ua,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      Referer: REFERER,
      Origin: BASE_URL,
      'Content-Type': contentType,
      'x-tt-passport-csrf-token': session.csrfToken,
      'x-tt-passport-trace-id': session.traceId,
      'x-tt-passport-aid-sign': passportAidSign(ts, path),
      'sec-ch-ua-platform': '"macOS"',
      'sec-ch-ua': '"Google Chrome";v="147", "Chromium";v="147", "Not:A-Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'same-site',
    };
    let url = `${PASSPORT_HOST}${path}?${query}`;
    const signed = await activeSigner.sign(url, { method, headers, body: opts.body });
    if (signed?.url) url = String(signed.url);
    const headersWithSigned = { ...headers, ...(signed?.headers || {}) };
    return request(url, { method, body: opts.body, cookies: session.cookies, extraHeaders: headersWithSigned });
  }

  function cleanup() {
    const cutoff = now() - Math.max(timeoutMs, 10 * 60 * 1000);
    for (const [id, session] of sessions) {
      if (session.createdAt < cutoff && !['waiting_scan', 'scanned', 'starting', 'code_sent'].includes(session.status)) sessions.delete(id);
    }
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt);
      while (sessions.size >= MAX_SESSIONS && oldest.length) sessions.delete(oldest.shift().id);
    }
  }

  // 按 MacBook 豆包 2.app 内置 passport SDK（4.4.6）真实链路构造客户端请求：
  // accounts.doubao.com + aid=582478 + generalParams(did/device_id/iid/os_type=3/terminal_type=1)
  // + 插件补的 account_sdk_source_info / p_ca / fp / multi_login / biz_trace_id
  // + sign/qs（前 10 个排序参数）+ ts + x-tt-passport-aid-sign + CSRF 头。
  async function clientPassportRequest(session, path, extraParams = {}, opts = {}) {
    const method = opts.method || 'GET';
    const bodyData = opts.bodyData || null;
    const ts = passportTs(now());
    const identity = session.identity || {};
    const appAid = identity.appId || CLIENT_APP_AID;
    const deviceId = identity.deviceId || session.fp.replace(/^verify_/, '');
    const iid = identity.iid || '';
    const params = {
      passport_jssdk_version: PASSPORT_JSSDK_VERSION,
      passport_jssdk_type: PASSPORT_JSSDK_TYPE,
      is_from_ttaccountsdk: 1,
      aid: appAid,
      language: 'zh',
      account_app_language: 'zh-CN',
      account_sdk_source: 'web',
      multi_login: 1,
      account_sdk_source_info: session.browserInfoEncoded,
      p_ca: CAPTCHA_BUILD_VERSION,
      p_ca_real: CAPTCHA_REAL_VERSION,
      fp: session.fp,
      verifyFp: session.fp,
      biz_trace_id: session.traceId,
      ts,
      device_platform: 'web',
      did: deviceId,
      device_id: deviceId,
      iid,
      os_type: identity.osType ?? 3,
      terminal_type: identity.terminalType ?? 1,
      ...extraParams,
    };
    const signData = bodyData ? Object.fromEntries(Object.entries(bodyData).filter(([, v]) => v !== undefined)) : {};
    const { sign, qs } = passportSignParams(params, PASSPORT_APP_KEY, signData);
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, sign, qs })) query.set(k, String(v));
    const isWindows = identity.platform === 'windows';
    const headers = {
      'User-Agent': session.ua || identity.userAgent || CLIENT_USER_AGENT,
      Accept: 'application/json, text/javascript',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: `${BASE_URL}/chat/login`,
      Origin: BASE_URL,
      'x-tt-passport-csrf-token': session.csrfToken,
      'x-tt-passport-trace-id': session.traceId,
      'x-tt-passport-aid-sign': passportAidSign(ts, path, appAid),
      'sec-ch-ua-platform': isWindows ? '"Windows"' : '"macOS"',
      'sec-ch-ua': '"Google Chrome";v="147", "Chromium";v="147", "Not:A-Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'same-site',
    };
    const body = method === 'POST' ? new URLSearchParams(signData).toString() : undefined;
    return request(`${PASSPORT_HOST}${path}?${query.toString()}`, {
      method,
      body,
      cookies: session.cookies,
      extraHeaders: headers,
      followRedirects: true,
      bareHeaders: true,
    });
  }

  // 豆包 2 客户端在未登录时也会先走 /passport/anonymity_user/biz_auth/ 拿匿名 user_token / LARK_SUITE_ACCESS_TOKEN；
  // 缺少这组匿名会话 cookie 时，手机确认后上游会返回 error_code=7 或 2046。
  async function clientBizAuth(session) {
    if (!dpopKey) dpopKey = createDpopKey();
    const dpop = buildDpopToken(dpopKey, now());
    const bodyData = {
      client_id: BIZ_CLIENT_ID,
      client_type: 'Lark',
      scope: 'internal',
      d_pop: dpop,
      terminal_type: session.identity?.terminalType ?? 1,
      os_type: session.identity?.osType ?? 3,
    };
    const res = await clientPassportRequest(session, '/passport/anonymity_user/biz_auth/', {}, {
      method: 'POST',
      bodyData,
    });
    Object.assign(session.cookies, res.cookies);
    const parsed = parseJsonSafe(res.text);
    const data = parsed?.data || parsed || {};
    const ok = res.status === 200 && (Boolean(data.access_token) || Boolean(session.cookies.user_token));
    logInfo(`client biz_auth http=${res.status} ok=${ok} dataKeys=${Object.keys(data).join(',') || 'none'} userToken=${Boolean(session.cookies.user_token)} larkToken=${Boolean(session.cookies.LARK_SUITE_ACCESS_TOKEN)}`);
    if (!ok) {
      const desc = data.description || data.desc || parsed?.message || '';
      throw new Error(`初始化扫码会话失败（error_code=${data.error_code ?? parsed?.error_code ?? res.status}${desc ? `：${cleanLogText(desc)}` : ''}）`);
    }
    session.cookies.LARK_SUITE_DPOP = encodeURIComponent(dpop);
  }

  async function clientInit(session) {
    const identity = session.identity;
    if (!identity?.deviceId) throw new Error('扫码会话缺少设备身份');
    session.ua = identity.userAgent || CLIENT_USER_AGENT;
    session.fp = identity.fp || ('verify_' + identity.deviceId);
    session.traceId = generateTraceId();
    session.browserInfoEncoded = xor5Hex(JSON.stringify(buildBrowserInfo(identity)));
    const uaHeader = { 'User-Agent': session.ua };
    const accept = 'application/json, text/javascript';
    const common = clientCommonParams(identity);
    const appQuery = new URLSearchParams({
      aid: identity.appId || CLIENT_APP_AID,
      real_aid: identity.appId || CLIENT_APP_AID,
      ...common,
    });
    const loginUrl = `${BASE_URL}/chat/login?${appQuery}`;
    // 按 Mac 豆包 2 客户端登录页的 URL 形态进入，让 ttwid / 风控上下文带桌面客户端身份。
    const home = await request(loginUrl, {
      cookies: session.cookies,
      extraHeaders: {
        ...uaHeader,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      followRedirects: true,
      bareHeaders: true,
    });
    Object.assign(session.cookies, home.cookies);

    // 对应客户端 chat-startup 的 initCsrfToken：/passport/safe/csrf_token/?real_aid=&device_id=<真机 deviceId>。
    const csrfQuery = new URLSearchParams({
      aid: identity.appId || CLIENT_APP_AID,
      ...common,
    });
    const csrfRes = await request(`${BASE_URL}/passport/safe/csrf_token/?${csrfQuery}`, {
      cookies: session.cookies,
      extraHeaders: { ...uaHeader, Accept: accept, Referer: loginUrl },
      followRedirects: true,
      bareHeaders: true,
    });
    Object.assign(session.cookies, csrfRes.cookies);
    const parsedCsrf = parseJsonSafe(csrfRes.text);
    const csrf = parsedCsrf?.data?.passport_csrf_token || session.cookies.passport_csrf_token || session.cookies.passport_csrf_token_default || '';
    logInfo(`client csrf http=${csrfRes.status} ok=${Boolean(csrf)} cookieNames=${Object.keys(session.cookies).join(',') || 'none'}`);
    if (!csrf) throw new Error('未能获取登录参数（csrf token）');
    session.csrfToken = csrf;
    session.cookies.passport_csrf_token = session.cookies.passport_csrf_token || csrf;

    await clientBizAuth(session);
    return loginUrl;
  }

  async function clientStart(session) {
    await clientInit(session);
    const qrRes = await clientPassportRequest(session, '/passport/web/get_qrcode/', { next: BASE_URL });
    logInfo(`client get_qrcode http=${qrRes.status} surface=${session.identity.surface} device=${String(session.identity.deviceId).slice(0, 4)}… fp=verify aid=${session.identity.appId || CLIENT_APP_AID} signed=1`);
    return qrRes;
  }

  async function clientPoll(session) {
    return clientPassportRequest(session, '/passport/web/check_qrconnect/', {
      next: BASE_URL,
      token: session.token,
    });
  }

  // 豆包 2 Mac 客户端手机号登录：号码在 UI 里以 "+86 13800138000" 形式提交；
  // send_code 经 SDK J4 编码 mobile/type，type=24，并带 mix_mode=1/fixed_mix_mode=1/is6Digits=1；
  // sms_login 同样编码 mobile/code，login_only=false。
  function normalizeSmsMobile(raw) {
    const compact = String(raw || '').trim().replace(/[\s()\-]/g, '');
    if (/^1\d{10}$/.test(compact)) return `+86 ${compact}`;
    let m = compact.match(/^(\+?86)(1\d{10})$/);
    if (m) return `+86 ${m[2]}`;
    m = compact.match(/^(\+\d{1,4})(\d{5,15})$/);
    if (m) return `${m[1]} ${m[2]}`;
    throw new Error('请输入正确的手机号（中国大陆 11 位手机号）');
  }

  function maskSmsMobile(mobile) {
    const [cc, num] = String(mobile || '').split(' ');
    if (!num) return '';
    if (num.length >= 7) return `${cc} ${num.slice(0, 3)}****${num.slice(-4)}`;
    return `${cc} ${num.slice(0, 2)}***`;
  }

  function publicSmsView(session) {
    return {
      id: session.id,
      flow: 'sms',
      status: session.status,
      message: session.message,
      mobile: session.mobileMasked || '',
      expiresAt: new Date(session.expiresAt).toISOString(),
      accountId: session.accountId || '',
      mode: session.accountId ? 'update' : 'create',
      surface: session.identity?.surface || '',
      profile: session.identity?.profile || '',
      identity: publicIdentity(session.identity),
      account: session.account || null,
    };
  }

  async function startSms({ label = '', accountId = '', enabled = true, primary = false, mobile = '', identity, surface, accountProfile } = {}) {
    cleanup();
    let normalizedMobile;
    try {
      normalizedMobile = normalizeSmsMobile(mobile);
    } catch (err) {
      return { ...{ id: '', flow: 'sms', status: 'error', message: String(err?.message || err), mobile: '', accountId: '', mode: accountId ? 'update' : 'create', account: null }, httpStatus: 400 };
    }
    const sessionIdentity = resolveSessionIdentity({ identity, surface, accountProfile });
    const session = {
      id: crypto.randomUUID(),
      flow: 'sms',
      identity: sessionIdentity,
      label: String(label || '').trim().slice(0, 80),
      accountId: String(accountId || '').trim(),
      enabled: enabled !== false,
      primary: Boolean(primary),
      status: 'starting',
      message: '正在发送验证码…',
      createdAt: now(),
      expiresAt: now() + 10 * 60 * 1000,
      codeExpiresAt: 0,
      cookies: {},
      csrfToken: '',
      account: null,
      ua: sessionIdentity.userAgent || CLIENT_USER_AGENT,
      fp: sessionIdentity.fp || ('verify_' + sessionIdentity.deviceId),
      traceId: '',
      browserInfoEncoded: '',
      retryAt: 0,
      rateLimitCount: 0,
      channel: 'client',
      mobile: normalizedMobile,
      mobileMasked: maskSmsMobile(normalizedMobile),
    };
    sessions.set(session.id, session);
    logInfo(`sms start id=${shortId(session.id)} mode=${session.accountId ? 'update' : 'create'} label=${session.label ? 'yes' : 'no'} mobile=${session.mobileMasked}`);
    try {
      await clientInit(session);
      const res = await clientPassportRequest(session, '/passport/web/send_code/', {}, {
        method: 'POST',
        bodyData: passportMixModeData({ mobile: session.mobile, type: 24, is6Digits: 1 }, ['mobile', 'type']),
      });
      Object.assign(session.cookies, res.cookies);
      const parsed = parseJsonSafe(res.text);
      const data = parsed?.data || {};
      const errorCode = data.error_code ?? parsed?.error_code;
      const rawDesc = data.description || data.desc || '';
      logInfo(`sms send_code id=${shortId(session.id)} http=${res.status} error_code=${errorCode ?? 'none'} topMessage=${cleanLogText(parsed?.message || '') || 'none'} desc=${cleanLogText(rawDesc) || 'none'} dataKeys=${Object.keys(data).join(',') || 'none'}`);
      const ok = res.status === 200 && (errorCode == null || errorCode === 0) && (!parsed?.message || parsed.message === 'success');
      if (!ok) {
        const code = errorCode ?? 'unknown';
        const desc = rawDesc || parsed?.message || '';
        throw new Error(`发送验证码失败（error_code=${code}${desc ? `：${cleanLogText(desc)}` : ''}）`);
      }
      session.status = 'code_sent';
      session.message = `验证码已发送至 ${session.mobileMasked}`;
      session.expiresAt = now() + 10 * 60 * 1000;
      session.codeExpiresAt = now() + 5 * 60 * 1000;
      session.smsCodeKey = String(data.sms_code_key || data.smsCodeKey || '');
      session.mobileTicket = String(data.mobile_ticket || data.mobileTicket || '');
      logInfo(`sms sent id=${shortId(session.id)} codeExpiresIn=${Math.round((session.codeExpiresAt - now()) / 1000)}s`);
      return publicSmsView(session);
    } catch (err) {
      logWarn(`sms start failed id=${shortId(session.id)}: ${cleanLogText(err?.message || err)}`);
      session.status = 'error';
      session.message = String(err?.message || err || '发送验证码失败');
      session.cookies = {};
      session.csrfToken = '';
      const view = publicSmsView(session);
      view.httpStatus = 502;
      return view;
    }
  }

  async function verifySms(id, code) {
    const session = sessions.get(String(id || ''));
    if (!session || session.flow !== 'sms') return null;
    if (session.status === 'confirmed' || session.status === 'expired' || session.status === 'error') return publicSmsView(session);
    if (now() >= session.expiresAt || (session.codeExpiresAt && now() >= session.codeExpiresAt)) {
      session.status = 'expired';
      session.message = '验证码已过期，请重新发送';
      session.cookies = {};
      session.csrfToken = '';
      return publicSmsView(session);
    }
    const cleanCode = String(code || '').replace(/\s+/g, '');
    if (!/^\d{4,8}$/.test(cleanCode)) throw new Error('请输入正确的短信验证码');
    const res = await clientPassportRequest(session, '/passport/web/sms_login/', {}, {
      method: 'POST',
      bodyData: passportMixModeData({ mobile: session.mobile, code: cleanCode, login_only: false }, ['mobile', 'code']),
    });
    Object.assign(session.cookies, res.cookies);
    const parsed = parseJsonSafe(res.text);
    const data = parsed?.data || {};
    const errorCode = data.error_code ?? parsed?.error_code;
    const rawDesc = data.description || data.desc || '';
    logInfo(`sms verify id=${shortId(session.id)} http=${res.status} error_code=${errorCode ?? 'none'} topMessage=${cleanLogText(parsed?.message || '') || 'none'} desc=${cleanLogText(rawDesc) || 'none'} dataKeys=${Object.keys(data).join(',') || 'none'} verifyWays=${cleanLogText(JSON.stringify(data.verify_ways || data.pack_verify_way || '')) || 'none'}`);
    const ok = res.status === 200 && (errorCode == null || errorCode === 0) && (!parsed?.message || parsed.message === 'success');
    if (!ok) {
      const codeNum = errorCode ?? 'unknown';
      const desc = rawDesc || parsed?.message || '';
      const message = `验证码登录失败（error_code=${codeNum}${desc ? `：${cleanLogText(desc)}` : ''}）`;
      session.message = message;
      throw new Error(message);
    }
    let redirectUrl = String(data.redirect_url || data.redirectUrl || '');
    if (redirectUrl) {
      try { redirectUrl = new URL(redirectUrl, BASE_URL).href; } catch {}
      const finalRes = await request(redirectUrl, {
        cookies: session.cookies,
        followRedirects: true,
        timeout: 20000,
        extraHeaders: { 'User-Agent': session.ua },
        bareHeaders: true,
      });
      Object.assign(session.cookies, finalRes.cookies);
      logInfo(`sms redirect done id=${shortId(session.id)} http=${finalRes.status} cookieNames=${Object.keys(finalRes.cookies).join(',') || 'none'}`);
    }
    const normalized = normalizeCookieInput(session.cookies);
    logInfo(`sms cookie normalized id=${shortId(session.id)} hasSessionid=${Boolean(normalized.cookies.sessionid || normalized.cookies.sessionid_ss)} cookieNames=${Object.keys(normalized.cookies).join(',') || 'none'}`);
    if (!normalized.cookies.sessionid && !normalized.cookies.sessionid_ss) {
      const message = '登录成功，但未获取到 sessionid，请稍后重试';
      session.message = message;
      throw new Error(message);
    }
    const account = await onConfirmed({
      label: session.label,
      accountId: session.accountId,
      enabled: session.enabled,
      primary: session.primary,
      cookieHeader: normalized.header,
      identity: session.identity,
      surface: session.identity?.surface || '',
      profile: session.identity?.profile || '',
    });
    session.account = account;
    session.status = 'confirmed';
    session.message = session.accountId ? '登录成功，已更新账号登录态' : '登录成功，账号已加入账号池';
    logInfo(`sms saved id=${shortId(session.id)} mode=${session.accountId ? 'update' : 'create'} accountId=${account?.id || 'none'} surface=${session.identity?.surface || 'none'}`);
    session.cookies = {};
    session.csrfToken = '';
    return publicSmsView(session);
  }

  function publicView(session) {
    return {
      id: session.id,
      status: session.status,
      message: session.message,
      errorCode: session.lastError?.code ?? null,
      errorDescription: session.lastError?.description || '',
      qrImage: session.qrImage,
      expiresAt: new Date(session.expiresAt).toISOString(),
      accountId: session.accountId || '',
      mode: session.accountId ? 'update' : 'create',
      surface: session.identity?.surface || '',
      profile: session.identity?.profile || '',
      identity: publicIdentity(session.identity),
      account: session.account || null,
    };
  }

  function fail(session, message) {
    session.status = 'error';
    session.message = message;
    session.cookies = {};
    session.token = '';
    session.csrfToken = '';
    return publicView(session);
  }

  async function start({ label = '', accountId = '', enabled = true, primary = false, identity, surface, accountProfile } = {}) {
    cleanup();
    const sessionIdentity = resolveSessionIdentity({ identity, surface, accountProfile });
    const session = {
      id: crypto.randomUUID(),
      identity: sessionIdentity,
      label: String(label || '').trim().slice(0, 80),
      accountId: String(accountId || '').trim(),
      enabled: enabled !== false,
      primary: Boolean(primary),
      status: 'starting',
      message: '正在生成二维码…',
      qrImage: '',
      createdAt: now(),
      expiresAt: now() + timeoutMs,
      cookies: {},
      token: '',
      csrfToken: '',
      account: null,
      pollPromise: null,
      ua: channel === 'client' ? (sessionIdentity.userAgent || CLIENT_USER_AGENT) : USER_AGENT,
      fp: channel === 'client' ? (sessionIdentity.fp || ('verify_' + sessionIdentity.deviceId)) : '',
      traceId: '',
      browserInfoEncoded: '',
      retryAt: 0,
      rateLimitCount: 0,
      lastError: null,
      channel,
    };
    sessions.set(session.id, session);
    logInfo(`start id=${shortId(session.id)} channel=${session.channel} surface=${sessionIdentity.surface} mode=${session.accountId ? 'update' : 'create'} enabled=${session.enabled} primary=${session.primary} label=${session.label ? 'yes' : 'no'}`);

    try {
      let qrRes;
      if (session.channel === 'client') {
        qrRes = await clientStart(session);
      } else {
      const activeSigner = await resolveSigner();
      session.ua = activeSigner?.ua || USER_AGENT;
      session.fp = generateVerifyFp();
      session.traceId = generateTraceId();
      session.browserInfoEncoded = xor5Hex(JSON.stringify(buildBrowserInfo()));

      session.cookies.s_v_web_id = session.fp;
      session.cookies.biz_trace_id = session.traceId;

      const home = await request(BASE_URL + '/', {
        cookies: session.cookies,
        extraHeaders: { 'User-Agent': session.ua },
        followRedirects: true,
      });
      Object.assign(session.cookies, home.cookies);

      let csrf = session.cookies.passport_csrf_token || session.cookies.passport_csrf_token_default || '';
      if (!csrf) {
        const csrfRes = await request(`${BASE_URL}/passport/safe/csrf_token/?aid=${AID}`, {
          cookies: session.cookies,
          extraHeaders: { 'User-Agent': session.ua, 'Content-Type': 'application/json' },
          followRedirects: true,
        });
        Object.assign(session.cookies, csrfRes.cookies);
        const parsed = parseJsonSafe(csrfRes.text);
        csrf = parsed?.data?.passport_csrf_token || session.cookies.passport_csrf_token || session.cookies.passport_csrf_token_default || '';
      }
      if (!csrf) throw new Error('未能获取扫码登录参数（csrf token）');
      session.csrfToken = csrf;
      session.cookies.passport_csrf_token = session.cookies.passport_csrf_token || csrf;

      if (!dpopKey) dpopKey = createDpopKey();
      const dpop = buildDpopToken(dpopKey, now());
      const bizBody = new URLSearchParams({
        client_id: BIZ_CLIENT_ID,
        client_type: 'Lark',
        scope: 'internal',
        d_pop: dpop,
        terminal_type: '2',
        os_type: '2',
      }).toString();
      const bizRes = await passportRequest(session, '/passport/anonymity_user/biz_auth/', {}, activeSigner, {
        method: 'POST',
        body: bizBody,
        contentType: 'application/x-www-form-urlencoded',
        includeCaptchaParams: false,
      });
      Object.assign(session.cookies, bizRes.cookies);
      const bizParsed = parseJsonSafe(bizRes.text);
      const bizData = bizParsed?.data || bizParsed || {};
      const bizOk = bizRes.status === 200 && (Boolean(bizData.access_token) || Boolean(session.cookies.user_token));
      logInfo(`biz_auth http=${bizRes.status} ok=${bizOk} dataKeys=${Object.keys(bizData).join(',') || 'none'} userToken=${Boolean(session.cookies.user_token)} larkToken=${Boolean(session.cookies.LARK_SUITE_ACCESS_TOKEN)}`);
      if (!bizOk) {
        const desc = bizData.description || bizData.desc || '';
        throw new Error(`初始化扫码会话失败（error_code=${bizData.error_code ?? bizParsed?.error_code ?? bizRes.status}${desc ? `：${cleanLogText(desc)}` : ''}）`);
      }
      session.cookies.LARK_SUITE_DPOP = encodeURIComponent(dpop);

      qrRes = await passportRequest(session, '/passport/web/get_qrcode/', { next: BASE_URL }, activeSigner);
      }
      Object.assign(session.cookies, qrRes.cookies);
      const parsed = parseJsonSafe(qrRes.text);
      const data = parsed?.data || {};
      const errorCode = data.error_code ?? parsed?.error_code;
      if (errorCode !== 0 || parsed?.message !== 'success') {
        const desc = data.description || data.desc || '';
        throw new Error(`获取二维码失败（error_code=${errorCode ?? 'unknown'}${desc ? `：${cleanLogText(desc)}` : ''}）`);
      }
      const token = String(data.token || '');
      if (!token) throw new Error('二维码响应缺少 token');
      session.token = token;
      let qrRaw = String(data.qrcode || data.qrcode_url || '');
      if (!qrRaw) throw new Error('二维码响应缺少图片数据');
      let mime = 'image/png';
      let b64 = '';
      if (qrRaw.startsWith('data:')) {
        const m = qrRaw.match(/^data:([^;,]+)?(?:;base64)?,(.*)$/s);
        if (m) { if (m[1]) mime = m[1]; b64 = m[2]; }
      } else if (/^https?:\/\//i.test(qrRaw)) {
        const img = await fetchImpl(qrRaw, { signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined });
        if (!img.ok) throw new Error(`下载二维码失败（HTTP ${img.status}）`);
        const buf = Buffer.from(await img.arrayBuffer());
        b64 = buf.toString('base64');
        mime = img.headers.get('content-type')?.split(';')[0] || 'image/png';
      } else {
        b64 = qrRaw;
      }
      if (!b64) throw new Error('二维码图片数据为空');
      session.qrImage = `data:${mime};base64,${b64}`;
      const upstreamExpire = Number(data.expire_time);
      if (Number.isFinite(upstreamExpire) && upstreamExpire * 1000 > now()) {
        session.expiresAt = Math.min(session.expiresAt, upstreamExpire * 1000);
      }
      session.status = 'waiting_scan';
      session.message = session.channel === 'client' ? '请使用豆包 App 扫码登录' : '请使用豆包或飞书 App 扫码登录';
      logInfo(`start ok id=${shortId(session.id)} channel=${session.channel} expiresIn=${Math.max(0, Math.round((session.expiresAt - now()) / 1000))}s imageBytes=${b64.length}`);
      recordDiagnostic(session, 'start-ok');
      return publicView(session);
    } catch (err) {
      logWarn(`start failed id=${shortId(session.id)}: ${cleanLogText(err?.message || err)}`);
      recordDiagnostic(session, 'start-failed', { description: String(err?.message || err || '二维码生成失败') });
      const view = fail(session, String(err?.message || err || '二维码生成失败'));
      view.httpStatus = 502;
      return view;
    }
  }

  async function poll(id) {
    const session = sessions.get(String(id || ''));
    if (!session) return null;
    if (session.status === 'confirmed' || session.status === 'expired' || session.status === 'error') return publicView(session);
    if (session.pollPromise) return session.pollPromise;
    if (session.retryAt && now() < session.retryAt) return publicView(session);
    if (now() >= session.expiresAt) {
      session.status = 'expired';
      session.message = '二维码已过期，请重新生成';
      logInfo(`poll id=${shortId(session.id)} local_expired`);
      recordDiagnostic(session, 'local-expired');
      session.cookies = {};
      session.token = '';
      session.csrfToken = '';
      return publicView(session);
    }

    session.pollPromise = (async () => {
      try {
        let res;
        if (session.channel === 'client') {
          res = await clientPoll(session);
        } else {
          const activeSigner = await resolveSigner();
          res = await passportRequest(session, '/passport/web/check_qrconnect/', {
            next: BASE_URL,
            token: session.token,
          }, activeSigner);
        }
        Object.assign(session.cookies, res.cookies);
        const parsed = parseJsonSafe(res.text);
        const data = qrStatusFrom(parsed);
        const errorCode = data.error_code ?? parsed?.error_code;
        const rawStatus = String(data.status || '');
        const rawDesc = data.description || data.desc || '';
        const scanMeta = rawStatus === 'scanned' || rawStatus === 'confirmed'
          ? ` scanAppId=${data.scan_app_id ?? 'none'} scanDevice=${cleanLogText(typeof data.scan_device_info === 'string' ? data.scan_device_info : JSON.stringify(data.scan_device_info || {})) || 'none'}`
          : '';
        const verifyMeta = errorCode !== 0 && (data.verify_ways || data.pack_verify_way)
          ? ` verifyWays=${cleanLogText(JSON.stringify(data.verify_ways || data.pack_verify_way))} verifyDesc=${cleanLogText(data.verify_scene_desc || data.description || '')}`
          : '';
        logInfo(`poll id=${shortId(session.id)} http=${res.status} error_code=${errorCode ?? 'none'} status=${rawStatus || 'none'} topMessage=${cleanLogText(parsed?.message || '') || 'none'} desc=${cleanLogText(rawDesc) || 'none'} dataKeys=${Object.keys(data || {}).join(',') || 'none'}${scanMeta}${verifyMeta}`);
        if ((errorCode !== 0 && errorCode !== undefined) || ['scanned', 'confirmed', 'expired'].includes(rawStatus)) {
          recordDiagnostic(session, 'poll', {
            errorCode: errorCode === undefined ? null : errorCode,
            description: rawDesc || rawStatus || parsed?.message || '',
          });
        }
        if (errorCode !== 0 || (parsed?.message && parsed.message !== 'success')) {
          const desc = String(rawDesc || parsed?.message || '').toLowerCase();
          if (desc.includes('expired') || desc.includes('过期')) {
            session.lastError = { code: errorCode ?? parsed?.error_code ?? null, description: rawDesc || parsed?.message || 'expired' };
            session.status = 'expired';
            session.message = '二维码已过期，请重新生成';
            recordDiagnostic(session, 'expired', { description: session.lastError.description });
            session.cookies = {};
            session.token = '';
            session.csrfToken = '';
            return publicView(session);
          }
          const code = errorCode ?? parsed?.error_code ?? 'unknown';
          session.lastError = { code: Number.isFinite(Number(code)) ? Number(code) : null, description: rawDesc || parsed?.message || '' };
          recordDiagnostic(session, 'poll-error', { errorCode: session.lastError.code, description: session.lastError.description });
          if (Number(code) === 7) {
            session.rateLimitCount = Math.min(5, (session.rateLimitCount || 0) + 1);
            const delayMs = Math.min(10000, 3000 * session.rateLimitCount);
            session.retryAt = now() + delayMs;
            session.message = session.status === 'scanned'
              ? `已扫码，平台提示访问太频繁（error_code=7），正在自动重试（${session.rateLimitCount}/5）…`
              : `请求稍显频繁，正在自动重试（${session.rateLimitCount}/5）…`;
            logInfo(`poll id=${shortId(session.id)} rate_limited backoff=${delayMs}ms count=${session.rateLimitCount}`);
            return publicView(session);
          }
          session.message = `扫码服务异常（error_code=${code}${rawDesc ? `：${cleanLogText(rawDesc)}` : ''}），请刷新二维码重试`;
          return publicView(session);
        }

        session.rateLimitCount = 0;
        session.retryAt = 0;
        session.lastError = null;
        const status = rawStatus;
        if (status === 'new') {
          session.status = 'waiting_scan';
          session.message = session.channel === 'client' ? '请使用豆包 App 扫码登录' : '请使用豆包或飞书 App 扫码登录';
        } else if (status === 'scanned') {
          session.status = 'scanned';
          session.message = '已扫码，请在手机上确认登录';
        } else if (status === 'confirmed') {
          logInfo(`confirmed id=${shortId(session.id)} hasRedirect=${Boolean(data.redirect_url)}`);
          let redirectUrl = String(data.redirect_url || '');
          if (redirectUrl) {
            try { redirectUrl = new URL(redirectUrl, BASE_URL).href; } catch {}
            const finalRes = await request(redirectUrl, {
              cookies: session.cookies,
              followRedirects: true,
              timeout: 20000,
              extraHeaders: { 'User-Agent': session.ua },
              bareHeaders: session.channel === 'client',
            });
            Object.assign(session.cookies, finalRes.cookies);
            logInfo(`redirect done id=${shortId(session.id)} http=${finalRes.status} cookieNames=${Object.keys(finalRes.cookies).join(',') || 'none'}`);
          }
          const normalized = normalizeCookieInput(session.cookies);
          logInfo(`cookie normalized id=${shortId(session.id)} hasSessionid=${Boolean(normalized.cookies.sessionid || normalized.cookies.sessionid_ss)} cookieNames=${Object.keys(normalized.cookies).join(',') || 'none'}`);
          if (!normalized.cookies.sessionid && !normalized.cookies.sessionid_ss) {
            throw new Error('登录已确认，但未获取到 sessionid');
          }
          const account = await onConfirmed({
            label: session.label,
            accountId: session.accountId,
            enabled: session.enabled,
            primary: session.primary,
            cookieHeader: normalized.header,
            identity: session.channel === 'client' ? session.identity : null,
            surface: session.channel === 'client' ? (session.identity?.surface || '') : '',
            profile: session.channel === 'client' ? (session.identity?.profile || '') : '',
          });
          session.account = account;
          session.status = 'confirmed';
          session.message = session.accountId ? '登录成功，已更新账号登录态' : '登录成功，账号已加入账号池';
          logInfo(`saved id=${shortId(session.id)} mode=${session.accountId ? 'update' : 'create'} accountId=${account?.id || 'none'} surface=${session.channel === 'client' ? (session.identity?.surface || 'none') : 'web'}`);
          session.cookies = {};
          session.token = '';
          session.csrfToken = '';
        } else if (status === 'expired') {
          session.status = 'expired';
          session.message = '二维码已过期，请重新生成';
          session.cookies = {};
          session.token = '';
          session.csrfToken = '';
        } else {
          session.status = 'waiting_scan';
          session.message = '等待扫码登录…';
        }
        return publicView(session);
      } catch (err) {
        logWarn(`poll failed id=${shortId(session.id)}: ${cleanLogText(err?.message || err)}`);
        recordDiagnostic(session, 'poll-failed', { description: String(err?.message || err || '扫码状态查询失败') });
        session.lastError = { code: null, description: String(err?.message || err || '扫码状态查询失败') };
        return fail(session, String(err?.message || err || '扫码状态查询失败'));
      } finally {
        session.pollPromise = null;
      }
    })();
    return session.pollPromise;
  }

  function cancel(id) {
    const session = sessions.get(String(id || ''));
    if (!session) return false;
    logInfo(`cancel id=${shortId(session.id)}`);
    session.cookies = {};
    session.token = '';
    session.csrfToken = '';
    sessions.delete(session.id);
    return true;
  }

  return { start, poll, cancel, startSms, verifySms, diagnostics };
}