// 豆包官方模型目录：默认读本地快照；显式 refresh 时才用账号当前身份请求 launch → brief_list。
// 不维护静态模型清单；模型 key、显示名、模式、深度思考值和上下文参数全部以官方返回为准。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCookieInput } from './cookies.mjs';
import { buildAccountMetadataHeaders, buildAccountMetadataQuery, resolveAccountRequestContext } from './account-request.mjs';
import { configFile } from './paths.mjs';

export const MODEL_CATALOG_BASE_URL = 'https://www.doubao.com';
export const DEFAULT_CATALOG_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_CATALOG_DISK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const BUNDLED_CODEX_MODELS_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../config/codex-models.json');

const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const clean = (v) => str(v).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 120);

function cookieHeaderFor({ account, cookies } = {}, env = process.env) {
  if (account?.cookieHeader) return String(account.cookieHeader);
  if (cookies) {
    if (typeof cookies === 'object' && !Array.isArray(cookies) && typeof cookies.header === 'string') return cookies.header;
    return normalizeCookieInput(cookies).header;
  }
  if (env.DCD_COOKIE) return normalizeCookieInput(env.DCD_COOKIE).header;
  const file = env.DCD_COOKIE_FILE || configFile('cookies.json', env);
  if (!fs.existsSync(file)) throw new Error(`cookie file not found: ${file}`);
  return normalizeCookieInput(fs.readFileSync(file, 'utf8')).header;
}

/** 仓库内置的模型清单只作为离线快照兜底；不自动发任何上游请求。 */
export function catalogFromCodexModels(raw) {
  const items = arr(raw?.models);
  const models = [];
  for (const m of items) {
    const id = clean(m?.slug ?? m?.id);
    if (!id) continue;
    const context = Number.parseInt(m?.context_window ?? m?.max_context_window, 10);
    const name = clean(String(m?.display_name || id).replace(/\s*\(Doubao Cloud\)\s*$/, '')) || id;
    models.push({
      id,
      name,
      modeId: '3',
      agentMode: 1,
      modeName: '工作',
      deepThink: 10001,
      extra: {
        memory_profile: context >= 300000 ? '300k_230' : `${Math.round(context / 1000)}k`,
        total_window_size: String(Number.isFinite(context) && context > 0 ? context : 256000),
      },
    });
  }
  return { botId: 'local-codex-models', models, fetchedAt: 0, source: 'bundled-fallback' };
}

export function loadBundledModelCatalog(file = BUNDLED_CODEX_MODELS_FILE) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const catalog = catalogFromCodexModels(parsed);
    return catalog.models.length ? catalog : null;
  } catch { return null; }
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
    const contextLength = parseContextLengthConfig(entry?.context_length_config ?? mode?.context_length_config);
    const model = {
      id,
      name: clean(entry.name) || id,
      modeId,
      agentMode,
      modeName: clean(mode.name),
      deepThink: modeId === '2' && depth === 4 ? 3 : depth,
      extra: plain(extra) ? { ...extra } : {},
      ...(contextLength ? { contextLength } : {}),
    };
    const rank = (m) => (String(m.modeId) === '3' && Number(m.agentMode) === 1 ? 3 : String(m.modeId) === '3' ? 2 : Number(m.agentMode) === 1 ? 1 : 0);
    const prev = index.get(id);
    if (!prev || rank(model) >= rank(prev)) {
      if (!model.contextLength && prev?.contextLength) model.contextLength = prev.contextLength;
      index.set(id, model);
    } else if (model.contextLength && !prev.contextLength) {
      prev.contextLength = model.contextLength;
    }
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

const CONTEXT_WINDOW_UNITS = { k: 1000, m: 1000000 };

function contextWindowTokens(value, fallbackText) {
  const direct = Number.parseInt(value, 10);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const text = String(fallbackText ?? '').trim();
  const match = text.match(/^(\d+(?:\.\d+)?)\s*([kKmM])$/);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isFinite(number) || number <= 0) return null;
  return Math.round(number * CONTEXT_WINDOW_UNITS[match[2].toLowerCase()]);
}

