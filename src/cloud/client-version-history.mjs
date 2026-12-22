// 跨端版本态势历史 / 时间线（P2）：
//   - 在配置目录（DCD_CONFIG_DIR 或 ~/.config/doubao-cloud-dispatch）持久化各端版本事件，
//     文件 client-version-history.json，原子写入、权限 0600、损坏容忍（读坏回退为空历史）。
//   - 只存公开版本元数据：surface / 事件类型 / appVersion / runtimeVersion / signerVersion /
//     verification / 备注；绝不写 Cookie、device_id、iid、fp、tea_uuid、web_id、token/ticket
//     或本机绝对路径。
//   - 可计算每端当前版本、待验证版本（candidate）、活跃账号数、首次发现→已验证适配耗时、
//     最近更新事件列表。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  CLIENT_VERSION_SURFACES,
  normalizeVersionSurface,
} from './client-versions.mjs';
import { surfaceLabel } from './identity.mjs';

export const VERSION_HISTORY_SCHEMA = 'dcd.client-version-history/v1';
export const VERSION_HISTORY_FILE = 'client-version-history.json';
export const HISTORY_EVENT_TYPES = Object.freeze([
  'first_seen',
  'candidate_unverified',
  'resource_inspected',
  'live_verified',
  'drift_changed',
  'baseline_registered',
]);

const MAX_EVENTS_PER_SURFACE = 200;
const MAX_NOTE_LEN = 160;

// 事件里禁止落盘的敏感键（大小写不敏感匹配）。
const FORBIDDEN_KEYS = new Set([
  'cookie', 'cookieheader', 'set-cookie', 'authorization',
  'device_id', 'deviceid', 'iid', 'fp', 'tea_uuid', 'teauuid', 'web_id', 'webid',
  'uid', 'uid_tt', 'token', 'ticket', 'sessionid', 'sessionid_ss', 'sid_guard',
  'x-tt-token', 'x-tt-e-k', 'offlinefile', 'offline_file',
]);

function cleanText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function looksLikeAbsolutePath(value) {
  const s = String(value || '');
  return /^\//.test(s) || /^[A-Za-z]:[\\/]/.test(s);
}

export function resolveHistoryConfigDir(env = process.env, configDir = '') {
  if (configDir) return path.resolve(configDir);
  if (env.DCD_CONFIG_DIR) return path.resolve(env.DCD_CONFIG_DIR);
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return path.join(home, '.config', 'doubao-cloud-dispatch');
}

export function historyFilePath(env = process.env, configDir = '') {
  return path.join(resolveHistoryConfigDir(env, configDir), VERSION_HISTORY_FILE);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* ignore */ }
}

