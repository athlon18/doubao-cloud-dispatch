// 客户端版本生命周期账本（P3 升级验证闭环）：
//   - 状态机：candidate_unverified → resource-inspected → live-verified（可回落到 rolled_back）。
//   - 账本持久化到配置目录（XDG_CONFIG_HOME / DCD_CONFIG_DIR / ~/.config/doubao-cloud-dispatch，
//     默认文件名 client-version-lifecycle.json），原子写入、损坏容错。
//   - 只存公开版本元数据（surface / 版本号 / 签名画像 / 状态 / 时间戳 / 事件），
//     绝不保存 Cookie、device_id、iid、fp、本机绝对路径。
//   - 网关准入：未达 live-verified 的版本不允许自动路由；无账本 / 未知历史版本保持现有行为。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LIFECYCLE_SCHEMA = 'dcd.client-version-lifecycle/v1';
export const LIFECYCLE_LEDGER_FILE = 'client-version-lifecycle.json';

export const CANDIDATE_UNVERIFIED = 'candidate_unverified';
export const RESOURCE_INSPECTED = 'resource-inspected';
export const LIVE_VERIFIED = 'live-verified';
export const ROLLED_BACK = 'rolled_back';

export const LIFECYCLE_STATES = Object.freeze([
  CANDIDATE_UNVERIFIED,
  RESOURCE_INSPECTED,
  LIVE_VERIFIED,
  ROLLED_BACK,
]);

// 允许的状态迁移表；未列出的迁移一律拒绝。
const TRANSITIONS = Object.freeze({
  [CANDIDATE_UNVERIFIED]: [RESOURCE_INSPECTED, ROLLED_BACK],
  [RESOURCE_INSPECTED]: [LIVE_VERIFIED, ROLLED_BACK],
  [LIVE_VERIFIED]: [ROLLED_BACK],
  [ROLLED_BACK]: [CANDIDATE_UNVERIFIED],
});

const MAX_EVENTS_PER_RECORD = 50;
const VERSION_RE = /^\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;

function cleanText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanVersion(value) {
  const s = cleanText(value, 40);
  return VERSION_RE.test(s) ? s : '';
}

/** 解析配置目录：XDG_CONFIG_HOME 优先，其次 DCD_CONFIG_DIR，最后 ~/.config/doubao-cloud-dispatch。 */
export function resolveConfigDir(env = process.env) {
  if (env.DCD_CONFIG_DIR) return path.resolve(env.DCD_CONFIG_DIR);
  if (env.XDG_CONFIG_HOME) return path.resolve(env.XDG_CONFIG_HOME, 'doubao-cloud-dispatch');
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return path.join(home, '.config', 'doubao-cloud-dispatch');
}

export function resolveLedgerPath(env = process.env) {
  return path.join(resolveConfigDir(env), LIFECYCLE_LEDGER_FILE);
}

function emptyLedger() {
  return { schema: LIFECYCLE_SCHEMA, updatedAt: '', records: {} };
}

/** 读取账本；文件缺失 / JSON 损坏 / 结构非法时返回空账本（向后兼容，不破坏现有行为）。 */
export function loadLedger(env = process.env) {
  try {
    const raw = fs.readFileSync(resolveLedgerPath(env), 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return emptyLedger();
    const records = data.records && typeof data.records === 'object' && !Array.isArray(data.records)
      ? data.records
      : {};
    return { schema: LIFECYCLE_SCHEMA, updatedAt: cleanText(data.updatedAt, 40), records };
  } catch {
    return emptyLedger();
  }
}

function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows 无 POSIX 权限位 */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* 同上 */ }
}

/** 原子写回账本；只落公开元数据。 */
export function saveLedger(ledger, env = process.env) {
  const next = {
    schema: LIFECYCLE_SCHEMA,
    updatedAt: new Date().toISOString(),
    records: ledger.records && typeof ledger.records === 'object' ? ledger.records : {},
  };
  atomicWrite(resolveLedgerPath(env), JSON.stringify(next, null, 2) + '\n');
  return next;
}

export function recordKey(surface, appVersion) {
  return `${cleanText(surface, 40)}:${cleanVersion(appVersion)}`;
}

function pushEvent(record, type, detail, nowMs) {
  record.events = Array.isArray(record.events) ? record.events : [];
  record.events.push({ at: new Date(nowMs).toISOString(), type: cleanText(type, 40), detail: cleanText(detail, 200) });
  if (record.events.length > MAX_EVENTS_PER_RECORD) {
    record.events = record.events.slice(-MAX_EVENTS_PER_RECORD);
  }
}

/** 取单条生命周期记录；不存在返回 null。 */
export function getRecord({ surface, appVersion, env = process.env } = {}) {
  const ledger = loadLedger(env);
  return ledger.records[recordKey(surface, appVersion)] || null;
}

export function listRecords({ env = process.env } = {}) {
  return Object.values(loadLedger(env).records);
}

/**
 * 采集器探测到新版本（与基线不一致或未知版本）时登记候选。
 * 已存在且处于 rolled_back 的记录会重新激活为 candidate_unverified；其他已有记录不覆盖状态。
 */
