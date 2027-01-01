// 管理后台 HTTP 路由：页面、登录会话、账号池、API 密钥、配置、冷却台账与快速测试。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchModelCatalog, modelContextWindow, contextLengthOptions } from '../cloud/model-catalog.mjs';
import {
  loadRateLimitState, clearProfileCooldowns, clearCooldownEntry,
  getRiskOverview, saveRiskPolicy, clearRiskBlocks,
} from '../cloud/failover.mjs';
import {
  summarizeAccountAvailability, isAccountCooling, summarizeRouteAvailability, accountRouteStates,
} from '../gateway/account-health.mjs';
import { describeAccountRouting } from '../gateway/account-pool.mjs';
import { channelForRequest } from '../cloud/channels.mjs';
import { redactSensitiveText, safeErrorSnippet } from '../cloud/redact.mjs';
import { createQrLoginManager } from '../cloud/qr-login.mjs';
import { normalizeAccountIdentity, defaultSurfaceForProfile, CLIENT_SURFACES } from '../cloud/identity.mjs';
import { getDesktopAdapterOverview } from '../cloud/desktop-adapters.mjs';
import { getClientVersionOverview } from '../cloud/client-versions.mjs';
import { getClientProfileCatalog, activateClientProfilePack, rollbackClientProfilePack, setClientProfileCanary, createClientProfilePack, updateClientProfilePack, deleteClientProfilePack } from '../cloud/client-profile-pack.mjs';
import { getVersionTimeline, queryVersionHistory } from '../cloud/client-version-history.mjs';
import { createReleaseVersionChecker } from '../cloud/release-version.mjs';
import { fetchAccountQuota, fetchDailyCheckin, claimDailyCheckin, summarizeQuotaForRouting } from '../cloud/account-quota.mjs';
import { fetchAccountProfile } from '../cloud/account-profile.mjs';
import { chinaDateKey, sameChinaDate, nextChinaDayStartMs } from '../cloud/checkin-time.mjs';
import { createCheckinScheduler, checkinSchedulerConfig } from '../gateway/checkin-scheduler.mjs';
import { getAdminUiMeta } from './ui-meta.mjs';
import { handleCheckinAdminRequest } from './checkin-api.mjs';
import { createCheckinHub } from '../checkin/hub.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_FILE = path.join(__dirname, 'ui.html');
const UI_JS_FILE = path.join(__dirname, 'web-dist', 'admin.js');
const UI_CSS_FILE = path.join(__dirname, 'web-dist', 'admin.css');
const PACKAGE_JSON = path.resolve(__dirname, '../../package.json');
const COOKIE_NAME = 'dcd_admin';