function atomicWriteJson(file, value) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const tmp = `${file}.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* ignore */ }
  fs.renameSync(tmp, file);
  return file;
}

/** 清理事件对象：剔除敏感键/绝对路径，截断文本，只保留公开字段。 */
export function sanitizeVersionEvent(input = {}) {
  const out = {};
  for (const [key, value] of Object.entries(input || {})) {
    const k = cleanText(key).toLowerCase();
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (value === null || value === undefined) continue;
    if (typeof value === 'object') continue;
    const text = cleanText(value, MAX_NOTE_LEN);
    if (!text) continue;
    if (looksLikeAbsolutePath(text)) continue;
    out[cleanText(key, 40)] = text;
  }
  return out;
}

function emptyHistory() {
  return { version: 1, events: [] };
}

/** 读取历史；文件缺失或 JSON 损坏时回退为空历史，不抛错。 */
export function loadVersionHistory({ env = process.env, configDir = '' } = {}) {
  const file = historyFilePath(env, configDir);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return emptyHistory();
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.events)) return emptyHistory();
  const events = raw.events.filter((e) => e && typeof e === 'object' && normalizeVersionSurface(e.surface))
    .map((e) => ({ ...sanitizeVersionEvent(e), surface: normalizeVersionSurface(e.surface) }));
  return { version: 1, events };
}

function persistHistory({ env = process.env, configDir = '', events }) {
  const file = historyFilePath(env, configDir);
  atomicWriteJson(file, { version: 1, events });
}

function capEvents(events) {
  const bySurface = new Map();
  for (const e of events) {
    const list = bySurface.get(e.surface) || [];
    list.push(e);
    bySurface.set(e.surface, list);
  }
  const out = [];
  for (const list of bySurface.values()) {
    out.push(...(list.length > MAX_EVENTS_PER_SURFACE
      ? list.slice(list.length - MAX_EVENTS_PER_SURFACE)
      : list));
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/**
 * 记录一条版本事件。
 * @param {object} opts
 * @param {string} opts.surface mac-client|windows-client|android|ios
 * @param {string} opts.type HISTORY_EVENT_TYPES 之一
 */
export function recordVersionEvent({
  surface,
  type,
  appVersion = '',
  runtimeVersion = '',
  signerVersion = '',
  verification = '',
  note = '',
  env = process.env,
  configDir = '',
  nowMs = Date.now(),
} = {}) {
  const normalized = normalizeVersionSurface(surface);
  if (!normalized) throw new Error(`recordVersionEvent: invalid surface ${String(surface)}`);
  if (!HISTORY_EVENT_TYPES.includes(type)) {
    throw new Error(`recordVersionEvent: invalid type ${String(type)} (allowed: ${HISTORY_EVENT_TYPES.join(', ')})`);
  }
  const history = loadVersionHistory({ env, configDir });
  const event = sanitizeVersionEvent({
    id: crypto.randomUUID(),
    at: new Date(nowMs).toISOString(),
    surface: normalized,
    type,
    appVersion: cleanText(appVersion),
    runtimeVersion: cleanText(runtimeVersion),
    signerVersion: cleanText(signerVersion),
    verification: cleanText(verification),
    note: cleanText(note, MAX_NOTE_LEN),
  });
  history.events.push(event);
  history.events = capEvents(history.events);
  persistHistory({ env, configDir, events: history.events });
  return event;
}

/** 账号身份归一到四端之一；网页端（web-*）不归入四端计数。 */
export function normalizeAccountSurface(account) {
  const identity = account?.identity && typeof account.identity === 'object' ? account.identity : {};
  const raw = String(identity.surface || account?.surface || identity.profile || account?.profile || '').trim().toLowerCase();
  if (raw === 'ipados' || raw === 'ipad') return 'ios';
  if (raw.startsWith('web-')) return '';
  if (raw === 'mac' || raw === 'macos') return 'mac-client';
  if (raw === 'desktop' || raw === 'win' || raw === 'windows') return 'windows-client';
  return normalizeVersionSurface(raw);
}

/** 按端统计账号数（只输出计数，不带任何账号身份字段）。 */
export function countAccountsBySurface(accounts = []) {
  const counts = Object.fromEntries(CLIENT_VERSION_SURFACES.map((s) => [s, 0]));
  for (const account of Array.isArray(accounts) ? accounts : []) {
    if (account && account.enabled === false) continue;
    const surface = normalizeAccountSurface(account);
    if (surface && counts[surface] !== undefined) counts[surface] += 1;
  }
  return counts;
}

function eventsFor(events, surface) {
  return events.filter((e) => e.surface === surface)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function adaptationDurationMs(events, version) {
  if (!version) return null;
  const versionEvents = events.filter((e) => e.appVersion === version);
  const first = versionEvents.find((e) => e.type === 'first_seen' || e.type === 'baseline_registered');
  const verified = [...versionEvents].reverse().find((e) => e.type === 'live_verified');
  if (!first || !verified) return null;
  const ms = Date.parse(verified.at) - Date.parse(first.at);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function candidateVersion(events, currentVersion) {
  // 最近一个进入待验证/漂移状态、且之后没有被 live_verified 收口的版本。
  const pending = [...events].reverse().find((e) =>
    ['candidate_unverified', 'drift_changed', 'resource_inspected'].includes(e.type) && e.appVersion);
  if (!pending) return '';
  const laterVerified = events.some((e) =>
    e.appVersion === pending.appVersion && e.type === 'live_verified' && String(e.at) > String(pending.at));
  if (laterVerified) return '';
  return pending.appVersion === currentVersion ? '' : pending.appVersion;
}

/**
 * 汇总四端时间线：当前版本、待验证版本、活跃账号数、适配耗时、最近事件。
 * @param {object} opts
 * @param {Array} [opts.accounts] 账号列表（store.listAccounts() 或原始 accounts.json）
 * @param {Array} [opts.snapshots] getClientVersionOverview().surfaces，用于补当前版本/验证等级
 */
export function getVersionTimeline({
  env = process.env,
  configDir = '',
  accounts = [],
  snapshots = [],
  nowMs = Date.now(),
} = {}) {
  const history = loadVersionHistory({ env, configDir });
  const counts = countAccountsBySurface(accounts);
  const snapshotBySurface = new Map((snapshots || []).map((s) => [s.surface, s]));
  const surfaces = {};
  const totals = { accounts: 0, withHistory: 0, verified: 0, candidate: 0 };

  for (const surface of CLIENT_VERSION_SURFACES) {
    const events = eventsFor(history.events, surface);
    const snapshot = snapshotBySurface.get(surface) || null;
    const currentVersion = snapshot?.appVersion || events[events.length - 1]?.appVersion || '';
    const recentEvents = events.slice(-5).reverse();
    const candidate = candidateVersion(events, currentVersion);
    const adaptationMs = adaptationDurationMs(events, currentVersion);
    const lastEvent = events[events.length - 1] || null;
    surfaces[surface] = {
      surface,
      label: surfaceLabel(surface) || surface,
      currentVersion,
      candidateVersion: candidate,
      activeAccounts: counts[surface],
      adaptationDurationMs: adaptationMs,
      adaptationDuration: adaptationMs == null ? '' : formatDuration(adaptationMs),
      verification: snapshot?.verification || lastEvent?.verification || '',
      compatibility: snapshot?.compatibility || '',
      lastEvent: lastEvent ? { type: lastEvent.type, at: lastEvent.at, appVersion: lastEvent.appVersion || '' } : null,
      recentEvents: recentEvents.map((e) => ({
        type: e.type, at: e.at, appVersion: e.appVersion || '',
        runtimeVersion: e.runtimeVersion || '', signerVersion: e.signerVersion || '',
        verification: e.verification || '', note: e.note || '',
      })),
      eventCount: events.length,
    };
    totals.accounts += counts[surface];
    if (events.length) totals.withHistory += 1;
    if (snapshot?.compatibility === 'verified') totals.verified += 1;
    if (snapshot?.compatibility === 'candidate_unverified') totals.candidate += 1;
  }

  return {
    schema: VERSION_HISTORY_SCHEMA,
    generatedAt: new Date(nowMs).toISOString(),
    summary: totals,
    surfaces,
  };
}

/** 查询历史事件（可选按端过滤、限量）。 */
export function queryVersionHistory({ env = process.env, configDir = '', surface = '', limit = 50 } = {}) {
  const history = loadVersionHistory({ env, configDir });
  const normalized = normalizeVersionSurface(surface);
  let events = history.events;
  if (normalized) events = events.filter((e) => e.surface === normalized);
  return events.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, Math.max(1, limit));
}

/**
 * 从一次四端概览快照派生并落盘版本事件（幂等：同端同版本同类型不重复追加）。
 * 由 CLI / 漂移检测在采集后调用；后台概览只读取，不在 GET 轮询里写盘。
 */
export function recordOverviewEvents(overview, { env = process.env, configDir = '', nowMs = Date.now() } = {}) {
  const snapshots = overview?.surfaces || [];
  const history = loadVersionHistory({ env, configDir });
  const recorded = [];
  for (const snapshot of snapshots) {
    const surface = normalizeVersionSurface(snapshot.surface);
    if (!surface || !snapshot.appVersion) continue;
    const existing = history.events.filter((e) => e.surface === surface && e.appVersion === snapshot.appVersion);
    const has = (type) => existing.some((e) => e.type === type);
    const push = (type, note = '') => {
      if (has(type)) return;
      const event = sanitizeVersionEvent({
        id: crypto.randomUUID(),
        at: new Date(nowMs).toISOString(),
        surface,
        type,
        appVersion: cleanText(snapshot.appVersion),
        runtimeVersion: cleanText(snapshot.runtimeVersion),
        signerVersion: cleanText(snapshot.signerVersion),
        verification: cleanText(snapshot.verification),
        note: cleanText(note, MAX_NOTE_LEN),
      });
      history.events.push(event);
      recorded.push(event);
    };
    const isBaseline = snapshot.compatibility === 'baseline';
    if (!existing.length) push(isBaseline ? 'baseline_registered' : 'first_seen', snapshot.source || '');
    const isVerified = snapshot.compatibility === 'verified' || snapshot.verification === 'live-verified' || snapshot.verification === 'verified-live';
    if (isVerified && !isBaseline) {
      push('live_verified');
    } else if (snapshot.compatibility === 'candidate_unverified') {
      push(snapshot.verification === 'resource-inspected' ? 'resource_inspected' : 'candidate_unverified',
        (snapshot.drift?.fields || []).map((f) => f.field).join(','));
    }
  }
  if (recorded.length) {
    history.events = capEvents(history.events);
    persistHistory({ env, configDir, events: history.events });
  }
  return recorded;
}

function formatDuration(ms) {
  if (ms == null) return '';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${sec % 60}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}
