import http from 'node:http';
import fs from 'node:fs';
import {
  buildGatewayPrompt, parseModelReply, newId, streamCompletedResponse,
  writeSseEvent, buildResponseObject, buildOutputItems,
} from './responses.mjs';
import { cloudChat, gatewayConfig, gatewayModelIds, listGatewayModels, resolveGatewayModel } from './cloud.mjs';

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

export function createGatewayServer({ cfg = gatewayConfig(), logger = console } = {}) {
  const apiKey = loadApiKey(cfg);
  const modelIds = gatewayModelIds(cfg);
  const defaultModel = modelIds[0] || '';
  const modelAliases = cfg.modelAliases || {};
  for (const [alias, target] of Object.entries(modelAliases)) {
    if (!modelIds.includes(target)) {
      throw new Error(`gateway model alias '${alias}' points to unconfigured model '${target}'`);
    }
  }

  const server = http.createServer(async (req, res) => {
    const startedAt = Date.now();
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let path = url.pathname.replace(/\/+$/, '') || '/';
    if (path === '/v1') path = '/';
    const reqId = newId('req');

    try {
      if (req.method === 'GET' && (path === '/health' || path === '/v1/health')) {
        return sendJson(res, 200, {
          ok: true, service: 'doubao-cloud-gateway', model: defaultModel, models: modelIds,
          aliases: modelAliases, profile: cfg.profile, uptimeSec: Math.round(process.uptime()),
        });
      }

      if (path.startsWith('/v1/') || path === '/models' || path === '/responses' || path === '/health') {
        if (!authorized(req, apiKey)) {
          return sendJson(res, 401, { error: { message: 'invalid api key', type: 'authentication_error' } });
        }
      }

      if (req.method === 'GET' && (path === '/v1/models' || path === '/models')) {
        return sendJson(res, 200, { object: 'list', data: listGatewayModels(cfg) });
      }

      if (req.method === 'POST' && (path === '/v1/responses' || path === '/responses')) {
        const raw = await readBody(req);
        let body;
        try { body = JSON.parse(raw); } catch { return sendJson(res, 400, { error: { message: 'invalid JSON body', type: 'invalid_request_error' } }); }
        if (!body || typeof body !== 'object') return sendJson(res, 400, { error: { message: 'body must be a JSON object', type: 'invalid_request_error' } });
        const route = resolveGatewayModel(cfg, body.model);
        if (!route.ok) {
          logger.log(`[gateway] ${reqId} POST /v1/responses rejected model=${route.requested || '(empty)'}: not configured`);
          return sendJson(res, 400, {
            error: {
              message: `model '${route.requested}' is not available on this gateway; available models: ${route.available.join(', ') || '(none configured)'}`,
              type: 'invalid_request_error',
              code: 'model_not_found',
            },
          });
        }
        const model = route.model;
        if (route.alias) logger.log(`[gateway] ${reqId} model alias ${route.requested} -> ${model}`);
        const id = newId('resp');
        const stream = body.stream === true;
        if (process.env.DOUBAO_GATEWAY_DUMP_REQUEST) fs.writeFileSync(process.env.DOUBAO_GATEWAY_DUMP_REQUEST, raw);
        const { prompt, toolNames, allowTools } = buildGatewayPrompt(body);
        const allowed = allowTools ? toolNames : new Set();

        if (stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          writeSseEvent(res, 'response.created', { type: 'response.created', response: { id, model, status: 'in_progress' } });
          const keepalive = setInterval(() => { if (!res.writableEnded) res.write(': keepalive\n\n'); }, 15000);
          try {
            const result = await cloudChat({ text: prompt, model, cfg });
            clearInterval(keepalive);
            if (process.env.DOUBAO_GATEWAY_DEBUG === '1') logger.log('[gateway][debug] raw reply: ' + String(result.text).slice(0, 4000));
            const parsed = parseModelReply(result.text, allowed);
            streamCompletedResponse(res, { id, model, parsed, sendCreated: false });
            logger.log(`[gateway] ${reqId} POST /v1/responses stream model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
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

        const result = await cloudChat({ text: prompt, model, cfg });
        const parsed = parseModelReply(result.text, allowed);
        const output = buildOutputItems(parsed);
        const response = buildResponseObject(id, model, output);
        logger.log(`[gateway] ${reqId} POST /v1/responses model=${model} kind=${parsed.type} calls=${parsed.calls?.length || 0} profile=${result.meta.profile || '-'} dur=${Date.now() - startedAt}ms`);
        return sendJson(res, 200, response);
      }

      return sendJson(res, 404, { error: { message: `not found: ${req.method} ${path}`, type: 'invalid_request_error' } });
    } catch (err) {
      const status = err?.statusCode || 500;
      logger.error(`[gateway] ${reqId} ${req.method} ${path} error: ${err?.message || err}`);
      if (!res.headersSent) return sendJson(res, status, { error: { message: err?.message || String(err), type: 'gateway_error' } });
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
  logger.log(`[gateway] listening on http://${cfg.host}:${cfg.port}/v1 (model=${gatewayModelIds(cfg)[0] || '(none)'}, aliases=${Object.keys(cfg.modelAliases || {}).join(',') || '-'}, profile=${cfg.profile}, auth=${apiKey ? 'bearer' : 'off'})`);
  return server;
}