export function registerCandidate(snapshot, { env = process.env, nowMs = Date.now(), source = 'collector' } = {}) {
  const surface = cleanText(snapshot?.surface, 40);
  const appVersion = cleanVersion(snapshot?.appVersion);
  if (!surface || !appVersion) return null;
  const ledger = loadLedger(env);
  const key = recordKey(surface, appVersion);
  let record = ledger.records[key];
  if (!record) {
    record = {
      surface,
      appVersion,
      runtimeVersion: cleanVersion(snapshot?.runtimeVersion),
      chromiumVersion: cleanVersion(snapshot?.chromiumVersion),
      signerProfile: cleanText(snapshot?.signerProfile, 80),
      state: CANDIDATE_UNVERIFIED,
      registeredAt: new Date(nowMs).toISOString(),
      lastSeenAt: new Date(nowMs).toISOString(),
      verifiedAt: '',
      promotedAt: '',
      rolledBackAt: '',
      evidence: null,
      events: [],
    };
    ledger.records[key] = record;
    pushEvent(record, 'registered', `source=${source}`, nowMs);
    saveLedger(ledger, env);
  } else {
    record.lastSeenAt = new Date(nowMs).toISOString();
    if (!record.runtimeVersion) record.runtimeVersion = cleanVersion(snapshot?.runtimeVersion);
    if (!record.chromiumVersion) record.chromiumVersion = cleanVersion(snapshot?.chromiumVersion);
    if (record.state === ROLLED_BACK) {
      record.state = CANDIDATE_UNVERIFIED;
      record.rolledBackAt = '';
      pushEvent(record, 're-registered', `source=${source}`, nowMs);
    }
    saveLedger(ledger, env);
  }
  return record;
}

function assertTransition(record, targetState) {
  if (!LIFECYCLE_STATES.includes(targetState)) {
    throw new Error(`invalid lifecycle state: ${targetState}`);
  }
  const allowed = TRANSITIONS[record.state] || [];
  if (!allowed.includes(targetState)) {
    throw new Error(`lifecycle transition rejected: ${record.state} → ${targetState} (allowed: ${allowed.join(', ') || 'none'})`);
  }
}

/** 通用状态迁移；记录必须已存在。 */
export function transition(surface, appVersion, targetState, { env = process.env, nowMs = Date.now(), detail = '', evidence = null } = {}) {
  const ledger = loadLedger(env);
  const key = recordKey(surface, appVersion);
  const record = ledger.records[key];
  if (!record) throw new Error(`lifecycle record not found: ${key}`);
  assertTransition(record, targetState);
  record.state = targetState;
  record.lastSeenAt = new Date(nowMs).toISOString();
  if (targetState === LIVE_VERIFIED) record.verifiedAt = (evidence && evidence.verifiedAt) || new Date(nowMs).toISOString();
  if (targetState === ROLLED_BACK) record.rolledBackAt = new Date(nowMs).toISOString();
  if (targetState === CANDIDATE_UNVERIFIED) record.rolledBackAt = '';
  if (evidence !== undefined && evidence !== null) record.evidence = evidence;
  pushEvent(record, `transition:${targetState}`, detail, nowMs);
  saveLedger(ledger, env);
  return record;
}

/** 资源核对：candidate_unverified → resource-inspected。 */
export function inspectVersion({ surface, appVersion, env = process.env, nowMs = Date.now(), detail = '' } = {}) {
  return transition(surface, appVersion, RESOURCE_INSPECTED, { env, nowMs, detail: detail || 'resource-inspected' });
}

/**
 * 校验真机验收证据。证据 JSON 约定：
 *   { ok: true, surface, appVersion, runtimeVersion?, chromiumVersion?, source, note?, verifiedAt? }
 * 缺证据 / ok 不为 true / 版本或端不一致时拒绝（不允许无证据标 live-verified）。
 */
export function validateEvidence(evidence, { surface, appVersion, runtimeVersion = '' } = {}) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return { ok: false, reason: 'evidence-missing' };
  }
  if (evidence.ok !== true) return { ok: false, reason: 'evidence-ok-false' };
  if (cleanText(evidence.surface, 40) && cleanText(evidence.surface, 40) !== cleanText(surface, 40)) {
    return { ok: false, reason: 'evidence-surface-mismatch' };
  }
  // 兼容真机验收结果 JSON 的字段别名：pcVersion / app_version；runtimeVersion / samanthaRuntimeVersion；chromium / chromiumVersion。
  const evAppVersion = evidence.appVersion ?? evidence.pcVersion ?? evidence.pc_version ?? evidence.app_version;
  if (cleanVersion(evAppVersion) !== cleanVersion(appVersion)) {
    return { ok: false, reason: 'evidence-app-version-mismatch' };
  }
  const evRuntime = cleanVersion(evidence.runtimeVersion ?? evidence.samanthaRuntimeVersion ?? evidence.runtime_version);
  const targetRuntime = cleanVersion(runtimeVersion);
  if (evRuntime && targetRuntime && evRuntime !== targetRuntime) {
    return { ok: false, reason: 'evidence-runtime-mismatch' };
  }
  return {
    ok: true,
    evidence: {
      ok: true,
      surface: cleanText(evidence.surface, 40) || cleanText(surface, 40),
      appVersion: cleanVersion(evAppVersion) || cleanVersion(appVersion),
      runtimeVersion: evRuntime || targetRuntime,
      chromiumVersion: cleanVersion(evidence.chromiumVersion ?? evidence.chromium),
      source: cleanText(evidence.source, 60) || 'live',
      note: cleanText(evidence.note, 200),
      verifiedAt: cleanText(evidence.verifiedAt, 40) || new Date().toISOString(),
    },
  };
}