/** 解析官方模型条目下发的 context_length_config（上下文档位）。 */
export function parseContextLengthConfig(raw) {
  let cfg = raw;
  if (typeof cfg === 'string') {
    try { cfg = JSON.parse(cfg); } catch { return null; }
  }
  if (!plain(cfg)) return null;
  const rawOptions = arr(cfg.option_list ?? cfg.options ?? cfg.optionList);
  const seen = new Set();
  const options = [];
  for (const opt of rawOptions) {
    if (!opt || typeof opt !== 'object') continue;
    const key = clean(opt.key ?? opt.value ?? opt.id).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const name = clean(opt.name ?? opt.label ?? opt.display_name) || key;
    const contextWindow = contextWindowTokens(opt.total_window_size ?? opt.window_size ?? opt.tokens, name)
      ?? contextWindowTokens(null, key);
    options.push({ key, name, ...(contextWindow ? { contextWindow } : {}) });
  }
  if (!options.length) return null;
  const rawDefault = clean(cfg.default_key ?? cfg.defaultKey ?? cfg.default).trim();
  const defaultKey = options.some((o) => o.key === rawDefault) ? rawDefault : options[0].key;
  return { defaultKey, options };
}

export function contextLengthOptions(model) {
  return arr(model?.contextLength?.options).map((o) => ({ ...o }));
}

