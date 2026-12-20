// 豆包官方模型目录：从当前登录账号的 /alice/slot/action_bar_v3/brief_list 动态读取。
// 不维护静态模型清单；模型 key、显示名、模式、深度思考值和上下文参数全部以官方返回为准。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeCookieInput } from './cookies.mjs';
import { buildQuery } from './protocol.mjs';
import { DEFAULT_UA } from './signer.mjs';

export const MODEL_CATALOG_BASE_URL = 'https://www.doubao.com';
export const DEFAULT_CATALOG_TTL_MS = 5 * 60 * 1000;

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const clean = (v) => str(v).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120);

function cookieHeaderFor(cookies, env = process.env) {
  if (cookies) {
    if (typeof cookies === 'object' && !Array.isArray(cookies) && typeof cookies.header === 'string') return cookies.header;
    return normalizeCookieInput(cookies).header;
  }
  if (env.DCD_COOKIE) return normalizeCookieInput(env.DCD_COOKIE).header;
  const file = env.DCD_COOKIE_FILE || path.join(os.homedir(), '.config', 'doubao-cloud-dispatch', 'cookies.json');
  if (!fs.existsSync(file)) throw new Error(`cookie file not found: ${file}`);
  return normalizeCookieInput(fs.readFileSync(file, 'utf8')).header;
}

/**
 * 把官方 brief_list 返回解析成稳定模型列表。
 * 同一个 model_item_key 出现在多个模式时，优先保留「工作」模式（mode_id=3, agent_mode=1）的条目。
 */
export function parseModelCatalog(reply) {
  const index = new Map();
  function record(entry, mode = {}) {
    const id = str(entry?.model_item_key ?? entry?.item_id).trim();
    if (!/^[\w.:/%+-]{1,160}$/.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id)) return;
    const modeId = str(mode.mode_id ?? entry.default_mode);
    const agentMode = Number(mode.agent_mode ?? entry.agent_mode) || 0;
    const depthRaw = entry.menu_type ?? entry.item_id ?? id;
    const depth = Number(depthRaw) || 0;
    let extra = entry.model_extra_params;
    if (typeof extra === 'string') {
      try { extra = JSON.parse(extra); } catch { extra = null; }
    }
    const model = {
      id,
      name: clean(entry.name) || id,
      modeId,
      agentMode,
      modeName: clean(mode.name),
      deepThink: modeId === '2' && depth === 4 ? 3 : depth,
      extra: plain(extra) ? { ...extra } : {},
    };
    const rank = (m) => (String(m.modeId) === '3' && Number(m.agentMode) === 1 ? 3 : String(m.modeId) === '3' ? 2 : Number(m.agentMode) === 1 ? 1 : 0);
    const prev = index.get(id);
    if (!prev || rank(model) >= rank(prev)) index.set(id, model);
  }

  for (const item of arr(reply?.data?.entry_list)) {
    const config = item?.active_switch_conf;
    if (!config) continue;
    if (!config.use_menu_conf_v2) {
      for (const entry of arr(config.menu_conf?.item_list)) record(entry);
      continue;
    }
    const v2 = config.menu_conf_v2;
    const modes = arr(v2?.mode_list?.item_list);
    for (const mode of modes) {
      for (const model of arr(mode?.model_list?.item_list)) record(model, mode);
    }
    for (const model of arr(v2?.model_list?.item_list)) {
      const id = str(model?.model_item_key ?? model?.item_id);
      const supported = modes.filter((m) => {
        const listedModel = (r) => str(r?.model_item_key ?? r?.item_id ?? r);
        return (!Array.isArray(model?.conversation_mode_list) || model.conversation_mode_list.map(str).includes(str(m?.mode_id)))
          && (!Array.isArray(m?.support_models) || m.support_models.map(listedModel).includes(id));
      });
      const rank = (m) => {
        if (m.mode_id == null) return 0;
        if (str(m.mode_id) === str(model.default_mode)) return 3;
        if (str(m.mode_id) === str(v2?.default_select_mode_map?.new_chat?.mode_id)) return 2;
        return Number(m.agent_mode) === 2 ? 1 : 0;
      };
      if (supported.length) record(model, supported.reduce((a, b) => (rank(a) >= rank(b) ? a : b)));
      else if (!modes.length) record(model);
    }
  }
  return [...index.values()];
}

