import http from 'node:http';
import fs from 'node:fs';
import {
  buildGatewayPrompt, parseModelReply, newId, streamCompletedResponse,
  writeSseEvent, buildResponseObject, buildOutputItems,
} from './responses.mjs';
import { chatRequestToCanonical, buildChatCompletion, streamChatCompletion, writeChatStreamError } from './chat.mjs';
import {
  anthropicRequestToCanonical, validateAnthropicRequest, buildAnthropicMessage,
  streamAnthropicMessage, writeAnthropicStreamError,
} from './anthropic.mjs';
import { cloudChat, gatewayConfig, listGatewayModels, loadGatewayCatalog, resolveGatewayModel } from './cloud.mjs';
import { createModelCatalogClient } from '../cloud/model-catalog.mjs';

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
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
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

function authorized(req, apiKey) {
  if (!apiKey) return true;
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : (req.headers['x-api-key'] || '');
  return token === apiKey;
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
  return setInterval(() => { if (!res.writableEnded) res.write(': keepalive\n\n'); }, ms);
}

export function createGatewayServer({ cfg = gatewayConfig(), logger = console, chat = cloudChat, catalogClient = createModelCatalogClient() } = {}) {
  const apiKey = loadApiKey(cfg);
  const defaultModel = String(cfg.defaultModel || '').trim();
  async function catalogModels(forceRefresh = false) {
    const catalog = await loadGatewayCatalog(catalogClient, { forceRefresh });
    return catalog.models;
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
      if (req.method === 'GET' && (path === '/health' || path === '/v1/health')) {
        return sendJson(res, 200, {
          ok: true, service: 'doubao-cloud-gateway', model: defaultModel || null, catalog: 'dynamic',
          protocols: SUPPORTED_PROTOCOLS, profile: cfg.profile, uptimeSec: Math.round(process.uptime()),
        });
      }

      const needsAuth = path.startsWith('/v1/') || ['/models', '/responses', '/chat/completions', '/messages', '/health'].includes(path);
      if (needsAuth && !authorized(req, apiKey)) {
        return sendProtocolError(res, 401, family, { message: 'invalid api key', type: 'authentication_error' });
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
        const raw = await readBody(req);
        const body = parseJsonBody(raw, 'openai', res);
        if (!body) return;
        const route = resolveGatewayModel(cfg, body.model, await catalogModels());
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 400, 'openai', {
            message: modelNotFoundMessage(route), type: 'invalid_request_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('resp');
        const stream = body.stream === true;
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
          writeSseEvent(res, 'response.created', { type: 'response.created', response: { id, model, status: 'in_progress' } });
          const keepalive = writeKeepAlive(res);
          try {
            const result = await chat({ text: prompt, model, modelEntry: route.entry, cfg });
            clearInterval(keepalive);
            if (process.env.DOUBAO_GATEWAY_DEBUG === '1') logger.log('[gateway][debug] raw reply: ' + String(result.text).slice(0, 4000));
            const parsed = parseModelReply(result.text, allowed);
            streamCompletedResponse(res, { id, model, parsed, sendCreated: false });
            logger.log(`[gateway] ${reqId} POST ${path} stream model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
          } catch (err) {
            clearInterval(keepalive);
            const message = err?.message || String(err);
            logger.error(`[gateway] ${reqId} cloud error: ${message}`);
            writeSseEvent(res, 'response.failed', {
              type: 'response.failed',
              response: { id, model, status: 'failed', error: { code: 'cloud_error', message } },
            });
          }
          res.end();
          return;
        }

        const result = await chat({ text: prompt, model, modelEntry: route.entry, cfg });
        const parsed = parseModelReply(result.text, allowed);
        const output = buildOutputItems(parsed);
        const response = buildResponseObject(id, model, output);
        logger.log(`[gateway] ${reqId} POST ${path} model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
        return sendJson(res, 200, response);
      }

      if (req.method === 'POST' && isChat) {
        const raw = await readBody(req);
        const body = parseJsonBody(raw, 'openai', res);
        if (!body) return;
        if (!Array.isArray(body.messages) || body.messages.length === 0) {
          return sendProtocolError(res, 400, 'openai', { message: 'messages: field required and must be a non-empty array', type: 'invalid_request_error' });
        }
        const route = resolveGatewayModel(cfg, body.model, await catalogModels());
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 400, 'openai', {
            message: modelNotFoundMessage(route), type: 'invalid_request_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('chatcmpl');
        const created = Math.floor(Date.now() / 1000);
        const stream = body.stream === true;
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
          const keepalive = writeKeepAlive(res);
          try {
            const result = await chat({ text: prompt, model, modelEntry: route.entry, cfg });
            clearInterval(keepalive);
            if (process.env.DOUBAO_GATEWAY_DEBUG === '1') logger.log('[gateway][debug] raw reply: ' + String(result.text).slice(0, 4000));
            const parsed = parseModelReply(result.text, allowed);
            streamChatCompletion(res, {
              id, model, parsed, created,
              includeUsage: body.stream_options?.include_usage === true,
            });
            logger.log(`[gateway] ${reqId} POST ${path} stream model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
          } catch (err) {
            clearInterval(keepalive);
            const message = err?.message || String(err);
            logger.error(`[gateway] ${reqId} cloud error: ${message}`);
            writeChatStreamError(res, message);
          }
          res.end();
          return;
        }

        const result = await chat({ text: prompt, model, modelEntry: route.entry, cfg });
        const parsed = parseModelReply(result.text, allowed);
        const completion = buildChatCompletion({ id, model, parsed, created });
        logger.log(`[gateway] ${reqId} POST ${path} model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
        return sendJson(res, 200, completion);
      }

      if (req.method === 'POST' && isMessages) {
        const raw = await readBody(req);
        const body = parseJsonBody(raw, 'anthropic', res);
        if (!body) return;
        const validationError = validateAnthropicRequest(body);
        if (validationError) {
          return sendProtocolError(res, 400, 'anthropic', { message: validationError, type: 'invalid_request_error' });
        }
        const route = resolveGatewayModel(cfg, body.model, await catalogModels());
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST ${path} rejected model=${route.requested || '(empty)'}: not configured`);
          return sendProtocolError(res, 404, 'anthropic', {
            message: modelNotFoundMessage(route), type: 'not_found_error', code: 'model_not_found',
          });
        }
        const model = route.model;
        const id = newId('msg');
        const stream = body.stream === true;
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
          const keepalive = writeKeepAlive(res);
          try {
            const result = await chat({ text: prompt, model, modelEntry: route.entry, cfg });
            clearInterval(keepalive);
            if (process.env.DOUBAO_GATEWAY_DEBUG === '1') logger.log('[gateway][debug] raw reply: ' + String(result.text).slice(0, 4000));
            const parsed = parseModelReply(result.text, allowed);
            streamAnthropicMessage(res, { id, model, parsed });
            logger.log(`[gateway] ${reqId} POST ${path} stream model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} tools=${describeCalls(parsed)} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
          } catch (err) {
            clearInterval(keepalive);
            const message = err?.message || String(err);
            logger.error(`[gateway] ${reqId} cloud error: ${message}`);
            writeAnthropicStreamError(res, message);
          }
          res.end();
          return;
        }

        const result = await chat({ text: prompt, model, modelEntry: route.entry, cfg });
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

  server.requestTimeout = Math.max(60000, cfg.timeoutSec * 1000 + 30000);
  server.headersTimeout = 30000;
  server.keepAliveTimeout = 65000;
  return { server, apiKey };
}

export async function startGateway({ cfg = gatewayConfig(), logger = console } = {}) {
  const { server, apiKey } = createGatewayServer({ cfg, logger });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => resolve());
  });
  logger.log(`[gateway] listening on http://${cfg.host}:${cfg.port}/v1 (defaultModel=${cfg.defaultModel || '(catalog first)'}, catalog=dynamic, profile=${cfg.profile}, auth=${apiKey ? 'bearer' : 'off'}, protocols=${SUPPORTED_PROTOCOLS.join(',')})`);
  return server;
}