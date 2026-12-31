// 发起云会话派单：签名 → POST /chat/completion → 读 SSE → 聚合成结果
import crypto from 'node:crypto';
import { createSigner, DEFAULT_UA, MAC_UA } from './signer.mjs';
import { loadCookies, normalizeCookieInput } from './cookies.mjs';
import { buildPayload, buildQuery, buildSamanthaPayload, buildSamanthaQuery, buildSamanthaHeaders } from './protocol.mjs';
import { resolveSamanthaRuntimeVersionInfo } from './samantha-runtime.mjs';
import { checkVersionAdmission } from './version-lifecycle.mjs';
import { SseParser, ReplyAccumulator, SamanthaAccumulator, findStreamError } from './sse.mjs';
import { redactSensitiveText } from './redact.mjs';
import { normalizeVersionSurface } from './client-version-baselines.mjs';
import {
  resolveClientProfilePack,
  hasActiveClientProfilePack,
  applyClientProfilePackToIdentity,
} from './client-profile-pack.mjs';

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

export function clientAbortError(cause) {
  const err = new Error('client disconnected');
  err.name = 'AbortError';
  err.code = 'CLIENT_ABORTED';
  err.retryable = false;
  if (cause !== undefined) err.cause = cause;
  return err;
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
 * @param {number} [args.timeoutMs=600000] 整体超时；0 表示不超时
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
  useSamanthaChat = false,
  signal,
  ...rest
} = {}) {
  if (!text || !String(text).trim()) throw new Error('dispatch: text is required');
  const opts = {
    ...rest,
    ...(conversationId ? { conversationId } : {}),
    ...(payloadOptions || {}),
  };
  const macProfile = ['mac', 'desktop-mac'].includes(String(opts.clientProfile || '').toLowerCase());
  let accountIdentity = opts.accountIdentity && typeof opts.accountIdentity === 'object' ? opts.accountIdentity : {};
  const samantha = useSamanthaChat === true || opts.useSamanthaChat === true;
  // Client Profile Pack：显式指定（请求/账号线路身份）或该端存在 active.json 指针时，
  // 用选中的版本画像覆盖桌面请求的版本字段；设备 DID/IID/fp/Cookie 保持账号原有绑定不变。
  const packEnv = opts.env || process.env;
  const packSurface = normalizeVersionSurface(accountIdentity.surface)
    || (macProfile ? 'mac-client' : (String(opts.clientProfile || '').toLowerCase() === 'desktop' ? 'windows-client' : ''));
  const packHint = String(opts.clientPack || opts.clientPackId || accountIdentity.clientPack || '').trim();
  let clientPackInfo = null;
  if (packSurface && (packHint || hasActiveClientProfilePack(packSurface, { env: packEnv }))) {
    const packRes = resolveClientProfilePack({
      surface: packSurface,
      packId: packHint,
      env: packEnv,
      capability: opts.requireCapability || '',
      capabilityValue: opts.capabilityValue || '',
      key: opts.sessionKey || opts.accountId || accountIdentity.deviceId || opts.clientDeviceId || opts.conversationId || '',
    });
    if (!packRes.ok) {
      const packErr = new Error(`dispatch: client pack rejected ${packRes.code} (${packRes.requestedPackId || packSurface}${packRes.reason ? `: ${packRes.reason}` : ''})`);
      packErr.code = packRes.code;
      packErr.status = 409;
      packErr.clientPack = packRes;
      throw packErr;
    }
    const pack = packRes.pack;
    clientPackInfo = {
      id: pack.id,
      surface: pack.surface,
      state: pack.state,
      source: pack.source,
      fingerprint: pack.fingerprint,
      capabilities: pack.capabilities || {},
      selection: packRes.selection,
    };
    if (packRes.selection.mode !== 'default') {
      accountIdentity = applyClientProfilePackToIdentity(accountIdentity, pack);
      opts.accountIdentity = accountIdentity;
      if (pack.surface === 'mac-client' || pack.surface === 'windows-client') {
        opts.pcVersion = pack.appVersion;
        opts.samanthaRuntimeVersion = pack.runtimeVersion || '';
        opts.chromiumVersion = pack.chromiumVersion || '';
        opts.channel = pack.channel || '';
        opts.userAgent = pack.userAgent || '';
      }
    }
  }
  const identityPlatform = String(accountIdentity.platform || '').toLowerCase();
  const effectiveMac = macProfile || identityPlatform === 'macos' || identityPlatform === 'mac';
  const signerPlatform = effectiveMac ? 'mac' : 'windows';
  // P3 网关准入：生命周期账本里未达 live-verified 的版本不允许自动路由；
  // 无账本 / 未知历史版本 / 开关关闭时保持现有行为（向后兼容）。
  const admissionSurface = accountIdentity.surface === 'ipados' ? 'ios' : accountIdentity.surface;
  const admission = checkVersionAdmission({
    surface: admissionSurface,
    appVersion: accountIdentity.pcVersion || '',
    runtimeVersion: accountIdentity.runtimeVersion || accountIdentity.samanthaRuntimeVersion || '',
    env: packEnv,
  });
  if (!admission.allowed) {
    const admissionErr = new Error(`dispatch: ${admission.code} ${admission.reason} (${admissionSurface || '?'} ${accountIdentity.pcVersion || '?'})`);
    admissionErr.code = admission.code;
    admissionErr.status = 409;
    admissionErr.versionLifecycle = admission;
    throw admissionErr;
  }
  const cookieHeader = cookieHeaderOf(cookies, process.env);
  let ownSigner = false;
  if (!samantha) {
    const signerMismatch = Boolean(signer && (
      (signer.platform && signer.platform !== signerPlatform)
      || (accountIdentity.userAgent && signer.ua && signer.ua !== accountIdentity.userAgent)
    ));
    if (!signer || signerMismatch) {
      signer = await createSigner({
        platform: signerPlatform,
        ...(accountIdentity.userAgent ? { ua: accountIdentity.userAgent } : {}),
      });
      ownSigner = true;
    }
  }

  const startedAt = Date.now();
  const ac = new AbortController();
  const onExternalAbort = () => { try { ac.abort(signal?.reason); } catch { /* ignore */ } };
  if (signal) {
    if (signal.aborted) onExternalAbort();
    else signal.addEventListener?.('abort', onExternalAbort, { once: true });
  }
  const timer = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? setTimeout(() => ac.abort(new Error('dcd-timeout')), Number(timeoutMs))
    : null;
  const acc = samantha ? new SamanthaAccumulator() : new ReplyAccumulator();
  let raw = '';
  let earlyStopped = false;
  let status = 0;
  let signedUrl = '';
  const state = acc.state;

  const emit = (ev) => {
    if (typeof onEvent === 'function') {
      try { onEvent({ ...ev, state }); } catch { /* 回调异常不影响主流程 */ }
    }
  };

  try {
    let body;
    let targetUrl;
    let requestHeaders;
    let samanthaRuntimeInfo = null;
    if (samantha) {
      // 普通聊天通道：与官方 Mac 客户端页面一致，不签 a_bogus。
      body = JSON.stringify(buildSamanthaPayload(text, opts));
      samanthaRuntimeInfo = resolveSamanthaRuntimeVersionInfo({
        explicit: opts.samanthaRuntimeVersion,
        identity: opts.accountIdentity && typeof opts.accountIdentity === 'object' ? opts.accountIdentity : {},
        env: opts.env || process.env,
      });
      const q = new URLSearchParams(buildSamanthaQuery(opts)).toString();
      signedUrl = String(baseUrl).replace(/\/$/, '') + '/samantha/chat/completion?' + q;
      targetUrl = signedUrl;
      requestHeaders = {
        ...buildSamanthaHeaders({ ...opts, accountIdentity, clientProfile: effectiveMac ? 'mac' : opts.clientProfile }),
        cookie: cookieHeader,
      };
    } else {
      const payload = buildPayload(text, opts);
      body = JSON.stringify(payload);
      const q = new URLSearchParams(buildQuery(opts)).toString();
      const signed = await signer.sign('/chat/completion?' + q, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      signedUrl = signed.url;
      if (!/[?&]a_bogus=/.test(signedUrl)) throw new Error('dispatch: signer did not append a_bogus');

      targetUrl = absoluteUrl(signedUrl, baseUrl);
      requestHeaders = effectiveMac ? {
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
    }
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

    let streamErrorSeen = false;
    const parser = new SseParser((ev) => {
      acc.consume(ev);
      if (ev.event === 'STREAM_ERROR' || acc.state.streamError) streamErrorSeen = true;
      emit(ev);
    });
    const decoder = new TextDecoder('utf-8');
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      let finishedEarly = false;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          raw += chunk;
          parser.push(chunk);
          // 有些账号/设备的上游在 SSE_REPLY_END(2/3) 或 STREAM_ERROR 之后不会主动断开 HTTP 连接，
          // 继续等 EOF 会把已完成/已失败的请求无限挂起（timeoutMs=0 时尤其明显）。
          if (acc.state.done || streamErrorSeen) { finishedEarly = true; break; }
        }
        if (finishedEarly) {
          // 不 await cancel：Node/undici 对半开连接调用 reader.cancel() 可能长时间不 resolve，
          // 直接 abort 底层请求并异步取消读取即可立即返回。
          earlyStopped = true;
          try { ac.abort(new Error('dispatch-complete')); } catch { /* ignore */ }
          try { const p = reader.cancel(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch { /* 上游连接可能已被对端关闭 */ }
        }
      } catch (e) {
        if (signal?.aborted) throw clientAbortError(e);
        if (ac.signal.aborted) throw new DcdTimeoutError(timeoutMs, state);
        throw e;
      } finally {
        try { reader.releaseLock?.(); } catch { /* ignore */ }
      }
      if (!finishedEarly) {
        const tail = decoder.decode();
        if (tail) { raw += tail; parser.push(tail); }
      }
    } else {
      // 某些 fetch 实现没有流式 body：退化为整段读取
      const whole = await resp.text();
      raw = whole;
      parser.push(whole);
    }
    parser.end();

    if (samantha) {
      const se = state.streamError;
      if (se || streamErrorSeen) {
        const detail = se
          ? `dispatch: stream error ${se.code ?? 'unknown'}: ${redactSensitiveText(String(se.raw || se.message || '').slice(0, 4000))}`
          : `dispatch: upstream returned STREAM_ERROR without error detail; status=${status} body=${redactSensitiveText(String(raw).slice(0, 500))}`;
        const err = new Error(detail);
        if (se?.code) err.code = se.code;
        err.status = status;
        throw err;
      }
      if (!state.done && !state.text) {
        throw new Error('dispatch: samantha response had no message text; status=' + status + ' body=' + redactSensitiveText(String(raw).slice(0, 500)));
      }
    } else {
      const streamErr = findStreamError(raw);
      if (streamErrorSeen || (!state.events.SSE_ACK && streamErr)) {
        if (streamErr) {
          const err = new Error(`dispatch: stream error ${streamErr.code}: ${redactSensitiveText(streamErr.message)}; status=${status} body=${redactSensitiveText(String(raw).slice(0, 500))}`);
          err.code = streamErr.code;
          err.status = status;
          throw err;
        }
        throw new Error('dispatch: upstream returned STREAM_ERROR without error detail; status=' + status + ' body=' + redactSensitiveText(String(raw).slice(0, 500)));
      }
      if (!state.events.SSE_ACK) {
        throw new Error('dispatch: response had no SSE_ACK (not a valid completion stream); status=' + status + ' body=' + redactSensitiveText(String(raw).slice(0, 500)));
      }
    }

    return {
      ok: true,
      status,
      durationMs: Date.now() - startedAt,
      transport: samantha ? 'samantha' : 'work',
      conversationId: state.conversationId && state.conversationId !== '0' ? state.conversationId : '',
      localConversationId: state.localConversationId || (samantha ? String(opts.localConversationId || '') : ''),
      ...(samantha ? {
        samanthaRuntimeVersion: samanthaRuntimeInfo?.version || '',
        samanthaRuntimeVersionSource: samanthaRuntimeInfo?.source || '',
      } : {}),
      ...(clientPackInfo ? { clientPack: clientPackInfo } : {}),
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
    if (e && typeof e === 'object') {
      const elapsed = Date.now() - startedAt;
      if (!Number.isFinite(Number(e.responseBytes))) e.responseBytes = Buffer.byteLength(raw || '', 'utf8');
      if (!Number.isFinite(Number(e.latencyMs))) e.latencyMs = elapsed;
      if (!e.endpoint) e.endpoint = samantha ? '/samantha/chat/completion' : '/chat/completion';
      if (!e.transport) e.transport = samantha ? 'samantha' : 'work';
      if (!e.httpStatus && status) e.httpStatus = status;
    }
    if (signal?.aborted || e?.code === 'CLIENT_ABORTED') throw clientAbortError(e);
    if (e instanceof DcdTimeoutError) throw e;
    if (ac.signal.aborted && !earlyStopped) throw new DcdTimeoutError(timeoutMs, state);
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onExternalAbort);
    if (ownSigner) signer.close?.();
  }
}
