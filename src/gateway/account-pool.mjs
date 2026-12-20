// 多账号池运行时：同一条请求优先使用一个账号；在尚未向客户端输出任何文本前失败，
// 自动切换下一个启用账号；已输出增量文本后不能重试，避免重复/错位 SSE。
import { redactSensitiveText, safeErrorSnippet } from '../cloud/redact.mjs';

export function createAccountStats({ now = Date.now } = {}) {
  const map = new Map();
  function entry(id) {
    if (!map.has(id)) {
      map.set(id, { requests: 0, successes: 0, failures: 0, lastUsedAt: null, lastDurationMs: null, lastError: '' });
    }
    return map.get(id);
  }
  return {
    begin(id) { entry(id).requests += 1; return now(); },
    success(id, startedAt) {
      const e = entry(id);
      e.successes += 1;
      e.lastUsedAt = new Date().toISOString();
      e.lastDurationMs = Math.max(0, now() - Number(startedAt || now()));
      e.lastError = '';
    },
    failure(id, startedAt, err) {
      const e = entry(id);
      e.failures += 1;
      e.lastUsedAt = new Date().toISOString();
      e.lastDurationMs = Math.max(0, now() - Number(startedAt || now()));
      e.lastError = safeErrorSnippet(redactSensitiveText(String(err?.message || err || '')), 240);
    },
    snapshot() {
      return Object.fromEntries([...map.entries()].map(([id, value]) => [id, { ...value }]));
    },
  };
}

export function createAccountPoolChat({ baseChat, store, stats = createAccountStats(), logger = console } = {}) {
  if (typeof baseChat !== 'function') throw new Error('createAccountPoolChat: baseChat is required');
  let cursor = 0;

  function liveGatewayConfig() {
    try { return typeof store.getGatewayConfig === 'function' ? store.getGatewayConfig() : {}; } catch { return {}; }
  }

  function pickOrdered(requestedId, cfg = {}) {
    const enabled = store.getEnabledAccounts();
    if (!enabled.length) return [];
    if (requestedId) {
      const exact = enabled.find((a) => a.id === requestedId || a.label === requestedId);
      return exact ? [exact] : [];
    }
    let ordered;
    if (cfg.routingStrategy === 'priority') {
      ordered = enabled.slice();
    } else {
      const start = cursor % enabled.length;
      cursor = (cursor + 1) % enabled.length;
      ordered = enabled.slice(start).concat(enabled.slice(0, start));
    }
    const maxAttempts = Number(cfg.maxAccountAttempts);
    if (cfg.failoverEnabled === false) ordered = ordered.slice(0, 1);
    else if (Number.isInteger(maxAttempts) && maxAttempts > 0) ordered = ordered.slice(0, maxAttempts);
    return ordered;
  }

  return async function pooledChat(args = {}) {
    const cfg = liveGatewayConfig();
    const ordered = pickOrdered(args.accountId, cfg);
    if (!ordered.length) {
      if (args.accountId) throw new Error(`requested account is not available: ${args.accountId}`);
      return baseChat(args);
    }
    const errors = [];
    for (const account of ordered) {
      const startedAt = stats.begin(account.id);
      let attemptEmittedText = false;
      const originalOnEvent = typeof args.onEvent === 'function' ? args.onEvent : null;
      const wrappedOnEvent = (ev) => {
        if (typeof ev?.state?.text === 'string' && ev.state.text.length > 0) attemptEmittedText = true;
        if (originalOnEvent) {
          try { originalOnEvent(ev); } catch { /* ignore client callback errors */ }
        }
      };
      try {
        const callArgs = {
          ...args,
          cookies: account.cookieHeader,
          accountId: account.id,
          ...(originalOnEvent ? { onEvent: wrappedOnEvent } : {}),
        };
        if (account.profile) {
          callArgs.cfg = { ...(args.cfg && typeof args.cfg === 'object' ? args.cfg : {}), profile: account.profile };
        }
        const res = await baseChat(callArgs);
        stats.success(account.id, startedAt);
        return {
          ...res,
          meta: { ...(res?.meta || {}), accountId: account.id, accountLabel: account.label },
        };
      } catch (err) {
        stats.failure(account.id, startedAt, err);
        errors.push({ accountId: account.id, label: account.label, error: safeErrorSnippet(redactSensitiveText(String(err?.message || err || '')), 300) });
        logger.error?.(`[gateway] account=${account.id} failed: ${safeErrorSnippet(String(err?.message || err || ''), 200)}`);
        if (attemptEmittedText) {
          try { err.attempts = err.attempts || []; } catch { /* ignore */ }
          throw err;
        }
        // 尚未输出任何文本，允许继续尝试下一个账号。
      }
    }
    const last = errors[errors.length - 1];
    const summary = errors.map((e) => `${e.label || e.accountId}: ${e.error}`).join('；');
    const wrapped = new Error(`all accounts failed: ${summary || 'no enabled account'}`);
    wrapped.code = 'ALL_ACCOUNTS_FAILED';
    wrapped.accountErrors = errors;
    if (last?.error) wrapped.cause = last.error;
    throw wrapped;
  };
}
