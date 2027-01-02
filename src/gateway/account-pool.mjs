// 多账号池运行时：同一条请求优先使用一个账号；在尚未向客户端输出任何文本前失败，
// 自动切换下一个启用账号；已输出增量文本后不能重试，避免重复/错位 SSE。
//
// 风控/限流策略：
//   - 每个账号 × 通道线路使用独立设备/会话；同账号串行 + 最小间隔（默认 1200ms），命中限流后自适应翻倍（上限 15s），成功后只回落 20%；
//   - 710022004 默认按「账号+通道线路」冷却（scope=profile，key=accountId:profile）：
//     只跳过这条线路，同账号可切其它通道（Mac/iOS/Windows/Android），其它账号完全不受影响；
//   - 只有上游显式返回人机验证挑战时才按账号挂起，待后台手动恢复；
//   - 线路冷却/挂起直接在选号阶段跳过，不再拿同一账号同一线路轮询。
//
// 路由策略：
//   - balanced：备用账号按剩余额度占比 + 闲置时长 + 临期额度加成加权抽签（过期快照不参与）；
//     主账号不参与日常轮抽，只在全部备用账号失败/冷却后最后兜底；
//   - 每个账号按 routes 声明顺序尝试自己的多条通道线路，线路彼此独立冷却；
//   - 会话粘性：同一会话键优先留在同一备用账号；失败切号后 promote 新账号；
//   - 验证突发熔断：单次请求连续 2 个账号触发人机验证即停止，避免把整个账号池都打出验证码。
import { redactSensitiveText, safeErrorSnippet } from '../cloud/redact.mjs';
import {
  classifyCloudFailure, clearProfileBlock, getRiskPolicy, isProfileBlocked, recordRiskFailure,
} from '../cloud/failover.mjs';
import { channelForRequest } from '../cloud/channels.mjs';
import { resolveAccountRoutes } from '../cloud/account-routes.mjs';
import { estimatedTokenUsage } from './token-estimate.mjs';
import { createStickyAccounts } from './session-affinity.mjs';

const MAX_FRESH_VERIFICATION_ATTEMPTS = 2;
const QUOTA_WEIGHT = 4;
const IDLE_BONUS_PER_HOUR = 1;
const IDLE_BONUS_MAX = 5;
const EXPIRING_SOON_MS = 72 * 3600 * 1000;
const EXPIRING_BONUS = 2;
const QUOTA_SNAPSHOT_TTL_MS = 6 * 3600 * 1000;

/** 6h 内的成功额度快照才算新鲜；过期/缺失返回 null。 */
function freshQuotaSnapshot(snap, nowTs) {
  if (!snap || snap.ok !== true || !Number.isFinite(Number(snap.totalRemaining))) return null;
  const fetched = Date.parse(snap.fetchedAt || '');
  if (!Number.isFinite(fetched) || nowTs - fetched > QUOTA_SNAPSHOT_TTL_MS) return null;
  return snap;
}

/**
 * balanced 策略的共享权重公式：额度占比 + 闲置加成 + 临期额度加成；
 * 无有效快照给中性偏探索权重，已知零额度按配置 zeroQuotaWeight 兜底。
 * 选号抽签（balancedOrder）与后台分流展示（describeAccountRouting）共用同一份实现。
 */
