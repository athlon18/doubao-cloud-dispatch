// 发起云会话派单：签名 → POST /chat/completion → 读 SSE → 聚合成结果
import crypto from 'node:crypto';
import { createSigner, DEFAULT_UA } from './signer.mjs';
import { loadCookies, normalizeCookieInput } from './cookies.mjs';
import { buildPayload, buildQuery } from './protocol.mjs';
import { SseParser, ReplyAccumulator, findStreamError } from './sse.mjs';
import { redactSensitiveText } from './redact.mjs';

export const BASE_URL = 'https://www.doubao.com';

// bdms 钩子会把 URL 改写成绝对地址（带 location.origin）；这里兼容相对/绝对两种形式
function absoluteUrl(signedUrl, baseUrl) {
  return /^https?:\/\//i.test(signedUrl) ? signedUrl : String(baseUrl).replace(/\/$/, '') + signedUrl;
}

export class DcdHttpError extends Error {
  constructor(status, body, url, headers) {
    super(`doubao /chat/completion HTTP ${status}`);
    this.name = 'DcdHttpError';
    this.status = status;
    this.body = redactSensitiveText(body);
    this.url = redactSensitiveText(url);
    this.headers = headers || null;
    this.retryAfter = headers && typeof headers.get === 'function' ? headers.get('retry-after') : null;
    this.rateLimitReset = headers && typeof headers.get === 'function' ? headers.get('x-ratelimit-reset') : null;
  }
}

export class DcdTimeoutError extends Error {
  constructor(ms, partial) {
    super(`dispatch timed out after ${ms}ms`);
    this.name = 'DcdTimeoutError';
    this.timeoutMs = ms;
    this.partial = partial;
  }
}

function cookieHeaderOf(cookies, env) {
  if (!cookies) return loadCookies({ env }).header;
  if (typeof cookies === 'string') return normalizeCookieInput(cookies).header;
  if (cookies.header) return cookies.header;
  return normalizeCookieInput(cookies).header;
}

/**
 * 列出账号下可派单的设备（GET /alice/dispatch/all_devices_v2）。
 * @returns {Promise<object>} 接口原始 JSON
 */