export function modelContextWindow(model, contextKey = '') {
  const cfg = model?.contextLength;
  if (cfg?.options?.length) {
    const key = String(contextKey || '').trim();
    const hit = (key && cfg.options.find((o) => o.key === key))
      || cfg.options.find((o) => o.key === cfg.defaultKey)
      || cfg.options[0];
    if (hit?.contextWindow) return hit.contextWindow;
  }
  const n = Number.parseInt(model?.extra?.total_window_size, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function modelContextLengthKey(model, requestedKey = '') {
  const cfg = model?.contextLength;
  const key = String(requestedKey || '').trim();
  if (!key) return undefined;
  if (!cfg?.options?.length) return null;
  const hit = cfg.options.find((o) => o.key === key) || cfg.options.find((o) => o.key.toLowerCase() === key.toLowerCase());
  return hit ? hit.key : null;
}

/**
 * 拉取一次官方目录（launch → brief_list）。仅在显式刷新时调用。
 * 参数必须绑定账号当前 identity，禁止退回旧 Windows 默认身份。
 */
export async function fetchModelCatalog({
  account,
  cookies,
  identity,
  env = process.env,
  fetchImpl = globalThis.fetch,
  baseUrl = MODEL_CATALOG_BASE_URL,
  timeoutMs = 15000,
  queryOptions = {},
} = {}) {
  const cookieHeader = cookieHeaderFor({ account, cookies }, env);
  const { query } = buildAccountMetadataQuery({
    account, cookieHeader: account?.cookieHeader || cookies, identity, env, extra: queryOptions,
  });
  const base = String(baseUrl || MODEL_CATALOG_BASE_URL).replace(/\/$/, '');
  const { headers: baseHeaders } = buildAccountMetadataHeaders({
    account, cookieHeader: account?.cookieHeader || cookies, identity, env,
    accept: 'application/json, text/plain, */*',
    referer: base + '/chat/',
    origin: base,
  });
  const headers = { ...baseHeaders, cookie: cookieHeader, 'content-type': 'application/json' };
  async function postJson(route, payload, label) {
    let resp;
    try {
      resp = await fetchImpl(`${base}${route}?${query}`, {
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
  return { botId, models, fetchedAt: Date.now(), source: 'upstream' };
}

/** TTL 缓存 + 并发去重；cookie/账号变更自动失效。
 * offlineOnly=true 时普通请求只读本地快照（disk/bundled），绝不自动打上游；
 * 只有显式 forceRefresh=true 才请求上游并写回磁盘快照。
 */
export function createModelCatalogClient({
  account = null,
  cookies = null,
  identity = null,
  fetchImpl = globalThis.fetch,
  env = process.env,
  baseUrl = MODEL_CATALOG_BASE_URL,
  timeoutMs = 15000,
  ttlMs = DEFAULT_CATALOG_TTL_MS,
  diskCacheFile = null,
  offlineOnly = false,
  offlineFallback = false,
  bundledCatalogFile = BUNDLED_CODEX_MODELS_FILE,
  now = Date.now,
} = {}) {
  let cached = null;
  let inflight = null;
  let inflightKey = '';
  function cacheKey(override = {}) {
    const a = override.account || account;
    if (a?.id) return `account:${a.id}`;
    const cookiesArg = override.cookies ?? cookies;
    if (cookiesArg) {
      const header = cookieHeaderFor({ cookies: cookiesArg }, env);
      return 'cookie:' + crypto.createHash('sha256').update(JSON.stringify([header, baseUrl])).digest('hex').slice(0, 20);
    }
    return 'default';
  }
  function readDisk(key) {
    if (!diskCacheFile) return null;
    try {
      if (!fs.existsSync(diskCacheFile)) return null;
      const all = JSON.parse(fs.readFileSync(diskCacheFile, 'utf8'));
      const hit = all?.entries?.[key];
      return hit?.data ? { ...hit.data, cachedAt: hit.at } : null;
    } catch { return null; }
  }
  function writeDisk(key, data) {
    if (!diskCacheFile) return;
    try {
      let all = { version: 1, entries: {} };
      if (fs.existsSync(diskCacheFile)) {
        try { all = JSON.parse(fs.readFileSync(diskCacheFile, 'utf8')) || all; } catch { /* overwrite corrupt cache */ }
      }
      all.version = 1;
      all.entries = all.entries && typeof all.entries === 'object' ? all.entries : {};
      all.entries[key] = { at: now(), data };
      fs.mkdirSync(path.dirname(diskCacheFile), { recursive: true, mode: 0o700 });
      const tmp = `${diskCacheFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
      fs.renameSync(tmp, diskCacheFile);
    } catch { /* cache write failure is non-fatal */ }
  }
  function bundled() {
    if (!offlineFallback) return null;
    return loadBundledModelCatalog(bundledCatalogFile);
  }
  async function getCatalog({ account: overrideAccount, cookies: overrideCookies, identity: overrideIdentity, forceRefresh = false } = {}) {
    const reqAccount = overrideAccount ?? account;
    const reqCookies = overrideCookies ?? cookies;
    const reqIdentity = overrideIdentity ?? identity;
    const key = cacheKey({ account: reqAccount, cookies: reqCookies });
    if (!forceRefresh && cached && cached.key === key && now() - cached.at < ttlMs) return cached.data;
    if (!forceRefresh && offlineOnly) {
      const disk = readDisk(key);
      if (disk) {
        const data = { ...disk, source: disk.source || 'disk-cache' };
        cached = { key, at: now(), data };
        return data;
      }
      const fallback = bundled();
      if (fallback) {
        cached = { key, at: now(), data: fallback };
        writeDisk(key, fallback);
        return fallback;
      }
    }
    if (inflight && inflightKey === key) return inflight;
    inflightKey = key;
    inflight = (async () => {
      try {
        const data = await fetchModelCatalog({
          account: reqAccount, cookies: reqCookies, identity: reqIdentity,
          env, fetchImpl, baseUrl, timeoutMs,
        });
        cached = { key, at: now(), data };
        writeDisk(key, data);
        return data;
      } catch (err) {
        if (cached && cached.key === key) return { ...cached.data, stale: true, error: String(err?.message || err) };
        const disk = readDisk(key);
        if (disk) return { ...disk, stale: true, error: String(err?.message || err) };
        const fallback = bundled();
        if (fallback) return { ...fallback, stale: true, error: String(err?.message || err) };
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