/**
 * 验收通过：resource-inspected → live-verified，必须携带真实验收证据。
 * 证据不通过 / 状态不允许时抛错，绝不冒充 live-verified。
 */
export function verifyVersion({ surface, appVersion, runtimeVersion = '', evidence, env = process.env, nowMs = Date.now(), detail = '' } = {}) {
  const check = validateEvidence(evidence, { surface, appVersion, runtimeVersion });
  if (!check.ok) throw new Error(`verify rejected: ${check.reason}`);
  const record = transition(surface, appVersion, LIVE_VERIFIED, {
    env,
    nowMs,
    detail: detail || `evidence=${check.evidence.source}`,
    evidence: check.evidence,
  });
  if (runtimeVersion && !record.runtimeVersion) {
    record.runtimeVersion = cleanVersion(runtimeVersion);
    const ledger = loadLedger(env);
    ledger.records[recordKey(surface, appVersion)] = record;
    saveLedger(ledger, env);
  }
  return record;
}

/** 晋升：仅 live-verified 记录允许标记为已切基线 / 同步清单；前置不满足时抛错。 */
export function promoteVersion({ surface, appVersion, env = process.env, nowMs = Date.now(), detail = '' } = {}) {
  const record = getRecord({ surface, appVersion, env });
  if (!record) throw new Error(`promote rejected: record not found: ${recordKey(surface, appVersion)}`);
  if (record.state !== LIVE_VERIFIED) {
    throw new Error(`promote rejected: state=${record.state} (requires live-verified)`);
  }
  const ledger = loadLedger(env);
  const key = recordKey(surface, appVersion);
  ledger.records[key].promotedAt = new Date(nowMs).toISOString();
  pushEvent(ledger.records[key], 'promoted', detail, nowMs);
  saveLedger(ledger, env);
  return ledger.records[key];
}

/** 回滚：标记 rolled_back；同步清单备份由 desktop-sync 保留，恢复动作由 CLI 执行。 */
export function rollbackVersion({ surface, appVersion, env = process.env, nowMs = Date.now(), detail = '' } = {}) {
  return transition(surface, appVersion, ROLLED_BACK, { env, nowMs, detail: detail || 'rolled-back' });
}

function admissionDisabled(env) {
  const flag = String(env.DCD_VERSION_ADMISSION || '').trim().toLowerCase();
  return ['off', '0', 'false', 'no', 'disabled'].includes(flag);
}

/**
 * 网关准入判断（保守、向后兼容）：
 *   - 开关关闭 → 放行（admission-disabled）；
 *   - 账本缺失 / 损坏 → 放行（ledger-missing）；
 *   - 账本存在但无该端 + 版本记录 → 放行（record-unknown，历史版本不破坏现有行为）；
 *   - live-verified → 放行；其余状态（candidate_unverified / resource-inspected / rolled_back）拒绝。
 */
export function checkVersionAdmission({ surface, appVersion, runtimeVersion = '', env = process.env } = {}) {
  if (admissionDisabled(env)) return { allowed: true, reason: 'admission-disabled', code: '' };
  const surfaceNorm = cleanText(surface, 40);
  const appVer = cleanVersion(appVersion);
  if (!surfaceNorm || !appVer) return { allowed: true, reason: 'record-unknown', code: '' };

  const ledgerPath = resolveLedgerPath(env);
  let ledger;
  try {
    if (!fs.existsSync(ledgerPath)) return { allowed: true, reason: 'ledger-missing', code: '' };
    ledger = loadLedger(env);
  } catch {
    return { allowed: true, reason: 'ledger-missing', code: '' };
  }
  const record = ledger.records[recordKey(surfaceNorm, appVer)];
  if (!record) return { allowed: true, reason: 'record-unknown', code: '' };

  const evRuntime = cleanVersion(record.runtimeVersion);
  const reqRuntime = cleanVersion(runtimeVersion);
  if (evRuntime && reqRuntime && evRuntime !== reqRuntime) {
    return { allowed: false, reason: 'runtime-mismatch', code: 'version_not_verified', state: record.state };
  }
  if (record.state === LIVE_VERIFIED) {
    return { allowed: true, reason: 'live-verified', code: '', state: record.state };
  }
  return { allowed: false, reason: record.state, code: 'version_not_verified', state: record.state };
}