function balancedPoolWeights(pool, cfg, { snapshots, idleHours = {}, nowTs }) {
  const maxKnown = pool.reduce((max, a) => {
    const s = freshQuotaSnapshot(snapshots[a.id], nowTs);
    const n = s ? Number(s.totalRemaining) : NaN;
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  const configuredZeroWeight = Number(cfg?.zeroQuotaWeight);
  const zeroQuotaWeight = Number.isFinite(configuredZeroWeight) && configuredZeroWeight >= 0 ? configuredZeroWeight : 0.1;
  return new Map(pool.map((a) => {
    const snap = freshQuotaSnapshot(snapshots[a.id], nowTs);
    const known = Boolean(snap);
    const remaining = known ? Math.max(0, Number(snap.totalRemaining)) : null;
    const idle = Number.isFinite(Number(idleHours[a.id])) ? Number(idleHours[a.id]) : 24;
    let weight;
    if (known && remaining <= 0) {
      // 已知零额度账号权重由配置决定：默认只给极小兜底，调高后可让无订阅但可用的账号参与轮转。
      weight = zeroQuotaWeight + Math.min(0.2, idle * 0.01);
    } else if (known) {
      const ratio = maxKnown > 0 ? remaining / maxKnown : 1;
      weight = 1 + QUOTA_WEIGHT * ratio + Math.min(IDLE_BONUS_MAX, idle * IDLE_BONUS_PER_HOUR);
      if (snap.expiringAt) {
        const exp = Date.parse(snap.expiringAt);
        if (Number.isFinite(exp) && exp > nowTs && exp - nowTs <= EXPIRING_SOON_MS) weight += EXPIRING_BONUS;
      }
    } else {
      // 没有有效额度快照的账号给中性偏探索权重，略低于高余额账号、高于已知零额度账号。
      weight = 1.5 + Math.min(IDLE_BONUS_MAX * 0.5, idle * 0.5);
    }
    return [a.id, weight];
  }));
}

/** 后台分流视图：策略、角色、是否进日常池、权重与占比（百分比，1 位小数）。 */
export function describeAccountRouting(store, cfg = {}, { now = Date.now() } = {}) {
  const strategy = String(cfg?.routingStrategy || 'round_robin').toLowerCase();
  const failoverEnabled = cfg?.failoverEnabled !== false;
  const maxAccountAttempts = Number.isInteger(Number(cfg?.maxAccountAttempts)) ? Number(cfg.maxAccountAttempts) : 0;
  const listed = store && typeof store.listAccounts === 'function' ? store.listAccounts() : [];
  const enabled = store && typeof store.getEnabledAccounts === 'function'
    ? store.getEnabledAccounts()
    : listed.filter((a) => a.enabled !== false && resolveAccountRoutes(a).length > 0);
  const routableIds = new Set(enabled.map((a) => a.id));
  const snapshots = (() => {
    try { return typeof store.getAllAccountQuotaSnapshots === 'function' ? store.getAllAccountQuotaSnapshots() : {}; } catch { return {}; }
  })();
  const nowTs = typeof now === 'function' ? now() : Number(now);
  const idleHours = {};
  for (const a of listed) {
    try {
      const usage = typeof store.getAccountUsageSummary === 'function' ? store.getAccountUsageSummary(a.id) : null;
      const last = usage?.totals?.lastUsedAt ? Date.parse(usage.totals.lastUsedAt) : NaN;
      idleHours[a.id] = Number.isFinite(last) ? Math.max(0, (nowTs - last) / 3600000) : 24;
    } catch { idleHours[a.id] = 24; }
  }
  const isBalanced = strategy === 'balanced';
  const backups = enabled.filter((a) => !a.primary);
  // 至少有一个备用账号时，主账号只作最后兜底；所有账号都是主账号时按普通池处理。
  const primaryReserve = isBalanced && backups.length > 0;
  const pool = primaryReserve ? backups : enabled;
  const weights = isBalanced
    ? balancedPoolWeights(pool, cfg, { snapshots, idleHours, nowTs })
    : new Map();
  const weightSum = [...weights.values()].reduce((sum, w) => sum + w, 0);
  const accounts = listed.map((a) => {
    const role = a.primary ? 'primary' : 'backup';
    // 有备用账号时主账号只作兜底，不进日常池；停用账号或全部线路停用的挂起账号也不参与派发。
    const routable = routableIds.has(a.id);
    const inDailyPool = routable && !(primaryReserve && role === 'primary');
    let weight = null;
    let share = null;
    if (isBalanced) {
      if (primaryReserve && role === 'primary') {
        weight = null;
        share = 0;
      } else if (weights.has(a.id)) {
        weight = Number((weights.get(a.id) || 1).toFixed(4));
        share = weightSum > 0 ? Number(((weights.get(a.id) || 1) / weightSum) * 100).toFixed(1) : 0;
      }
    }
    const quotaFresh = freshQuotaSnapshot(snapshots[a.id], nowTs) !== null;
    return {
      id: a.id,
      role,
      routable,
      inDailyPool,
      weight,
      share,
      quotaFresh,
      idleHours: Math.round((idleHours[a.id] ?? 24) * 10) / 10,
    };
  });
  return { strategy, failoverEnabled, maxAccountAttempts, primaryReserve, accounts };
}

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
  const channelGates = new Map();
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

  function currentRiskPolicy() {
    const file = rateLimitFile();
    if (!file) return null;
    try { return getRiskPolicy(file); } catch { return null; }
  }

  function routeBlock(account, profile, channel = '') {
    const file = rateLimitFile();
    if (!file) return null;
    try {
      // isProfileBlocked 同时检查：账号级挂起 `${id}:*`、账号+通道线路 `${id}:${profile}`、旧通道级 `channel:*`。
      return isProfileBlocked(profile || '', { file, now: nowFn(), accountId: account.id, channel });
    } catch { return null; }
  }

  function abortError() {
    const err = new Error('client disconnected');
    err.name = 'AbortError';
    err.code = 'CLIENT_ABORTED';
    return err;
  }

  // 同一通道跨账号共享并发/节流闸门：避免单 IP 同时打多个账号触发场景级风控。
  // 参数来自 SQLite 风控策略（动态可改）；测试显式传 minIntervalMs=0 时不加闸门延迟。
  function runOnChannel(channel, task, policy, signal) {
    if (!policy || policy.enabled === false || !channel) return task();
    const maxConc = Math.max(1, Number(policy.maxConcurrentPerChannel) || 1);
    const minGap = minIntervalMs === 0 ? 0 : Math.max(0, Number(policy.channelMinIntervalMs) || 0);
    if (maxConc <= 1 && minGap <= 0) {
      let gate = channelGates.get(channel);
      if (!gate) { gate = { queue: [], active: 0, lastStartedAt: 0, timer: null }; channelGates.set(channel, gate); }
      gate.maxConc = 1; gate.minGap = 0;
      return enqueueChannel(gate, task, signal);
    }
    let gate = channelGates.get(channel);
    if (!gate) { gate = { queue: [], active: 0, lastStartedAt: 0, timer: null }; channelGates.set(channel, gate); }
    gate.maxConc = maxConc; gate.minGap = minGap;
    return enqueueChannel(gate, task, signal);
  }

  function enqueueChannel(gate, task, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { resolve({ __aborted: true }); return; }
      const item = { task, resolve, reject, signal, onAbort: null };
      const onAbort = () => {
        const idx = gate.queue.indexOf(item);
        if (idx >= 0) {
          gate.queue.splice(idx, 1);
          try { signal.removeEventListener('abort', onAbort); } catch { /* ignore */ }
          resolve({ __aborted: true });
        }
      };
      item.onAbort = onAbort;
      signal?.addEventListener?.('abort', onAbort, { once: true });
      gate.queue.push(item);
      pumpChannel(gate);
    });
  }

  function pumpChannel(gate) {
    if (gate.timer) { clearTimeout(gate.timer); gate.timer = null; }
    while (gate.active < gate.maxConc && gate.queue.length) {
      const waitMs = gate.lastStartedAt + gate.minGap - Date.now();
      if (waitMs > 0) {
        gate.timer = setTimeout(() => { gate.timer = null; pumpChannel(gate); }, waitMs);
        return;
      }
      const item = gate.queue.shift();
      try { item.signal?.removeEventListener?.('abort', item.onAbort); } catch { /* ignore */ }
      // 排队期间客户端已断开：不再占用通道槽，直接返回中止哨兵。
      if (item.signal?.aborted) { item.resolve({ __aborted: true }); continue; }
      gate.active += 1;
      Promise.resolve().then(() => {
        gate.lastStartedAt = Date.now();
        return item.task();
      }).then(item.resolve, item.reject).finally(() => {
        gate.active -= 1;
        pumpChannel(gate);
      });
    }
  }

  function configuredMinGap(cfg) {
    if (minIntervalMs !== undefined && Number.isFinite(Number(minIntervalMs))) return Math.max(0, Math.round(Number(minIntervalMs)));
    const fromCfg = Number(cfg?.accountMinIntervalMs);
    if (Number.isFinite(fromCfg) && fromCfg >= 0) return Math.round(fromCfg);
    const fromEnv = Number(process.env.DCD_ACCOUNT_MIN_INTERVAL_MS);
    if (Number.isFinite(fromEnv) && fromEnv >= 0) return Math.round(fromEnv);
    return 1200;
  }

  function enqueue(accountId, task, signal) {
    const prev = queues.get(accountId) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => {
      if (signal?.aborted) return { __aborted: true };
      return task();
    });
    const guard = run.catch(() => {});
    queues.set(accountId, guard);
    guard.finally(() => { if (queues.get(accountId) === guard) queues.delete(accountId); });
    if (!signal) return run;
    // 账号队列排队期间客户端断开：立刻结束等待，不再等前一个请求跑完。
    return new Promise((resolve, reject) => {
      if (signal.aborted) { resolve({ __aborted: true }); return; }
      const onAbort = () => resolve({ __aborted: true });
      signal.addEventListener('abort', onAbort, { once: true });
      run.then(
        (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
        (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
      );
    });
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

  /** 额度感知加权顺序：主账号作为后备排在最后，由备用账号按权重承担日常流量；过期快照不参与加权。 */
  function balancedOrder(enabled, cfg = {}) {
    const backups = enabled.filter((a) => !a.primary);
    const primaries = enabled.filter((a) => a.primary);
    // 至少有一个备用账号时，主账号只作最后兜底；所有账号都是主账号时按普通池处理。
    const pool = backups.length ? backups.slice() : enabled.slice();
    const snapshots = quotaSnapshots();
    const ts = nowFn();
    const idleHours = Object.fromEntries(pool.map((a) => [a.id, idleHoursFor(a.id)]));
    const weights = balancedPoolWeights(pool, cfg, { snapshots, idleHours, nowTs: ts });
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
    return backups.length && primaries.length ? [...out, ...primaries] : out;
  }

  function withWarmFront(ordered, enabled, sessionKey, cfg, { reservePrimary = false } = {}) {
    if (!sessionKey || cfg.sessionStickyEnabled === false) return ordered;
    const warm = stickyTable.recent(sessionKey);
    if (!warm.length) return ordered;
    const byId = new Map(enabled.map((a) => [a.id, a]));
    const reserve = reservePrimary && enabled.some((a) => !a.primary);
    const front = warm.map((id) => byId.get(id)).filter((a) => a && (!reserve || !a.primary));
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
      ordered = withWarmFront(balancedOrder(enabled, cfg), enabled, sessionKey, cfg, { reservePrimary: true });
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
      return `上游验证挂起（${blocked.subtype || 'verify'}${blocked.code ? ` / ${blocked.code}` : ''}）`;
    }
    const sec = Math.max(1, Math.ceil((Number(blocked?.remainingMs) || 0) / 1000));
    if (blocked?.scope === 'channel') {
      return `通道冷却中（场景 ${blocked.channel || blocked.key || '-'}，剩余 ${sec}s，${blocked?.code || 'rate_limit'}）`;
    }
    if (blocked?.scope === 'profile' && blocked?.accountId) {
      return `线路冷却中（账号+通道 ${blocked.profile || blocked.key || '-'}，剩余 ${sec}s，${blocked?.code || 'rate_limit'}）`;
    }
    return `限流冷却中（剩余 ${sec}s，${blocked?.code || 'rate_limit'}）`;
  }

  return async function pooledChat(args = {}) {
      if (args.signal?.aborted) throw abortError();
      const cfg = liveGatewayConfig();
      const sessionKey = String(args.sessionKey || '').trim();
      const ordered = pickOrdered(args.accountId, cfg, sessionKey);
      if (!ordered.length) {
        if (args.accountId) throw new Error(`requested account is not available: ${args.accountId}`);
        return baseChat(args);
      }
      const minGap = configuredMinGap(cfg);
      const maxGap = Math.max(minGap, Number.isFinite(Number(maxIntervalMs)) ? Number(maxIntervalMs) : 15000);
      const timeoutMsFromCfg = (key, fallbackSec) => {
        const raw = Number(cfg?.[key]);
        const sec = Number.isFinite(raw) && raw >= 0 ? raw : fallbackSec;
        return sec > 0 ? Math.round(sec * 1000) : 0;
      };
      const firstEventTimeoutMs = timeoutMsFromCfg('firstByteTimeoutSec', 45);
      const streamIdleTimeoutMs = timeoutMsFromCfg('streamIdleTimeoutSec', 60);
      const errors = [];
      let freshVerificationCount = 0;
      let stopPool = false;

      for (const account of ordered) {
        if (stopPool) break;
        if (args.signal?.aborted) throw abortError();
        const routes = resolveAccountRoutes(account).filter((r) => r.enabled !== false);
        if (!routes.length) {
          errors.push({ accountId: account.id, label: account.label, skipped: true, error: '账号未配置任何可用通道线路' });
          continue;
        }
        for (const route of routes) {
          if (stopPool) break;
          if (args.signal?.aborted) throw abortError();
          const identity = route.identity && typeof route.identity === 'object' ? route.identity : null;
          const accountProfile = route.profile || identity?.profile || '';
          const routeKey = `${account.id}:${accountProfile}`;
          const channel = channelForRequest(accountProfile, {
            accountIdentity: identity,
            useSamanthaChat: ['mac-client', 'windows-client'].includes(String(identity?.surface || '')),
          });
          const preBlocked = routeBlock(account, accountProfile, channel);
          if (preBlocked) {
            const summary = blockedSummary(preBlocked);
            errors.push({
              accountId: account.id, label: account.label, profile: accountProfile, skipped: true,
              kind: preBlocked.kind, code: preBlocked.code ?? null,
              verification: preBlocked.requiresManualVerification === true,
              requiresManualVerification: preBlocked.requiresManualVerification === true,
              subtype: preBlocked.subtype || '',
              error: summary,
            });
            logger.warn?.(`[gateway] account=${account.id} route=${accountProfile} skipped: ${summary}`);
            continue;
          }

          let attemptEmittedText = false;
          let resetAttemptIdle = () => {};
          const originalOnEvent = typeof args.onEvent === 'function' ? args.onEvent : null;
          const wrappedOnEvent = (ev) => {
            resetAttemptIdle();
            if (typeof ev?.state?.text === 'string' && ev.state.text.length > 0) attemptEmittedText = true;
            if (originalOnEvent) {
              try { originalOnEvent(ev); } catch { /* ignore client callback errors */ }
            }
          };
          const callArgs = {
            ...args,
            cookies: route.cookieHeader || '',
            accountId: account.id,
            ...(identity ? { accountIdentity: identity } : {}),
            ...(route.clientPack ? { clientPack: route.clientPack } : {}),
            ...(originalOnEvent ? { onEvent: wrappedOnEvent } : {}),
            // 账号绑定登录端时，逐条尝试该账号的通道线路；每条线路都用自己的设备身份/离线包，禁止同 Cookie 跨端串用。
            ...(accountProfile ? {
              cfg: {
                ...(args.cfg && typeof args.cfg === 'object' ? args.cfg : {}),
                profile: accountProfile,
                fallbackProfiles: [],
              },
            } : {}),
          };

          const startedAtRef = { value: null };
          try {
            const res = await enqueue(account.id, async () => {
              // 账号队列排队期间客户端已断开：直接返回，不再占通道槽或发上游请求。
              if (args.signal?.aborted) return { __aborted: true };
              // 排队期间前一条线路可能刚触发验证/冷却：出队后、发请求前再查一次。
              const blockedNow = routeBlock(account, accountProfile, channel);
              if (blockedNow) return { __blocked: blockedNow };
              let pace = pacing.get(routeKey);
              if (!pace) { pace = { gapMs: minGap, lastStartedAt: null }; pacing.set(routeKey, pace); }
              pace.gapMs = Math.max(minGap, Math.min(maxGap, Number(pace.gapMs) || 0));
              if (pace.lastStartedAt !== null) {
                const waitMs = pace.lastStartedAt + pace.gapMs - nowFn();
                if (waitMs > 0) await sleepFn(waitMs);
              }
              pace.lastStartedAt = nowFn();
              const policy = currentRiskPolicy();
              let attemptStartedAt = null;
              const invoke = async () => {
                if (args.signal?.aborted) return { __aborted: true };
                // 通道闸门排队期间也可能刚被其他请求熔断，拿到执行槽后再查一次。
                const gateBlocked = routeBlock(account, accountProfile, channel);
                if (gateBlocked) return { __blocked: gateBlocked };
                attemptStartedAt = stats.begin(account.id);
                startedAtRef.value = attemptStartedAt;
                const parentSignal = args.signal;
                const attemptController = new AbortController();
                let timeoutError = null;
                let timer = null;
                const clearTimer = () => {
                  if (timer) { clearTimeout(timer); timer = null; }
                };
                const armTimeout = (ms, label) => {
                  clearTimer();
                  if (!(ms > 0) || attemptController.signal.aborted) return;
                  timer = setTimeout(() => {
                    timeoutError = new Error(`account ${account.id} route ${accountProfile} ${label} timeout (${Math.round(ms / 1000)}s)`);
                    timeoutError.code = 'ACCOUNT_ATTEMPT_TIMEOUT';
                    timeoutError.retryable = true;
                    try { attemptController.abort(timeoutError); } catch { /* ignore */ }
                  }, ms);
                  // 保持定时器 ref，避免请求仍等待首包/流式事件时事件循环提前退出。
                };
                const onParentAbort = () => {
                  try { attemptController.abort(parentSignal?.reason || abortError()); } catch { /* ignore */ }
                };
                if (parentSignal) {
                  if (parentSignal.aborted) return { __aborted: true };
                  parentSignal.addEventListener('abort', onParentAbort, { once: true });
                }
                resetAttemptIdle = () => {
                  if (attemptController.signal.aborted) return;
                  armTimeout(streamIdleTimeoutMs, 'stream idle');
                };
                armTimeout(firstEventTimeoutMs, 'first byte');
                try {
                  const abortedPromise = new Promise((_, reject) => {
                    attemptController.signal.addEventListener('abort', () => {
                      reject(timeoutError || parentSignal?.reason || abortError());
                    }, { once: true });
                  });
                  const out = await Promise.race([
                    baseChat({ ...callArgs, signal: attemptController.signal }),
                    abortedPromise,
                  ]);
                  if (timeoutError) throw timeoutError;
                  return out;
                } catch (err) {
                  if (timeoutError) throw timeoutError;
                  throw err;
                } finally {
                  clearTimer();
                  resetAttemptIdle = () => {};
                  if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
                }
              };
              try {
                const out = await runOnChannel(channel, invoke, policy, args.signal);
                if (out?.__blocked) return out;
                pace.gapMs = Math.max(minGap, Math.floor(pace.gapMs * 0.8));
                const file = rateLimitFile();
                if (file) {
                  try { clearProfileBlock(accountProfile, { file, accountId: account.id, channel }); } catch { /* ignore */ }
                }
                return out;
              } catch (err) {
                const cls = classifyCloudFailure(err);
                if (cls.rateLimited && !cls.verification && pace.gapMs > 0) {
                  // 命中网关限流：自适应把该账号该线路的请求间隔翻倍，上限 15s。
                  pace.gapMs = Math.min(maxGap, Math.max(minGap || 1, Math.round(pace.gapMs * 2)));
                }
                const file = rateLimitFile();
                if (cls.rateLimited && file && !err?.riskRecorded) {
                  try {
                    const now = nowFn();
                    recordRiskFailure({
                      file, now, accountId: account.id, profile: accountProfile, channel, cls,
                      env: process.env, cooldownSec: Number(cfg?.cooldownSec) || 0,
                      latencyMs: attemptStartedAt == null ? null : Math.max(0, now - attemptStartedAt),
                      responseBytes: Number.isFinite(Number(err?.responseBytes)) ? Number(err.responseBytes) : null,
                      endpoint: err?.endpoint || '', transport: err?.transport || '', message: err?.message || '',
                    });
                  } catch { /* ignore ledger errors; 上层仍会按错误处理 */ }
                }
                throw err;
              }
            }, args.signal);

            if (res?.__aborted) throw abortError();

            if (res?.__blocked) {
              const summary = blockedSummary(res.__blocked);
              errors.push({
                accountId: account.id, label: account.label, profile: accountProfile, skipped: true,
                kind: res.__blocked.kind, code: res.__blocked.code ?? null,
                verification: res.__blocked.requiresManualVerification === true,
                requiresManualVerification: res.__blocked.requiresManualVerification === true,
                subtype: res.__blocked.subtype || '',
                error: summary,
              });
              logger.warn?.(`[gateway] account=${account.id} route=${accountProfile} skipped after queue wait: ${summary}`);
              continue;
            }

            if (sessionKey && cfg.sessionStickyEnabled !== false) {
              try { stickyTable.bind(sessionKey, account.id); } catch { /* ignore */ }
            }
            const tokenUsage = estimatedTokenUsage({
              promptText: args.text || '',
              completionText: res?.text || res?.brief || '',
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
                profile: res?.meta?.profile || accountProfile,
                routeProfile: accountProfile,
                routeLabel: route.label || accountProfile,
                accountId: account.id,
                accountLabel: account.label,
                tokenUsage,
              },
            };
          } catch (err) {
            if (args.signal?.aborted || err?.code === 'CLIENT_ABORTED') throw err;
            stats.failure(account.id, startedAtRef.value || Date.now(), err);
            const cls = classifyCloudFailure(err);
            const errorText = safeErrorSnippet(redactSensitiveText(String(err?.message || err || '')), 300);
            errors.push({
              accountId: account.id, label: account.label, profile: accountProfile, error: errorText,
              kind: cls.kind, code: cls.code ?? err?.code ?? null,
              verification: cls.verification, retryable: cls.retryable,
              subtype: cls.subtype || '',
            });
            logger.error?.(`[gateway] account=${account.id} route=${accountProfile} failed: ${safeErrorSnippet(errorText, 200)}`);
            if (attemptEmittedText) {
              try { err.attempts = err.attempts || []; } catch { /* ignore */ }
              throw err;
            }
            if (cls.kind === 'verification') {
              freshVerificationCount += 1;
              if (freshVerificationCount >= MAX_FRESH_VERIFICATION_ATTEMPTS) {
                logger.warn?.(`[gateway] stop failover after ${freshVerificationCount} fresh verification challenges; remaining accounts left untouched`);
                stopPool = true;
                break;
              }
              // 已按账号级挂起；该账号其它线路也无需再试，直接换下一个账号。
              break;
            }
            // 尚未输出任何文本：限流/网络错误等仅跳过当前线路，继续尝试同账号下一条通道或下一个账号。
          }
        }
      }

      const last = errors[errors.length - 1];
      const summary = errors.map((e) => `${e.label || e.accountId}${e.profile ? `/${e.profile}` : ''}: ${e.error}`).join('；');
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