function packageVersion() {
  try { return JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; }
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reject(Object.assign(new Error('body must be a JSON object'), { statusCode: 400 }));
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj, headers = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookie(req, value, maxAgeSec) {
  const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${secure}`;
}

function rateLimitEntries(store, now = Date.now()) {
  const state = loadRateLimitState(store.paths.rateLimit);
  return Object.entries(state.profiles || {}).map(([key, rec]) => {
    const manual = rec?.requiresManualVerification === true;
    const blockedUntil = Number(rec?.blockedUntil) || 0;
    const remainingMs = manual ? null : Math.max(0, blockedUntil - now);
    return {
      key,
      active: manual || remainingMs > 0,
      requiresManualVerification: manual,
      manualVerification: manual,
      scope: rec?.scope || (key.startsWith('channel:') ? 'channel' : (key.endsWith(':*') ? 'account' : 'profile')),
      accountId: rec?.accountId || '',
      profile: rec?.profile || '',
      channel: rec?.channel || '',
      blockedUntil: manual || !blockedUntil ? null : new Date(blockedUntil).toISOString(),
      remainingMs,
      code: rec?.code ?? null,
      kind: rec?.kind || '',
      subtype: rec?.subtype || '',
      verifyScene: rec?.verifyScene || '',
      logId: rec?.logId || '',
      strikes: rec?.strikes ?? null,
      cooldownMs: rec?.cooldownMs ?? null,
      reason: rec?.reason ? redactSensitiveText(String(rec.reason)).slice(0, 200) : '',
      markedAt: rec?.markedAt ? new Date(Number(rec.markedAt)).toISOString() : null,
    };
  }).sort((a, b) => Number(b.active) - Number(a.active) || Number(b.manualVerification) - Number(a.manualVerification) || (Number(b.remainingMs) || 0) - (Number(a.remainingMs) || 0));
}

/** 风控 block 脱敏摘要：只保留后台展示需要的字段，绝不带出 Cookie / 设备码明文。 */
function sanitizeBlock(block, now = Date.now()) {
  if (!block || typeof block !== 'object') return null;
  const until = Number(block.blockedUntil) || 0;
  const manual = block.requiresManualVerification === true;
  return {
    key: String(block.key || ''),
    scope: block.scope || '',
    accountId: block.accountId || '',
    profile: block.profile || '',
    channel: block.channel || '',
    code: block.code ?? null,
    kind: block.kind || '',
    subtype: block.subtype || '',
    requiresManualVerification: manual,
    remainingMs: manual ? null : Math.max(0, until - now),
    blockedUntil: manual || !until ? null : new Date(until).toISOString(),
    markedAt: block.markedAt ? new Date(Number(block.markedAt)).toISOString() : null,
    reason: block.reason ? redactSensitiveText(String(block.reason)).slice(0, 200) : '',
  };
}

function modelList(catalog) {
  const models = Array.isArray(catalog) ? catalog : catalog?.models || [];
  return models.map((m) => {
    const options = contextLengthOptions(m);
    const contextWindow = modelContextWindow(m);
    const defaultKey = String(m?.contextLength?.defaultKey || '') || options[0]?.key || '';
    return {
      id: m.id,
      name: m.name || m.id,
      modeName: m.modeName || '',
      contextWindow,
      ...(options.length ? {
        contextLength: {
          defaultKey,
          options: options.map((o) => ({
            key: o.key,
            name: o.name,
            contextWindow: o.contextWindow ?? contextWindow,
            default: o.key === defaultKey,
          })),
        },
      } : {}),
    };
  });
}

const QUICK_TEST_PROTOCOLS = {
  'openai-responses': { label: 'OpenAI Responses', endpoint: '/v1/responses', family: 'responses' },
  'openai-chat-completions': { label: 'OpenAI Chat Completions', endpoint: '/v1/chat/completions', family: 'chat' },
  'anthropic-messages': { label: 'Anthropic Messages', endpoint: '/v1/messages', family: 'anthropic' },
};

function normalizeQuickTestProtocol(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (value === 'responses' || value === 'openai-responses' || value === 'response') return 'openai-responses';
  if (value === 'chat' || value === 'openai-chat' || value === 'openai-chat-completions') return 'openai-chat-completions';
  if (value === 'anthropic' || value === 'anthropic-messages' || value === 'messages') return 'anthropic-messages';
  return 'openai-chat-completions';
}

function buildQuickTestBody({ protocol, model, message, system, stream, contextLength }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: message });
  const contextKey = String(contextLength || '').trim();
  const contextField = contextKey ? { context_length: contextKey } : {};
  if (protocol === 'openai-responses') {
    const body = { model, input: messages, stream, ...contextField };
    return body;
  }
  if (protocol === 'anthropic-messages') {
    return {
      model,
      max_tokens: 1024,
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: message }],
      stream,
      ...contextField,
    };
  }
  const body = { model, messages, stream, ...contextField };
  if (stream) body.stream_options = { include_usage: true };
  return body;
}

function normalizeQuickUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const input = Number(raw.input_tokens ?? raw.prompt_tokens ?? NaN);
  const output = Number(raw.output_tokens ?? raw.completion_tokens ?? NaN);
  const totalRaw = Number(raw.total_tokens ?? NaN);
  const promptTokens = Number.isFinite(input) ? input : null;
  const completionTokens = Number.isFinite(output) ? output : null;
  const totalTokens = Number.isFinite(totalRaw) ? totalRaw
    : (promptTokens != null || completionTokens != null ? (promptTokens || 0) + (completionTokens || 0) : null);
  if (promptTokens == null && completionTokens == null && totalTokens == null) return null;
  return { promptTokens, completionTokens, totalTokens };
}

function extractQuickResponse(protocol, data) {
  const obj = data && typeof data === 'object' ? data : {};
  let text = '';
  if (protocol === 'openai-responses') {
    const output = Array.isArray(obj.output) ? obj.output : [];
    text = output.flatMap((item) => {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        return item.content.map((part) => part?.text || '').filter(Boolean);
      }
      return [];
    }).join('');
  } else if (protocol === 'anthropic-messages') {
    const content = Array.isArray(obj.content) ? obj.content : [];
    text = content.filter((part) => part?.type === 'text').map((part) => part.text || '').join('');
  } else {
    const choice = Array.isArray(obj.choices) ? obj.choices[0] : null;
    text = String(choice?.message?.content || '');
    if (!text && Array.isArray(choice?.message?.tool_calls)) text = JSON.stringify(choice.message.tool_calls);
  }
  const usage = normalizeQuickUsage(obj.usage);
  return { text, usage, model: String(obj.model || '') };
}

function quickErrorMessage(data, fallback = '') {
  if (!data || typeof data !== 'object') return fallback;
  if (typeof data.message === 'string' && data.message) return data.message;
  if (typeof data.error?.message === 'string' && data.error.message) return data.error.message;
  if (typeof data.response?.error?.message === 'string') return data.response.error.message;
  return fallback;
}

function createQuickSseAccumulator(protocol, onDelta) {
  const state = { text: '', usage: null, model: '', error: '', meta: null, raw: '' };
  const pushDelta = (delta) => {
    if (typeof delta !== 'string' || !delta) return;
    state.text += delta;
    try { onDelta?.(delta); } catch { /* ignore downstream write errors here; handled by caller */ }
  };
  const handleEvent = (eventName, dataStr) => {
    const payload = String(dataStr || '').trim();
    if (!payload || payload === '[DONE]') return;
    let obj;
    try { obj = JSON.parse(payload); } catch { return; }
    if (protocol === 'openai-chat-completions') {
      if (obj.error) state.error = quickErrorMessage(obj, state.error || '流式响应返回错误');
      if (obj.model) state.model = String(obj.model);
      const delta = obj.choices?.[0]?.delta?.content;
      if (typeof delta === 'string') pushDelta(delta);
      const content = obj.choices?.[0]?.message?.content;
      if (typeof content === 'string' && !delta && content) {
        if (content.startsWith(state.text)) pushDelta(content.slice(state.text.length));
        else if (!state.text) pushDelta(content);
      }
      if (obj.usage) state.usage = normalizeQuickUsage(obj.usage);
      return;
    }
    if (protocol === 'openai-responses') {
      const type = obj.type || eventName || '';
      const response = obj.response || {};
      if (response.model) state.model = String(response.model);
      if (type === 'response.output_text.delta' || obj.delta?.type === 'output_text_delta') {
        pushDelta(typeof obj.delta === 'string' ? obj.delta : obj.delta?.text);
      } else if (type === 'response.completed' || type === 'response.created') {
        if (response.model) state.model = String(response.model);
        if (response.usage) state.usage = normalizeQuickUsage(response.usage);
        if (type === 'response.completed' && !state.text) {
          const extracted = extractQuickResponse(protocol, response);
          if (extracted.text) pushDelta(extracted.text);
        }
      } else if (type === 'response.failed' || type === 'error') {
        state.error = quickErrorMessage(obj, quickErrorMessage(response, 'Responses 流式错误'));
      }
      return;
    }
    if (protocol === 'anthropic-messages') {
      const type = obj.type || eventName || '';
      if (type === 'message_start') {
        const message = obj.message || {};
        if (message.model) state.model = String(message.model);
        if (message.usage) state.usage = normalizeQuickUsage(message.usage);
      } else if (type === 'content_block_delta') {
        if (obj.delta?.type === 'text_delta' || typeof obj.delta?.text === 'string') pushDelta(obj.delta?.text);
      } else if (type === 'message_delta') {
        const out = Number(obj.usage?.output_tokens);
        if (Number.isFinite(out)) {
          const input = state.usage?.promptTokens ?? 0;
          state.usage = { promptTokens: input, completionTokens: out, totalTokens: input + out };
        }
      } else if (type === 'error' || obj.error) {
        state.error = quickErrorMessage(obj, 'Anthropic 流式错误');
      }
    }
  };
  let pending = '';
  function processBlock(block) {
    const lines = block.split(/\r?\n/);
    let eventName = '';
    const dataLines = [];
    for (const line of lines) {
      if (line.startsWith(':')) {
        const m = /^:\s*dcd-meta\s+(.+)$/.exec(line);
        if (m) { try { state.meta = JSON.parse(m[1]); } catch { /* ignore malformed meta comment */ } }
      } else if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length) handleEvent(eventName, dataLines.join('\n'));
  }
  function feedChunkText(chunkText) {
    if (!chunkText) return;
    if (state.raw.length < 20000) state.raw += chunkText;
    pending += chunkText;
    const blocks = pending.split(/\r?\n\r?\n/);
    pending = blocks.pop() || '';
    for (const block of blocks) if (block.trim()) processBlock(block);
  }
  function flush() {
    if (pending.trim()) processBlock(pending);
    pending = '';
  }
  return { state, feedChunkText, flush, handleEvent };
}

export function createQuotaOverviewCache({
  getAccountQuota, getAccountCheckin, runAccountCheckin = null, isAccountCooling = null,
  getAccountProfile = fetchAccountProfile, logger = console, onProfile = null, onQuota = null, onOverview = null,
  ttlMs = 60 * 1000, failTtlMs = 15 * 1000, timeoutMs = 8000,
  claimTimeoutMs = Math.max(timeoutMs, Number(process.env.DCD_CHECKIN_CLAIM_TIMEOUT_MS) || 100 * 1000), now = Date.now,
  coolingRetryMs = Math.max(1000, Number(process.env.DCD_CHECKIN_COOLING_RETRY_MS) || 120 * 1000),
  errorRetryMs = Math.max(1000, Number(process.env.DCD_CHECKIN_ERROR_RETRY_MS) || 5 * 60 * 1000),
  noTaskRetryMs = Math.max(1000, Number(process.env.DCD_CHECKIN_NO_TASK_RETRY_MS) || 6 * 60 * 60 * 1000),
  authRetryMs = Math.max(1000, Number(process.env.DCD_CHECKIN_AUTH_RETRY_MS) || 6 * 60 * 60 * 1000),
} = {}) {
  const cache = new Map();
  const autoCheckinInflight = new Map();
  const checkinClaimAttempts = new Map();
  function claimAttemptsFor(accountId, at) {
    const dayKey = chinaDateKey(at);
    let state = checkinClaimAttempts.get(accountId);
    if (!state || state.dayKey !== dayKey) {
      state = { dayKey, count: 0 };
      checkinClaimAttempts.set(accountId, state);
    }
    return state;
  }
  const iso = (ms) => new Date(ms).toISOString();
  function persistOverview(id, hit) {
    if (!id || !hit?.value) return;
    if (!(hit.value.quotaOk === true || hit.value.checkin)) return;
    try { onOverview?.(id, { value: hit.value, quota: hit.quota ?? null, checkin: hit.checkin ?? null }); } catch { /* 页面快照落盘失败不影响读取 */ }
  }
  function persistQuota(id, quota) {
    if (!id || !quota) return;
    try {
      const summary = summarizeQuotaForRouting(quota);
      if (summary.ok) onQuota?.(id, summary);
    } catch { /* 快照落盘失败不影响后台展示 */ }
  }
  function withTimeout(promise, ms = timeoutMs) {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: 'overview timeout' }), ms); timer.unref?.(); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }
  const safeReject = (err) => ({ ok: false, error: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 160) });
  function normalizeCheckin(checkin, at) {
    if (!checkin || typeof checkin !== 'object') return null;
    return {
      ok: checkin.ok === true,
      checkedInToday: checkin.checkedInToday === true,
      continuousDays: checkin.continuousDays ?? null,
      rewardAmount: checkin.rewardAmount ?? null,
      totalRewardAmount: checkin.totalRewardAmount ?? null,
      noTask: checkin.noTask === true,
      authInvalid: checkin.authInvalid === true,
      claimable: checkin.claimable === true ? true : (checkin.claimable === false ? false : null),
      cardPresent: checkin.cardPresent === true,
      eligibility: String(checkin.eligibility || '').slice(0, 40),
      buttonLabel: String(checkin.buttonLabel || '').slice(0, 40),
      error: checkin.ok ? '' : String(checkin.error || '').slice(0, 160),
      fetchedAt: iso(at),
    };
  }
  function buildValue(quota, checkin, at = now()) {
    const balance = quota?.balance || null;
    const safeCheckin = normalizeCheckin(checkin, at);
    const quotaOk = quota?.ok === true;
    const checkinOk = safeCheckin?.ok === true || safeCheckin?.noTask === true;
    return {
      ok: quotaOk || checkinOk,
      quotaOk,
      quotaError: quotaOk ? '' : String(quota?.error || '额度读取失败').slice(0, 160),
      totalRemaining: balance?.totalRemaining ?? null,
      summaries: Array.isArray(balance?.summaries) ? balance.summaries.map((x) => ({ category: x.category, title: x.title, remainingAmount: x.remainingAmount })) : [],
      planName: String(quota?.subscription?.productName || quota?.subscription?.shortName || '').trim().slice(0, 40),
      isTrialing: quota?.subscription?.isTrialing === true,
      checkin: safeCheckin,
      checkinPending: false,
      checkinPausedReason: '',
      checkinAuto: null,
      checkinNextAttemptAt: '',
      checkinFetchedAt: safeCheckin ? iso(at) : '',
      fetchedAt: iso(at),
    };
  }
  function checkinFetchedMs(value) {
    const ms = Date.parse(String(value?.checkinFetchedAt || value?.fetchedAt || ''));
    return Number.isFinite(ms) ? ms : NaN;
  }
  function doneOnCurrentChinaDay(value, at) {
    const c = value?.checkin;
    const fetched = checkinFetchedMs(value);
    return Boolean(c && Number.isFinite(fetched) && sameChinaDate(fetched, at));
  }
  function saveState(id, {
    prevHit = null, quota, checkin, auto, pending, pausedReason, at = now(), includeCheckin = false,
  }) {
    const latestHit = cache.get(id) || prevHit;
    const prevValue = latestHit?.value || null;
    const value = prevValue ? { ...prevValue } : buildValue(null, null, at);
    if (quota !== undefined) {
      const q = buildValue(quota, null, at);
      Object.assign(value, {
        quotaOk: q.quotaOk, quotaError: q.quotaError, totalRemaining: q.totalRemaining,
        summaries: q.summaries, planName: q.planName, isTrialing: q.isTrialing,
      });
      persistQuota(id, quota);
    }
    if (includeCheckin) {
      const c = normalizeCheckin(checkin, at);
      value.checkin = c;
      value.checkinFetchedAt = c ? iso(at) : '';
      if (c && (c.checkedInToday === true || c.noTask === true || c.authInvalid === true)) {
        value.checkinPending = false;
        value.checkinPausedReason = '';
      }
    }
    if (pending !== undefined) value.checkinPending = pending === true;
    if (pausedReason !== undefined) value.checkinPausedReason = value.checkinPending ? String(pausedReason || '').slice(0, 120) : '';
    if (auto) {
      value.checkinAuto = auto;
      value.checkinNextAttemptAt = auto.nextAttemptAt || '';
      if (auto.nextAttemptAt) value.checkinNextAttemptAt = auto.nextAttemptAt;
    }
    value.ok = value.quotaOk === true || value.checkin?.ok === true || value.checkin?.noTask === true;
    value.fetchedAt = iso(at);
    const nextQuota = quota !== undefined ? quota : (latestHit?.quota ?? null);
    const nextCheckin = includeCheckin ? checkin : (latestHit?.checkin ?? null);
    const hit = {
      value,
      expiresAt: now() + (value.ok ? ttlMs : failTtlMs),
      quota: nextQuota,
      checkin: nextCheckin,
    };
    cache.set(id, hit);
    persistOverview(id, hit);
    return value;
  }
  function set(id, { quota, checkin } = {}) {
    if (!id) return null;
    const prev = cache.get(id) || null;
    const at = now();
    const value = saveState(id, {
      prevHit: prev,
      quota,
      checkin,
      includeCheckin: checkin !== undefined,
      // 手动/外部写入签到状态时，若已签/无活动则清掉待签标记；否则保留原状态等调度器处理。
      pending: checkin !== undefined
        ? (checkin?.ok === true && checkin?.checkedInToday !== true && checkin?.noTask !== true && checkin?.authInvalid !== true ? Boolean(prev?.value?.checkinPending) : false)
        : undefined,
      at,
    });
    return value;
  }
  function deferCheckin(account, { reason = 'account_cooling', nextAttemptAt, at = now(), pending = true } = {}) {
    const id = account?.id;
    if (!id) return null;
    const prevHit = cache.get(id) || null;
    const prevValue = prevHit?.value || null;
    const nextAt = Number.isFinite(Date.parse(String(nextAttemptAt || ''))) ? Number(Date.parse(String(nextAttemptAt))) : (at + coolingRetryMs);
    const stillDone = prevValue?.checkin?.checkedInToday === true && doneOnCurrentChinaDay(prevValue, at);
    const stillSettled = prevValue?.checkin?.noTask === true && doneOnCurrentChinaDay(prevValue, at);
    const shouldPending = pending === true && !stillDone && !stillSettled;
    const auto = {
      attempted: false,
      state: shouldPending ? 'paused' : (stillDone ? 'already' : 'no_activity'),
      ok: false,
      reason: shouldPending ? reason : '',
      checkedInToday: stillDone,
      at: iso(at),
      nextAttemptAt: iso(nextAt),
    };
    return saveState(id, {
      prevHit,
      auto,
      pending: shouldPending,
      pausedReason: shouldPending ? reason : '',
      at: prevValue ? undefined : at,
    });
  }
  async function claimAndRefresh(account, { quota, checkin, at }) {
    const attempts = claimAttemptsFor(account.id, at);
    if (attempts.count >= 2) {
      const auto = {
        attempted: false, state: 'claim_capped', ok: false, checkedInToday: false,
        error: '今日签到提交已达 2 次上限，明天自动重试',
        at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)),
      };
      logger?.info?.(`[admin] account=${account.id} auto-checkin capped for today`);
      return { quota, checkin, auto, pending: false, signedNow: false };
    }
    attempts.count += 1;
    autoCheckinInflight.set(account.id, true);
    try {
      const result = await withTimeout(Promise.resolve().then(() => runAccountCheckin({ account })).catch(safeReject), claimTimeoutMs);
      let nextCheckin = checkin;
      let nextQuota = quota ?? null;
      try {
        const refreshedCheckin = await withTimeout(Promise.resolve().then(() => getAccountCheckin({ account })).catch(safeReject));
        if (refreshedCheckin?.ok === true) nextCheckin = refreshedCheckin;
      } catch { /* keep claim result */ }
      const signedNow = result?.ok === true || result?.state === 'already';
      if (signedNow) {
        if (nextCheckin?.ok !== true) {
          nextCheckin = {
            ...(nextCheckin && typeof nextCheckin === 'object' ? nextCheckin : {}),
            ok: true, checkedInToday: true,
            rewardAmount: result?.rewardAmount ?? checkin?.rewardAmount ?? null,
          };
        } else if (nextCheckin.checkedInToday !== true) {
          nextCheckin = { ...nextCheckin, checkedInToday: true, rewardAmount: result?.rewardAmount ?? nextCheckin.rewardAmount ?? null };
        }
        try {
          const refreshedQuota = await withTimeout(Promise.resolve().then(() => getAccountQuota({ account })).catch(safeReject));
          if (refreshedQuota?.ok === true) { nextQuota = refreshedQuota; persistQuota(account.id, nextQuota); }
        } catch { /* 额度刷新失败不否定已领取 */ }
      }
      const rewardAmount = result?.rewardAmount ?? nextCheckin?.rewardAmount ?? null;
      let auto;
      let pending = false;
      if (signedNow) {
        auto = {
          attempted: true,
          state: result?.state === 'already' ? 'already' : (result?.state || 'signed'),
          ok: true, checkedInToday: true, rewardAmount, error: '',
          at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)),
        };
      } else if (result?.noTask === true) {
        auto = {
          attempted: true, state: 'no_activity', ok: false, checkedInToday: false, noTask: true,
          error: String(result?.error || '该账号当前没有可领取的签到活动').slice(0, 120),
          at: iso(at), nextAttemptAt: iso(at + noTaskRetryMs),
        };
      } else if (result?.authInvalid === true) {
        auto = {
          attempted: true, state: 'auth_invalid', ok: false, checkedInToday: false, authInvalid: true,
          error: String(result?.error || '豆包登录态已失效').slice(0, 120),
          at: iso(at), nextAttemptAt: iso(at + authRetryMs),
        };
      } else if (result?.claimRejected === true) {
        auto = {
          attempted: true, state: 'claim_rejected', ok: false, checkedInToday: false, claimRejected: true,
          error: String(result?.error || '签到提交被上游拒绝').slice(0, 120),
          at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)),
        };
      } else if (result?.state === 'driver_unavailable') {
        auto = {
          attempted: false, state: 'driver_unavailable', ok: false, checkedInToday: false, driverUnavailable: true,
          error: String(result?.error || '脱机签到驱动未启用，无法自动签到').slice(0, 120),
          at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)),
        };
      } else if (result?.state === 'unavailable') {
        auto = {
          attempted: true, state: 'unavailable', ok: false, checkedInToday: false,
          error: String(result?.error || '今日暂不可领取').slice(0, 120),
          at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)),
        };
      } else {
        pending = true;
        auto = {
          attempted: true, state: 'failed', ok: false, checkedInToday: false,
          error: String(result?.error || 'checkin failed').slice(0, 120),
          at: iso(at), nextAttemptAt: iso(at + errorRetryMs),
        };
      }
      logger?.info?.(`[admin] account=${account.id} auto-checkin state=${auto.state} pending=${pending}${auto.nextAttemptAt ? ` next=${auto.nextAttemptAt}` : ''}`);
      return { quota: nextQuota, checkin: nextCheckin, auto, pending, signedNow };
    } finally {
      autoCheckinInflight.delete(account.id);
    }
  }
  async function syncCheckin(account, { force = false, allowClaim = true, nowMs = now() } = {}) {
    const id = account?.id;
    if (!id) return { ok: false, state: 'failed', pending: true, error: 'missing account id' };
    const at = Number.isFinite(Number(nowMs)) ? Number(nowMs) : now();
    const prevHit = cache.get(id) || null;
    const prevValue = prevHit?.value || null;
    const prevCheckin = prevValue?.checkin || null;
    const prevAuto = prevValue?.checkinAuto || null;
    if (autoCheckinInflight.get(id)) {
      return { ok: true, skipped: true, state: 'inflight', pending: true, nextAttemptAt: prevAuto?.nextAttemptAt || '' };
    }
    if (!force && prevValue) {
      if (prevCheckin?.checkedInToday === true && doneOnCurrentChinaDay(prevValue, at)) {
        return { ok: true, skipped: true, state: 'done_today', pending: false, nextAttemptAt: prevAuto?.nextAttemptAt || iso(nextChinaDayStartMs(at)) };
      }
      const settledNextAt = Date.parse(String(prevAuto?.nextAttemptAt || ''));
      if (prevCheckin?.noTask === true && doneOnCurrentChinaDay(prevValue, at)
        && (!Number.isFinite(settledNextAt) || settledNextAt > at)) {
        return { ok: false, skipped: true, state: 'no_activity', pending: false, nextAttemptAt: prevAuto?.nextAttemptAt || iso(at + noTaskRetryMs) };
      }
      if (prevCheckin?.authInvalid === true && doneOnCurrentChinaDay(prevValue, at)
        && (!Number.isFinite(settledNextAt) || settledNextAt > at)) {
        return { ok: false, skipped: true, state: 'auth_invalid', pending: false, nextAttemptAt: prevAuto?.nextAttemptAt || iso(at + authRetryMs) };
      }
      const nextAt = Date.parse(String(prevAuto?.nextAttemptAt || ''));
      // 旧「未绑原生宿主」状态是旧驱动遗留的当天终局标记；切到纯 HTTP 脱机驱动后应允许立即重查一次。
      const staleDriverBlock = prevAuto?.driverUnavailable === true || prevAuto?.state === 'native_host_unbound';
      if (!staleDriverBlock && Number.isFinite(nextAt) && nextAt > at) {
        return {
          ok: prevAuto?.ok === true,
          skipped: true,
          deferred: Boolean(prevAuto?.reason === 'account_cooling' || prevAuto?.state === 'paused'),
          state: prevAuto?.state === 'paused' ? 'paused' : (prevAuto?.state || 'scheduled'),
          reason: prevAuto?.reason || '',
          pending: prevValue.checkinPending === true,
          nextAttemptAt: iso(nextAt),
        };
      }
    }
    const isCoolingNow = () => {
      try { return typeof isAccountCooling === 'function' ? isAccountCooling(account) === true : false; } catch { return false; }
    };
    if (isCoolingNow()) {
      const nextAttemptAt = iso(at + coolingRetryMs);
      const value = deferCheckin(account, { reason: 'account_cooling', nextAttemptAt, at });
      logger?.info?.(`[admin] account=${id} auto-checkin paused: account cooling next=${nextAttemptAt}`);
      return { ok: false, skipped: true, deferred: true, state: 'paused', reason: 'account_cooling', pending: value?.checkinPending === true, nextAttemptAt };
    }
    let checkin = null;
    try {
      checkin = await withTimeout(Promise.resolve().then(() => getAccountCheckin({ account })).catch(safeReject));
    } catch (err) {
      checkin = safeReject(err);
    }
    if (!checkin || typeof checkin !== 'object') checkin = { ok: false, error: 'invalid checkin response' };
    if (checkin.ok !== true) {
      if (checkin.noTask === true) {
        const auto = { attempted: true, state: 'no_activity', ok: false, checkedInToday: false, noTask: true, error: '', at: iso(at), nextAttemptAt: iso(at + noTaskRetryMs) };
        const value = saveState(id, { prevHit, checkin, auto, pending: false, pausedReason: '', at, includeCheckin: true });
        return { ok: false, state: 'no_activity', pending: value.checkinPending, nextAttemptAt: auto.nextAttemptAt, error: auto.error };
      }
      if (checkin.authInvalid === true) {
        const auto = { attempted: true, state: 'auth_invalid', ok: false, checkedInToday: false, authInvalid: true, error: String(checkin.error || '登录态已失效').slice(0, 120), at: iso(at), nextAttemptAt: iso(at + authRetryMs) };
        const value = saveState(id, { prevHit, checkin, auto, pending: false, pausedReason: '', at, includeCheckin: true });
        return { ok: false, state: 'auth_invalid', pending: value.checkinPending, nextAttemptAt: auto.nextAttemptAt, error: auto.error };
      }
      const auto = { attempted: true, state: 'failed', ok: false, checkedInToday: false, error: String(checkin.error || 'checkin status failed').slice(0, 120), at: iso(at), nextAttemptAt: iso(at + errorRetryMs) };
      const value = saveState(id, { prevHit, checkin, auto, pending: true, pausedReason: auto.error, at, includeCheckin: true });
      logger?.warn?.(`[admin] account=${id} checkin status failed: ${auto.error}`);
      return { ok: false, state: 'failed', pending: value.checkinPending, error: auto.error, nextAttemptAt: auto.nextAttemptAt };
    }
    if (checkin.checkedInToday === true) {
      const auto = { attempted: false, state: 'already', ok: true, checkedInToday: true, rewardAmount: checkin.rewardAmount ?? null, at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)) };
      const value = saveState(id, { prevHit, checkin, auto, pending: false, pausedReason: '', at, includeCheckin: true });
      return { ok: true, state: 'already', pending: value.checkinPending, nextAttemptAt: auto.nextAttemptAt };
    }
    if (checkin.noTask === true || checkin.authInvalid === true) {
      return { ok: false, state: checkin.noTask ? 'no_activity' : 'auth_invalid', pending: false, nextAttemptAt: iso(nextChinaDayStartMs(at)) };
    }
    if (checkin.claimable === false) {
      const auto = { attempted: false, state: 'unavailable', ok: false, checkedInToday: false, error: '今日没有可领取的签到按钮（未开放或暂不可领）', at: iso(at), nextAttemptAt: iso(nextChinaDayStartMs(at)) };
      const value = saveState(id, { prevHit, checkin, auto, pending: false, pausedReason: '', at, includeCheckin: true });
      return { ok: false, state: 'unavailable', pending: false, error: auto.error, nextAttemptAt: auto.nextAttemptAt };
    }
    if (isCoolingNow()) {
      const nextAttemptAt = iso(at + coolingRetryMs);
      const auto = { attempted: false, state: 'paused', ok: false, reason: 'account_cooling', checkedInToday: false, at: iso(at), nextAttemptAt };
      const value = saveState(id, { prevHit, checkin, auto, pending: true, pausedReason: 'account_cooling', at, includeCheckin: true });
      logger?.info?.(`[admin] account=${id} auto-checkin paused before claim: account cooling`);
      return { ok: false, deferred: true, state: 'paused', reason: 'account_cooling', pending: value.checkinPending, nextAttemptAt };
    }
    if (!allowClaim || typeof runAccountCheckin !== 'function') {
      const nextAttemptAt = iso(at + errorRetryMs);
      const auto = { attempted: false, state: 'paused', ok: false, reason: 'checkin_driver_unavailable', checkedInToday: false, at: iso(at), nextAttemptAt };
      const value = saveState(id, { prevHit, checkin, auto, pending: true, pausedReason: 'checkin_driver_unavailable', at, includeCheckin: true });
      return { ok: false, state: 'paused', reason: 'checkin_driver_unavailable', pending: value.checkinPending, nextAttemptAt };
    }
    const outcome = await claimAndRefresh(account, { quota: prevHit?.quota ?? null, checkin, at });
    const value = saveState(id, {
      prevHit, quota: outcome.quota, checkin: outcome.checkin, auto: outcome.auto,
      pending: outcome.pending, pausedReason: outcome.pending ? (outcome.auto.error || 'checkin failed') : '',
      at, includeCheckin: true,
    });
    return {
      ok: outcome.signedNow, state: outcome.auto.state, pending: value.checkinPending,
      rewardAmount: outcome.auto.rewardAmount ?? null, error: outcome.auto.error || '',
      nextAttemptAt: outcome.auto.nextAttemptAt,
    };
  }
  async function load(account, { force = false } = {}) {
    const hit = cache.get(account.id);
    if (!force && hit && hit.expiresAt > Date.now()) return hit.value;
    let quota = null;
    let checkin = null;
    let profile = null;
    const needProfile = !account.nickname || force;
    const at = now();
    try {
      [quota, checkin, profile] = await Promise.all([
        withTimeout(Promise.resolve().then(() => getAccountQuota({ account })).catch(safeReject)),
        withTimeout(Promise.resolve().then(() => getAccountCheckin({ account })).catch(safeReject)),
        needProfile
          ? withTimeout(Promise.resolve().then(() => getAccountProfile({ account })).catch(safeReject))
          : Promise.resolve(null),
      ]);
    } catch (err) {
      quota = quota || { ok: false, error: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 160) };
    }
    if (profile?.ok && profile.nickname) {
      try { onProfile?.(account.id, profile.nickname); } catch { /* ignore profile persist errors */ }
    }
    let value = buildValue(quota, checkin, at);
    persistQuota(account.id, quota);

    // 显式刷新：今日可签则后台用纯 HTTP 脱机签名自动领取；暂不可领/无活动直接落状态；状态未确认按冷却/退避重查。
    const checkinEligible = checkin?.ok === true && checkin.checkedInToday !== true
      && checkin.noTask !== true && checkin.authInvalid !== true;
    if (force && checkinEligible && checkin.claimable === false) {
      const nextAttemptAt = iso(nextChinaDayStartMs(at));
      value.checkinPending = false;
      value.checkinPausedReason = '';
      value.checkinAuto = { attempted: false, state: 'unavailable', ok: false, checkedInToday: false, error: '今日没有可领取的签到按钮（未开放或暂不可领）', at: iso(at), nextAttemptAt };
      value.checkinNextAttemptAt = nextAttemptAt;
    } else if (force && checkinEligible) {
      let cooling = false;
      try { cooling = typeof isAccountCooling === 'function' ? isAccountCooling(account) === true : false; } catch { cooling = false; }
      if (cooling) {
        const nextAttemptAt = iso(at + coolingRetryMs);
        value.checkinPending = true;
        value.checkinPausedReason = 'account_cooling';
        value.checkinAuto = { attempted: false, state: 'paused', ok: false, reason: 'account_cooling', at: iso(at), nextAttemptAt };
        value.checkinNextAttemptAt = nextAttemptAt;
        logger?.info?.(`[admin] account=${account.id} auto-checkin paused: account cooling`);
      } else if (typeof runAccountCheckin !== 'function') {
        value.checkinPending = true;
        value.checkinPausedReason = 'checkin_driver_unavailable';
        value.checkinAuto = { attempted: false, state: 'paused', ok: false, reason: 'checkin_driver_unavailable', at: iso(at), nextAttemptAt: iso(at + errorRetryMs) };
        value.checkinNextAttemptAt = value.checkinAuto.nextAttemptAt;
      } else if (autoCheckinInflight.get(account.id)) {
        value.checkinPending = true;
        value.checkinPausedReason = 'checkin_inflight';
      } else {
        const outcome = await claimAndRefresh(account, { quota, checkin, at });
        quota = outcome.quota;
        checkin = outcome.checkin;
        value = buildValue(quota, checkin, at);
        value.checkinPending = outcome.pending;
        value.checkinPausedReason = outcome.pending ? String(outcome.auto.error || 'checkin failed').slice(0, 120) : '';
        value.checkinAuto = outcome.auto;
        value.checkinNextAttemptAt = outcome.auto.nextAttemptAt || '';
      }
    }

    const ok = quota?.ok === true || checkin?.ok === true || checkin?.noTask === true;
    const nextHit = { value, expiresAt: Date.now() + (ok ? ttlMs : failTtlMs), quota, checkin };
    cache.set(account.id, nextHit);
    if (quota?.ok === true || checkin?.ok === true || checkin?.noTask === true) persistOverview(account.id, nextHit);
    return value;
  }
  function clear(id) { if (id) cache.delete(id); else cache.clear(); }
  function peek(id) { return id ? (cache.get(id)?.value || null) : null; }
  function peekRaw(id) {
    const hit = id ? cache.get(id) : null;
    return hit ? { quota: hit.quota ?? null, checkin: hit.checkin ?? null } : null;
  }
  function hydrate(entries) {
    if (!entries || typeof entries !== 'object') return;
    for (const [id, entry] of Object.entries(entries)) {
      if (!id || !entry || typeof entry !== 'object') continue;
      const value = entry.value && typeof entry.value === 'object' ? entry.value : null;
      if (!value) continue;
      cache.set(id, { value, expiresAt: 0, quota: entry.quota ?? null, checkin: entry.checkin ?? null });
    }
  }
  return { load, set, clear, peek, peekRaw, hydrate, syncCheckin, deferCheckin };
}

export function createAdminHandler({
  store,
  getLiveConfig,
  getBoundConfig,
  getModels,
  getChat,
  getStats,
  getLegacyKeyConfigured = () => false,
  getCatalogForAccount = (account) => fetchModelCatalog({ account, timeoutMs: 20000 }),
  qrFetch = null,
  qrSigner = null,
  deviceRegistrar = null,
  getAccountQuota = fetchAccountQuota,
  getAccountCheckin = fetchDailyCheckin,
  runAccountCheckin = claimDailyCheckin,
  getAccountProfile = fetchAccountProfile,
  getApiKey = null,
  versionMonitor = null,
  getVersionMonitor = null,
  releaseVersionChecker = null,
  qoder = null,
  checkinHub = null,
  logger = console,
} = {}) {
  if (!store) throw new Error('createAdminHandler: store is required');
  const monitorRef = () => (typeof getVersionMonitor === 'function' ? getVersionMonitor() : versionMonitor);
  const checkin = checkinHub || (qoder ? createCheckinHub({ logger, overrides: { qoder } }) : null);
  const releaseChecker = releaseVersionChecker || createReleaseVersionChecker({
    cacheFile: store.configDir ? path.join(store.configDir, 'release-version-cache.json') : '',
    logger,
  });

  const quotaOverview = createQuotaOverviewCache({
    getAccountQuota, getAccountCheckin, runAccountCheckin,
    isAccountCooling: (account) => isAccountCooling(account, { file: store.paths.rateLimit, now: Date.now() }),
    getAccountProfile, logger,
    onProfile: (id, nickname) => store.applyAccountProfile?.(id, { nickname }),
    onQuota: (id, summary) => {
      const saved = store.saveAccountQuotaSnapshot?.(id, summary);
      if (saved && saved.deltaFromPrevious != null) {
        try { logger?.info?.(`[admin] account=${id} quotaDelta=${saved.deltaFromPrevious} (${saved.previousTotalRemaining}→${saved.totalRemaining})`); } catch { /* ignore */ }
      }
      return saved;
    },
    onOverview: (id, entry) => store.saveAccountOverviewSnapshot?.(id, entry),
  });
  try {
    const overviewSnapshots = { ...(store.getAllAccountOverviewSnapshots?.() || {}) };
    // 兼容旧数据：若只有 quota.json 额度快照，启动时也回填到页面概览，避免重启后显示空白。
    let quotaSnapshots = {};
    try { quotaSnapshots = store.getAllAccountQuotaSnapshots?.() || {}; } catch { quotaSnapshots = {}; }
    for (const [id, snap] of Object.entries(quotaSnapshots)) {
      if (!id || overviewSnapshots[id]?.value) continue;
      if (snap?.ok !== true || snap.totalRemaining == null) continue;
      const fetchedAt = snap.fetchedAt && !Number.isNaN(Date.parse(String(snap.fetchedAt))) ? new Date(String(snap.fetchedAt)).toISOString() : new Date().toISOString();
      overviewSnapshots[id] = {
        value: {
          ok: true,
          quotaOk: true,
          quotaError: '',
          totalRemaining: snap.totalRemaining,
          summaries: Array.isArray(snap.summaries) ? snap.summaries : [],
          planName: String(snap.planName || ''),
          isTrialing: snap.isTrialing === true,
          expiringAt: snap.expiringAt || null,
          checkin: null,
          fetchedAt,
        },
        quota: {
          ok: true,
          balance: { totalRemaining: snap.totalRemaining, summaries: Array.isArray(snap.summaries) ? snap.summaries : [] },
          subscription: snap.planName ? { productName: snap.planName } : null,
          expiresAt: snap.expiringAt || null,
          fetchedAt,
        },
        checkin: null,
      };
    }
    quotaOverview.hydrate(overviewSnapshots);
  } catch (err) { logger?.warn?.(`[admin] hydrate account overview snapshot failed: ${err?.message || err}`); }

  const checkinScheduler = createCheckinScheduler({
    listAccounts: () => store.listAccounts().map((item) => store.getAccount(item.id)).filter(Boolean),
    syncCheckin: (account, opts) => quotaOverview.syncCheckin(account, opts),
    logger,
    ...checkinSchedulerConfig(typeof getLiveConfig === 'function' ? (getLiveConfig() || {}) : {}),
  });

  const qrLogin = createQrLoginManager({
    fetchImpl: qrFetch || globalThis.fetch,
    signer: qrSigner,
    deviceRegistrar,
    logger,
    onConfirmed: async ({ label, accountId, enabled, primary, cookieHeader, identity, profile }) => {
      const normalizedIdentity = identity ? normalizeAccountIdentity(identity) : null;
      const boundProfile = normalizedIdentity?.profile || profile || '';
      let account = accountId
        ? store.updateAccount(accountId, {
          cookie: cookieHeader,
          ...(normalizedIdentity ? { identity: normalizedIdentity, profile: boundProfile } : {}),
        })
        : store.addAccount({
          label, cookie: cookieHeader, enabled, primary,
          profile: boundProfile,
          ...(normalizedIdentity ? { identity: normalizedIdentity } : {}),
        });
      return account;
    },
  });

  function requestedLoginSurface(rawSurface, existing) {
    const raw = String(rawSurface || '').trim().toLowerCase();
    if (raw && !CLIENT_SURFACES[raw]) {
      throw Object.assign(new Error(`unsupported login surface: ${raw} (allowed: ${Object.keys(CLIENT_SURFACES).join(', ')})`), { statusCode: 400 });
    }
    if (raw) return raw;
    if (existing?.identity?.surface && CLIENT_SURFACES[existing.identity.surface]) return existing.identity.surface;
    return defaultSurfaceForProfile(existing?.profile || '');
  }

  function authenticated(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    return Boolean(cookies[COOKIE_NAME] && store.verifySessionToken(cookies[COOKIE_NAME]));
  }

  async function handleAdminRequest({ req, res, url, path: pathname }) {
    if (pathname === '/api/admin/ui.js' || pathname === '/api/admin/ui.css') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: { message: 'method not allowed' } });
      const isJs = pathname.endsWith('.js');
      let body;
      try { body = fs.readFileSync(isJs ? UI_JS_FILE : UI_CSS_FILE, 'utf8'); } catch { body = ''; }
      res.writeHead(body ? 200 : 503, {
        'content-type': isJs ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(body || (isJs ? 'console.error("admin ui bundle missing; run npm run build:admin");' : ''));
      return true;
    }
    if (pathname === '/admin' || pathname === '/admin/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: { message: 'method not allowed' } });
      let html;
      try { html = fs.readFileSync(UI_FILE, 'utf8'); } catch { html = '<!doctype html><meta charset="utf-8"><title>Setup required</title><p>Admin UI file is missing.</p>'; }
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
      });
      res.end(html);
      return true;
    }
    if (!pathname.startsWith('/api/admin')) return false;
    const sub = pathname.slice('/api/admin'.length) || '/';

    try {
      if (req.method === 'GET' && sub === '/session') {
        return sendJson(res, 200, { authenticated: authenticated(req), setupRequired: !store.adminConfigured() }), true;
      }
      if (req.method === 'POST' && sub === '/login') {
        if (!store.adminConfigured()) return sendJson(res, 409, { error: { message: 'admin is not initialized; run `dcd setup` first' } }), true;
        const body = await readBody(req);
        if (!store.verifyAdmin(body.token)) return sendJson(res, 401, { error: { message: 'invalid admin token' } }), true;
        const ttlSec = 24 * 3600;
        const token = store.createSessionToken(ttlSec);
        return sendJson(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, token, ttlSec) }), true;
      }
      if (req.method === 'POST' && sub === '/logout') {
        return sendJson(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, '', 0) }), true;
      }
      if (!store.adminConfigured()) {
        return sendJson(res, 503, { error: { message: 'admin is not initialized; run `dcd setup` first' } }), true;
      }
      if (!authenticated(req)) return sendJson(res, 401, { error: { message: 'admin authentication required' } }), true;

      // 管理后台元数据：配置/风控字段 schema、协议选项与固定枚举，前端按此渲染，避免前后端重复硬编码。
      if (req.method === 'GET' && sub === '/meta') {
        return sendJson(res, 200, getAdminUiMeta({ version: packageVersion() })), true;
      }

      // 通用签到中心：按 provider 分发（当前内置 Qoder），旧 /qoder/* 作为兼容别名；不读取/改写豆包账号池。
      if (sub === '/checkin' || sub.startsWith('/checkin/') || sub === '/qoder' || sub.startsWith('/qoder/')) {
        await handleCheckinAdminRequest({ checkinHub: checkin, req, res, sub, url, readBody, sendJson });
        return true;
      }

      // 画像包 / 版本态势按后台实际配置目录热读取，与管理后台 store 保持同一权威源。
      const versionEnv = store.configDir ? { ...process.env, DCD_CONFIG_DIR: store.configDir } : process.env;

      if (req.method === 'GET' && sub === '/overview') {
        const accountList = store.listAccounts();
        const keyData = store.listKeys();
        const live = getLiveConfig();
        const bound = getBoundConfig ? getBoundConfig() : live;
        const availability = summarizeAccountAvailability(store);
        const routeSummary = summarizeRouteAvailability(store, { file: store.paths.rateLimit, now: Date.now() });
        const activeCooldowns = rateLimitEntries(store).filter((x) => x.active).length;
        const clientVersionsOverview = getClientVersionOverview({ env: versionEnv });
        return sendJson(res, 200, {
          ok: true,
          version: packageVersion(),
          releaseVersion: releaseChecker.snapshot(packageVersion()),
          uptimeSec: Math.round(process.uptime()),
          gateway: { ...live, apiKeyConfigured: Boolean(getLegacyKeyConfigured()) || keyData.keys.length > 0 },
          bound: { host: bound.host, port: bound.port },
          counts: { accounts: accountList.length, enabledAccounts: accountList.filter((a) => a.enabled).length, keys: keyData.keys.length, activeCooldowns },
          accountSummary: availability,
          routeSummary,
          selfCheck: handleAdminRequest.selfCheckMonitor?.getLastReport?.() || null,
          stats: getStats ? getStats().snapshot() : {},
          configDir: store.configDir,
          desktopAdapters: getDesktopAdapterOverview({ env: process.env }),
          clientVersions: clientVersionsOverview,
          clientVersionPacks: clientVersionsOverview.clientProfilePacks,
          qrDiagnostics: qrLogin.diagnostics(10),
          clientVersionTimeline: getVersionTimeline({
            env: process.env,
            configDir: store.configDir,
            accounts: accountList,
            snapshots: clientVersionsOverview.surfaces,
          }),
        }), true;
      }

      if (req.method === 'GET' && sub === '/release-version') {
        const force = url?.searchParams?.get('force') === '1' || url?.searchParams?.get('refresh') === '1';
        const releaseVersion = await releaseChecker.check(packageVersion(), { force });
        return sendJson(res, 200, { ok: true, releaseVersion }), true;
      }

      if (req.method === 'GET' && (sub === '/version-monitor' || sub === '/version-monitor/status')) {
        const monitor = monitorRef();
        if (!monitor) return sendJson(res, 503, { error: { message: 'version monitor is not available' } }), true;
        return sendJson(res, 200, monitor.getStatus()), true;
      }
      if (req.method === 'POST' && sub === '/version-monitor/check') {
        const monitor = monitorRef();
        if (!monitor) return sendJson(res, 503, { error: { message: 'version monitor is not available' } }), true;
        const result = await monitor.checkNow('manual');
        return sendJson(res, 200, result), true;
      }
      if (req.method === 'GET' && sub === '/qr/diagnostics') {
        const limit = Number(url?.searchParams?.get('limit')) || 20;
        return sendJson(res, 200, { ok: true, events: qrLogin.diagnostics(limit) }), true;
      }

      if (req.method === 'GET' && sub === '/client-versions/history') {
        const surface = url?.searchParams?.get('surface') || '';
        const limit = Number(url?.searchParams?.get('limit')) || 50;
        return sendJson(res, 200, { ok: true, events: queryVersionHistory({ env: process.env, configDir: store.configDir, surface, limit }) }), true;
      }

      if (req.method === 'GET' && sub === '/client-packs') {
        const surface = url?.searchParams?.get('surface') || '';
        return sendJson(res, 200, { ok: true, ...getClientProfileCatalog({ env: versionEnv, surface }) }), true;
      }
      const packErrorStatus = (code) => {
        if (code === 'CLIENT_PACK_NOT_FOUND') return 404;
        if (code === 'CLIENT_PACK_ALREADY_EXISTS' || code === 'CLIENT_PACK_BUILTIN_IMMUTABLE' || code === 'CLIENT_PACK_IDENTITY_IMMUTABLE' || code === 'CLIENT_PACK_DELETE_FAILED') return 409;
        return 400;
      };
      if (req.method === 'POST' && sub === '/client-packs') {
        const body = await readBody(req);
        try {
          const result = createClientProfilePack({ ...body, env: versionEnv });
          return sendJson(res, 201, { ok: true, ...result, catalog: getClientProfileCatalog({ env: versionEnv }) }), true;
        } catch (err) {
          return sendJson(res, packErrorStatus(err?.code || ''), { error: { message: err?.message || String(err), code: err?.code || '' } }), true;
        }
      }
      const packItemMatch = sub.match(/^\/client-packs\/([^/]+)$/);
      if (packItemMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
        let packId = '';
        try { packId = decodeURIComponent(packItemMatch[1]); } catch {
          return sendJson(res, 400, { error: { message: 'invalid pack id encoding', code: 'CLIENT_PACK_INVALID_ID' } }), true;
        }
        try {
          if (req.method === 'PUT') {
            const body = await readBody(req);
            const result = updateClientProfilePack({ ...body, env: versionEnv, packId });
            return sendJson(res, 200, { ok: true, ...result, catalog: getClientProfileCatalog({ env: versionEnv }) }), true;
          }
          const result = deleteClientProfilePack({ env: versionEnv, packId, surface: url?.searchParams?.get('surface') || '' });
          return sendJson(res, 200, { ok: true, ...result, catalog: getClientProfileCatalog({ env: versionEnv }) }), true;
        } catch (err) {
          return sendJson(res, packErrorStatus(err?.code || ''), { error: { message: err?.message || String(err), code: err?.code || '' } }), true;
        }
      }
      if (req.method === 'POST' && sub === '/client-packs/activate') {
        const body = await readBody(req);
        try {
          const result = activateClientProfilePack({
            surface: body.surface || '',
            packId: body.packId || body.pack || body.version || '',
            env: versionEnv,
            allowDeprecated: body.allowDeprecated === true,
          });
          return sendJson(res, 200, { ok: true, ...result, catalog: getClientProfileCatalog({ env: versionEnv }) }), true;
        } catch (err) {
          const code = err?.code || '';
          const status = code === 'CLIENT_PACK_NOT_FOUND' ? 404 : 400;
          return sendJson(res, status, { error: { message: err?.message || String(err), code } }), true;
        }
      }
      if (req.method === 'POST' && sub === '/client-packs/canary') {
        const body = await readBody(req);
        try {
          const result = setClientProfileCanary({
            surface: body.surface || '',
            packId: body.packId || body.pack || body.version || '',
            percent: body.percent,
            env: versionEnv,
          });
          return sendJson(res, 200, { ok: true, ...result, catalog: getClientProfileCatalog({ env: versionEnv }) }), true;
        } catch (err) {
          const code = err?.code || '';
          const status = code === 'CLIENT_PACK_NOT_FOUND' ? 404 : 400;
          return sendJson(res, status, { error: { message: err?.message || String(err), code } }), true;
        }
      }
      if (req.method === 'POST' && sub === '/client-packs/rollback') {
        const body = await readBody(req);
        try {
          const result = rollbackClientProfilePack({ surface: body.surface || '', env: versionEnv });
          return sendJson(res, 200, { ok: true, ...result, catalog: getClientProfileCatalog({ env: versionEnv }) }), true;
        } catch (err) {
          const code = err?.code || '';
          const status = code === 'CLIENT_PACK_NO_ROLLBACK_TARGET' ? 409 : 400;
          return sendJson(res, status, { error: { message: err?.message || String(err), code } }), true;
        }
      }

      if (req.method === 'GET' && sub === '/config') {
        const saved = store.getGatewayConfig();
        const bound = getBoundConfig ? getBoundConfig() : saved;
        return sendJson(res, 200, {
          gateway: saved,
          bound: { host: bound.host, port: bound.port },
          restartRequired: String(saved.host) !== String(bound.host) || Number(saved.port) !== Number(bound.port),
        }), true;
      }
      if (req.method === 'PUT' && sub === '/config') {
        const body = await readBody(req);
        let saved;
        try { saved = store.saveGatewayConfig(body.gateway || body); }
        catch (err) { return sendJson(res, 400, { error: { message: err.message } }), true; }
        const bound = getBoundConfig ? getBoundConfig() : saved;
        return sendJson(res, 200, {
          ok: true,
          gateway: saved,
          bound: { host: bound.host, port: bound.port },
          restartRequired: String(saved.host) !== String(bound.host) || Number(saved.port) !== Number(bound.port),
        }), true;
      }

      if (req.method === 'GET' && sub === '/models') {
        try {
          const catalog = await getModels(url.searchParams.get('refresh') === '1');
          return sendJson(res, 200, { models: modelList(catalog) }), true;
        } catch (err) {
          return sendJson(res, 502, { error: { message: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 400) } }), true;
        }
      }

      if (sub === '/accounts/qr' && req.method === 'POST') {
        const body = await readBody(req);
        const accountId = String(body.accountId || '').trim();
        const existing = accountId ? store.getAccount(accountId) : null;
        if (accountId && !existing) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
        let surface;
        try { surface = requestedLoginSurface(body.surface || body.loginSurface, existing); }
        catch (err) { return sendJson(res, err.statusCode || 400, { error: { message: err.message } }), true; }
        const view = await qrLogin.start({
          label: body.label,
          accountId,
          enabled: body.enabled !== false,
          primary: body.primary === true,
          surface,
          identity: existing?.identity || null,
          accountProfile: existing?.profile || '',
        });
        logger?.info?.(`[admin] POST /accounts/qr accountId=${accountId ? 'yes' : 'no'} surface=${surface} -> status=${view.status}`);
        if (view.status === 'error') return sendJson(res, 502, { error: { message: view.message }, ...view }), true;
        return sendJson(res, 200, { ok: true, ...view }), true;
      }
      const qrMatch = sub.match(/^\/accounts\/qr\/([^/]+)$/);
      if (qrMatch) {
        const id = decodeURIComponent(qrMatch[1]);
        if (req.method === 'GET') {
          const view = await qrLogin.poll(id);
          if (!view) { logger?.info?.('[admin] GET /accounts/qr/:id -> session_missing'); return sendJson(res, 404, { error: { message: 'qr login session not found or expired' } }), true; }
          return sendJson(res, 200, { ok: view.status !== 'error', ...view }), true;
        }
        if (req.method === 'DELETE') {
          const ok = qrLogin.cancel(id);
          if (!ok) return sendJson(res, 404, { error: { message: 'qr login session not found' } }), true;
          return sendJson(res, 200, { ok: true }), true;
        }
      }

      if (sub === '/accounts/sms' && req.method === 'POST') {
        const body = await readBody(req);
        const accountId = String(body.accountId || '').trim();
        const existing = accountId ? store.getAccount(accountId) : null;
        if (accountId && !existing) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
        if (typeof qrLogin.startSms !== 'function') return sendJson(res, 501, { error: { message: 'sms login is not available' } }), true;
        let surface;
        try { surface = requestedLoginSurface(body.surface || body.loginSurface, existing); }
        catch (err) { return sendJson(res, err.statusCode || 400, { error: { message: err.message } }), true; }
        const view = await qrLogin.startSms({
          label: body.label,
          mobile: body.mobile,
          accountId,
          enabled: body.enabled !== false,
          primary: body.primary === true,
          surface,
          identity: existing?.identity || null,
          accountProfile: existing?.profile || '',
        });
        logger?.info?.(`[admin] POST /accounts/sms accountId=${accountId ? 'yes' : 'no'} surface=${surface} -> status=${view.status}`);
        if (view.status === 'error') return sendJson(res, view.httpStatus || 502, { error: { message: view.message }, ...view }), true;
        return sendJson(res, 200, { ok: true, ...view }), true;
      }
      const smsVerifyMatch = sub.match(/^\/accounts\/sms\/([^/]+)\/verify$/);
      if (smsVerifyMatch && req.method === 'POST') {
        const id = decodeURIComponent(smsVerifyMatch[1]);
        const body = await readBody(req);
        if (typeof qrLogin.verifySms !== 'function') return sendJson(res, 501, { error: { message: 'sms login is not available' } }), true;
        try {
          const view = await qrLogin.verifySms(id, body.code);
          if (!view) return sendJson(res, 404, { error: { message: 'sms login session not found or expired' } }), true;
          logger?.info?.(`[admin] POST /accounts/sms/:id/verify -> status=${view.status}`);
          if (view.status === 'error') return sendJson(res, 502, { error: { message: view.message }, ...view }), true;
          return sendJson(res, 200, { ok: view.status !== 'error', ...view }), true;
        } catch (err) {
          logger?.warn?.(`[admin] POST /accounts/sms/:id/verify failed: ${redactSensitiveText(String(err?.message || err))}`);
          return sendJson(res, 400, { error: { message: String(err?.message || err) } }), true;
        }
      }
      const smsMatch = sub.match(/^\/accounts\/sms\/([^/]+)$/);
      if (smsMatch) {
        const id = decodeURIComponent(smsMatch[1]);
        if (req.method === 'DELETE') {
          const ok = qrLogin.cancel(id);
          if (!ok) return sendJson(res, 404, { error: { message: 'sms login session not found' } }), true;
          return sendJson(res, 200, { ok: true }), true;
        }
      }

      if (sub === '/accounts' && req.method === 'GET') {
        const stats = getStats ? getStats().snapshot() : {};
        const limits = rateLimitEntries(store);
        const force = url?.searchParams?.get('refresh') === '1';
        const baseAccounts = store.listAccounts();
        const nowTs = Date.now();
        const overviews = new Map();
        await Promise.all(baseAccounts.map(async (a) => {
          const full = store.getAccount(a.id);
          // 列表加载只读本地缓存；只有管理员显式 refresh=1 才向上游请求额度/签到/资料。
          const overview = !full ? null : (force ? await quotaOverview.load(full, { force: true }) : quotaOverview.peek(a.id));
          overviews.set(a.id, overview);
        }));
        const fresh = new Map(store.listAccounts().map((a) => [a.id, a]));
        const routing = describeAccountRouting(store, getLiveConfig() || {}, { now: nowTs });
        const routeSummary = summarizeRouteAvailability(store, { file: store.paths.rateLimit, now: nowTs });
        const accounts = baseAccounts.map((a) => {
          const cur = fresh.get(a.id) || a;
          const full = store.getAccount(a.id) || null;
          let states = { accountBlock: null, routes: [] };
          try { states = accountRouteStates(full || cur, { file: store.paths.rateLimit, now: nowTs }); } catch { /* ignore */ }
          const routeStates = new Map(states.routes.map((r) => [r.profile, r]));
          const routes = (cur.routes || []).map((r) => {
            const st = routeStates.get(r.profile) || {};
            const effectiveIdentity = st.channel ? null : r.identity;
            return {
              ...r,
              channel: st.channel || channelForRequest(r.profile, { accountIdentity: effectiveIdentity }),
              blocked: Boolean(st.blocked),
              block: st.block ? sanitizeBlock(st.block, nowTs) : null,
            };
          });
          return {
            ...cur,
            routes,
            accountBlock: states.accountBlock ? sanitizeBlock(states.accountBlock, nowTs) : null,
            cooling: isAccountCooling(full || cur, { file: store.paths.rateLimit, now: nowTs }),
            stats: stats[a.id] || null,
            usage: typeof store.getAccountUsageSummary === 'function' ? store.getAccountUsageSummary(a.id) : null,
            quotaOverview: overviews.get(a.id) || null,
            cooldowns: limits.filter((x) => x.key.startsWith(`${a.id}:`) && x.active),
          };
        });
        return sendJson(res, 200, { accounts, routing, routeSummary, legacyKeyConfigured: getLegacyKeyConfigured() }), true;
      }
      if (sub === '/accounts' && req.method === 'POST') {
        const body = await readBody(req);
        try {
          const account = store.addAccount({
            label: body.label, cookie: body.cookie, enabled: body.enabled, primary: body.primary,
            priority: body.priority, profile: body.profile,
          });
          return sendJson(res, 201, { ok: true, account }), true;
        } catch (err) {
          return sendJson(res, 400, { error: { message: String(err?.message || err) } }), true;
        }
      }
      if (sub === '/accounts/batch' && req.method === 'POST') {
        const body = await readBody(req);
        const ids = Array.isArray(body.ids) ? body.ids : [];
        const action = String(body.action || '').trim();
        try {
          if (action === 'enable' || action === 'disable') {
            const result = store.batchUpdateAccounts(ids, { enabled: action === 'enable' });
            return sendJson(res, 200, { ok: true, action, ...result }), true;
          }
          if (action === 'delete') {
            const result = store.batchRemoveAccounts(ids);
            return sendJson(res, 200, { ok: true, action, ...result }), true;
          }
          return sendJson(res, 400, { error: { message: 'action must be enable, disable or delete' } }), true;
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: { message: String(err?.message || err) } }), true;
        }
      }
      if (sub === '/accounts/reorder' && req.method === 'POST') {
        const body = await readBody(req);
        try {
          const result = store.reorderAccounts(body.ids);
          return sendJson(res, 200, { ok: true, ...result }), true;
        } catch (err) {
          return sendJson(res, 400, { error: { message: String(err?.message || err) } }), true;
        }
      }
      const accountMatch = sub.match(/^\/accounts\/([^/]+)(?:\/(primary|test|clear-cooldowns|usage|checkin|refresh))?$/);
      if (accountMatch) {
        const id = decodeURIComponent(accountMatch[1]);
        const action = accountMatch[2] || '';
        if (action === 'refresh' && req.method === 'POST') {
          const account = store.getAccount(id);
          if (!account) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          const overview = await quotaOverview.load(account, { force: true });
          const safe = store.listAccounts().find((a) => a.id === id) || null;
          logger?.info?.(`[admin] POST /accounts/:id/refresh quota=${overview?.quotaOk ? 'ok' : 'error'} checkin=${overview?.checkin?.ok ? (overview.checkin.checkedInToday ? 'done' : 'todo') : 'error'}`);
          return sendJson(res, 200, { ok: true, account: safe, quotaOverview: overview }), true;
        }
        if (action === 'usage' && req.method === 'GET') {
          const account = store.getAccount(id);
          if (!account) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          const localUsage = typeof store.getAccountUsage === 'function'
            ? store.getAccountUsage(id)
            : { totals: { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, lastUsedAt: null, lastModel: '' }, daily: [], recent: [] };
          const stats = getStats ? getStats().snapshot()[id] || null : null;
          const refresh = url?.searchParams?.get('refresh') === '1';
          let overview = refresh ? await quotaOverview.load(account, { force: true }) : quotaOverview.peek(id);
          if (!overview) overview = { ok: false, quotaOk: false, quotaError: '尚未刷新，请点击刷新按钮显式读取', checkin: null };
          const raw = quotaOverview.peekRaw(id) || {};
          const quota = raw.quota || { ok: false, error: overview.quotaError || '尚未刷新' };
          const checkin = raw.checkin || null;
          if (refresh) logger?.info?.(`[admin] GET /accounts/:id/usage refresh quota=${quota?.ok ? 'ok' : 'error'} checkin=${checkin?.ok ? (checkin.checkedInToday ? 'done' : 'todo') : 'error'}`);
          const safe = store.listAccounts().find((a) => a.id === id) || null;
          return sendJson(res, 200, { ok: true, account: safe, stats, quota, checkin, quotaOverview: overview, usage: localUsage }), true;
        }
        if (action === 'checkin' && req.method === 'POST') {
          const account = store.getAccount(id);
          if (!account) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          // 手动触发：按调度器同一条状态机强制读取一次，可签时用纯 HTTP 脱机签名提交；冷却/次数上限/失败退避全部落快照，页面立即展示。
          let synced;
          try { synced = await quotaOverview.syncCheckin(account, { force: true, allowClaim: true, nowMs: Date.now() }); }
          catch (err) { synced = { ok: false, state: 'failed', error: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 240) }; }
          const raw = quotaOverview.peekRaw(id) || {};
          const overview = quotaOverview.peek(id);
          logger?.info?.(`[admin] POST /accounts/:id/checkin ok=${synced?.ok === true} state=${synced?.state || '-'}${synced?.reason ? ` reason=${synced.reason}` : ''}`);
          const result = {
            ok: synced?.ok === true,
            state: synced?.state || '',
            reason: synced?.reason || '',
            error: synced?.error || '',
            rewardAmount: synced?.rewardAmount ?? synced?.auto?.rewardAmount ?? null,
            nextAttemptAt: synced?.nextAttemptAt || '',
          };
          return sendJson(res, 200, {
            ...result,
            result,
            auto: overview?.checkinAuto || null,
            checkin: raw.checkin || null,
            quotaOverview: overview || null,
          }), true;
        }
        if (action === 'test' && req.method === 'POST') {
          const account = store.getAccount(id);
          if (!account) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          try {
            const catalog = await getCatalogForAccount(account);
            return sendJson(res, 200, { ok: true, modelCount: catalog.models.length }), true;
          } catch (err) {
            return sendJson(res, 200, { ok: false, message: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 300) }), true;
          }
        }
        if (action === 'primary' && req.method === 'POST') {
          try { return sendJson(res, 200, { ok: true, account: store.updateAccount(id, { primary: true }) }), true; }
          catch (err) { return sendJson(res, err.statusCode || 400, { error: { message: err.message } }), true; }
        }
        if (action === 'clear-cooldowns' && req.method === 'POST') {
          const account = store.getAccount(id);
          if (!account) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          const keys = rateLimitEntries(store).filter((x) => x.key.startsWith(`${id}:`)).map((x) => x.key);
          let cleared = 0;
          for (const key of keys) if (clearCooldownEntry(key, { file: store.paths.rateLimit })) cleared += 1;
          return sendJson(res, 200, { ok: true, cleared }), true;
        }
        if (req.method === 'PATCH' && !action) {
          const body = await readBody(req);
          try { return sendJson(res, 200, { ok: true, account: store.updateAccount(id, body) }), true; }
          catch (err) { return sendJson(res, err.statusCode || 400, { error: { message: err.message } }), true; }
        }
        if (req.method === 'DELETE' && !action) {
          const ok = store.removeAccount(id);
          if (!ok) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          quotaOverview.clear(id);
          return sendJson(res, 200, { ok: true }), true;
        }
      }

      if (sub === '/keys' && req.method === 'GET') {
        const data = store.listKeys();
        return sendJson(res, 200, {
          keys: data.keys,
          activeKeyId: data.activeKeyId,
          legacyKeyConfigured: getLegacyKeyConfigured(),
        }), true;
      }
      if (sub === '/keys' && req.method === 'POST') {
        const body = await readBody(req);
        const entry = store.addKey({ label: body.label });
        return sendJson(res, 201, { ok: true, key: entry }), true;
      }
      const keyMatch = sub.match(/^\/keys\/([^/]+)$/);
      if (keyMatch) {
        const id = decodeURIComponent(keyMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readBody(req);
          try { return sendJson(res, 200, { ok: true, ...store.updateKey(id, body) }), true; }
          catch (err) { return sendJson(res, err.statusCode || 400, { error: { message: err.message } }), true; }
        }
        if (req.method === 'DELETE') {
          const ok = store.removeKey(id);
          if (!ok) return sendJson(res, 404, { error: { message: 'key not found' } }), true;
          return sendJson(res, 200, { ok: true }), true;
        }
      }

      if (req.method === 'GET' && sub === '/risk') {
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit')) || 100));
        const overview = getRiskOverview({ file: store.paths.rateLimit, now: Date.now(), limit });
        const labels = Object.fromEntries(store.listAccounts().map((a) => [a.id, a.label]));
        return sendJson(res, 200, { ok: true, ...overview, accountLabels: labels }), true;
      }
      if (req.method === 'PUT' && sub === '/risk/policy') {
        const body = await readBody(req);
        try {
          const policy = saveRiskPolicy(body.policy || body, { file: store.paths.rateLimit });
          // 策略保存后立即清理过期事件，避免旧事件拖慢通道统计。
          return sendJson(res, 200, { ok: true, policy }), true;
        } catch (err) {
          return sendJson(res, 400, { error: { message: err.message } }), true;
        }
      }
      if (req.method === 'POST' && sub === '/risk/clear') {
        const body = await readBody(req);
        try {
          const cleared = clearRiskBlocks({ file: store.paths.rateLimit, all: body.all === true, key: String(body.key || '').trim(), scope: String(body.scope || '').trim() });
          return sendJson(res, 200, { ok: true, cleared }), true;
        } catch (err) {
          return sendJson(res, 400, { error: { message: err.message } }), true;
        }
      }

      if (req.method === 'GET' && sub === '/status') {
        const summary = summarizeAccountAvailability(store);
        const routeSummary = summarizeRouteAvailability(store, { file: store.paths.rateLimit, now: Date.now() });
        return sendJson(res, 200, {
          cooldowns: rateLimitEntries(store),
          stats: getStats ? getStats().snapshot() : {},
          accountSummary: summary,
          routeSummary,
          availableAccounts: summary.usable,
          manualVerificationAccounts: summary.manualVerification,
          allAccountsUnavailable: summary.allUnavailable,
        }), true;
      }
      if (req.method === 'POST' && sub === '/status/clear-cooldowns') {
        const body = await readBody(req);
        if (body.all === true) {
          const result = clearProfileCooldowns({ target: 'all', file: store.paths.rateLimit });
          return sendJson(res, 200, { ok: true, cleared: result.cleared }), true;
        }
        const key = String(body.key || '').trim();
        if (!key) return sendJson(res, 400, { error: { message: 'key or all=true is required' } }), true;
        const existing = rateLimitEntries(store).some((x) => x.key === key);
        if (!existing) return sendJson(res, 404, { error: { message: 'cooldown entry not found' } }), true;
        const ok = clearCooldownEntry(key, { file: store.paths.rateLimit });
        return sendJson(res, 200, { ok: true, cleared: ok }), true;
      }

      if (req.method === 'POST' && sub === '/test') {
        const body = await readBody(req);
        const message = String(body.message || '').trim();
        if (!message) return sendJson(res, 400, { error: { message: 'message is required' } }), true;
        if (message.length > 50000) return sendJson(res, 400, { error: { message: 'message is too long (max 50000 chars)' } }), true;
        const live = getLiveConfig();
        const protocol = normalizeQuickTestProtocol(body.protocol);
        const protocolInfo = QUICK_TEST_PROTOCOLS[protocol];
        const stream = body.stream === true;
        if (protocol === 'openai-responses' && live.enableResponses === false) return sendJson(res, 400, { error: { message: 'OpenAI Responses endpoint is disabled by gateway configuration' } }), true;
        if (protocol === 'openai-chat-completions' && live.enableChatCompletions === false) return sendJson(res, 400, { error: { message: 'OpenAI Chat Completions endpoint is disabled by gateway configuration' } }), true;
        if (protocol === 'anthropic-messages' && live.enableAnthropic === false) return sendJson(res, 400, { error: { message: 'Anthropic Messages endpoint is disabled by gateway configuration' } }), true;
        if (stream && live.streamEnabled === false) return sendJson(res, 400, { error: { message: 'streaming is disabled by gateway configuration' } }), true;
        if (!stream && live.nonStreamEnabled === false) return sendJson(res, 400, { error: { message: 'non-streaming responses are disabled by gateway configuration' } }), true;
        const model = String(body.model || '').trim() || String(live.defaultModel || '').trim();
        const system = String(body.system || '').trim().slice(0, 8000);
        const started = Date.now();
        const localPort = Number(req.socket?.localPort) || Number(getBoundConfig?.()?.port) || Number(live.port) || 0;
        if (!localPort) return sendJson(res, 500, { error: { message: 'cannot determine local gateway port for quick test' } }), true;
        const apiKey = (typeof getApiKey === 'function' ? getApiKey() : '') || store.enabledApiKeys?.()[0] || '';
        const headers = { 'content-type': 'application/json', 'x-dcd-admin-test': '1' };
        if (apiKey) {
          headers.authorization = `Bearer ${apiKey}`;
          if (protocol === 'anthropic-messages') headers['x-api-key'] = apiKey;
        }
        if (protocol === 'anthropic-messages') headers['anthropic-version'] = '2023-06-01';
        const contextLength = String(body.contextLength ?? body.context_length ?? body.memory_profile_key ?? '').trim();
        const payload = buildQuickTestBody({ protocol, model, message, system, stream, contextLength });
        const timeoutSec = Number(live.timeoutSec ?? 0) || 0;
        const timeoutMs = timeoutSec > 0 ? Math.max(30000, timeoutSec * 1000) : 120000;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new Error(`quick test timeout (${Math.round(timeoutMs / 1000)}s)`)), timeoutMs);
        timer.unref?.();
        const readMeta = (h) => {
          const dec = (name) => { const raw = h?.get?.(name) || ''; try { return decodeURIComponent(raw); } catch { return raw; } };
          return {
            profile: dec('x-dcd-profile'),
            accountId: dec('x-dcd-account-id'),
            accountLabel: dec('x-dcd-account-label'),
            fallbackFrom: dec('x-dcd-fallback-from'),
            model: dec('x-dcd-model'),
          };
        };
        const safeErr = (err) => safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 500);
        try {
          const upRes = await fetch(`http://127.0.0.1:${localPort}${protocolInfo.endpoint}`, {
            method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal,
          });
          if (!upRes.ok) {
            const errText = await upRes.text();
            let errData = null; try { errData = JSON.parse(errText); } catch { /* plain text */ }
            clearTimeout(timer);
            return sendJson(res, 502, {
              ok: false, protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream,
              status: upRes.status, durationMs: Date.now() - started,
              error: { message: quickErrorMessage(errData, errText.slice(0, 500) || `gateway HTTP ${upRes.status}`) },
              raw: errText.slice(0, 20000),
            }), true;
          }
          if (stream) {
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache',
              connection: 'keep-alive',
              'x-accel-buffering': 'no',
            });
            const sendEvent = (obj) => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
            sendEvent({ type: 'start', protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream: true });
            const accumulator = createQuickSseAccumulator(protocol, (delta) => sendEvent({ type: 'delta', text: delta }));
            try {
              if (!upRes.body) throw new Error('upstream stream body is empty');
              const reader = upRes.body.getReader();
              const decoder = new TextDecoder();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                accumulator.feedChunkText(decoder.decode(value, { stream: true }));
              }
              accumulator.feedChunkText(decoder.decode());
              accumulator.flush();
              const state = accumulator.state;
              const headerMeta = readMeta(upRes.headers);
              const meta = { ...headerMeta, ...(state.meta || {}) };
              if (!meta.model) meta.model = state.model || model;
              const ok = !state.error;
              sendEvent({
                type: 'done', ok, protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream: true,
                status: upRes.status, model: state.model || meta.model || model,
                text: state.text.slice(0, 8000), usage: state.usage,
                durationMs: Date.now() - started, meta,
                ...(ok ? {} : { error: { message: state.error || 'stream finished with an error' } }),
                raw: state.raw.slice(0, 20000),
              });
            } catch (err) {
              sendEvent({
                type: 'done', ok: false, protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream: true,
                status: upRes.status, model, text: accumulator.state.text.slice(0, 8000), usage: accumulator.state.usage,
                durationMs: Date.now() - started, meta: accumulator.state.meta || {},
                error: { message: safeErr(err) }, raw: accumulator.state.raw.slice(0, 20000),
              });
            } finally {
              clearTimeout(timer);
              if (!res.writableEnded) res.end();
            }
            return true;
          }
          const data = await upRes.json();
          clearTimeout(timer);
          const extracted = extractQuickResponse(protocol, data);
          const headerMeta = readMeta(upRes.headers);
          const usedModel = extracted.model || headerMeta.model || model;
          const meta = { ...headerMeta, model: usedModel };
          return sendJson(res, 200, {
            ok: true, protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream: false,
            status: upRes.status, model: usedModel,
            text: extracted.text.slice(0, 8000), usage: extracted.usage,
            durationMs: Date.now() - started, meta,
            raw: JSON.stringify(data).slice(0, 20000),
          }), true;
        } catch (err) {
          clearTimeout(timer);
          if (res.headersSent) {
            try {
              if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify({ type: 'done', ok: false, protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream, durationMs: Date.now() - started, error: { message: safeErr(err) } })}\n\n`);
              if (!res.writableEnded) res.end();
            } catch { /* ignore */ }
            return true;
          }
          const messageText = safeErr(err);
          return sendJson(res, 502, { ok: false, protocol, label: protocolInfo.label, endpoint: protocolInfo.endpoint, stream, durationMs: Date.now() - started, error: { message: messageText } }), true;
        }
      }

      return sendJson(res, 404, { error: { message: 'admin endpoint not found' } }), true;
    } catch (err) {
      logger.error?.(`[admin] ${req.method} ${pathname} error: ${err?.message || err}`);
      if (!res.headersSent) return sendJson(res, err?.statusCode || 500, { error: { message: redactSensitiveText(String(err?.message || err)) } }), true;
      if (!res.writableEnded) res.end();
      return true;
    }
  };

  handleAdminRequest.quotaOverview = quotaOverview;
  handleAdminRequest.checkinScheduler = checkinScheduler;
  handleAdminRequest.runCheckinCycle = (opts) => checkinScheduler.runCycle(opts);
  return handleAdminRequest;
}