export async function listDevices({ cookies, signer, queryOptions, fetchImpl = globalThis.fetch, baseUrl = BASE_URL, timeoutMs = 30000 } = {}) {
  let ownSigner = false;
  if (!signer) { signer = await createSigner(); ownSigner = true; }
  try {
    const cookieHeader = cookieHeaderOf(cookies, process.env);
    const q = new URLSearchParams(buildQuery(queryOptions || {})).toString();
    const signed = await signer.sign('/alice/dispatch/all_devices_v2?' + q, { method: 'GET' });
    const targetUrl = absoluteUrl(signed.url, baseUrl);
    const resp = await fetchImpl(targetUrl, {
      method: 'GET',
      headers: {
        'user-agent': signer.ua || DEFAULT_UA,
        cookie: cookieHeader,
        referer: 'chrome://doubao-chat/',
        'x-flow-trace': crypto.randomUUID(),
        accept: 'application/json, text/plain, */*',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await resp.text();
    if (!resp.ok) throw new DcdHttpError(resp.status, body, targetUrl, resp.headers);
    try { return JSON.parse(body); } catch { throw new Error('listDevices: response is not JSON: ' + redactSensitiveText(body.slice(0, 200))); }
  } finally {
    if (ownSigner) signer.close?.();
  }
}

/**
 * 通过云会话向所选设备派单。
 * @param {object} args
 * @param {string} args.text 发给云会话的消息
 * @param {string} [args.conversationId] 复用已有会话（不传则新建）
 * @param {object|string} [args.cookies] cookie 对象 / 原始 cookie 串；省略则读 DCD_COOKIE_FILE / 默认位置
 * @param {object} [args.signer] createSigner() 的返回值；省略则内部创建并关闭（批量调用时建议复用）
 * @param {object} [args.queryOptions] buildQuery 的覆盖项
 * @param {number} [args.timeoutMs=600000] 整体超时
 * @param {boolean} [args.captureRaw=false] 结果里附带原始 SSE 文本
 * @param {(ev: {event: string, data: any, state: object}) => void} [args.onEvent] 实时事件回调（可用于流式打印）
 */
export async function dispatch({
  text,
  conversationId,
  cookies,
  signer,
  payloadOptions,
  queryOptions,
  timeoutMs = 600000,
  captureRaw = false,
  fetchImpl = globalThis.fetch,
  baseUrl = BASE_URL,
  onEvent,
  ...rest
} = {}) {
  if (!text || !String(text).trim()) throw new Error('dispatch: text is required');
  const opts = {
    ...rest,
    ...(conversationId ? { conversationId } : {}),
    ...(payloadOptions || {}),
  };
  const macProfile = ['mac', 'desktop-mac'].includes(String(opts.clientProfile || '').toLowerCase());
  const cookieHeader = cookieHeaderOf(cookies, process.env);
  let ownSigner = false;
  if (!signer || (macProfile && signer.platform !== 'mac')) {
    signer = await createSigner(macProfile ? { platform: 'mac' } : {});
    ownSigner = true;
  }

  const startedAt = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('dcd-timeout')), timeoutMs);
  const acc = new ReplyAccumulator();
  let raw = '';
  let status = 0;
  let signedUrl = '';
  const state = acc.state;

  const emit = (ev) => {
    if (typeof onEvent === 'function') {
      try { onEvent({ ...ev, state }); } catch { /* 回调异常不影响主流程 */ }
    }
  };

  try {
    const payload = buildPayload(text, opts);
    const body = JSON.stringify(payload);
    const q = new URLSearchParams(buildQuery(opts)).toString();
    const signed = await signer.sign('/chat/completion?' + q, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    signedUrl = signed.url;
    if (!/[?&]a_bogus=/.test(signedUrl)) throw new Error('dispatch: signer did not append a_bogus');

    const targetUrl = absoluteUrl(signedUrl, baseUrl);
    const requestHeaders = macProfile ? {
      'content-type': 'application/json; encoding=utf-8',
      'agw-js-conv': 'str',
      'user-agent': signer.ua || DEFAULT_UA,
      cookie: cookieHeader,
      accept: 'text/event-stream',
    } : {
      'content-type': 'application/json',
      'agw-js-conv': 'str, str',
      'user-agent': signer.ua || DEFAULT_UA,
      cookie: cookieHeader,
      referer: 'chrome://doubao-chat/',
      'x-flow-trace': crypto.randomUUID(),
      accept: 'text/event-stream',
    };
    const resp = await fetchImpl(targetUrl, {
      method: 'POST',
      headers: requestHeaders,
      body,
      signal: ac.signal,
    });
    status = resp.status;
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new DcdHttpError(status, errBody, targetUrl, resp.headers);
    }

    const parser = new SseParser((ev) => {
      acc.consume(ev);
      emit(ev);
    });
    const decoder = new TextDecoder('utf-8');
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          raw += chunk;
          parser.push(chunk);
        }
      } catch (e) {
        if (ac.signal.aborted) throw new DcdTimeoutError(timeoutMs, state);
        throw e;
      } finally {
        try { reader.releaseLock?.(); } catch { /* ignore */ }
      }
      const tail = decoder.decode();
      if (tail) { raw += tail; parser.push(tail); }
    } else {
      // 某些 fetch 实现没有流式 body：退化为整段读取
      const whole = await resp.text();
      raw = whole;
      parser.push(whole);
    }
    parser.end();

    if (!state.events.SSE_ACK) {
      const streamErr = findStreamError(raw);
      if (streamErr) {
        const err = new Error(`dispatch: stream error ${streamErr.code}: ${redactSensitiveText(streamErr.message)}; status=${status} body=${redactSensitiveText(String(raw).slice(0, 500))}`);
        err.code = streamErr.code;
        err.status = status;
        throw err;
      }
      throw new Error('dispatch: response had no SSE_ACK (not a valid completion stream); status=' + status + ' body=' + redactSensitiveText(String(raw).slice(0, 500)));
    }

    return {
      ok: true,
      status,
      durationMs: Date.now() - startedAt,
      conversationId: state.conversationId,
      sectionId: state.sectionId,
      questionId: state.questionId,
      localMessageId: state.localMessageId,
      messageId: state.messageId,
      messageIndex: state.messageIndex,
      assistantMessageIndex: state.assistantMessageIndex,
      lastMessageIndex: state.lastMessageIndex,
      text: state.text.trim(),
      brief: state.brief,
      toolCalls: state.toolCalls,
      finishReason: state.finishReason,
      done: state.done,
      events: state.events,
      ...(captureRaw ? { raw } : {}),
    };
  } catch (e) {
    if (e instanceof DcdTimeoutError) throw e;
    if (ac.signal.aborted) throw new DcdTimeoutError(timeoutMs, state);
    throw e;
  } finally {
    clearTimeout(timer);
    if (ownSigner) signer.close?.();
  }
}
