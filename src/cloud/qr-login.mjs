// 豆包网页扫码登录：拉取二维码、轮询状态、登录成功后提取 cookie 并交给账号池保存。
// 整个过程由管理后端在服务端完成，浏览器只拿到二维码图片和状态，不会接触 Cookie 明文。
import crypto from 'node:crypto';
import { normalizeCookieInput } from './cookies.mjs';

const BASE_URL = 'https://www.doubao.com';
const AID = '497858';
const REFERER = 'https://www.doubao.com/chat/login';
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const POLL_TIMEOUT_MS = 120000;
const MAX_SESSIONS = 20;

const BASE_HEADERS = {
  'User-Agent': USER_AGENT,
  'Accept': 'application/json, text/plain, */*',
  'Referer': REFERER,
  'Origin': BASE_URL,
};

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

/**
 * 创建扫码登录会话管理器。
 * @param {object} opts
 * @param {(payload: {label:string, accountId:string, enabled:boolean, primary:boolean, cookieHeader:string}) => object} opts.onConfirmed
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {() => number} [opts.now]
 * @param {number} [opts.timeoutMs]
 */
export function createQrLoginManager({ onConfirmed, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = POLL_TIMEOUT_MS, logger = null } = {}) {
  if (typeof onConfirmed !== 'function') throw new Error('createQrLoginManager: onConfirmed is required');
  const shortId = (id) => String(id || '').slice(0, 8);
  const cleanLogText = (v) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f]/g, '').trim().slice(0, 180);
  const logInfo = (msg) => { try { logger?.info?.(`[admin][qr] ${msg}`); } catch {} };
  const logWarn = (msg) => { try { (logger?.warn || logger?.error)?.call(logger, `[admin][qr] ${msg}`); } catch {} };
  if (typeof fetchImpl !== 'function') throw new Error('createQrLoginManager: fetch is unavailable');
  const sessions = new Map();

  async function request(url, { cookies, extraHeaders = {}, followRedirects = false, timeout = 15000 } = {}) {
    let current = url;
    const collected = {};
    let lastResponse = null;
    for (let hop = 0; hop < 10; hop++) {
      const merged = { ...cookies, ...collected };
      const headers = { ...BASE_HEADERS, ...extraHeaders };
      if (Object.keys(merged).length) headers.Cookie = cookieHeader(merged);
      let res;
      try {
        res = await fetchImpl(current, {
          method: 'GET',
          headers,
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
      try { const u = new URL(current); logInfo(`http ${u.pathname} -> ${res.status}`); } catch {}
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
    };
    sessions.set(session.id, session);
    logInfo(`start id=${shortId(session.id)} mode=${session.accountId ? 'update' : 'create'} enabled=${session.enabled} primary=${session.primary} label=${session.label ? 'yes' : 'no'}`);

    try {
      const home = await request(BASE_URL + '/', { cookies: session.cookies });
      Object.assign(session.cookies, home.cookies);

      let csrf = session.cookies.passport_csrf_token || session.cookies.passport_csrf_token_default || '';
      if (!csrf) {
        const csrfRes = await request(`${BASE_URL}/passport/safe/csrf_token/?aid=${AID}`, { cookies: session.cookies });
        Object.assign(session.cookies, csrfRes.cookies);
        const parsed = parseJsonSafe(csrfRes.text);
        csrf = parsed?.data?.passport_csrf_token || session.cookies.passport_csrf_token || '';
      }
      if (!csrf) throw new Error('未能获取扫码登录参数（csrf token）');
      session.csrfToken = csrf;

      const next = encodeURIComponent(BASE_URL);
      const qrRes = await request(`${BASE_URL}/passport/web/get_qrcode/?next=${next}&aid=${AID}`, {
        cookies: session.cookies,
        extraHeaders: { 'x-tt-passport-csrf-token': csrf },
      });
      Object.assign(session.cookies, qrRes.cookies);
      const parsed = parseJsonSafe(qrRes.text);
      const data = parsed?.data || {};
      const errorCode = data.error_code ?? parsed?.error_code;
      if (errorCode !== 0 || parsed?.message !== 'success') {
        throw new Error(`获取二维码失败（error_code=${errorCode ?? 'unknown'}）`);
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
      session.message = '请使用豆包 App 扫码登录';
      logInfo(`start ok id=${shortId(session.id)} expiresIn=${Math.max(0, Math.round((session.expiresAt - now()) / 1000))}s imageBytes=${b64.length}`);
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
        const next = encodeURIComponent(BASE_URL);
        const url = `${BASE_URL}/passport/web/check_qrconnect/?next=${next}&token=${encodeURIComponent(session.token)}&aid=${AID}`;
        const res = await request(url, {
          cookies: session.cookies,
          extraHeaders: { 'x-tt-passport-csrf-token': session.csrfToken },
        });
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
          session.message = '等待扫码确认…';
          return publicView(session);
        }

        const status = rawStatus;
        if (status === 'new') {
          session.status = 'waiting_scan';
          session.message = '请使用豆包 App 扫码登录';
        } else if (status === 'scanned') {
          session.status = 'scanned';
          session.message = '已扫码，请在手机上确认登录';
        } else if (status === 'confirmed') {
          logInfo(`confirmed id=${shortId(session.id)} hasRedirect=${Boolean(data.redirect_url)}`);
          let redirectUrl = String(data.redirect_url || '');
          if (redirectUrl) {
            const finalRes = await request(redirectUrl, {
              cookies: session.cookies,
              followRedirects: true,
              timeout: 20000,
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
