// 多账号池运行时：同一条请求优先使用一个账号；在尚未向客户端输出任何文本前失败，
// 自动切换下一个启用账号；已输出增量文本后不能重试，避免重复/错位 SSE。
//
// 风控/限流策略（2026-12-21 改版）：
//   - 同账号请求串行 + 最小间隔（默认 1200ms），命中限流后自适应翻倍（上限 15s），成功后只回落 20%；
//   - 710022002 是账号级网关限流，冷却按 120s 起指数退避（上限 15min）；
//   - 710022004 / shark_admin verify 按账号级持久挂起，绝不自动重试，待人工确认后由后台手动恢复；
//   - 挂起/冷却中的账号在选号阶段直接跳过，不再拿同一账号去轮询 desktop/mac/ios/android。
//
// 2026-12-21 社区模式落地（dumate2api / workbuddy2api / gpt-load）：
//   - balanced 策略：按剩余额度占比 + 闲置时长 + 临期额度加成做加权抽签（加性基线 1.0，零额度号仍有机会）；
//   - 会话粘性：同一会话键维护 warm 账号列表，长会话优先留在同一账号；失败切号后 promote 新账号并保留暖副本；
//   - 验证突发熔断：单次请求连续 2 个账号触发人机验证即停止，避免一次请求把整个账号池都打出验证码。
import { redactSensitiveText, safeErrorSnippet } from '../cloud/redact.mjs';
import {
  classifyCloudFailure, clearProfileBlock, getAccountBlock, markProfileRateLimited,
} from '../cloud/failover.mjs';
import { estimatedTokenUsage } from './token-estimate.mjs';
import { createStickyAccounts } from './session-affinity.mjs';

const MAX_FRESH_VERIFICATION_ATTEMPTS = 2;
const QUOTA_WEIGHT = 4;
const IDLE_BONUS_PER_HOUR = 1;
const IDLE_BONUS_MAX = 5;
const EXPIRING_SOON_MS = 72 * 3600 * 1000;
const EXPIRING_BONUS = 2;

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

