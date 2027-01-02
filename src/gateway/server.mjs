import http from 'node:http';
import fs from 'node:fs';
import {
  buildGatewayPrompt, parseModelReply, newId, buildResponseObject, buildOutputItems,
} from './responses.mjs';
import { chatRequestToCanonical, buildChatCompletion } from './chat.mjs';
import {
  anthropicRequestToCanonical, validateAnthropicRequest, buildAnthropicMessage,
} from './anthropic.mjs';
import { cloudChat, gatewayConfig, listGatewayModels, loadGatewayCatalog, resolveGatewayModel, resolveGatewayContextLength } from './cloud.mjs';
import { usageFromResult } from './token-estimate.mjs';
import { createModelCatalogClient } from '../cloud/model-catalog.mjs';
import { streamGatewayChat } from './streaming.mjs';
import { createAdminHandler } from '../admin/http.mjs';
import { createCheckinHub } from '../checkin/hub.mjs';
import { checkinSchedulerConfig } from './checkin-scheduler.mjs';
import { createSelfCheckMonitor, selfCheckConfig } from './offline-bundle-monitor.mjs';
import { createAccountPoolChat, createAccountStats } from './account-pool.mjs';
import { summarizeAccountAvailability } from './account-health.mjs';
import { createSessionAwareChat, createSessionCache, deriveSessionKey } from './session-affinity.mjs';
import { createModelFallbackChat } from './model-fallback.mjs';
import { claimDailyCheckin, fetchAccountQuota } from '../cloud/account-quota.mjs';
import { getDesktopAdapterOverview } from '../cloud/desktop-adapters.mjs';
import { createVersionMonitor } from './version-monitor.mjs';
import path from 'node:path';

const SUPPORTED_PROTOCOLS = ['openai-responses', 'openai-chat-completions', 'anthropic-messages'];
const PACKAGE_JSON_URL = new URL('../../package.json', import.meta.url);

function gatewayVersion() {
  try { return JSON.parse(fs.readFileSync(PACKAGE_JSON_URL, 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; }
}

function loadApiKey(cfg) {
  if (cfg.apiKey) return cfg.apiKey;
  if (cfg.apiKeyFile) {
    try { return fs.readFileSync(cfg.apiKeyFile, 'utf8').trim(); } catch { return ''; }
  }
  return '';
}

function readBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function requestToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : String(req.headers['x-api-key'] || '').trim();
}

function authorized(req, apiKeys) {
  const keys = (apiKeys || []).filter(Boolean);
  if (!keys.length) return false;
  const token = requestToken(req);
  return Boolean(token) && keys.includes(token);
}

function anthropicErrorType(status, type) {
  if (status === 401) return 'authentication_error';
  if (status === 403) return 'permission_error';
  if (status === 404) return 'not_found_error';
  if (status === 413) return 'request_too_large';
  if (status === 429) return 'rate_limit_error';
  if (status >= 500) return 'api_error';
  if (type === 'invalid_request_error') return 'invalid_request_error';
  return type || 'invalid_request_error';
}

function sendProtocolError(res, status, family, { message, type, code } = {}) {
  const text = message || 'gateway error';
  if (family === 'anthropic') {
    return sendJson(res, status, {
      type: 'error',
      error: { type: anthropicErrorType(status, type), message: text },
    });
  }
  const error = { message: text, type: type || (status === 401 ? 'authentication_error' : status >= 500 ? 'gateway_error' : 'invalid_request_error') };
  if (code) error.code = code;
  return sendJson(res, status, { error });
}

function modelNotFoundMessage(route) {
  if (route.invalidContextKey) {
    return `invalid context_length '${route.invalidContextKey}' in model '${route.requested}'; available models: ${route.available.join(', ') || '(none configured)'}`;
  }
  return `model '${route.requested}' is not available on this gateway; available models: ${route.available.join(', ') || '(none configured)'}`;
}

function describeCalls(parsed) {
  if (parsed.type !== 'tool_calls') return '-';
  return parsed.calls.map((call) => `${call.kind || 'function'}:${call.name}`).join(',') || '-';
}

function parseJsonBody(raw, family, res) {
  let body;
  try { body = JSON.parse(raw); } catch {
    sendProtocolError(res, 400, family, { message: 'invalid JSON body', type: 'invalid_request_error' });
    return null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendProtocolError(res, 400, family, { message: 'body must be a JSON object', type: 'invalid_request_error' });
    return null;
  }
  return body;
}

function writeKeepAlive(res, ms = 15000) {
  const interval = Number(ms);
  if (!Number.isFinite(interval) || interval <= 0) return null;
  return setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': keepalive\n\n'); }, interval);
}