/** 网关按工作模式派单，只暴露工作模式模型。 */
export function workModeModels(catalog) {
  const models = Array.isArray(catalog) ? catalog : catalog?.models;
  return arr(models).filter((m) => String(m?.modeId || '') === '3' && Number(m?.agentMode) === 1);
}

export function modelContextWindow(model) {
  const n = Number.parseInt(model?.extra?.total_window_size, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * 拉取一次官方目录（launch → brief_list）。
 * 返回 { botId, models, fetchedAt }。
 */
export async function fetchModelCatalog({
  cookies,
  env = process.env,
  fetchImpl = globalThis.fetch,
  baseUrl = MODEL_CATALOG_BASE_URL,
  timeoutMs = 15000,
  queryOptions = {},
} = {}) {
  const cookieHeader = cookieHeaderFor(cookies, env);
  const q = new URLSearchParams(buildQuery({ clientProfile: 'desktop', ...queryOptions })).toString();
  const base = String(baseUrl || MODEL_CATALOG_BASE_URL).replace(/\/$/, '');
  const headers = {
    'user-agent': DEFAULT_UA,
    cookie: cookieHeader,
    origin: base,
    referer: base + '/chat/',
    'agw-js-conv': 'str',
    accept: 'application/json',
    'content-type': 'application/json',
  };
  async function postJson(route, payload, label) {
    let resp;
    try {
      resp = await fetchImpl(`${base}${route}?${q}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const wrapped = new Error(`${label} request failed: ${err?.message || err}`);
      wrapped.statusCode = 502;
      throw wrapped;
    }
    let text = '';
    try { text = await resp.text(); } catch { /* ignore */ }
    let data;
    try { data = JSON.parse(text); } catch {
      const err = new Error(`${label} HTTP ${resp.status}: non-JSON response`);
      err.statusCode = resp.status >= 400 ? resp.status : 502;
      throw err;
    }
    const code = Number(data?.code || 0);
    if (!resp.ok || code !== 0) {
      const err = new Error(`${label} HTTP ${resp.status}${code ? ` code=${code}` : ''}${data?.msg ? `: ${clean(data.msg)}` : ''}`);
      err.statusCode = resp.status >= 400 ? resp.status : 502;
      err.upstreamCode = code || undefined;
      throw err;
    }
    return data;
  }

  const launch = await postJson('/alice/user/launch', {}, 'model catalog launch');
  const botId = str(launch?.data?.assistant_bot_id ?? launch?.assistant_bot_id).trim();
  if (!botId) {
    const err = new Error('model catalog launch: missing assistant_bot_id');
    err.statusCode = 502;
    throw err;
  }
  const raw = await postJson('/alice/slot/action_bar_v3/brief_list', { language_code: 'zh', bot_id: botId }, 'model catalog');
  const models = parseModelCatalog(raw);
  if (!models.length) {
    const err = new Error('model catalog is empty or upstream shape changed');
    err.statusCode = 502;
    throw err;
  }
  return { botId, models, fetchedAt: Date.now() };
}

/** TTL 缓存 + 并发去重；cookie 变更会自动失效。拉取失败时尽量回退到同 key 的旧缓存。 */
export function createModelCatalogClient({
  fetchImpl = globalThis.fetch,
  env = process.env,
  baseUrl = MODEL_CATALOG_BASE_URL,
  timeoutMs = 15000,
  ttlMs = DEFAULT_CATALOG_TTL_MS,
  now = Date.now,
} = {}) {
  let cached = null;
  let inflight = null;
  let inflightKey = '';
  function cacheKey(cookies) {
    const header = cookieHeaderFor(cookies, env);
    return crypto.createHash('sha256').update(JSON.stringify([header, baseUrl])).digest('hex');
  }
  async function getCatalog({ cookies, forceRefresh = false } = {}) {
    let key;
    try { key = cacheKey(cookies); } catch (err) { throw err; }
    if (!forceRefresh && cached && cached.key === key && now() - cached.at < ttlMs) return cached.data;
    if (inflight && inflightKey === key) return inflight;
    inflightKey = key;
    inflight = (async () => {
      try {
        const data = await fetchModelCatalog({ cookies, env, fetchImpl, baseUrl, timeoutMs });
        cached = { key, at: now(), data };
        return data;
      } catch (err) {
        if (cached && cached.key === key) return { ...cached.data, stale: true, error: String(err?.message || err) };
        throw err;
      } finally {
        inflight = null;
        inflightKey = '';
      }
    })();
    return inflight;
  }
  return { getCatalog, clear() { cached = null; } };
}
