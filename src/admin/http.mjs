// 管理后台 HTTP 路由：页面、登录会话、账号池、API 密钥、配置、冷却台账与快速测试。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchModelCatalog } from '../cloud/model-catalog.mjs';
import { loadRateLimitState, clearProfileCooldowns, clearCooldownEntry } from '../cloud/failover.mjs';
import { redactSensitiveText, safeErrorSnippet } from '../cloud/redact.mjs';
import { createQrLoginManager } from '../cloud/qr-login.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_FILE = path.join(__dirname, 'ui.html');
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
    const blockedUntil = Number(rec?.blockedUntil) || 0;
    const remainingMs = Math.max(0, blockedUntil - now);
    return {
      key,
      active: remainingMs > 0,
      blockedUntil: blockedUntil ? new Date(blockedUntil).toISOString() : null,
      remainingMs,
      code: rec?.code ?? null,
      kind: rec?.kind || '',
      reason: rec?.reason ? redactSensitiveText(String(rec.reason)).slice(0, 200) : '',
      markedAt: rec?.markedAt ? new Date(Number(rec.markedAt)).toISOString() : null,
    };
  }).sort((a, b) => Number(b.active) - Number(a.active) || b.remainingMs - a.remainingMs);
}

function modelList(catalog) {
  const models = Array.isArray(catalog) ? catalog : catalog?.models || [];
  return models.map((m) => ({
    id: m.id,
    name: m.name || m.id,
    modeName: m.modeName || '',
    contextWindow: Number.parseInt(m?.extra?.total_window_size, 10) || null,
  }));
}

export function createAdminHandler({
  store,
  getLiveConfig,
  getBoundConfig,
  getModels,
  getChat,
  getStats,
  getLegacyKeyConfigured = () => false,
  getCatalogForAccount = (cookies) => fetchModelCatalog({ cookies, timeoutMs: 20000 }),
  qrFetch = null,
  qrSigner = null,
  logger = console,
} = {}) {
  if (!store) throw new Error('createAdminHandler: store is required');

  const qrLogin = createQrLoginManager({
    fetchImpl: qrFetch || globalThis.fetch,
    signer: qrSigner,
    logger,
    onConfirmed: ({ label, accountId, enabled, primary, cookieHeader }) => {
      if (accountId) return store.updateAccount(accountId, { cookie: cookieHeader });
      return store.addAccount({ label, cookie: cookieHeader, enabled, primary });
    },
  });

  function authenticated(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    return Boolean(cookies[COOKIE_NAME] && store.verifySessionToken(cookies[COOKIE_NAME]));
  }

  return async function handleAdminRequest({ req, res, url, path: pathname }) {
    if (pathname === '/admin' || pathname === '/admin/') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: { message: 'method not allowed' } });
      let html;
      try { html = fs.readFileSync(UI_FILE, 'utf8'); } catch { html = '<!doctype html><meta charset="utf-8"><title>Setup required</title><p>Admin UI file is missing.</p>'; }
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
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

      if (req.method === 'GET' && sub === '/overview') {
        const accountList = store.listAccounts();
        const keyData = store.listKeys();
        const live = getLiveConfig();
        const bound = getBoundConfig ? getBoundConfig() : live;
        return sendJson(res, 200, {
          ok: true,
          version: packageVersion(),
          uptimeSec: Math.round(process.uptime()),
          gateway: { ...live, apiKeyConfigured: Boolean(getLegacyKeyConfigured()) || keyData.keys.length > 0 },
          bound: { host: bound.host, port: bound.port },
          counts: { accounts: accountList.length, enabledAccounts: accountList.filter((a) => a.enabled).length, keys: keyData.keys.length },
          stats: getStats ? getStats().snapshot() : {},
          configDir: store.configDir,
        }), true;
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
        if (accountId && !store.getAccount(accountId)) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
        const view = await qrLogin.start({
          label: body.label,
          accountId,
          enabled: body.enabled !== false,
          primary: body.primary === true,
        });
        logger?.info?.(`[admin] POST /accounts/qr accountId=${accountId ? 'yes' : 'no'} -> status=${view.status}`);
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

      if (sub === '/accounts' && req.method === 'GET') {
        const stats = getStats ? getStats().snapshot() : {};
        const limits = rateLimitEntries(store);
        const accounts = store.listAccounts().map((a) => ({
          ...a,
          stats: stats[a.id] || null,
          cooldowns: limits.filter((x) => x.key.startsWith(`${a.id}:`) && x.active),
        }));
        return sendJson(res, 200, { accounts, legacyKeyConfigured: getLegacyKeyConfigured() }), true;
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
      const accountMatch = sub.match(/^\/accounts\/([^/]+)(?:\/(primary|test|clear-cooldowns))?$/);
      if (accountMatch) {
        const id = decodeURIComponent(accountMatch[1]);
        const action = accountMatch[2] || '';
        if (action === 'test' && req.method === 'POST') {
          const account = store.getAccount(id);
          if (!account) return sendJson(res, 404, { error: { message: 'account not found' } }), true;
          try {
            const catalog = await getCatalogForAccount(account.cookieHeader);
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

      if (req.method === 'GET' && sub === '/status') {
        return sendJson(res, 200, {
          cooldowns: rateLimitEntries(store),
          stats: getStats ? getStats().snapshot() : {},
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
        const live = getLiveConfig();
        let catalog;
        try { catalog = await getModels(false); } catch (err) { return sendJson(res, 502, { error: { message: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 300) } }), true; }
        const models = Array.isArray(catalog) ? catalog : catalog?.models || [];
        const requested = String(body.model || '').trim();
        const model = requested || String(live.defaultModel || '').trim() || models[0]?.id || '';
        const entry = models.find((m) => m.id === model);
        if (!entry) return sendJson(res, 400, { error: { message: `model not available: ${model || '(none)'}` } }), true;
        const started = Date.now();
        try {
          const resChat = await getChat()({ text: `[USER]\n${message}`, model, modelEntry: entry, cfg: live });
          return sendJson(res, 200, {
            ok: true,
            text: String(resChat?.text || '').slice(0, 8000),
            meta: resChat?.meta || {},
            durationMs: Date.now() - started,
          }), true;
        } catch (err) {
          return sendJson(res, 502, { error: { message: safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 500) } }), true;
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
}
