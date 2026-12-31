// 通用客户端画像包（Client Profile Pack）：
//   - 同一 surface 允许多个客户端版本共存（如 mac-client@2.42.12 与 mac-client@2.43.0）；
//   - 每个 pack 声明版本字段、协议入口、能力（例如某版是否支持 context_length 选择及档位）、依赖约束、生命周期状态与公开指纹；
//   - 配置目录 client-packs/ 下的 JSON 文件热加载，无需重启主进程；active.json 原子切换/回滚当前使用的 pack；
//   - 任何 pack 仅包含公开版本元数据，绝不接受 Cookie / device_id / iid / fp / token 等账号凭据。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CLIENT_VERSION_SURFACES,
  CLIENT_VERSION_LABELS,
  CLIENT_VERSION_PLATFORMS,
  CLIENT_VERSION_BASELINES,
  normalizeVersionSurface,
  cleanClientVersion,
  cleanClientText,
  resolveClientConfigDir,
  clientVersionDefaultsFor,
} from './client-version-baselines.mjs';

export const CLIENT_PROFILE_PACK_SCHEMA = 'dcd.client-profile-pack/v1';
export const CLIENT_PROFILE_CATALOG_SCHEMA = 'dcd.client-profile-catalog/v1';
export const CLIENT_PROFILE_ACTIVE_SCHEMA = 'dcd.client-profile-active/v1';
export const CLIENT_PROFILE_PACK_STATES = Object.freeze(['supported', 'deprecated', 'blocked']);
export const CLIENT_PROFILE_ACTIVE_DIR = 'client-packs';

const PACK_ID_RE = /^[a-z0-9-]+@\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;
const FORBIDDEN_FIELD_RE = /(cookie|token|device.?id|iid|fp|verify|secret|password|web.?id|tea.?uuid|ticket)/i;

function hashHex(value) {
  return crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function isValidSurface(surface) {
  return CLIENT_VERSION_SURFACES.includes(surface);
}

function isDesktopSurface(surface) {
  return surface === 'mac-client' || surface === 'windows-client';
}

/** 递归清洗公开 JSON 值（能力表 / 依赖约束），阻止原型污染并限制深度。 */
function sanitizeJsonValue(value, depth = 0) {
  if (depth > 4) return undefined;
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return cleanClientText(value, 240);
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((item) => sanitizeJsonValue(item, depth + 1)).filter((item) => item !== undefined);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [rawKey, rawVal] of Object.entries(value).slice(0, 60)) {
      const key = cleanClientText(rawKey, 80);
      if (!key || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      if (FORBIDDEN_FIELD_RE.test(key)) continue;
      const val = sanitizeJsonValue(rawVal, depth + 1);
      if (val !== undefined) out[key] = val;
    }
    return out;
  }
  return undefined;
}

function cleanProtocol(raw, surface, baseline) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    profile: cleanClientText(src.profile ?? baseline.protocolProfile, 40),
    endpoint: cleanClientText(src.endpoint ?? baseline.endpoint, 160),
    transport: cleanClientText(src.transport ?? baseline.transport, 60),
    signing: cleanClientText(src.signing ?? baseline.signing, 120),
  };
}

function computeFingerprint(pack) {
  const components = {
    surface: pack.surface,
    appVersion: pack.appVersion,
    build: pack.build || '',
    versionCode: pack.versionCode || '',
    runtimeVersion: pack.runtimeVersion || '',
    chromiumVersion: pack.chromiumVersion || '',
    channel: pack.channel || '',
    userAgentHash: pack.userAgent ? hashHex(pack.userAgent) : '',
    signerProfile: pack.signerProfile || '',
    signerVersion: pack.signerVersion || '',
    protocol: pack.protocol || {},
    capabilities: pack.capabilities || {},
    requires: pack.requires || {},
  };
  const digest = hashHex(stableJson(components));
  return {
    id: `cp_${digest.slice(0, 16)}`,
    algorithm: 'sha256',
    components,
  };
}