export function createAccountPoolChat({
  baseChat, store, stats = createAccountStats(), logger = console,
  minIntervalMs, maxIntervalMs = 15000, sleep, now, sticky, random,
} = {}) {
  if (typeof baseChat !== 'function') throw new Error('createAccountPoolChat: baseChat is required');
  let cursor = 0;
  const queues = new Map();
  const pacing = new Map();
  const nowFn = typeof now === 'function' ? now : () => Date.now();
  const sleepFn = typeof sleep === 'function' ? sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const randomFn = typeof random === 'function' ? random : Math.random;
  const stickyTable = sticky || createStickyAccounts({ now: nowFn });

  function liveGatewayConfig() {
    try { return typeof store.getGatewayConfig === 'function' ? store.getGatewayConfig() : {}; } catch { return {}; }
  }

  function rateLimitFile() {
    try { return store?.paths?.rateLimit || ''; } catch { return ''; }
  }

  function accountBlock(account) {
    const file = rateLimitFile();
    if (!file) return null;
    try { return getAccountBlock(account.id, { file, now: nowFn() }); } catch { return null; }
  }

  function configuredMinGap(cfg) {
    if (minIntervalMs !== undefined && Number.isFinite(Number(minIntervalMs))) return Math.max(0, Math.round(Number(minIntervalMs)));
    const fromCfg = Number(cfg?.accountMinIntervalMs);
    if (Number.isFinite(fromCfg) && fromCfg >= 0) return Math.round(fromCfg);
    const fromEnv = Number(process.env.DCD_ACCOUNT_MIN_INTERVAL_MS);
    if (Number.isFinite(fromEnv) && fromEnv >= 0) return Math.round(fromEnv);
    return 1200;
  }

  function enqueue(accountId, task) {
    const prev = queues.get(accountId) || Promise.resolve();
    const run = prev.catch(() => {}).then(task);
    const guard = run.catch(() => {});
    queues.set(accountId, guard);
    guard.finally(() => { if (queues.get(accountId) === guard) queues.delete(accountId); });
    return run;
  }

  function quotaSnapshots() {
    try {
      return typeof store.getAllAccountQuotaSnapshots === 'function' ? store.getAllAccountQuotaSnapshots() : {};
    } catch { return {}; }
  }

  function idleHoursFor(accountId) {
    try {
      const usage = typeof store.getAccountUsageSummary === 'function' ? store.getAccountUsageSummary(accountId) : null;
      const last = usage?.totals?.lastUsedAt ? Date.parse(usage.totals.lastUsedAt) : NaN;
      if (!Number.isFinite(last)) return 24;
      return Math.max(0, (nowFn() - last) / 3600000);
    } catch { return 24; }
  }

  /** 额度感知加权顺序：1.0 基线 + 余额占比×4 + 闲置小时(封顶5) + 72h 内临期×2。 */
  function balancedOrder(enabled) {
    const snapshots = quotaSnapshots();
    const pool = enabled.slice();
    const maxKnown = pool.reduce((max, a) => {
      const s = snapshots[a.id];
      const n = s?.ok === true ? Number(s.totalRemaining) : NaN;
      return Number.isFinite(n) && n > max ? n : max;
    }, 0);
    const ts = nowFn();
    const weights = new Map(pool.map((a) => {
      const snap = snapshots[a.id];
      const known = snap?.ok === true && Number.isFinite(Number(snap.totalRemaining));
      const remaining = known ? Math.max(0, Number(snap.totalRemaining)) : null;
      const idleHours = idleHoursFor(a.id);
      let weight;
      if (known && remaining <= 0) {
        // 已知零额度账号只保留极小的兜底概率：绝不让闲置加成把它抬到有余额账号前面。
        weight = 0.1 + Math.min(0.2, idleHours * 0.01);
      } else if (known) {
        const ratio = maxKnown > 0 ? remaining / maxKnown : 1;
        weight = 1 + QUOTA_WEIGHT * ratio + Math.min(IDLE_BONUS_MAX, idleHours * IDLE_BONUS_PER_HOUR);
        if (snap.expiringAt) {
          const exp = Date.parse(snap.expiringAt);
          if (Number.isFinite(exp) && exp > ts && exp - ts <= EXPIRING_SOON_MS) weight += EXPIRING_BONUS;
        }
      } else {
        // 还没有额度快照的账号给中性偏探索权重，略低于高余额账号、高于已知零额度账号。
        weight = 1.5 + Math.min(IDLE_BONUS_MAX * 0.5, idleHours * 0.5);
      }
      return [a.id, weight];
    }));
    const out = [];
    const remaining = pool.slice();
    while (remaining.length) {
      const total = remaining.reduce((sum, a) => sum + (weights.get(a.id) || 1), 0);
      let r = randomFn() * total;
      let idx = 0;
      for (; idx < remaining.length - 1; idx += 1) {
        r -= weights.get(remaining[idx].id) || 1;
        if (r < 0) break;
      }
      out.push(remaining.splice(idx, 1)[0]);
    }
    return out;
  }

  function withWarmFront(ordered, enabled, sessionKey, cfg) {
    if (!sessionKey || cfg.sessionStickyEnabled === false) return ordered;
    const warm = stickyTable.recent(sessionKey);
    if (!warm.length) return ordered;
    const byId = new Map(enabled.map((a) => [a.id, a]));
    const front = warm.map((id) => byId.get(id)).filter(Boolean);
    if (!front.length) return ordered;
    const frontIds = new Set(front.map((a) => a.id));
    return [...front, ...ordered.filter((a) => !frontIds.has(a.id))];
  }

  function pickOrdered(requestedId, cfg = {}, sessionKey = '') {
    const enabled = store.getEnabledAccounts();
    if (!enabled.length) return [];
    if (requestedId) {
      const exact = enabled.find((a) => a.id === requestedId || a.label === requestedId);
      return exact ? [exact] : [];
    }
    let ordered;
    const strategy = String(cfg.routingStrategy || 'round_robin').toLowerCase();
    if (strategy === 'priority') {
      ordered = enabled.slice();
      // priority 模式尊重主账号顺位，不因会话粘性把低优先级账号提到主账号前面。
    } else if (strategy === 'balanced') {
      ordered = withWarmFront(balancedOrder(enabled), enabled, sessionKey, cfg);
    } else {
      const start = cursor % enabled.length;
      cursor = (cursor + 1) % enabled.length;
      ordered = withWarmFront(enabled.slice(start).concat(enabled.slice(0, start)), enabled, sessionKey, cfg);
    }
    const maxAttempts = Number(cfg.maxAccountAttempts);
    if (cfg.failoverEnabled === false) ordered = ordered.slice(0, 1);
    else if (Number.isInteger(maxAttempts) && maxAttempts > 0) ordered = ordered.slice(0, maxAttempts);
    return ordered;
  }

  function blockedSummary(blocked) {
    if (blocked?.requiresManualVerification) {
      return `需人工验证（${blocked.subtype || 'shark_admin verify'}${blocked.code ? ` / ${blocked.code}` : ''}）`;
    }
    const sec = Math.max(1, Math.ceil((Number(blocked?.remainingMs) || 0) / 1000));
    return `限流冷却中（剩余 ${sec}s，${blocked?.code || 'rate_limit'}）`;
  }

  return async function pooledChat(args = {}) {
    const cfg = liveGatewayConfig();
    const sessionKey = String(args.sessionKey || '').trim();
    const ordered = pickOrdered(args.accountId, cfg, sessionKey);
    if (!ordered.length) {
      if (args.accountId) throw new Error(`requested account is not available: ${args.accountId}`);
      return baseChat(args);
    }
    const minGap = configuredMinGap(cfg);
    const maxGap = Math.max(minGap, Number.isFinite(Number(maxIntervalMs)) ? Number(maxIntervalMs) : 15000);
    const errors = [];
    let freshVerificationCount = 0;

    for (const account of ordered) {
      const preBlocked = accountBlock(account);
      if (preBlocked) {
        const summary = blockedSummary(preBlocked);
        errors.push({
          accountId: account.id, label: account.label, skipped: true,
          kind: preBlocked.kind, code: preBlocked.code ?? null,
          verification: preBlocked.requiresManualVerification === true,
          requiresManualVerification: preBlocked.requiresManualVerification === true,
          subtype: preBlocked.subtype || '',
          error: summary,
        });
        logger.warn?.(`[gateway] account=${account.id} skipped: ${summary}`);
        continue;
      }

      let attemptEmittedText = false;
      const originalOnEvent = typeof args.onEvent === 'function' ? args.onEvent : null;
      const wrappedOnEvent = (ev) => {
        if (typeof ev?.state?.text === 'string' && ev.state.text.length > 0) attemptEmittedText = true;
        if (originalOnEvent) {
          try { originalOnEvent(ev); } catch { /* ignore client callback errors */ }
        }
      };
      const identity = account.identity && typeof account.identity === 'object' ? account.identity : null;
      const callArgs = {
        ...args,
        cookies: account.cookieHeader,
        accountId: account.id,
        ...(identity ? { accountIdentity: identity } : {}),
        ...(originalOnEvent ? { onEvent: wrappedOnEvent } : {}),
      };
      const accountProfile = account.profile || identity?.profile || '';
      if (accountProfile || identity) {
        // 账号一旦绑定登录端/profile，就只允许该端派发；跨端由其它账号承接，绝不复用这套 Cookie。
        callArgs.cfg = {
          ...(args.cfg && typeof args.cfg === 'object' ? args.cfg : {}),
          ...(accountProfile ? { profile: accountProfile } : {}),
          fallbackProfiles: [],
        };
      }

      const startedAtRef = { value: null };
      try {
        const res = await enqueue(account.id, async () => {
          // 排队期间前一个请求可能刚触发验证/冷却：出队后、发请求前再查一次。
          const blockedNow = accountBlock(account);
          if (blockedNow) return { __blocked: blockedNow };
          let pace = pacing.get(account.id);
          if (!pace) { pace = { gapMs: minGap, lastStartedAt: null }; pacing.set(account.id, pace); }
          pace.gapMs = Math.max(minGap, Math.min(maxGap, Number(pace.gapMs) || 0));
          if (pace.lastStartedAt !== null) {
            const waitMs = pace.lastStartedAt + pace.gapMs - nowFn();
            if (waitMs > 0) await sleepFn(waitMs);
          }
          pace.lastStartedAt = nowFn();
          startedAtRef.value = stats.begin(account.id);
          try {
            const out = await baseChat(callArgs);
            pace.gapMs = Math.max(minGap, Math.floor(pace.gapMs * 0.8));
            const file = rateLimitFile();
            if (file) { try { clearProfileBlock('*', { file, accountId: account.id }); } catch { /* ignore */ } }
            return out;
          } catch (err) {
            const cls = classifyCloudFailure(err);
            if (cls.rateLimited && !cls.verification && pace.gapMs > 0) {
              // 命中网关限流：自适应把账号请求间隔翻倍，上限 15s。
              pace.gapMs = Math.min(maxGap, Math.max(minGap || 1, Math.round(pace.gapMs * 2)));
            }
            const file = rateLimitFile();
            if (cls.rateLimited && file) {
              try {
                const already = getAccountBlock(account.id, { file, now: nowFn() });
                if (!already) markProfileRateLimited('*', cls, { file, now: nowFn(), accountId: account.id });
              } catch { /* ignore ledger errors; 上层仍会按错误处理 */ }
            }
            throw err;
          }
        });

        if (res?.__blocked) {
          const summary = blockedSummary(res.__blocked);
          errors.push({
            accountId: account.id, label: account.label, skipped: true,
            kind: res.__blocked.kind, code: res.__blocked.code ?? null,
            verification: res.__blocked.requiresManualVerification === true,
            requiresManualVerification: res.__blocked.requiresManualVerification === true,
            subtype: res.__blocked.subtype || '',
            error: summary,
          });
          logger.warn?.(`[gateway] account=${account.id} skipped after queue wait: ${summary}`);
          continue;
        }

        if (sessionKey && cfg.sessionStickyEnabled !== false) {
          try { stickyTable.bind(sessionKey, account.id); } catch { /* ignore */ }
        }
        const tokenUsage = estimatedTokenUsage({
          promptText: args.text || '',
          completionText: res?.text ?? res?.brief ?? '',
        });
        try {
          store?.recordAccountUsage?.(account.id, {
            at: new Date().toISOString(),
            model: args.model || '',
            promptTokens: tokenUsage.promptTokens,
            completionTokens: tokenUsage.completionTokens,
            totalTokens: tokenUsage.totalTokens,
            promptChars: tokenUsage.promptChars,
            completionChars: tokenUsage.completionChars,
            durationMs: Math.max(0, Date.now() - (startedAtRef.value || Date.now())),
          });
        } catch (usageErr) {
          logger.warn?.(`[gateway] account=${account.id} usage ledger write failed: ${safeErrorSnippet(String(usageErr?.message || usageErr), 160)}`);
        }
        stats.success(account.id, startedAtRef.value || Date.now());
        return {
          ...res,
          meta: {
            ...(res?.meta || {}),
            accountId: account.id,
            accountLabel: account.label,
            tokenUsage,
          },
        };
      } catch (err) {
        stats.failure(account.id, startedAtRef.value || Date.now(), err);
        const cls = classifyCloudFailure(err);
        const errorText = safeErrorSnippet(redactSensitiveText(String(err?.message || err || '')), 300);
        errors.push({
          accountId: account.id, label: account.label, error: errorText,
          kind: cls.kind, code: cls.code ?? err?.code ?? null,
          verification: cls.verification, retryable: cls.retryable,
          subtype: cls.subtype || '',
        });
        logger.error?.(`[gateway] account=${account.id} failed: ${safeErrorSnippet(errorText, 200)}`);
        if (attemptEmittedText) {
          try { err.attempts = err.attempts || []; } catch { /* ignore */ }
          throw err;
        }
        if (cls.kind === 'verification') {
          freshVerificationCount += 1;
          if (freshVerificationCount >= MAX_FRESH_VERIFICATION_ATTEMPTS) {
            logger.warn?.(`[gateway] stop failover after ${freshVerificationCount} fresh verification challenges; remaining accounts left untouched`);
            break;
          }
        }
        // 尚未输出任何文本，允许继续尝试下一个健康账号；若本账号刚触发验证，已按账号级挂起。
      }
    }

    const last = errors[errors.length - 1];
    const summary = errors.map((e) => `${e.label || e.accountId}: ${e.error}`).join('；');
    const wrapped = new Error(`all accounts failed: ${summary || 'no enabled account'}`);
    wrapped.code = 'ALL_ACCOUNTS_FAILED';
    wrapped.accountErrors = errors;
    if (last?.error) wrapped.cause = last.error;
    const allBlocked = errors.length > 0 && errors.every((e) => e.skipped);
    const hasVerification = errors.some((e) => e.kind === 'verification' || e.requiresManualVerification);
    if (hasVerification && (allBlocked || errors.every((e) => e.kind === 'verification' || e.skipped))) {
      wrapped.statusCode = 403;
      wrapped.retryable = false;
    } else if (errors.length > 0 && errors.every((e) => e.skipped || e.kind === 'rate_limit')) {
      wrapped.statusCode = 429;
      wrapped.retryable = true;
    }
    throw wrapped;
  };
}