// 客户端断开（Codex 的 SSE 空闲超时 / 用户取消）时中止上游请求，
// 否则无 timeout 的长请求会一直占着通道并发槽，堵死后续排队请求。
function createClientAbortSignal(res) {
  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort(new Error('client disconnected'));
  });
  return ac.signal;
}

export function createGatewayServer({ cfg = gatewayConfig(), logger = console, chat = cloudChat, catalogClient = null, adminStore = null, accountStats = null, qrFetch = null, qrSigner = null, deviceRegistrar = null, getAccountQuota = null, getAccountCheckin = null, runAccountCheckin = null, getAccountProfile = null, versionMonitor = null, releaseVersionChecker = null, qoder = null, checkinHub = null } = {}) {
  const legacyApiKey = loadApiKey(cfg);
  const boundCfg = { host: cfg.host, port: cfg.port };
  const stats = accountStats || createAccountStats();
  const configDir = adminStore ? (adminStore.configDir || adminStore.paths?.dir || '') : '';
  if (!catalogClient) {
    catalogClient = createModelCatalogClient({
      ...(configDir ? { diskCacheFile: path.join(configDir, 'model-catalog-cache.json') } : {}),
      offlineOnly: true,
      offlineFallback: true,
    });
  }
  const sessionCache = adminStore && configDir
    ? createSessionCache({ file: path.join(configDir, 'gateway-sessions.json') })
    : null;
  const sessionChat = sessionCache ? createSessionAwareChat({ baseChat: chat, sessionCache, logger }) : chat;
  const effectiveChat = adminStore
    ? createAccountPoolChat({ baseChat: sessionChat, store: adminStore, stats, logger })
    : sessionChat;
  const routedChat = createModelFallbackChat({
    baseChat: effectiveChat,
    getConfig: () => getLiveConfig(),
    getCatalog: () => catalogModels(),
    logger,
  });

  function sessionArgsFor(liveCfg, req, body, promptMeta) {
    if (!sessionCache || !promptMeta) return {};
    if (liveCfg?.sessionStickyEnabled === false && liveCfg?.contextReuseEnabled === false) return {};
    const sessionKey = deriveSessionKey({
      headers: req.headers || {},
      body: body || {},
      blocks: promptMeta.blocks || [],
      prompt: promptMeta.prompt || '',
    });
    if (!sessionKey) return {};
    if (liveCfg?.contextReuseEnabled === false) return { sessionKey };
    return {
      sessionKey,
      sessionBlocks: promptMeta.blocks || [],
      sessionProtocol: promptMeta.protocol || '',
      sessionReminder: promptMeta.reminder || '',
    };
  }

  // 从线侧请求体提取思考档位：Responses 为 reasoning.effort，Chat/Anthropic 兼容顶层 reasoning_effort。
  function requestReasoningEffort(body) {
    if (!body || typeof body !== 'object') return undefined;
    const direct = body.reasoningEffort ?? body.reasoning_effort;
    const nested = body.reasoning && typeof body.reasoning === 'object' ? body.reasoning.effort : undefined;
    const value = direct ?? nested;
    return value == null || value === '' ? undefined : value;
  }

  // 上下文档位：支持顶层 context_length / contextLength / memory_profile_key 及 model_config.memory_profile_key。
  function requestContextLength(body) {
    if (!body || typeof body !== 'object') return undefined;
    const nested = body.model_config && typeof body.model_config === 'object' ? body.model_config.memory_profile_key : undefined;
    const value = body.context_length ?? body.contextLength ?? body.memory_profile_key ?? nested;
    return value == null || value === '' ? undefined : value;
  }

  function getLiveConfig() {
    if (!adminStore) return cfg;
    const saved = adminStore.getGatewayConfig();
    return { ...cfg, ...saved };
  }

  function apiKeys() {
    const list = [legacyApiKey];
    if (adminStore) list.push(...adminStore.enabledApiKeys());
    return [...new Set(list.filter(Boolean))];
  }

  function authConfigured() {
    if (apiKeys().length) return true;
    // Once keys exist in the console, disabling the last one must not silently open the gateway.
    return Boolean(adminStore && adminStore.listKeys().keys.length);
  }

  async function catalogModels(forceRefresh = false) {
    const accounts = adminStore ? adminStore.getEnabledAccounts() : [];
    if (!accounts.length) {
      const catalog = await loadGatewayCatalog(catalogClient, { forceRefresh });
      return catalog.models;
    }
    let lastError = null;
    for (const account of accounts) {
      try {
        const catalog = await loadGatewayCatalog(catalogClient, { forceRefresh, account });
        return catalog.models;
      } catch (err) {
        lastError = err;
        logger.error?.(`[gateway] catalog account=${account.id} failed: ${err?.message || err}`);
      }
    }
    throw lastError || new Error('no usable account for model catalog');
  }

  const isAdminTestRequest = (req) => String(req.headers?.['x-dcd-admin-test'] || '') === '1';
  const adminTestMeta = (result, usedModel) => ({
    profile: String(result?.meta?.profile || ''),
    accountId: String(result?.meta?.accountId || ''),
    accountLabel: String(result?.meta?.accountLabel || ''),
    fallbackFrom: String(result?.meta?.fallbackFrom || ''),
    model: String(usedModel || result?.meta?.model || ''),
  });
  function applyAdminTestHeaders(req, res, result, usedModel) {
    if (!isAdminTestRequest(req)) return;
    const meta = adminTestMeta(result, usedModel);
    res.setHeader('x-dcd-profile', encodeURIComponent(meta.profile));
    res.setHeader('x-dcd-account-id', encodeURIComponent(meta.accountId));
    res.setHeader('x-dcd-account-label', encodeURIComponent(meta.accountLabel));
    res.setHeader('x-dcd-fallback-from', encodeURIComponent(meta.fallbackFrom));
    res.setHeader('x-dcd-model', encodeURIComponent(meta.model));
  }
  function writeAdminTestMetaComment(req, res, result, usedModel) {
    if (!isAdminTestRequest(req) || res.writableEnded || res.destroyed) return;
    try { res.write(': dcd-meta ' + JSON.stringify(adminTestMeta(result, usedModel)) + '\n\n'); } catch { /* ignore */ }
  }

  function versionGatewayHealth() {
    const live = getLiveConfig();
    const availability = adminStore ? summarizeAccountAvailability(adminStore) : null;
    const usable = availability ? availability.usable : 0;
    const total = availability ? availability.total : 0;
    const status = availability ? (usable > 0 ? 'ok' : (total === 0 ? 'no_accounts' : 'all_accounts_unavailable')) : 'ok';
    return {
      ok: availability ? usable > 0 : true,
      status,
      version: gatewayVersion(),
      model: live.defaultModel || '',
      profile: live.profile || 'auto',
      routingStrategy: live.routingStrategy || 'round_robin',
      protocols: SUPPORTED_PROTOCOLS.filter((p) => {
        if (p === 'openai-responses') return live.enableResponses !== false;
        if (p === 'openai-chat-completions') return live.enableChatCompletions !== false;
        return live.enableAnthropic !== false;
      }),
    };
  }

  const monitor = versionMonitor || createVersionMonitor({
    env: process.env,
    configDir,
    stateFile: adminStore?.paths?.versionMonitor || (configDir ? path.join(configDir, 'version-monitor.json') : ''),
    logger,
    getGatewayHealth: versionGatewayHealth,
    getAccountSummary: () => (adminStore ? summarizeAccountAvailability(adminStore) : null),
    getAdapters: () => getDesktopAdapterOverview({ env: process.env }),
  });
  if (monitor.enabled) monitor.start();

  const hub = checkinHub || (configDir || qoder
    ? createCheckinHub({
      configDir: configDir || null, logger,
      overrides: qoder ? { qoder } : {},
      ...(adminStore ? { context: { store: adminStore } } : {}),
    })
    : null);
  const qoderService = hub?.getService?.('qoder') || qoder || null;

  const adminHandler = adminStore ? createAdminHandler({
    store: adminStore,
    getLiveConfig,
    getBoundConfig: () => boundCfg,
    getModels: (forceRefresh) => catalogModels(forceRefresh),
    getChat: () => routedChat,
    getStats: () => stats,
    getLegacyKeyConfigured: () => Boolean(legacyApiKey),
    getApiKey: () => apiKeys()[0] || '',
    getCatalogForAccount: (account) => catalogClient.getCatalog({ forceRefresh: true, account }),
    qrFetch,
    qrSigner,
    deviceRegistrar,
    ...(getAccountQuota ? { getAccountQuota } : {}),
    ...(getAccountCheckin ? { getAccountCheckin } : {}),
    ...(runAccountCheckin ? { runAccountCheckin } : {}),
    ...(getAccountProfile ? { getAccountProfile } : {}),
    getVersionMonitor: () => monitor,
    ...(releaseVersionChecker ? { releaseVersionChecker } : {}),
    qoder: qoderService,
    checkinHub: hub,
    logger,
  }) : null;
  // 豆包提供方适配器晚绑定到 adminHandler 的签到运行时：复用现有 quotaOverview/checkinScheduler，
  // 不新建第二套豆包调度，也不迁移账号数据。
  if (hub?.has?.('doubao') && adminHandler) {
    hub.getService('doubao')?.bind?.({
      store: adminStore,
      quotaOverview: adminHandler.quotaOverview,
      checkinScheduler: adminHandler.checkinScheduler,
      logger,
    });
  }

  const server = http.createServer(async (req, res) => {
    const startedAt = Date.now();
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let path = url.pathname.replace(/\/+$/, '') || '/';
    if (path === '/v1') path = '/';
    const reqId = newId('req');

    const isResponses = path === '/v1/responses' || path === '/responses';
    const isChat = path === '/v1/chat/completions' || path === '/chat/completions';
    const isMessages = path === '/v1/messages' || path === '/messages';
    const family = isMessages ? 'anthropic' : 'openai';

    try {
      if (adminHandler && path === '/' && req.method === 'GET') {
        res.writeHead(302, { location: '/admin' });
        res.end();
        return;
      }
      if (adminHandler && (path === '/admin' || path.startsWith('/api/admin'))) {
        const handled = await adminHandler({ req, res, url, path });
        if (handled) return;
      }

      if (path === '/api/client/version/report') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: { message: 'method not allowed' } });
        if (authConfigured() && !authorized(req, apiKeys())) return sendJson(res, 401, { error: { message: 'invalid api key' } });
        let body;
        try {
          const raw = await readBody(req, 16 * 1024);
          if (!raw.trim()) throw Object.assign(new Error('body must be a JSON object'), { statusCode: 400 });
          try { body = JSON.parse(raw); } catch { throw Object.assign(new Error('invalid JSON body'), { statusCode: 400 }); }
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('body must be a JSON object'), { statusCode: 400 });
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: { message: err.message } });
        }
        try {
          const report = monitor.reportClientVersion(body);
          return sendJson(res, 200, { ok: true, report });
        } catch (err) {
          return sendJson(res, err.statusCode || 500, { error: { code: err.code || 'VERSION_REPORT_FAILED', message: err.message } });
        }
      }

      if (req.method === 'GET' && path === '/healthz') {
        return sendJson(res, 200, {
          ok: true,
          service: 'doubao-cloud-gateway',
          version: gatewayVersion(),
          status: 'live',
          uptimeSec: Math.round(process.uptime()),
        });
      }
      if (req.method === 'GET' && path === '/readyz') {
        const availability = adminStore ? summarizeAccountAvailability(adminStore) : null;
        const usable = availability ? availability.usable : 0;
        const ready = availability ? usable > 0 : true;
        const status = !availability ? 'ok' : (usable > 0 ? 'ok' : (availability.total === 0 ? 'no_accounts' : (availability.enabled === 0 ? 'no_traffic_accounts' : 'all_accounts_unavailable')));
        return sendJson(res, ready ? 200 : 503, {
          ok: ready,
          service: 'doubao-cloud-gateway',
          version: gatewayVersion(),
          status,
          ready,
          usableAccounts: availability ? usable : null,
          uptimeSec: Math.round(process.uptime()),
        });
      }

      const liveCfg = getLiveConfig();
      const liveTimeoutSec = Math.max(0, Number(liveCfg.timeoutSec ?? cfg.timeoutSec ?? 0) || 0);
      server.requestTimeout = liveTimeoutSec > 0 ? Math.max(60000, liveTimeoutSec * 1000 + 30000) : 0;
      if (req.method === 'GET' && (path === '/health' || path === '/v1/health')) {
        const availability = adminStore ? summarizeAccountAvailability(adminStore) : null;
        const accountsTotal = availability ? availability.total : 0;
        const availableAccounts = availability ? availability.usable : 0;
        const pendingManual = availability ? availability.manualVerification : 0;
        const coolingDown = availability ? availability.coolingDown : 0;
        const allUnavailable = Boolean(availability && availability.allUnavailable);
        const trafficAccounts = availability ? availability.enabled : 0;
        return sendJson(res, 200, {
          ok: availability ? (availableAccounts > 0 || trafficAccounts === 0) : true,
          status: availability ? (availableAccounts > 0 ? 'ok' : (accountsTotal === 0 ? 'no_accounts' : (trafficAccounts === 0 ? 'no_traffic_accounts' : 'all_accounts_unavailable'))) : 'ok',
          service: 'doubao-cloud-gateway', version: gatewayVersion(), model: liveCfg.defaultModel || null, catalog: 'local-snapshot',
          protocols: SUPPORTED_PROTOCOLS.filter((p) => {
            if (p === 'openai-responses') return liveCfg.enableResponses !== false;
            if (p === 'openai-chat-completions') return liveCfg.enableChatCompletions !== false;
            return liveCfg.enableAnthropic !== false;
          }), profile: liveCfg.profile, uptimeSec: Math.round(process.uptime()),
          streaming: { enabled: liveCfg.streamEnabled !== false, nonStreamEnabled: liveCfg.nonStreamEnabled !== false, keepaliveMs: Number(liveCfg.streamKeepaliveMs ?? 15000) },
          routingStrategy: liveCfg.routingStrategy || 'round_robin',
          fallbackModels: Array.isArray(liveCfg.fallbackModels) ? liveCfg.fallbackModels : [],
          admin: Boolean(adminStore),
          accounts: accountsTotal,
          accountsEnabled: availability ? availability.enabled : 0,
          parkedAccounts: availability ? availability.parked : 0,
          availableAccounts,
          usableAccounts: availableAccounts,
          manualVerificationAccounts: pendingManual,
          coolingDownAccounts: coolingDown,
          allAccountsUnavailable: allUnavailable,
          accountStatus: availability,
          selfCheck: adminHandler?.selfCheckMonitor?.getLastReport?.() || null,
        });
      }

      const needsAuth = path.startsWith('/v1/') || ['/models', '/responses', '/chat/completions', '/messages', '/health'].includes(path);
      if (needsAuth && authConfigured() && !authorized(req, apiKeys())) {
        return sendProtocolError(res, 401, family, { message: 'invalid api key', type: 'authentication_error' });
      }
      const maxBodyBytes = Math.max(1, Number(liveCfg.maxBodyMb) || 20) * 1024 * 1024;
      const streamKeepaliveMs = Number(liveCfg.streamKeepaliveMs ?? 15000);
      if (isResponses && liveCfg.enableResponses === false) {
        return sendProtocolError(res, 404, 'openai', { message: 'OpenAI Responses endpoint is disabled by gateway configuration', type: 'invalid_request_error', code: 'endpoint_disabled' });
      }
      if (isChat && liveCfg.enableChatCompletions === false) {
        return sendProtocolError(res, 404, 'openai', { message: 'OpenAI Chat Completions endpoint is disabled by gateway configuration', type: 'invalid_request_error', code: 'endpoint_disabled' });
      }
      if (isMessages && liveCfg.enableAnthropic === false) {
        return sendProtocolError(res, 404, 'anthropic', { message: 'Anthropic Messages endpoint is disabled by gateway configuration', type: 'invalid_request_error', code: 'endpoint_disabled' });
      }

      if (req.method === 'GET' && (path === '/v1/models' || path === '/models')) {
        const models = await catalogModels(url.searchParams.get('refresh') === '1');
        const listed = listGatewayModels(models);
        if (req.headers['anthropic-version']) {
          const data = listed.map((m) => ({
            type: 'model', id: m.id, display_name: m.display_name || m.id, created_at: '1970-01-01T00:00:00Z',
          }));
          return sendJson(res, 200, {
            data,
            has_more: false,
            first_id: data[0]?.id || null,
            last_id: data[data.length - 1]?.id || null,
          });
        }
        return sendJson(res, 200, { object: 'list', data: listed });
      }

      const clientSignal = createClientAbortSignal(res);

      if (req.method === 'POST' && isResponses) {
        const raw = await readBody(req, maxBodyBytes);
        const body = parseJsonBody(raw, 'openai', res);
        if (!body) return;
        const stream = body.stream === true;
        if (stream && liveCfg.streamEnabled === false) {
          return sendProtocolError(res, 400, 'openai', { message: 'streaming is disabled by gateway configuration', type: 'invalid_request_error', code: 'streaming_disabled' });
        }
        if (!stream && liveCfg.nonStreamEnabled === false) {
          return sendProtocolError(res, 400, 'openai', { message: 'non-streaming responses are disabled by gateway configuration', type: 'invalid_request_error', code: 'non_streaming_disabled' });
        }
        const catalog = await catalogModels();
        const route = resolveGatewayModel(liveCfg, body.model, catalog);
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 400, 'openai', {
            message: modelNotFoundMessage(route), type: 'invalid_request_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('resp');
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST && Array.isArray(body.tools) && body.tools.length > 0) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const promptMeta = buildGatewayPrompt(body);
        const { prompt, toolMap, allowTools } = promptMeta;
        const allowed = allowTools ? toolMap : new Map();
        const sessionArgs = sessionArgsFor(liveCfg, req, body, promptMeta);
        const reasoningEffort = requestReasoningEffort(body);
        const contextLength = resolveGatewayContextLength(route, requestContextLength(body));
        if (!contextLength.ok) {
          return sendProtocolError(res, 400, family, { message: contextLength.message, type: 'invalid_request_error', code: 'invalid_context_length' });
        }
        const contextArgs = contextLength.key ? { memoryProfileKey: contextLength.key } : {};

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const keepalive = writeKeepAlive(res, streamKeepaliveMs);
          try {
            const streamOutcome = await streamGatewayChat({
              family: 'openai-responses', res, id, model, allowedTools: allowed, chat: routedChat,
              chatArgs: { text: prompt, model, modelEntry: route.entry, cfg: liveCfg, __catalogModels: catalog, ...sessionArgs, ...(reasoningEffort != null ? { reasoningEffort } : {}), ...contextArgs, signal: clientSignal },
              logger, reqId, path, startedAt,
            });
            writeAdminTestMetaComment(req, res, streamOutcome?.result, streamOutcome?.result?.meta?.model || model);
          } finally {
            clearInterval(keepalive);
          }
          if (!res.destroyed) res.end();
          return;
        }

        const result = await routedChat({ text: prompt, model, modelEntry: route.entry, cfg: liveCfg, __catalogModels: catalog, ...sessionArgs, ...(reasoningEffort != null ? { reasoningEffort } : {}), ...contextArgs, signal: clientSignal });
        const parsed = parseModelReply(result.text, allowed);
        const output = buildOutputItems(parsed);
        const usage = usageFromResult(result, prompt);
        const response = buildResponseObject(id, model, output, { usage });
        const usedModel = result?.meta?.model || model;
        const fallbackNote = result?.meta?.fallbackFrom ? ` fallbackFrom=${result.meta.fallbackFrom}` : '';
        logger.log(`[gateway] ${reqId} POST ${path} model=${usedModel}${fallbackNote} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} promptChars=${usage.promptChars} completionChars=${usage.completionChars} promptTokens=${usage.promptTokens} completionTokens=${usage.completionTokens} estimated=${usage.estimated} dur=${Date.now() - startedAt}ms`);
        applyAdminTestHeaders(req, res, result, usedModel);
        return sendJson(res, 200, response);
      }

      if (req.method === 'POST' && isChat) {
        const raw = await readBody(req, maxBodyBytes);
        const body = parseJsonBody(raw, 'openai', res);
        if (!body) return;
        if (!Array.isArray(body.messages) || body.messages.length === 0) {
          return sendProtocolError(res, 400, 'openai', { message: 'messages: field required and must be a non-empty array', type: 'invalid_request_error' });
        }
        const stream = body.stream === true;
        if (stream && liveCfg.streamEnabled === false) {
          return sendProtocolError(res, 400, 'openai', { message: 'streaming is disabled by gateway configuration', type: 'invalid_request_error', code: 'streaming_disabled' });
        }
        if (!stream && liveCfg.nonStreamEnabled === false) {
          return sendProtocolError(res, 400, 'openai', { message: 'non-streaming responses are disabled by gateway configuration', type: 'invalid_request_error', code: 'non_streaming_disabled' });
        }
        const catalog = await catalogModels();
        const route = resolveGatewayModel(liveCfg, body.model, catalog);
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 400, 'openai', {
            message: modelNotFoundMessage(route), type: 'invalid_request_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('chatcmpl');
        const created = Math.floor(Date.now() / 1000);
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST && Array.isArray(body.tools) && body.tools.length > 0) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const promptMeta = buildGatewayPrompt(chatRequestToCanonical(body));
        const { prompt, toolMap, allowTools } = promptMeta;
        const allowed = allowTools ? toolMap : new Map();
        const sessionArgs = sessionArgsFor(liveCfg, req, body, promptMeta);
        const reasoningEffort = requestReasoningEffort(body);
        const contextLength = resolveGatewayContextLength(route, requestContextLength(body));
        if (!contextLength.ok) {
          return sendProtocolError(res, 400, family, { message: contextLength.message, type: 'invalid_request_error', code: 'invalid_context_length' });
        }
        const contextArgs = contextLength.key ? { memoryProfileKey: contextLength.key } : {};

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const keepalive = writeKeepAlive(res, streamKeepaliveMs);
          try {
            const streamOutcome = await streamGatewayChat({
              family: 'openai-chat', res, id, model, created,
              includeUsage: body.stream_options?.include_usage === true || liveCfg.chatStreamIncludeUsage === true,
              allowedTools: allowed, chat: routedChat,
              chatArgs: { text: prompt, model, modelEntry: route.entry, cfg: liveCfg, __catalogModels: catalog, ...sessionArgs, ...(reasoningEffort != null ? { reasoningEffort } : {}), ...contextArgs, signal: clientSignal },
              logger, reqId, path, startedAt,
            });
            writeAdminTestMetaComment(req, res, streamOutcome?.result, streamOutcome?.result?.meta?.model || model);
          } finally {
            clearInterval(keepalive);
          }
          if (!res.destroyed) res.end();
          return;
        }

        const result = await routedChat({ text: prompt, model, modelEntry: route.entry, cfg: liveCfg, __catalogModels: catalog, ...sessionArgs, ...(reasoningEffort != null ? { reasoningEffort } : {}), ...contextArgs, signal: clientSignal });
        const parsed = parseModelReply(result.text, allowed);
        const usage = usageFromResult(result, prompt);
        const completion = buildChatCompletion({ id, model, parsed, created, usage });
        const usedModel = result?.meta?.model || model;
        const fallbackNote = result?.meta?.fallbackFrom ? ` fallbackFrom=${result.meta.fallbackFrom}` : '';
        logger.log(`[gateway] ${reqId} POST ${path} model=${usedModel}${fallbackNote} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} promptChars=${usage.promptChars} completionChars=${usage.completionChars} promptTokens=${usage.promptTokens} completionTokens=${usage.completionTokens} estimated=${usage.estimated} dur=${Date.now() - startedAt}ms`);
        applyAdminTestHeaders(req, res, result, usedModel);
        return sendJson(res, 200, completion);
      }

      if (req.method === 'POST' && isMessages) {
        const raw = await readBody(req, maxBodyBytes);
        const body = parseJsonBody(raw, 'anthropic', res);
        if (!body) return;
        const validationError = validateAnthropicRequest(body);
        if (validationError) {
          return sendProtocolError(res, 400, 'anthropic', { message: validationError, type: 'invalid_request_error' });
        }
        const stream = body.stream === true;
        if (stream && liveCfg.streamEnabled === false) {
          return sendProtocolError(res, 400, 'anthropic', { message: 'streaming is disabled by gateway configuration', type: 'invalid_request_error', code: 'streaming_disabled' });
        }
        if (!stream && liveCfg.nonStreamEnabled === false) {
          return sendProtocolError(res, 400, 'anthropic', { message: 'non-streaming responses are disabled by gateway configuration', type: 'invalid_request_error', code: 'non_streaming_disabled' });
        }
        const catalog = await catalogModels();
        const route = resolveGatewayModel(liveCfg, body.model, catalog);
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 404, 'anthropic', {
            message: modelNotFoundMessage(route), type: 'not_found_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('msg');
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST && Array.isArray(body.tools) && body.tools.length > 0) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const promptMeta = buildGatewayPrompt(anthropicRequestToCanonical(body));
        const { prompt, toolMap, allowTools } = promptMeta;
        const allowed = allowTools ? toolMap : new Map();
        const sessionArgs = sessionArgsFor(liveCfg, req, body, promptMeta);
        const reasoningEffort = requestReasoningEffort(body);
        const contextLength = resolveGatewayContextLength(route, requestContextLength(body));
        if (!contextLength.ok) {
          return sendProtocolError(res, 400, family, { message: contextLength.message, type: 'invalid_request_error', code: 'invalid_context_length' });
        }
        const contextArgs = contextLength.key ? { memoryProfileKey: contextLength.key } : {};

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const keepalive = writeKeepAlive(res, streamKeepaliveMs);
          try {
            const streamOutcome = await streamGatewayChat({
              family: 'anthropic', res, id, model, allowedTools: allowed, chat: routedChat,
              chatArgs: { text: prompt, model, modelEntry: route.entry, cfg: liveCfg, __catalogModels: catalog, ...sessionArgs, ...(reasoningEffort != null ? { reasoningEffort } : {}), ...contextArgs, signal: clientSignal },
              logger, reqId, path, startedAt,
            });
            writeAdminTestMetaComment(req, res, streamOutcome?.result, streamOutcome?.result?.meta?.model || model);
          } finally {
            clearInterval(keepalive);
          }
          if (!res.destroyed) res.end();
          return;
        }

        const result = await routedChat({ text: prompt, model, modelEntry: route.entry, cfg: liveCfg, __catalogModels: catalog, ...sessionArgs, ...(reasoningEffort != null ? { reasoningEffort } : {}), ...contextArgs, signal: clientSignal });
        const parsed = parseModelReply(result.text, allowed);
        const message = buildAnthropicMessage({ id, model, parsed });
        const usedModel = result?.meta?.model || model;
        const fallbackNote = result?.meta?.fallbackFrom ? ` fallbackFrom=${result.meta.fallbackFrom}` : '';
        logger.log(`[gateway] ${reqId} POST ${path} model=${usedModel}${fallbackNote} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
        applyAdminTestHeaders(req, res, result, usedModel);
        return sendJson(res, 200, message);
      }

      return sendProtocolError(res, 404, family, {
        message: `not found: ${req.method} ${path}`, type: 'invalid_request_error',
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      logger.error(`[gateway] ${reqId} ${req.method} ${path} error: ${err?.message || err}`);
      if (!res.headersSent) return sendProtocolError(res, status, family, { message: err?.message || String(err), type: status >= 500 ? 'gateway_error' : 'invalid_request_error', code: status >= 500 ? 'cloud_error' : undefined });
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  const initialTimeoutSec = Math.max(0, Number(getLiveConfig().timeoutSec ?? cfg.timeoutSec ?? 0) || 0);
  server.requestTimeout = initialTimeoutSec > 0 ? Math.max(60000, initialTimeoutSec * 1000 + 30000) : 0;
  server.headersTimeout = 30000;
  server.keepAliveTimeout = 65000;
  server.on('close', () => monitor.stop());
  return { server, apiKey: legacyApiKey, adminHandler, versionMonitor: monitor, qoderService, checkinHub: hub };
}

export async function startGateway({ cfg = gatewayConfig(), logger = console, adminStore = null, chat = cloudChat, catalogClient = null, accountStats = null, getAccountQuota = null, getAccountCheckin = null, runAccountCheckin = null, getAccountProfile = null } = {}) {
  const { server, apiKey, adminHandler, qoderService, checkinHub } = createGatewayServer({ cfg, logger, adminStore, chat, catalogClient, accountStats, getAccountQuota, getAccountCheckin, runAccountCheckin, getAccountProfile });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => resolve());
  });
  logger.log(`[gateway] listening on http://${cfg.host}:${cfg.port}/v1 (defaultModel=${cfg.defaultModel || '(catalog first)'}, catalog=local-snapshot/manual-refresh, profile=${cfg.profile}, auth=${apiKey ? 'bearer' : 'off'}, admin=${adminStore ? '/admin' : 'off'}, protocols=${SUPPORTED_PROTOCOLS.join(',')})`);
  // 后台签到状态刷新调度器：启动后按北京时间只读检查今日签到状态；
  // 冷却中延后查询；已签/无活动/暂不可领/今日可签账号当天不再反复打上游；不发送签到写请求。
  if (adminHandler && checkinSchedulerConfig(cfg).enabled) {
    adminHandler.checkinScheduler?.start();
    server.once('close', () => adminHandler.checkinScheduler?.stop());
  } else {
    logger.log('[checkin] scheduler disabled (DCD_CHECKIN_SCHEDULER=0)');
  }
  if (checkinHub) {
    checkinHub.start();
    server.once('close', () => checkinHub.stop());
  } else if (qoderService) {
    if (process.env.DCD_QODER_SCHEDULER === '0') logger.log('[qoder] scheduler disabled (DCD_QODER_SCHEDULER=0)');
    else { qoderService.start(); server.once('close', () => qoderService.stop()); }
  }
  if (adminHandler && selfCheckConfig().enabled) {
    const selfCheck = createSelfCheckMonitor({ store: adminStore, logger });
    adminHandler.selfCheckMonitor = selfCheck;
    selfCheck.start();
    server.once('close', () => selfCheck.stop());
  } else {
    logger.log('[selfcheck] scheduler disabled');
  }
  return server;
}