function makePack(raw, { surfaceHint = '', source = 'file', sourceRef = '' } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('pack must be a JSON object');
  if (raw.schema && raw.schema !== CLIENT_PROFILE_PACK_SCHEMA) {
    throw new Error(`unsupported pack schema: ${raw.schema}`);
  }
  const surface = normalizeVersionSurface(raw.surface || surfaceHint);
  if (!surface) throw new Error('pack surface is missing or unsupported');
  if (surfaceHint && normalizeVersionSurface(surfaceHint) && normalizeVersionSurface(surfaceHint) !== surface) {
    throw new Error(`pack surface ${surface} does not match directory surface ${surfaceHint}`);
  }
  const appVersion = cleanClientVersion(raw.appVersion ?? raw.version);
  if (!appVersion) throw new Error('pack appVersion is invalid');
  const state = cleanClientText(raw.state, 20).toLowerCase();
  if (!CLIENT_PROFILE_PACK_STATES.includes(state)) {
    throw new Error(`pack state must be one of: ${CLIENT_PROFILE_PACK_STATES.join(', ')}`);
  }
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_FIELD_RE.test(key)) throw new Error(`pack contains forbidden credential-like field: ${key}`);
  }
  const baseline = CLIENT_VERSION_BASELINES[surface];
  const fromBuiltin = source === 'builtin';
  const defaults = clientVersionDefaultsFor(surface);
  const capabilities = raw.capabilities && typeof raw.capabilities === 'object' && !Array.isArray(raw.capabilities)
    ? sanitizeJsonValue(raw.capabilities, 0) || {}
    : {};
  const requires = raw.requires && typeof raw.requires === 'object' && !Array.isArray(raw.requires)
    ? sanitizeJsonValue(raw.requires, 0) || {}
    : {};
  const pack = {
    schema: CLIENT_PROFILE_PACK_SCHEMA,
    id: `${surface}@${appVersion}`,
    surface,
    label: cleanClientText(raw.label || `${CLIENT_VERSION_LABELS[surface] || surface} ${appVersion}`, 100),
    appVersion,
    build: cleanClientText(raw.build ?? (fromBuiltin ? baseline.build : ''), 40),
    versionCode: cleanClientText(raw.versionCode ?? (fromBuiltin ? baseline.versionCode : ''), 40),
    packageName: cleanClientText(raw.packageName ?? (fromBuiltin ? baseline.packageName : ''), 120),
    runtimeVersion: cleanClientText(raw.runtimeVersion ?? (fromBuiltin ? baseline.runtimeVersion : ''), 40),
    chromiumVersion: cleanClientText(raw.chromiumVersion ?? (fromBuiltin ? baseline.chromiumVersion : ''), 40),
    channel: cleanClientText(raw.channel ?? (fromBuiltin ? baseline.channel : ''), 160),
    userAgent: cleanClientText(raw.userAgent ?? (defaults?.userAgent || ''), 400),
    signerProfile: cleanClientText(raw.signerProfile ?? baseline.signerProfile, 100),
    signerVersion: cleanClientText(raw.signerVersion ?? (fromBuiltin ? baseline.signerVersion : ''), 40),
    protocol: cleanProtocol(raw.protocol, surface, baseline),
    capabilities,
    requires,
    state,
    stateReason: cleanClientText(raw.stateReason, 300),
    verification: cleanClientText(raw.verification ?? (source === 'builtin' ? baseline.verification : 'candidate_unverified'), 40),
    verifiedAt: cleanClientText(raw.verifiedAt ?? (fromBuiltin ? baseline.verifiedAt : ''), 40),
    lastVerifiedVersion: cleanClientText(raw.lastVerifiedVersion ?? (fromBuiltin ? baseline.lastVerifiedVersion : ''), 40),
    lastVerifiedAt: cleanClientText(raw.lastVerifiedAt ?? (fromBuiltin ? baseline.lastVerifiedAt : ''), 40),
    source,
    ...(sourceRef ? { sourceRef: cleanClientText(sourceRef, 200) } : {}),
  };
  if (!isDesktopSurface(surface)) pack.userAgent = cleanClientText(raw.userAgent, 400);
  pack.fingerprint = computeFingerprint(pack);
  return pack;
}

function packError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isForbiddenFieldName(key) {
  return FORBIDDEN_FIELD_RE.test(String(key || ''));
}

