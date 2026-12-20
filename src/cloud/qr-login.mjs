// 豆包网页扫码登录：拉取二维码、轮询状态、登录成功后提取 cookie 并交给账号池保存。
// 整个过程由管理后端在服务端完成，浏览器只拿到二维码图片和状态，不会接触 Cookie 明文。
// 扫码请求按官方 passport SDK（页面 JS）的算法补齐 sign / qs / x-tt-passport-aid-sign，
// 并复用现有 signer.mjs 的 bdms 签名器追加 a_bogus；不启动无头浏览器。
import crypto from 'node:crypto';
import { normalizeCookieInput } from './cookies.mjs';
import { createSigner } from './signer.mjs';

const BASE_URL = 'https://www.doubao.com';
const PASSPORT_HOST = 'https://accounts.doubao.com';
const AID = '497858';
// 豆包网页 passport SDK 初始化使用的公开 appKey（来自页面 chat.js 的 sdk 配置）。
const PASSPORT_APP_KEY = '2094abfcccefaeaffd24c622475fba10';
const PASSPORT_JSSDK_VERSION = '4.4.6';
const PASSPORT_JSSDK_TYPE = 'normal';
const CAPTCHA_BUILD_VERSION = '4.0.26';
const CAPTCHA_REAL_VERSION = '1.0.0.1105';
const REFERER = `${BASE_URL}/`;
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
// 豆包桌面客户端（Mac/Windows App）扫码通道使用的 UA；客户端通道走 www.doubao.com 的 passport 接口，
// 不依赖网页端匿名会话（biz_auth）和 bdms 签名。
const CLIENT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.40.20';
const POLL_TIMEOUT_MS = 120000;
const MAX_SESSIONS = 20;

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

function passportTs(nowMs) {
  const d = new Date(nowMs);
  return String(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0, 0) / 1000);
}

