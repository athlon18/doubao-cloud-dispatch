import http from 'node:http';
import fs from 'node:fs';
import {
  buildGatewayPrompt, parseModelReply, newId, buildResponseObject, buildOutputItems,
} from './responses.mjs';
import { chatRequestToCanonical, buildChatCompletion } from './chat.mjs';
import {
  anthropicRequestToCanonical, validateAnthropicRequest, buildAnthropicMessage,
} from './anthropic.mjs';
import { cloudChat, gatewayConfig, listGatewayModels, loadGatewayCatalog, resolveGatewayModel } from './cloud.mjs';
import { createModelCatalogClient } from '../cloud/model-catalog.mjs';
import { streamGatewayChat } from './streaming.mjs';
import { createAdminHandler } from '../admin/http.mjs';
import { createAccountPoolChat, createAccountStats } from './account-pool.mjs';

const SUPPORTED_PROTOCOLS = ['openai-responses', 'openai-chat-completions', 'anthropic-messages'];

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
  if (res.writableEnded) return;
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
  return setInterval(() => { if (!res.writableEnded) res.write(': keepalive\n\n'); }, interval);
}

export function createGatewayServer({ cfg = gatewayConfig(), logger = console, chat = cloudChat, catalogClient = createModelCatalogClient(), adminStore = null, accountStats = null, qrFetch = null, qrSigner = null } = {}) {
  const legacyApiKey = loadApiKey(cfg);
  const boundCfg = { host: cfg.host, port: cfg.port };
  const stats = accountStats || createAccountStats();
  const effectiveChat = adminStore
    ? createAccountPoolChat({ baseChat: chat, store: adminStore, stats, logger })
    : chat;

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
        const catalog = await loadGatewayCatalog(catalogClient, { forceRefresh, cookies: account.cookieHeader });
        return catalog.models;
      } catch (err) {
        lastError = err;
        logger.error?.(`[gateway] catalog account=${account.id} failed: ${err?.message || err}`);
      }
    }
    throw lastError || new Error('no usable account for model catalog');
  }

  const adminHandler = adminStore ? createAdminHandler({
    store: adminStore,
    getLiveConfig,
    getBoundConfig: () => boundCfg,
    getModels: (forceRefresh) => catalogModels(forceRefresh),
    getChat: () => effectiveChat,
    getStats: () => stats,
    getLegacyKeyConfigured: () => Boolean(legacyApiKey),
    getCatalogForAccount: (cookies) => catalogClient.getCatalog({ forceRefresh: true, cookies }),
    qrFetch,
    qrSigner,
    logger,
  }) : null;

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

      const liveCfg = getLiveConfig();
      server.requestTimeout = Math.max(60000, Number(liveCfg.timeoutSec || cfg.timeoutSec || 600) * 1000 + 30000);
      if (req.method === 'GET' && (path === '/health' || path === '/v1/health')) {
        return sendJson(res, 200, {
          ok: true, service: 'doubao-cloud-gateway', model: liveCfg.defaultModel || null, catalog: 'dynamic',
          protocols: SUPPORTED_PROTOCOLS.filter((p) => {
            if (p === 'openai-responses') return liveCfg.enableResponses !== false;
            if (p === 'openai-chat-completions') return liveCfg.enableChatCompletions !== false;
            return liveCfg.enableAnthropic !== false;
          }), profile: liveCfg.profile, uptimeSec: Math.round(process.uptime()),
          streaming: { enabled: liveCfg.streamEnabled !== false, nonStreamEnabled: liveCfg.nonStreamEnabled !== false, keepaliveMs: Number(liveCfg.streamKeepaliveMs ?? 15000) },
          routingStrategy: liveCfg.routingStrategy || 'round_robin',
          admin: Boolean(adminStore), accounts: adminStore ? adminStore.listAccounts().length : 0,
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
        if (req.headers['anthropic-version']) {
          const data = models.map((m) => ({
            type: 'model', id: m.id, display_name: m.name || m.id, created_at: '1970-01-01T00:00:00Z',
          }));
          return sendJson(res, 200, {
            data,
            has_more: false,
            first_id: data[0]?.id || null,
            last_id: data[data.length - 1]?.id || null,
          });
        }
        return sendJson(res, 200, { object: 'list', data: listGatewayModels(models) });
      }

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
        const route = resolveGatewayModel(liveCfg, body.model, await catalogModels());
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 400, 'openai', {
            message: modelNotFoundMessage(route), type: 'invalid_request_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('resp');
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const { prompt, toolMap, allowTools } = buildGatewayPrompt(body);
        const allowed = allowTools ? toolMap : new Map();

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const keepalive = writeKeepAlive(res, streamKeepaliveMs);
          try {
            await streamGatewayChat({
              family: 'openai-responses', res, id, model, allowedTools: allowed, chat: effectiveChat,
              chatArgs: { text: prompt, model, modelEntry: route.entry, cfg: liveCfg },
              logger, reqId, path, startedAt,
            });
          } finally {
            clearInterval(keepalive);
          }
          res.end();
          return;
        }

        const result = await effectiveChat({ text: prompt, model, modelEntry: route.entry, cfg: liveCfg });
        const parsed = parseModelReply(result.text, allowed);
        const output = buildOutputItems(parsed);
        const response = buildResponseObject(id, model, output);
        logger.log(`[gateway] ${reqId} POST ${path} model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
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
        const route = resolveGatewayModel(liveCfg, body.model, await catalogModels());
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 400, 'openai', {
            message: modelNotFoundMessage(route), type: 'invalid_request_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('chatcmpl');
        const created = Math.floor(Date.now() / 1000);
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const { prompt, toolMap, allowTools } = buildGatewayPrompt(chatRequestToCanonical(body));
        const allowed = allowTools ? toolMap : new Map();

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const keepalive = writeKeepAlive(res, streamKeepaliveMs);
          try {
            await streamGatewayChat({
              family: 'openai-chat', res, id, model, created,
              includeUsage: body.stream_options?.include_usage === true || liveCfg.chatStreamIncludeUsage === true,
              allowedTools: allowed, chat: effectiveChat,
              chatArgs: { text: prompt, model, modelEntry: route.entry, cfg: liveCfg },
              logger, reqId, path, startedAt,
            });
          } finally {
            clearInterval(keepalive);
          }
          res.end();
          return;
        }

        const result = await effectiveChat({ text: prompt, model, modelEntry: route.entry, cfg: liveCfg });
        const parsed = parseModelReply(result.text, allowed);
        const completion = buildChatCompletion({ id, model, parsed, created });
        logger.log(`[gateway] ${reqId} POST ${path} model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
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
        const route = resolveGatewayModel(liveCfg, body.model, await catalogModels());
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 404, 'anthropic', {
            message: modelNotFoundMessage(route), type: 'not_found_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('msg');
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const { prompt, toolMap, allowTools } = buildGatewayPrompt(anthropicRequestToCanonical(body));
        const allowed = allowTools ? toolMap : new Map();

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const keepalive = writeKeepAlive(res, streamKeepaliveMs);
          try {
            await streamGatewayChat({
              family: 'anthropic', res, id, model, allowedTools: allowed, chat: effectiveChat,
              chatArgs: { text: prompt, model, modelEntry: route.entry, cfg: liveCfg },
              logger, reqId, path, startedAt,
            });
          } finally {
            clearInterval(keepalive);
          }
          res.end();
          return;
        }

        const result = await effectiveChat({ text: prompt, model, modelEntry: route.entry, cfg: liveCfg });
        const parsed = parseModelReply(result.text, allowed);
        const message = buildAnthropicMessage({ id, model, parsed });
        logger.log(`[gateway] ${reqId} POST ${path} model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
        return sendJson(res, 200, message);
      }

      return sendProtocolError(res, 404, family, {
        message: `not found: ${req.method} ${path}`, type: 'invalid_request_error',
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      logger.error(`[gateway] ${reqId} ${req.method} ${path} error: ${err?.message || err}`);
      if (!res.headersSent) return sendProtocolError(res, status, family, { message: err?.message || String(err), type: status >= 500 ? 'gateway_error' : 'invalid_request_error', code: status >= 500 ? 'cloud_error' : undefined });
      if (!res.writableEnded) res.end();
    }
  });

  server.requestTimeout = Math.max(60000, Number(getLiveConfig().timeoutSec || cfg.timeoutSec) * 1000 + 30000);
  server.headersTimeout = 30000;
  server.keepAliveTimeout = 65000;
  return { server, apiKey: legacyApiKey };
}

export async function startGateway({ cfg = gatewayConfig(), logger = console, adminStore = null, chat = cloudChat, catalogClient = createModelCatalogClient(), accountStats = null } = {}) {
  const { server, apiKey } = createGatewayServer({ cfg, logger, adminStore, chat, catalogClient, accountStats });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => resolve());
  });
  logger.log(`[gateway] listening on http://${cfg.host}:${cfg.port}/v1 (defaultModel=${cfg.defaultModel || '(catalog first)'}, catalog=dynamic, profile=${cfg.profile}, auth=${apiKey ? 'bearer' : 'off'}, admin=${adminStore ? '/admin' : 'off'}, protocols=${SUPPORTED_PROTOCOLS.join(',')})`);
  return server;
}