/** 递归检查 pack 输入中的凭据类字段；CRUD 写入时明确拒绝，避免静默丢字段。 */
function assertNoForbiddenFields(value, depth = 0) {
  if (value == null || depth > 6) return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbiddenFields(item, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  for (const [key, val] of Object.entries(value)) {
    if (isForbiddenFieldName(key)) throw packError('CLIENT_PACK_FORBIDDEN_FIELD', `pack contains forbidden credential-like field: ${key}`);
    assertNoForbiddenFields(val, depth + 1);
  }
}

const PACK_FILE_FIELDS = [
  'label', 'build', 'versionCode', 'packageName', 'runtimeVersion', 'chromiumVersion',
  'channel', 'userAgent', 'signerProfile', 'signerVersion', 'protocol', 'capabilities',
  'requires', 'state', 'stateReason', 'verification', 'verifiedAt', 'lastVerifiedVersion', 'lastVerifiedAt',
];

function packToFilePayload(pack) {
  const payload = {
    schema: CLIENT_PROFILE_PACK_SCHEMA,
    surface: pack.surface,
    appVersion: pack.appVersion,
  };
  for (const key of PACK_FILE_FIELDS) {
    if (pack[key] !== undefined) payload[key] = pack[key];
  }
  return payload;
}

function applyPackInput(basePayload, raw) {
  const out = { ...basePayload };
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  assertNoForbiddenFields(input);
  for (const key of PACK_FILE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    if (key === 'protocol' && input.protocol && typeof input.protocol === 'object' && !Array.isArray(input.protocol)) {
      out.protocol = { ...(out.protocol || {}), ...input.protocol };
    } else {
      out[key] = input[key];
    }
  }
  return out;
}

function externalPackRelativePath(surface, appVersion) {
  return `${surface}/${appVersion}.json`;
}

function writeExternalPackFile(env, payload) {
  const rel = externalPackRelativePath(payload.surface, payload.appVersion);
  const baseDir = path.resolve(clientProfilePackDir(env));
  const dir = path.join(baseDir, payload.surface);
  const file = path.join(dir, `${payload.appVersion}.json`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${payload.appVersion}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { rel, file };
}

function removeExternalPackByRef(env, sourceRef) {
  const rel = cleanClientText(sourceRef, 200);
  if (!rel || !rel.endsWith('.json') || rel === 'active.json') return false;
  const baseDir = path.resolve(clientProfilePackDir(env));
  const target = path.resolve(baseDir, rel);
  if (!target.startsWith(baseDir + path.sep)) return false;
  try {
    fs.unlinkSync(target);
  } catch {
    return false;
  }
  return true;
}

function findPackByRequest(registry, { surface = '', packId = '' } = {}) {
  const requested = cleanClientText(packId, 120);
  const normalized = normalizeVersionSurface(surface || (requested.includes('@') ? requested.split('@')[0] : ''));
  if (!normalized) throw packError('CLIENT_PACK_INVALID_SURFACE', 'unsupported or missing surface');
  const target = registry.map.get(requested)
    || [...registry.map.values()].find((p) => p.surface === normalized && p.appVersion === requested);
  return { normalized, requested, target: target || null };
}

function builtinPackFor(surface) {
  const baseline = CLIENT_VERSION_BASELINES[surface];
  if (!baseline) return null;
  const capabilities = { chat_completion: true, streaming: true };
  if (isDesktopSurface(surface)) capabilities.samantha_chat = true;
  else capabilities.mobile_offline = true;
  return makePack({
    schema: CLIENT_PROFILE_PACK_SCHEMA,
    surface,
    appVersion: baseline.appVersion,
    build: baseline.build,
    versionCode: baseline.versionCode,
    packageName: baseline.packageName,
    runtimeVersion: baseline.runtimeVersion,
    chromiumVersion: baseline.chromiumVersion,
    channel: baseline.channel,
    signerProfile: baseline.signerProfile,
    signerVersion: baseline.signerVersion,
    protocol: {
      profile: baseline.protocolProfile,
      endpoint: baseline.endpoint,
      transport: baseline.transport,
      signing: baseline.signing,
    },
    capabilities,
    state: 'supported',
    verification: baseline.verification,
    verifiedAt: baseline.verifiedAt,
    lastVerifiedVersion: baseline.lastVerifiedVersion,
    lastVerifiedAt: baseline.lastVerifiedAt,
  }, { source: 'builtin' });
}

function readJsonObject(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

export function clientProfilePackDir(env = process.env) {
  return path.join(resolveClientConfigDir(env), CLIENT_PROFILE_ACTIVE_DIR);
}

function activeFilePath(env = process.env) {
  return path.join(clientProfilePackDir(env), 'active.json');
}

function normalizeActiveState(raw) {
  const active = {};
  const history = {};
  const canary = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { active, history, canary, updatedAt: '' };
  for (const [rawSurface, rawPackId] of Object.entries(raw.active && typeof raw.active === 'object' ? raw.active : {})) {
    const surface = normalizeVersionSurface(rawSurface);
    const packId = cleanClientText(rawPackId, 120);
    if (surface && PACK_ID_RE.test(packId) && packId.startsWith(`${surface}@`)) active[surface] = packId;
  }
  for (const [rawSurface, rawList] of Object.entries(raw.history && typeof raw.history === 'object' ? raw.history : {})) {
    const surface = normalizeVersionSurface(rawSurface);
    if (!surface || !Array.isArray(rawList)) continue;
    history[surface] = rawList
      .map((id) => cleanClientText(id, 120))
      .filter((id) => PACK_ID_RE.test(id) && id.startsWith(`${surface}@`))
      .slice(-20);
  }
  for (const [rawSurface, rawCfg] of Object.entries(raw.canary && typeof raw.canary === 'object' ? raw.canary : {})) {
    const surface = normalizeVersionSurface(rawSurface);
    if (!surface || !rawCfg || typeof rawCfg !== 'object') continue;
    const packId = cleanClientText(rawCfg.packId, 120);
    const percent = Math.max(0, Math.min(100, Math.round(Number(rawCfg.percent) || 0)));
    if (PACK_ID_RE.test(packId) && packId.startsWith(`${surface}@`) && percent > 0) {
      canary[surface] = { packId, percent };
    }
  }
  return { active, history, canary, updatedAt: cleanClientText(raw.updatedAt, 40) };
}

function readActiveState(env = process.env) {
  const file = activeFilePath(env);
  if (!fs.existsSync(file)) return normalizeActiveState(null);
  return normalizeActiveState(readJsonObject(file));
}

function writeActiveState(state, env = process.env) {
  const dir = clientProfilePackDir(env);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'active.json');
  const payload = {
    schema: CLIENT_PROFILE_ACTIVE_SCHEMA,
    updatedAt: state.updatedAt || new Date().toISOString(),
    active: state.active || {},
    history: state.history || {},
    ...(state.canary && Object.keys(state.canary).length ? { canary: state.canary } : {}),
  };
  const tmp = path.join(dir, `.active.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function loadRegistry(env = process.env) {
  const map = new Map();
  const warnings = [];
  for (const surface of CLIENT_VERSION_SURFACES) {
    const pack = builtinPackFor(surface);
    if (pack) map.set(pack.id, pack);
  }
  const baseDir = clientProfilePackDir(env);
  const loadFile = (file, rel, surfaceHint) => {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      warnings.push({ code: 'invalid-json', ref: rel, message: 'pack file is not valid JSON' });
      return;
    }
    try {
      const pack = makePack(raw, { source: 'file', sourceRef: rel, surfaceHint });
      map.set(pack.id, pack);
    } catch (err) {
      warnings.push({ code: 'invalid-pack', ref: rel, message: String(err?.message || err).slice(0, 200) });
    }
  };
  if (fs.existsSync(baseDir)) {
    let entries = [];
    try { entries = fs.readdirSync(baseDir, { withFileTypes: true }); } catch { entries = []; }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isFile() || !ent.name.endsWith('.json') || ent.name === 'active.json') continue;
      loadFile(path.join(baseDir, ent.name), ent.name, '');
    }
    for (const surface of CLIENT_VERSION_SURFACES) {
      const sub = path.join(baseDir, surface);
      if (!fs.existsSync(sub)) continue;
      let files = [];
      try { files = fs.readdirSync(sub, { withFileTypes: true }); } catch { files = []; }
      for (const ent of files.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
        loadFile(path.join(sub, ent.name), `${surface}/${ent.name}`, surface);
      }
    }
  }
  return { map, warnings };
}

function compareVersionDesc(a, b) {
  const pa = String(a.appVersion || '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b.appVersion || '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return String(a.id).localeCompare(String(b.id));
}

function packsForSurface(registry, surface) {
  return [...registry.map.values()].filter((p) => p.surface === surface).sort(compareVersionDesc);
}

function capabilityList(cap) {
  if (cap == null) return [];
  if (Array.isArray(cap)) return cap.map((x) => String(x));
  if (typeof cap === 'object') {
    if (Array.isArray(cap.options)) {
      return cap.options.map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') return String(item.key ?? item.id ?? item.value ?? item.name ?? '');
        return '';
      }).filter(Boolean);
    }
    for (const key of ['values', 'allowed', 'choices', 'keys']) {
      if (Array.isArray(cap[key])) return cap[key].map((x) => String(x)).filter(Boolean);
    }
  }
  return [];
}

/** 判断一个 pack 是否声明支持某项能力；提供 capabilityValue 时还必须命中选项列表。 */
export function packSupportsCapability(pack, capability, capabilityValue = '') {
  const name = cleanClientText(capability, 80);
  if (!name) return true;
  const caps = pack?.capabilities && typeof pack.capabilities === 'object' ? pack.capabilities : {};
  const cap = caps[name];
  if (cap === undefined || cap === null || cap === false) return false;
  if (cap === true) return !cleanClientText(capabilityValue, 80);
  let supported = true;
  if (typeof cap === 'object' && !Array.isArray(cap)) {
    if (cap.supported === false || cap.enabled === false) supported = false;
  }
  if (!supported) return false;
  const wanted = cleanClientText(capabilityValue, 120).toLowerCase();
  if (!wanted) return true;
  const options = capabilityList(cap).map((x) => x.toLowerCase());
  if (options.length) return options.includes(wanted);
  if (typeof cap === 'string') return cap.toLowerCase() === wanted;
  return false;
}

function capabilityMatches(pack, capability, capabilityValue) {
  return packSupportsCapability(pack, capability, capabilityValue);
}

function canaryConfiguredFor(activeState, surface) {
  const c = activeState?.canary?.[surface];
  if (!c || !c.packId || !(Number(c.percent) > 0)) return null;
  return { packId: c.packId, percent: Math.max(0, Math.min(100, Math.round(Number(c.percent) || 0))) };
}

function resolveFromRegistry(registry, activeState, {
  surface,
  packId = '',
  appVersion = '',
  capability = '',
  capabilityValue = '',
  allowDeprecated = true,
  key = '',
} = {}) {
  const normalized = normalizeVersionSurface(surface);
  if (!normalized) {
    return { ok: false, code: 'CLIENT_PACK_INVALID_SURFACE', surface: String(surface || ''), reason: 'unsupported surface' };
  }
  const packs = packsForSurface(registry, normalized);
  const rawPackId = cleanClientText(packId, 120);
  const requestedId = (rawPackId
    ? (rawPackId.includes('@') ? rawPackId : (cleanClientVersion(rawPackId) ? `${normalized}@${cleanClientVersion(rawPackId)}` : rawPackId))
    : '') || (cleanClientVersion(appVersion) ? `${normalized}@${cleanClientVersion(appVersion)}` : '');
  const wantsCapability = cleanClientText(capability, 80);

  if (requestedId) {
    const pack = registry.map.get(requestedId);
    if (!pack || pack.surface !== normalized) {
      return { ok: false, code: 'CLIENT_PACK_NOT_FOUND', surface: normalized, requestedPackId: requestedId, reason: 'pack not found' };
    }
    if (pack.state === 'blocked') {
      return { ok: false, code: 'CLIENT_PACK_BLOCKED', surface: normalized, requestedPackId: requestedId, reason: pack.stateReason || 'pack is blocked', pack };
    }
    if (pack.state === 'deprecated' && allowDeprecated === false) {
      return { ok: false, code: 'CLIENT_PACK_DEPRECATED', surface: normalized, requestedPackId: requestedId, reason: pack.stateReason || 'pack is deprecated', pack };
    }
    if (!capabilityMatches(pack, wantsCapability, capabilityValue)) {
      return {
        ok: false, code: 'CLIENT_PACK_CAPABILITY_UNSUPPORTED', surface: normalized, requestedPackId: requestedId,
        reason: `pack does not support capability ${wantsCapability}${capabilityValue ? `=${capabilityValue}` : ''}`, pack,
      };
    }
    return {
      ok: true, pack, fingerprint: pack.fingerprint,
      selection: { mode: 'explicit', requestedPackId: requestedId, activePackId: activeState.active[normalized] || '', fallbackReason: '' },
    };
  }

  const eligible = packs.filter((p) => p.state === 'supported' && capabilityMatches(p, wantsCapability, capabilityValue));
  const baselinePack = registry.map.get(`${normalized}@${CLIENT_VERSION_BASELINES[normalized]?.appVersion || ''}`) || null;
  const activeId = activeState.active[normalized] || '';

  // 灰度：按调用方提供的稳定 key（账号 ID / 设备 ID / 会话键）确定性分桶；同一 key 命中结果稳定。
  // 未传 key 时不参与灰度（避免无上下文时随机漂移）。灰度 pack 失效（blocked/deprecated/能力不满足）时静默忽略并走正常选择。
  const canary = canaryConfiguredFor(activeState, normalized);
  let canaryIgnoredReason = '';
  if (canary) {
    const canaryPack = registry.map.get(canary.packId);
    let canaryOk = false;
    if (!canaryPack || canaryPack.surface !== normalized) canaryIgnoredReason = 'canary_pack_missing';
    else if (canaryPack.state === 'blocked') canaryIgnoredReason = 'canary_pack_blocked';
    else if (canaryPack.state === 'deprecated') canaryIgnoredReason = 'canary_pack_deprecated';
    else if (!capabilityMatches(canaryPack, wantsCapability, capabilityValue)) canaryIgnoredReason = 'canary_pack_capability_unsupported';
    else canaryOk = true;
    if (canaryOk && cleanClientText(key, 200)) {
      const bucket = Number.parseInt(hashHex(`${normalized}:${cleanClientText(key, 200)}`).slice(0, 8), 16) % 100;
      if (bucket < canary.percent) {
        return {
          ok: true, pack: canaryPack, fingerprint: canaryPack.fingerprint,
          selection: {
            mode: 'canary', requestedPackId: '', activePackId: activeId,
            canaryPackId: canaryPack.id, canaryPercent: canary.percent, fallbackReason: '',
          },
        };
      }
    }
  }
  const withCanaryNote = (selection) => ({
    ...selection,
    ...(canary ? (canaryIgnoredReason ? { canaryIgnoredReason } : { canaryPackId: canary.packId, canaryPercent: canary.percent }) : {}),
  });
  if (activeId) {
    const activePack = registry.map.get(activeId);
    if (activePack && activePack.surface === normalized && activePack.state === 'supported' && capabilityMatches(activePack, wantsCapability, capabilityValue)) {
      return {
        ok: true, pack: activePack, fingerprint: activePack.fingerprint,
        selection: withCanaryNote({ mode: 'active', requestedPackId: '', activePackId: activeId, fallbackReason: '' }),
      };
    }
    let fallbackReason = 'active_pack_missing';
    if (activePack && activePack.surface === normalized) {
      if (activePack.state === 'blocked') fallbackReason = 'active_pack_blocked';
      else if (activePack.state === 'deprecated') fallbackReason = 'active_pack_deprecated';
      else if (wantsCapability && !capabilityMatches(activePack, wantsCapability, capabilityValue)) fallbackReason = 'active_pack_capability_unsupported';
      else fallbackReason = 'active_pack_unavailable';
    }
    const fallback = (baselinePack && eligible.includes(baselinePack)) ? baselinePack : eligible[0];
    if (fallback) {
      return {
        ok: true, pack: fallback, fingerprint: fallback.fingerprint,
        selection: withCanaryNote({ mode: 'fallback', requestedPackId: activeId, activePackId: activeId, fallbackReason }),
      };
    }
    return {
      ok: false, code: 'CLIENT_PACK_NO_CAPABLE_VERSION', surface: normalized, requestedPackId: activeId,
      reason: `no supported pack satisfies ${wantsCapability || 'selection'} (${fallbackReason})`,
    };
  }

  const chosen = (baselinePack && eligible.includes(baselinePack)) ? baselinePack : eligible[0];
  if (!chosen) {
    return {
      ok: false, code: 'CLIENT_PACK_NO_CAPABLE_VERSION', surface: normalized, requestedPackId: '',
      reason: `no supported pack satisfies ${wantsCapability || 'selection'}`,
    };
  }
  return {
    ok: true, pack: chosen, fingerprint: chosen.fingerprint,
    selection: withCanaryNote({ mode: 'default', requestedPackId: '', activePackId: '', fallbackReason: '' }),
  };
}

/** 列出某端全部 pack（按版本倒序；仅返回公开元数据）。 */
export function listClientProfilePacks({ env = process.env, surface = '' } = {}) {
  const registry = loadRegistry(env);
  const normalized = surface ? normalizeVersionSurface(surface) : '';
  if (surface && !normalized) return [];
  return [...registry.map.values()]
    .filter((p) => !normalized || p.surface === normalized)
    .sort((a, b) => {
      const si = CLIENT_VERSION_SURFACES.indexOf(a.surface) - CLIENT_VERSION_SURFACES.indexOf(b.surface);
      return si || compareVersionDesc(a, b);
    });
}

/** 解析本次请求/页面使用的 pack：显式指定 → active.json → 内置基线 → 最高可用版本。 */
export function resolveClientProfilePack(options = {}) {
  const env = options.env || process.env;
  const registry = loadRegistry(env);
  const activeState = readActiveState(env);
  return resolveFromRegistry(registry, activeState, options);
}

/** active.json 是否给该端配置了当前指针（决定派发时是否覆盖账号身份中的版本字段）。 */
export function hasActiveClientProfilePack(surface, { env = process.env } = {}) {
  const normalized = normalizeVersionSurface(surface);
  if (!normalized) return false;
  const state = readActiveState(env);
  return Boolean(state.active[normalized]);
}

/** 画像包目录总览：每端 active pack / 指纹 / 全部可用 pack 与状态。 */
export function getClientProfileCatalog({ env = process.env, nowMs = Date.now(), surface = '', surfaces: surfacesOption = null } = {}) {
  const registry = loadRegistry(env);
  const activeState = readActiveState(env);
  let surfaces = [...CLIENT_VERSION_SURFACES];
  if (Array.isArray(surfacesOption) && surfacesOption.length) {
    surfaces = [...new Set(surfacesOption.map(normalizeVersionSurface).filter(isValidSurface))];
  } else if (surface) {
    const wanted = normalizeVersionSurface(surface);
    surfaces = wanted ? [wanted] : [];
  }
  const surfaceViews = [];
  const flatPacks = [];
  for (const name of surfaces) {
    const packs = packsForSurface(registry, name);
    const resolved = resolveFromRegistry(registry, activeState, { surface: name });
    const activePack = resolved.ok ? resolved.pack : null;
    const historyIds = Array.isArray(activeState.history[name]) ? activeState.history[name] : [];
    const rollbackHistory = historyIds.slice().reverse().map((id) => {
      const hp = registry.map.get(id);
      return {
        id,
        appVersion: hp?.appVersion || (id.includes('@') ? id.split('@').slice(1).join('@') : ''),
        state: hp?.state || 'missing',
        source: hp?.source || 'missing',
        fingerprintId: hp?.fingerprint?.id || '',
      };
    });
    const view = {
      surface: name,
      label: CLIENT_VERSION_LABELS[name] || name,
      platform: CLIENT_VERSION_PLATFORMS[name] || '',
      activePackId: activePack?.id || '',
      activeFingerprint: activePack?.fingerprint || null,
      activeSource: resolved.ok ? resolved.selection.mode : 'none',
      activeRequestedPackId: activeState.active[name] || '',
      rollbackHistory,
      activeStateUpdatedAt: activeState.updatedAt || '',
      ...(resolved.ok && resolved.selection.fallbackReason ? { activeFallbackReason: resolved.selection.fallbackReason } : {}),
      ...(canaryConfiguredFor(activeState, name) ? {
        canary: (() => {
          const c = canaryConfiguredFor(activeState, name);
          const cp = registry.map.get(c.packId);
          return {
            packId: c.packId,
            percent: c.percent,
            eligible: Boolean(cp && cp.surface === name && cp.state === 'supported'),
            packState: cp ? cp.state : 'missing',
          };
        })(),
      } : {}),
      packs: packs.map((p) => ({
        id: p.id,
        appVersion: p.appVersion,
        label: p.label || '',
        build: p.build || '',
        versionCode: p.versionCode || '',
        packageName: p.packageName || '',
        runtimeVersion: p.runtimeVersion || '',
        chromiumVersion: p.chromiumVersion || '',
        channel: p.channel || '',
        state: p.state,
        stateReason: p.stateReason || '',
        source: p.source,
        capabilities: p.capabilities,
        requires: p.requires,
        protocol: p.protocol || {},
        signerProfile: p.signerProfile || '',
        signerVersion: p.signerVersion || '',
        fingerprintId: p.fingerprint.id,
        fingerprint: p.fingerprint,
        verification: p.verification,
        verifiedAt: p.verifiedAt || '',
        lastVerifiedVersion: p.lastVerifiedVersion || '',
        lastVerifiedAt: p.lastVerifiedAt || '',
        userAgent: p.userAgent || '',
        sourceRef: p.sourceRef || '',
      })),
    };
    surfaceViews.push(view);
    for (const p of packs) flatPacks.push({ ...p, isActive: p.id === activePack?.id });
  }
  const summary = {
    total: flatPacks.length,
    supported: flatPacks.filter((p) => p.state === 'supported').length,
    deprecated: flatPacks.filter((p) => p.state === 'deprecated').length,
    blocked: flatPacks.filter((p) => p.state === 'blocked').length,
    surfaces: surfaceViews.length,
    warnings: registry.warnings.length,
  };
  return {
    schema: CLIENT_PROFILE_CATALOG_SCHEMA,
    generatedAt: new Date(nowMs).toISOString(),
    storage: `config-dir/${CLIENT_PROFILE_ACTIVE_DIR}`,
    summary,
    surfaces: surfaceViews,
    packs: flatPacks,
    warnings: registry.warnings,
  };
}

/** 把 pack 的版本字段应用到桌面账号身份副本（设备 DID/IID/fp/cookie 等凭据保持不变）。 */
export function applyClientProfilePackToIdentity(identity, pack) {
  if (!identity || typeof identity !== 'object' || !pack) return identity;
  const out = { ...identity, clientPack: pack.id };
  if (isDesktopSurface(pack.surface)) {
    out.pcVersion = pack.appVersion;
    out.runtimeVersion = pack.runtimeVersion || '';
    out.samanthaRuntimeVersion = pack.runtimeVersion || '';
    out.chromiumVersion = pack.chromiumVersion || '';
    out.channel = pack.channel || '';
    out.userAgent = pack.userAgent || '';
  }
  return out;
}

/** 切换某端的 active pack（写 active.json 原子指针，热生效且保留回滚栈）。 */
export function activateClientProfilePack({ surface = '', packId = '', env = process.env, nowMs = Date.now(), allowDeprecated = false } = {}) {
  const registry = loadRegistry(env);
  const activeState = readActiveState(env);
  const requested = cleanClientText(packId, 120);
  const parsedSurface = normalizeVersionSurface(surface || (requested.includes('@') ? requested.split('@')[0] : ''));
  if (!parsedSurface) throw Object.assign(new Error('unsupported or missing surface'), { code: 'CLIENT_PACK_INVALID_SURFACE' });
  const target = registry.map.get(requested) || [...registry.map.values()].find((p) => p.surface === parsedSurface && p.appVersion === requested);
  if (!target) throw Object.assign(new Error(`client pack not found: ${requested || parsedSurface}`), { code: 'CLIENT_PACK_NOT_FOUND' });
  if (target.surface !== parsedSurface) throw Object.assign(new Error(`pack ${target.id} does not belong to surface ${parsedSurface}`), { code: 'CLIENT_PACK_SURFACE_MISMATCH' });
  if (target.state === 'blocked') throw Object.assign(new Error(`client pack is blocked: ${target.id}`), { code: 'CLIENT_PACK_BLOCKED' });
  if (target.state === 'deprecated' && !allowDeprecated) throw Object.assign(new Error(`client pack is deprecated: ${target.id}`), { code: 'CLIENT_PACK_DEPRECATED' });

  const current = activeState.active[parsedSurface] || '';
  const baselineId = `${parsedSurface}@${CLIENT_VERSION_BASELINES[parsedSurface]?.appVersion || ''}`;
  const previousEffective = current || (registry.map.has(baselineId) ? baselineId : '');
  const history = Array.isArray(activeState.history[parsedSurface]) ? [...activeState.history[parsedSurface]] : [];
  if (previousEffective && previousEffective !== target.id) {
    const nextHistory = history.filter((id) => id !== previousEffective);
    nextHistory.push(previousEffective);
    activeState.history[parsedSurface] = nextHistory.slice(-20);
  }
  activeState.active[parsedSurface] = target.id;
  activeState.updatedAt = new Date(nowMs).toISOString();
  writeActiveState(activeState, env);
  return {
    ok: true,
    surface: parsedSurface,
    activePackId: target.id,
    previousPackId: current || baselineId,
    pack: target,
    fingerprint: target.fingerprint,
  };
}

/** 设置/清除某端灰度 pack：按 key 哈希分桶进入灰度，其余流量继续走 active/default。percent<=0 表示清除。 */
export function setClientProfileCanary({ surface = '', packId = '', percent = 0, env = process.env, nowMs = Date.now() } = {}) {
  const registry = loadRegistry(env);
  const activeState = readActiveState(env);
  const requested = cleanClientText(packId, 120);
  const normalized = normalizeVersionSurface(surface || (requested.includes('@') ? requested.split('@')[0] : ''));
  if (!normalized) throw Object.assign(new Error('unsupported or missing surface'), { code: 'CLIENT_PACK_INVALID_SURFACE' });
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  if (!activeState.canary || typeof activeState.canary !== 'object') activeState.canary = {};
  if (pct <= 0) {
    delete activeState.canary[normalized];
    activeState.updatedAt = new Date(nowMs).toISOString();
    writeActiveState(activeState, env);
    return { ok: true, surface: normalized, cleared: true, canary: null };
  }
  const target = registry.map.get(requested) || [...registry.map.values()].find((p) => p.surface === normalized && p.appVersion === requested);
  if (!target) throw Object.assign(new Error(`client pack not found: ${requested || normalized}`), { code: 'CLIENT_PACK_NOT_FOUND' });
  if (target.surface !== normalized) throw Object.assign(new Error(`pack ${target.id} does not belong to surface ${normalized}`), { code: 'CLIENT_PACK_SURFACE_MISMATCH' });
  if (target.state !== 'supported') throw Object.assign(new Error(`client pack is not supported: ${target.id} (${target.state})`), { code: target.state === 'blocked' ? 'CLIENT_PACK_BLOCKED' : 'CLIENT_PACK_DEPRECATED' });
  activeState.canary[normalized] = { packId: target.id, percent: pct };
  activeState.updatedAt = new Date(nowMs).toISOString();
  writeActiveState(activeState, env);
  return {
    ok: true, surface: normalized, cleared: false,
    canary: { packId: target.id, percent: pct },
    pack: target, fingerprint: target.fingerprint,
  };
}

/** 回滚某端 active pack 到上一个可用版本（跳过已 blocked/deprecated 或不存在的记录）。 */
export function rollbackClientProfilePack({ surface = '', env = process.env, nowMs = Date.now() } = {}) {
  const normalized = normalizeVersionSurface(surface);
  if (!normalized) throw Object.assign(new Error('unsupported or missing surface'), { code: 'CLIENT_PACK_INVALID_SURFACE' });
  const registry = loadRegistry(env);
  const activeState = readActiveState(env);
  const history = Array.isArray(activeState.history[normalized]) ? [...activeState.history[normalized]] : [];
  let target = null;
  while (history.length) {
    const candidateId = history.pop();
    const candidate = registry.map.get(candidateId);
    if (candidate && candidate.surface === normalized && candidate.state === 'supported') {
      target = candidate;
      break;
    }
  }
  if (!target) throw Object.assign(new Error(`no rollback target for ${normalized}`), { code: 'CLIENT_PACK_NO_ROLLBACK_TARGET' });
  const previous = activeState.active[normalized] || '';
  activeState.active[normalized] = target.id;
  activeState.history[normalized] = history;
  activeState.updatedAt = new Date(nowMs).toISOString();
  writeActiveState(activeState, env);
  return {
    ok: true,
    surface: normalized,
    activePackId: target.id,
    previousPackId: previous,
    pack: target,
    fingerprint: target.fingerprint,
  };
}

/**
 * 新建外部 pack（写入 <configDir>/client-packs/<surface>/<appVersion>.json）。
 * 未提供的字段默认继承该端当前 active/基线 pack 的公开画像，只覆盖本次声明的版本/能力差异。
 */
export function createClientProfilePack({ env = process.env, nowMs = Date.now(), ...raw } = {}) {
  const registry = loadRegistry(env);
  const input = raw && typeof raw === 'object' ? raw : {};
  const surface = normalizeVersionSurface(input.surface || '');
  if (!surface) throw packError('CLIENT_PACK_INVALID_SURFACE', 'unsupported or missing surface');
  const appVersion = cleanClientVersion(input.appVersion ?? input.version);
  if (!appVersion) throw packError('CLIENT_PACK_INVALID_VERSION', 'pack appVersion is invalid');
  const id = `${surface}@${appVersion}`;
  const existing = registry.map.get(id);
  if (existing) {
    if (existing.source === 'builtin') throw packError('CLIENT_PACK_ALREADY_EXISTS', `built-in pack already exists: ${id}`);
    throw packError('CLIENT_PACK_ALREADY_EXISTS', `client pack already exists: ${id}`);
  }
  const activeState = readActiveState(env);
  const baselineId = `${surface}@${CLIENT_VERSION_BASELINES[surface]?.appVersion || ''}`;
  const requestedBase = cleanClientText(input.basedOn || input.basePackId || input.copyFrom, 120);
  const basePack = (requestedBase && registry.map.get(requestedBase))
    || (activeState.active[surface] && registry.map.get(activeState.active[surface]))
    || registry.map.get(baselineId)
    || builtinPackFor(surface);
  if (!basePack) throw packError('CLIENT_PACK_NOT_FOUND', `no base pack for surface ${surface}`);
  const basePayload = packToFilePayload(basePack);
  basePayload.surface = surface;
  basePayload.appVersion = appVersion;
  if (basePayload.label) basePayload.label = `${CLIENT_VERSION_LABELS[surface] || surface} ${appVersion}`;
  if (input.state === undefined) basePayload.state = 'supported';
  const payload = applyPackInput(basePayload, input);
  payload.surface = surface;
  payload.appVersion = appVersion;
  payload.schema = CLIENT_PROFILE_PACK_SCHEMA;
  const candidate = makePack(payload, { source: 'file', surfaceHint: surface });
  if (candidate.surface !== surface) throw packError('CLIENT_PACK_SURFACE_MISMATCH', `pack surface does not match ${surface}`);
  const written = writeExternalPackFile(env, payload);
  const saved = makePack(payload, { source: 'file', sourceRef: written.rel, surfaceHint: surface });
  return { ok: true, created: true, pack: saved, fingerprint: saved.fingerprint, sourceRef: written.rel, updatedAt: new Date(nowMs).toISOString() };
}

/** 更新已有外部 pack（内置 pack 不可改；surface/appVersion 不可变）。 */
export function updateClientProfilePack({ env = process.env, nowMs = Date.now(), packId = '', surface = '', ...raw } = {}) {
  const registry = loadRegistry(env);
  const { normalized, target: existing } = findPackByRequest(registry, { surface, packId: packId || raw.id || '' });
  if (!existing) throw packError('CLIENT_PACK_NOT_FOUND', `client pack not found: ${cleanClientText(packId || raw.id || normalized, 120)}`);
  if (existing.source === 'builtin') throw packError('CLIENT_PACK_BUILTIN_IMMUTABLE', `built-in pack cannot be edited: ${existing.id}`);
  if (existing.source !== 'file') throw packError('CLIENT_PACK_NOT_EDITABLE', `pack is not file-backed: ${existing.id}`);
  const input = raw && typeof raw === 'object' ? raw : {};
  assertNoForbiddenFields(input);
  if (input.surface && normalizeVersionSurface(input.surface) !== existing.surface) {
    throw packError('CLIENT_PACK_IDENTITY_IMMUTABLE', 'pack surface cannot be changed');
  }
  if (input.appVersion && cleanClientVersion(input.appVersion) !== existing.appVersion) {
    throw packError('CLIENT_PACK_IDENTITY_IMMUTABLE', 'pack appVersion cannot be changed');
  }
  if (input.version && cleanClientVersion(input.version) !== existing.appVersion) {
    throw packError('CLIENT_PACK_IDENTITY_IMMUTABLE', 'pack appVersion cannot be changed');
  }
  const payload = applyPackInput(packToFilePayload(existing), input);
  payload.schema = CLIENT_PROFILE_PACK_SCHEMA;
  payload.surface = existing.surface;
  payload.appVersion = existing.appVersion;
  makePack(payload, { source: 'file', surfaceHint: existing.surface });
  const written = writeExternalPackFile(env, payload);
  if (existing.sourceRef && existing.sourceRef !== written.rel) removeExternalPackByRef(env, existing.sourceRef);
  const saved = makePack(payload, { source: 'file', sourceRef: written.rel, surfaceHint: existing.surface });
  return { ok: true, updated: true, pack: saved, fingerprint: saved.fingerprint, sourceRef: written.rel, updatedAt: new Date(nowMs).toISOString() };
}

/** 删除已有外部 pack；若 active/canary 指向它则回退到该端默认/基线。 */
export function deleteClientProfilePack({ env = process.env, packId = '', surface = '', nowMs = Date.now() } = {}) {
  const registry = loadRegistry(env);
  const { target: existing } = findPackByRequest(registry, { surface, packId });
  if (!existing) throw packError('CLIENT_PACK_NOT_FOUND', `client pack not found: ${cleanClientText(packId, 120)}`);
  if (existing.source === 'builtin') throw packError('CLIENT_PACK_BUILTIN_IMMUTABLE', `built-in pack cannot be deleted: ${existing.id}`);
  if (existing.source !== 'file') throw packError('CLIENT_PACK_NOT_DELETABLE', `pack is not file-backed: ${existing.id}`);
  const removed = removeExternalPackByRef(env, existing.sourceRef);
  if (!removed) throw packError('CLIENT_PACK_DELETE_FAILED', `failed to remove pack file for ${existing.id}`);
  const activeState = readActiveState(env);
  let stateChanged = false;
  const wasActive = activeState.active[existing.surface] === existing.id;
  if (wasActive) {
    delete activeState.active[existing.surface];
    // 删除当前生效版本后回落基线，旧回滚栈不再连续，直接清空避免历史列表把落回后的版本再标成“上一版”。
    activeState.history[existing.surface] = [];
    stateChanged = true;
  } else if (Array.isArray(activeState.history[existing.surface])) {
    const filtered = activeState.history[existing.surface].filter((id) => id !== existing.id);
    if (filtered.length !== activeState.history[existing.surface].length) {
      activeState.history[existing.surface] = filtered;
      stateChanged = true;
    }
  }
  if (activeState.canary[existing.surface]?.packId === existing.id) {
    delete activeState.canary[existing.surface];
    stateChanged = true;
  }
  if (stateChanged) {
    activeState.updatedAt = new Date(nowMs).toISOString();
    writeActiveState(activeState, env);
  }
  return {
    ok: true,
    deleted: true,
    surface: existing.surface,
    deletedPackId: existing.id,
    deletedPack: existing,
    activeCleared: wasActive,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

/** 从 active pack 构造 client-versions 使用的基线对象（保持原有基线字段形状）。 */
export function baselineFromClientProfilePack(pack) {
  if (!pack) return null;
  return {
    appVersion: pack.appVersion || '',
    build: pack.build || '',
    versionCode: pack.versionCode || '',
    packageName: pack.packageName || '',
    runtimeVersion: pack.runtimeVersion || '',
    chromiumVersion: pack.chromiumVersion || '',
    channel: pack.channel || '',
    signerProfile: pack.signerProfile || '',
    signerVersion: pack.signerVersion || '',
    protocolProfile: pack.protocol?.profile || '',
    endpoint: pack.protocol?.endpoint || '',
    transport: pack.protocol?.transport || '',
    signing: pack.protocol?.signing || '',
    verification: pack.verification || '',
    verifiedAt: pack.verifiedAt || '',
    lastVerifiedVersion: pack.lastVerifiedVersion || '',
    lastVerifiedAt: pack.lastVerifiedAt || '',
    packId: pack.id,
    fingerprintId: pack.fingerprint?.id || '',
  };
}