// 与 passport SDK 的 Saix.g 一致：按 key 排序取前 10 个参数计算 sign，qs 为这 10 个 key 的 XOR5 hex。
export function passportSignParams(params, appKey = PASSPORT_APP_KEY) {
  const keys = Object.keys(params).sort().slice(0, 10);
  const str = keys.map((k) => {
    const v = params[k];
    return `${k}=${typeof v === 'object' && v !== null ? JSON.stringify(v) : v}`;
  }).join('&');
  const sign = crypto.createHash('sha256').update(`${str}&&app_key=${appKey}`).digest('hex');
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
function buildBrowserInfo() {
  const now = Date.now();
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
      vendor: 'Google Inc. (Apple)',
      renderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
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
  let autoSignerPromise = null;
  let dpopKey = null;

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
      if (session.createdAt < cutoff && session.status !== 'waiting_scan' && session.status !== 'scanned') sessions.delete(id);
    }
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt);
      while (sessions.size >= MAX_SESSIONS && oldest.length) sessions.delete(oldest.shift().id);
    }
  }

  async function clientStart(session) {
    session.ua = CLIENT_USER_AGENT;
    const uaHeader = { 'User-Agent': CLIENT_USER_AGENT };
    const accept = 'application/json, text/plain, */*';
    // 模拟豆包桌面客户端进入登录页，拿到 ttwid 等基础 Cookie。
    const home = await request(BASE_URL + '/chat/login', {
      cookies: session.cookies,
      extraHeaders: { ...uaHeader, Accept: accept },
      followRedirects: true,
      bareHeaders: true,
    });
    Object.assign(session.cookies, home.cookies);

    const csrfRes = await request(`${BASE_URL}/passport/safe/csrf_token/?aid=${AID}`, {
      cookies: session.cookies,
      extraHeaders: { ...uaHeader, Accept: accept },
      followRedirects: true,
      bareHeaders: true,
    });
    Object.assign(session.cookies, csrfRes.cookies);
    const parsedCsrf = parseJsonSafe(csrfRes.text);
    const csrf = parsedCsrf?.data?.passport_csrf_token || session.cookies.passport_csrf_token || session.cookies.passport_csrf_token_default || '';
    logInfo(`client csrf http=${csrfRes.status} ok=${Boolean(csrf)} cookieNames=${Object.keys(session.cookies).join(',') || 'none'}`);
    if (!csrf) throw new Error('未能获取扫码登录参数（csrf token）');
    session.csrfToken = csrf;
    session.cookies.passport_csrf_token = session.cookies.passport_csrf_token || csrf;

    const qrRes = await request(`${BASE_URL}/passport/web/get_qrcode/?next=${encodeURIComponent(BASE_URL + '/chat/')}&aid=${AID}`, {
      cookies: session.cookies,
      extraHeaders: {
        ...uaHeader,
        Accept: accept,
        Referer: `${BASE_URL}/chat/login`,
        'x-tt-passport-csrf-token': csrf,
      },
      followRedirects: true,
      bareHeaders: true,
    });
    logInfo(`client get_qrcode http=${qrRes.status}`);
    return qrRes;
  }

  async function clientPoll(session) {
    return request(`${BASE_URL}/passport/web/check_qrconnect/?next=${encodeURIComponent(BASE_URL)}&token=${encodeURIComponent(session.token)}&aid=${AID}`, {
      cookies: session.cookies,
      extraHeaders: {
        'User-Agent': CLIENT_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        'x-tt-passport-csrf-token': session.csrfToken,
      },
      followRedirects: true,
      bareHeaders: true,
    });
  }

  function publicView(session) {
    return {
      id: session.id,
      status: session.status,
      message: session.message,
      qrImage: session.qrImage,
      expiresAt: new Date(session.expiresAt).toISOString(),
      accountId: session.accountId || '',
      mode: session.accountId ? 'update' : 'create',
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

  async function start({ label = '', accountId = '', enabled = true, primary = false } = {}) {
    cleanup();
    const session = {
      id: crypto.randomUUID(),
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
      ua: USER_AGENT,
      fp: '',
      traceId: '',
      browserInfoEncoded: '',
      retryAt: 0,
      rateLimitCount: 0,
      channel,
    };
    sessions.set(session.id, session);
    logInfo(`start id=${shortId(session.id)} channel=${session.channel} mode=${session.accountId ? 'update' : 'create'} enabled=${session.enabled} primary=${session.primary} label=${session.label ? 'yes' : 'no'}`);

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
      return publicView(session);
    } catch (err) {
      logWarn(`start failed id=${shortId(session.id)}: ${cleanLogText(err?.message || err)}`);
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
        logInfo(`poll id=${shortId(session.id)} http=${res.status} error_code=${errorCode ?? 'none'} status=${rawStatus || 'none'} topMessage=${cleanLogText(parsed?.message || '') || 'none'} desc=${cleanLogText(rawDesc) || 'none'} dataKeys=${Object.keys(data || {}).join(',') || 'none'}`);
        if (errorCode !== 0 || (parsed?.message && parsed.message !== 'success')) {
          const desc = String(rawDesc || parsed?.message || '').toLowerCase();
          if (desc.includes('expired') || desc.includes('过期')) {
            session.status = 'expired';
            session.message = '二维码已过期，请重新生成';
            session.cookies = {};
            session.token = '';
            session.csrfToken = '';
            return publicView(session);
          }
          const code = errorCode ?? parsed?.error_code ?? 'unknown';
          if (Number(code) === 7) {
            session.rateLimitCount = Math.min(5, (session.rateLimitCount || 0) + 1);
            const delayMs = Math.min(10000, 3000 * session.rateLimitCount);
            session.retryAt = now() + delayMs;
            session.message = session.status === 'scanned'
              ? '已扫码，正在确认登录，请稍候…'
              : '请求稍显频繁，正在重试…';
            logInfo(`poll id=${shortId(session.id)} rate_limited backoff=${delayMs}ms count=${session.rateLimitCount}`);
            return publicView(session);
          }
          session.message = `扫码服务异常（error_code=${code}${rawDesc ? `：${cleanLogText(rawDesc)}` : ''}），请刷新二维码重试`;
          return publicView(session);
        }

        session.rateLimitCount = 0;
        session.retryAt = 0;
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
          });
          session.account = account;
          session.status = 'confirmed';
          session.message = session.accountId ? '登录成功，已更新账号登录态' : '登录成功，账号已加入账号池';
          logInfo(`saved id=${shortId(session.id)} mode=${session.accountId ? 'update' : 'create'} accountId=${account?.id || 'none'}`);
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

  return { start, poll, cancel };
}