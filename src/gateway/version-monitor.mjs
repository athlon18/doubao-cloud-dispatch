// Jarvis 自身版本巡检：随网关进程内定时检查桌面适配器清单、网关/账号池健康与客户端上报，
// 记录版本快照与漂移，并对相同告警做冷却去重。状态原子落盘（目录 0700 / 文件 0600）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDesktopAdapterOverview } from '../cloud/desktop-adapters.mjs';
import { CLIENT_SURFACES } from '../cloud/identity.mjs';

const PACKAGE_JSON = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../package.json');

export const VERSION_MONITOR_DEFAULTS = Object.freeze({
  enabled: true,
  intervalSec: 1800,
  jitterSec: 30,
  cooldownSec: 1800,
  startupDelaySec: 60,
});

const REPORT_SURFACES = Object.keys(CLIENT_SURFACES);
const REPORT_FIELDS = ['pcVersion', 'runtimeVersion', 'chromiumVersion', 'channel'];
const ADAPTER_VERSION_FIELDS = ['pcVersion', 'runtimeVersion', 'chromiumVersion', 'channel'];
const VERSION_RE = /^[0-9A-Za-z._+-]{1,64}$/;
const CHANNEL_RE = /^[0-9A-Za-z._:-]{1,64}$/;
const FORBIDDEN_REPORT_KEY_RE = /(cookie|token|authorization|session|device[_-]?id|^iid$|^fp$|teauuid|sid_guard|header)/i;

export class VersionMonitorInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VersionMonitorInputError';
    this.code = 'INVALID_VERSION_REPORT';
    this.statusCode = 400;
  }
}

function packageVersion() {
  try { return JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; }
}

function parseBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'off'].includes(v)) return false;
  }
  return fallback;
}

function parseNonNegNumber(value, fallback, { positive = false } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n < 0 || (positive && n <= 0)) return fallback;
  return n;
}

export function resolveVersionMonitorConfig({ env = process.env, configDir = '', stateFile = '', ...overrides } = {}) {
  const enabled = parseBool(overrides.enabled ?? env.DCD_VERSION_MONITOR_ENABLED, VERSION_MONITOR_DEFAULTS.enabled);
  const intervalSec = parseNonNegNumber(overrides.intervalSec ?? env.DCD_VERSION_MONITOR_INTERVAL_SEC, VERSION_MONITOR_DEFAULTS.intervalSec, { positive: true });
  const jitterSec = parseNonNegNumber(overrides.jitterSec ?? env.DCD_VERSION_MONITOR_JITTER_SEC, VERSION_MONITOR_DEFAULTS.jitterSec);
  const cooldownSec = parseNonNegNumber(overrides.cooldownSec ?? env.DCD_VERSION_MONITOR_COOLDOWN_SEC, VERSION_MONITOR_DEFAULTS.cooldownSec);
  const startupDelaySec = parseNonNegNumber(overrides.startupDelaySec ?? env.DCD_VERSION_MONITOR_STARTUP_DELAY_SEC, VERSION_MONITOR_DEFAULTS.startupDelaySec);
  const resolvedStateFile = String(stateFile || env.DCD_VERSION_MONITOR_STATE_FILE || (configDir ? path.join(path.resolve(configDir), 'version-monitor.json') : ''));
  return { enabled, intervalSec, jitterSec, cooldownSec, startupDelaySec, stateFile: resolvedStateFile };
}

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* Windows 无 POSIX mode 位 */ }
}

function atomicWriteJson(file, value) {
  const dir = path.dirname(file);
  ensurePrivateDir(dir);
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* ignore */ }
  fs.renameSync(tmp, file);
  return file;
}

function cloneJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function emptyState(config) {
  return {
    version: 1,
    lastCheckAt: null,
    lastCheckReason: '',
    checkCount: 0,
    lastDurationMs: 0,
    lastChangeAt: null,
    snapshot: null,
    drifts: [],
    changes: [],
    alerts: { lastAlertAt: null, items: [] },
    clientReports: {},
    config: publicConfig(config),
  };
}

function publicConfig(config) {
  return {
    enabled: config.enabled,
    intervalSec: config.intervalSec,
    jitterSec: config.jitterSec,
    cooldownSec: config.cooldownSec,
    startupDelaySec: config.startupDelaySec,
  };
}

function cleanString(value, max = 160) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function publicAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') return null;
  const baseline = adapter.baseline && typeof adapter.baseline === 'object' ? adapter.baseline : {};
  const effective = adapter.effective && typeof adapter.effective === 'object' ? adapter.effective : {};
  const local = adapter.localBuild && typeof adapter.localBuild === 'object' ? adapter.localBuild : null;
  return {
    surface: cleanString(adapter.surface, 64),
    label: cleanString(adapter.label || adapter.surface, 80),
    profile: cleanString(adapter.profile, 32),
    channel: cleanString(adapter.channel, 64),
    endpoint: cleanString(adapter.endpoint, 120),
    baseline: {
      pcVersion: cleanString(baseline.pcVersion, 64),
      runtimeVersion: cleanString(baseline.runtimeVersion, 64),
      chromiumVersion: cleanString(baseline.chromiumVersion, 64),
      channel: cleanString(baseline.channel, 64),
    },
    effective: {
      pcVersion: cleanString(effective.pcVersion, 64),
      runtimeVersion: cleanString(effective.runtimeVersion, 64),
      chromiumVersion: cleanString(effective.chromiumVersion, 64),
      channel: cleanString(effective.channel, 64),
      runtimeSource: cleanString(effective.runtimeSource, 64),
    },
    localBuild: local ? {
      pcVersion: cleanString(local.pcVersion, 64),
      bundledRuntimeVersion: cleanString(local.bundledRuntimeVersion, 64),
      hotUpdateRuntimeVersion: cleanString(local.hotUpdateRuntimeVersion, 64),
    } : null,
    verification: cleanString(adapter.verification, 64),
  };
}

function publicGatewayHealth(health) {
  if (!health || typeof health !== 'object') return null;
  return {
    ok: health.ok === true,
    status: cleanString(health.status, 64),
    model: cleanString(health.model, 160),
    profile: cleanString(health.profile, 32),
    routingStrategy: cleanString(health.routingStrategy, 32),
    protocols: Array.isArray(health.protocols) ? health.protocols.map((p) => cleanString(p, 64)).filter(Boolean) : [],
  };
}

function publicAccountSummary(summary) {
  if (!summary || typeof summary !== 'object') return null;
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  };
  return {
    total: num(summary.total),
    enabled: num(summary.enabled),
    disabled: num(summary.disabled),
    usable: num(summary.usable ?? summary.available),
    available: num(summary.available ?? summary.usable),
    manualVerification: num(summary.manualVerification),
    coolingDown: num(summary.coolingDown),
    channelBlocked: num(summary.channelBlocked),
    allUnavailable: summary.allUnavailable === true,
  };
}

function normalizeClientReports(reports) {
  const out = {};
  if (!reports || typeof reports !== 'object') return out;
  for (const surface of REPORT_SURFACES) {
    const r = reports[surface];
    if (!r || typeof r !== 'object') continue;
    out[surface] = {
      surface,
      pcVersion: cleanString(r.pcVersion, 64),
      runtimeVersion: cleanString(r.runtimeVersion, 64),
      chromiumVersion: cleanString(r.chromiumVersion, 64),
      channel: cleanString(r.channel, 64),
      reportedAt: cleanString(r.reportedAt, 40),
    };
  }
  return out;
}

/**
 * 校验并只保留公开版本元数据。任何 Cookie/Token/device_id/fp 字段或未知字段都会被拒绝，
 * 从入口杜绝敏感身份进入状态文件。
 */
export function sanitizeClientVersionReport(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new VersionMonitorInputError('body must be a JSON object');
  }
  const keys = Object.keys(input);
  for (const key of keys) {
    if (FORBIDDEN_REPORT_KEY_RE.test(key)) throw new VersionMonitorInputError(`forbidden field: ${key}`);
  }
  const allowed = new Set(['surface', ...REPORT_FIELDS]);
  for (const key of keys) {
    if (!allowed.has(key)) throw new VersionMonitorInputError(`unsupported field: ${key}`);
  }
  const surface = typeof input.surface === 'string' ? input.surface.trim().toLowerCase() : '';
  if (!surface || !REPORT_SURFACES.includes(surface)) {
    throw new VersionMonitorInputError(`invalid surface (allowed: ${REPORT_SURFACES.join(', ')})`);
  }
  const report = { surface };
  let hasVersion = false;
  for (const field of REPORT_FIELDS) {
    if (input[field] === undefined) continue;
    const raw = input[field];
    if (typeof raw !== 'string') throw new VersionMonitorInputError(`${field} must be a string`);
    const value = raw.trim();
    if (!value) continue;
    const re = field === 'channel' ? CHANNEL_RE : VERSION_RE;
    if (!re.test(value)) throw new VersionMonitorInputError(`invalid ${field}`);
    report[field] = value;
    hasVersion = true;
  }
  if (!hasVersion) throw new VersionMonitorInputError('at least one version field is required');
  report.reportedAt = new Date(now).toISOString();
  return report;
}

export function computeVersionDrifts(snapshot) {
  const drifts = [];
  const push = (d) => drifts.push({ severity: 'warn', ...d });
  const adapters = Array.isArray(snapshot?.adapters) ? snapshot.adapters : [];
  const reports = snapshot?.clientReports && typeof snapshot.clientReports === 'object' ? snapshot.clientReports : {};

  for (const adapter of adapters) {
    const surface = adapter.surface || '';
    if (!surface) continue;
    for (const field of ADAPTER_VERSION_FIELDS) {
      const expected = adapter.baseline?.[field] || '';
      const actual = adapter.effective?.[field] || '';
      if (expected && actual && expected !== actual) {
        push({
          key: `manifest:${surface}:${field}`,
          kind: 'manifest_drift',
          surface, field, expected, actual,
          message: `${surface} ${field} 与基线不一致（基线 ${expected}，当前 ${actual}）`,
        });
      }
    }
    if (adapter.localBuild) {
      const local = adapter.localBuild;
      const effective = adapter.effective || {};
      if (local.pcVersion && effective.pcVersion && local.pcVersion !== effective.pcVersion) {
        push({
          key: `local:${surface}:pcVersion`,
          kind: 'local_build_drift',
          surface, field: 'pcVersion', expected: effective.pcVersion, actual: local.pcVersion,
          message: `${surface} 本机客户端 pcVersion=${local.pcVersion} 与清单 ${effective.pcVersion} 不一致`,
        });
      }
      const localRuntime = local.hotUpdateRuntimeVersion || local.bundledRuntimeVersion || '';
      if (localRuntime && effective.runtimeVersion && localRuntime !== effective.runtimeVersion) {
        push({
          key: `local:${surface}:runtimeVersion`,
          kind: 'local_build_drift',
          surface, field: 'runtimeVersion', expected: effective.runtimeVersion, actual: localRuntime,
          message: `${surface} 本机客户端 runtime=${localRuntime} 与清单 ${effective.runtimeVersion} 不一致`,
        });
      }
    }
    const report = reports[surface];
    if (report) {
      for (const field of ADAPTER_VERSION_FIELDS) {
        const expected = adapter.effective?.[field] || '';
        const actual = report[field] || '';
        if (expected && actual && expected !== actual) {
          push({
            key: `client:${surface}:${field}`,
            kind: 'client_report_drift',
            surface, field, expected, actual,
            message: `客户端上报 ${surface} ${field}=${actual} 与清单 ${expected} 不一致`,
          });
        }
      }
    }
  }
  for (const surface of Object.keys(reports)) {
    if (adapters.some((a) => a.surface === surface)) continue;
    push({
      key: `client:${surface}:unknown_surface`,
      kind: 'client_report_drift',
      severity: 'warn',
      surface, field: 'surface', expected: 'known-desktop-adapter', actual: surface,
      message: `客户端上报了未知/未监控的 surface: ${surface}`,
    });
  }

  const health = snapshot?.gateway;
  if (health && health.ok !== true) {
    const status = health.status || 'unhealthy';
    drifts.push({
      key: `gateway:health:${status}`,
      kind: 'gateway_health',
      severity: status === 'no_accounts' ? 'warn' : 'danger',
      expected: 'ok',
      actual: status,
      message: `网关健康检查异常（status=${status}）`,
    });
  }
  const accounts = snapshot?.accounts;
  if (accounts) {
    if (accounts.allUnavailable === true) {
      drifts.push({
        key: 'accounts:all_unavailable',
        kind: 'account_pool',
        severity: 'danger',
        expected: 'usable>0',
        actual: `usable=${accounts.usable}/${accounts.total}`,
        message: `账号池全部不可用（可用 ${accounts.usable}/${accounts.total}，冷却 ${accounts.coolingDown}，验证挂起 ${accounts.manualVerification}）`,
      });
    } else if (accounts.manualVerification > 0) {
      drifts.push({
        key: 'accounts:manual_verification',
        kind: 'account_pool',
        severity: 'warn',
        expected: '0',
        actual: String(accounts.manualVerification),
        message: `有 ${accounts.manualVerification} 个账号处于人工验证挂起`,
      });
    }
  }
  return drifts;
}

export function computeVersionChanges(prevSnapshot, snapshot) {
  if (!prevSnapshot || !snapshot) return [];
  const changes = [];
  const prevVer = prevSnapshot.gatewayVersion || '';
  const curVer = snapshot.gatewayVersion || '';
  if (prevVer && curVer && prevVer !== curVer) {
    changes.push({ key: 'version:gateway', field: 'gatewayVersion', from: prevVer, to: curVer });
  }
  const prevAdapters = new Map((prevSnapshot.adapters || []).map((a) => [a.surface, a]));
  const curAdapters = new Map((snapshot.adapters || []).map((a) => [a.surface, a]));
  for (const [surface, cur] of curAdapters) {
    const prev = prevAdapters.get(surface);
    if (!prev) { changes.push({ key: `version:adapter:${surface}`, surface, field: 'adapter', from: null, to: 'added' }); continue; }
    for (const field of ADAPTER_VERSION_FIELDS) {
      const from = prev.effective?.[field] || '';
      const to = cur.effective?.[field] || '';
      if (from !== to) changes.push({ key: `version:adapter:${surface}:${field}`, surface, field, from, to });
    }
  }
  for (const surface of prevAdapters.keys()) {
    if (!curAdapters.has(surface)) changes.push({ key: `version:adapter:${surface}`, surface, field: 'adapter', from: 'present', to: null });
  }
  return changes;
}

export class VersionMonitor {
  constructor(options = {}) {
    const env = options.env || process.env;
    const config = resolveVersionMonitorConfig({
      env,
      configDir: options.configDir || '',
      stateFile: options.stateFile || '',
      ...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
      ...(options.intervalSec !== undefined ? { intervalSec: options.intervalSec } : {}),
      ...(options.jitterSec !== undefined ? { jitterSec: options.jitterSec } : {}),
      ...(options.cooldownSec !== undefined ? { cooldownSec: options.cooldownSec } : {}),
      ...(options.startupDelaySec !== undefined ? { startupDelaySec: options.startupDelaySec } : {}),
    });
    this.env = env;
    this.config = config;
    this.enabled = config.enabled;
    this.intervalSec = config.intervalSec;
    this.jitterSec = config.jitterSec;
    this.cooldownSec = config.cooldownSec;
    this.startupDelaySec = config.startupDelaySec;
    this.stateFile = config.stateFile;
    this.logger = options.logger || console;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.random = typeof options.random === 'function' ? options.random : Math.random;
    this.getGatewayVersion = options.getGatewayVersion || (() => packageVersion());
    this.getGatewayHealth = options.getGatewayHealth || (() => null);
    this.getAccountSummary = options.getAccountSummary || (() => null);
    this.getAdapters = options.getAdapters || (() => getDesktopAdapterOverview({ env: this.env }));
    this.state = this.loadState();
    this.started = false;
    this.timer = null;
    this.nextCheckAt = null;
    this.inFlight = null;
  }

  loadState() {
    const fallback = emptyState(this.config);
    if (!this.stateFile) return fallback;
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); }
    catch (err) {
      if (err?.code !== 'ENOENT') this.logger.warn?.(`[version-monitor] ignore unreadable state file: ${err?.message || err}`);
      return fallback;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    return {
      ...fallback,
      ...parsed,
      alerts: {
        lastAlertAt: parsed.alerts?.lastAlertAt || null,
        items: Array.isArray(parsed.alerts?.items) ? parsed.alerts.items : [],
      },
      drifts: Array.isArray(parsed.drifts) ? parsed.drifts : [],
      changes: Array.isArray(parsed.changes) ? parsed.changes : [],
      clientReports: normalizeClientReports(parsed.clientReports),
      config: publicConfig(this.config),
    };
  }

  persist() {
    this.state.config = publicConfig(this.config);
    if (this.stateFile) atomicWriteJson(this.stateFile, this.state);
  }

  setConfig(next = {}) {
    const merged = resolveVersionMonitorConfig({
      env: this.env,
      stateFile: this.stateFile,
      enabled: next.enabled !== undefined ? next.enabled : this.enabled,
      intervalSec: next.intervalSec !== undefined ? next.intervalSec : this.intervalSec,
      jitterSec: next.jitterSec !== undefined ? next.jitterSec : this.jitterSec,
      cooldownSec: next.cooldownSec !== undefined ? next.cooldownSec : this.cooldownSec,
      startupDelaySec: next.startupDelaySec !== undefined ? next.startupDelaySec : this.startupDelaySec,
    });
    this.config = merged;
    this.enabled = merged.enabled;
    this.intervalSec = merged.intervalSec;
    this.jitterSec = merged.jitterSec;
    this.cooldownSec = merged.cooldownSec;
    this.startupDelaySec = merged.startupDelaySec;
    this.state.config = publicConfig(this.config);
    return publicConfig(this.config);
  }

  start() {
    if (!this.enabled || this.started) return this;
    this.started = true;
    this.arm(Math.max(0, this.startupDelaySec * 1000));
    return this;
  }

  arm(delayMs) {
    if (!this.started) return;
    const waitMs = Math.max(0, Math.round(delayMs));
    this.nextCheckAt = new Date(this.now() + waitMs).toISOString();
    this.timer = setTimeout(async () => {
      this.timer = null;
      try { await this.checkNow('timer'); }
      catch (err) { this.logger.warn?.(`[version-monitor] scheduled check failed: ${err?.message || err}`); }
      if (!this.started) return;
      const jitterMs = Math.max(0, Math.floor(this.random() * (this.jitterSec * 1000 + 1)));
      this.arm(Math.max(1, this.intervalSec * 1000 + jitterMs));
    }, waitMs);
    this.timer.unref?.();
  }

  stop() {
    this.started = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.nextCheckAt = null;
  }

  async collectSnapshot() {
    const now = this.now();
    const [gatewayVersion, gatewayHealth, accountSummary, adaptersInput] = await Promise.all([
      Promise.resolve().then(() => this.getGatewayVersion()),
      Promise.resolve().then(() => this.getGatewayHealth()),
      Promise.resolve().then(() => this.getAccountSummary()),
      Promise.resolve().then(() => this.getAdapters()),
    ]);
    const adaptersRaw = Array.isArray(adaptersInput) ? adaptersInput : (Array.isArray(adaptersInput?.adapters) ? adaptersInput.adapters : []);
    return {
      checkedAt: new Date(now).toISOString(),
      gatewayVersion: cleanString(gatewayVersion || packageVersion(), 64),
      gateway: publicGatewayHealth(gatewayHealth),
      accounts: publicAccountSummary(accountSummary),
      adapters: adaptersRaw.map(publicAdapter).filter(Boolean),
      clientReports: normalizeClientReports(this.state.clientReports),
    };
  }

  updateAlerts(drifts, nowMs) {
    const nowIso = new Date(nowMs).toISOString();
    const cooldownMs = Math.max(0, this.cooldownSec * 1000);
    const prevItems = Array.isArray(this.state.alerts?.items) ? this.state.alerts.items : [];
    const byKey = new Map(prevItems.map((item) => [item.key, { ...item }]));
    const current = new Map(drifts.map((drift) => [drift.key, drift]));
    for (const [key, item] of byKey) {
      if (!current.has(key)) item.active = false;
    }
    const emitted = [];
    let suppressed = 0;
    for (const [key, drift] of current) {
      let item = byKey.get(key);
      if (!item) {
        item = {
          key,
          kind: drift.kind,
          severity: drift.severity || 'warn',
          message: drift.message,
          surface: drift.surface || '',
          field: drift.field || '',
          expected: drift.expected ?? null,
          actual: drift.actual ?? null,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          lastAlertedAt: nowIso,
          alertCount: 1,
          suppressedCount: 0,
          cooldownUntil: new Date(nowMs + cooldownMs).toISOString(),
          active: true,
        };
        byKey.set(key, item);
        emitted.push(item);
        continue;
      }
      Object.assign(item, {
        kind: drift.kind,
        severity: drift.severity || 'warn',
        message: drift.message,
        surface: drift.surface || '',
        field: drift.field || '',
        expected: drift.expected ?? null,
        actual: drift.actual ?? null,
        lastSeenAt: nowIso,
        active: true,
      });
      const until = Date.parse(item.cooldownUntil || '');
      const inCooldown = cooldownMs > 0 && Number.isFinite(until) && nowMs < until;
      if (inCooldown) {
        item.suppressedCount = (Number(item.suppressedCount) || 0) + 1;
        suppressed += 1;
      } else {
        item.alertCount = (Number(item.alertCount) || 0) + 1;
        item.lastAlertedAt = nowIso;
        item.cooldownUntil = new Date(nowMs + cooldownMs).toISOString();
        emitted.push(item);
      }
    }
    const items = [...byKey.values()]
      .sort((a, b) => (Number(Boolean(b.active)) - Number(Boolean(a.active))) || ((Date.parse(b.lastSeenAt) || 0) - (Date.parse(a.lastSeenAt) || 0)))
      .slice(0, 100);
    return { emitted, suppressed, items };
  }

  async checkNow(reason = 'manual') {
    if (this.inFlight) return this.inFlight;
    this.inFlight = (async () => {
      const started = this.now();
      const snapshot = await this.collectSnapshot();
      const drifts = computeVersionDrifts(snapshot);
      const changes = computeVersionChanges(this.state.snapshot, snapshot);
      const { emitted, suppressed, items } = this.updateAlerts(drifts, started);
      const finished = this.now();
      const emitIso = new Date(started).toISOString();
      const lastAlertAt = emitted.length ? emitIso : (this.state.alerts?.lastAlertAt || null);
      this.state = {
        ...this.state,
        version: 1,
        lastCheckAt: emitIso,
        lastCheckReason: String(reason || 'manual'),
        checkCount: (Number(this.state.checkCount) || 0) + 1,
        lastDurationMs: Math.max(0, finished - started),
        ...(changes.length ? { lastChangeAt: emitIso } : {}),
        snapshot,
        drifts,
        changes,
        alerts: { lastAlertAt, items },
        clientReports: this.state.clientReports || {},
        config: publicConfig(this.config),
      };
      this.persist();
      for (const item of emitted) {
        this.logger.warn?.(`[version-monitor] ALERT ${item.key}: ${item.message}`);
      }
      return cloneJson({
        ok: true,
        checkedAt: emitIso,
        reason: this.state.lastCheckReason,
        durationMs: this.state.lastDurationMs,
        snapshot,
        drifts,
        changes,
        alerts: emitted,
        suppressedAlerts: suppressed,
        alertState: {
          active: items.filter((item) => item.active).length,
          lastAlertAt,
        },
      });
    })().finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  reportClientVersion(input) {
    const report = sanitizeClientVersionReport(input, { now: this.now() });
    this.state.clientReports = {
      ...(this.state.clientReports || {}),
      [report.surface]: report,
    };
    this.persist();
    return cloneJson(report);
  }

  getStatus() {
    const state = this.state;
    const items = Array.isArray(state.alerts?.items) ? state.alerts.items : [];
    const activeAlerts = items.filter((item) => item.active);
    return cloneJson({
      ok: true,
      config: { ...publicConfig(this.config), stateFile: this.stateFile || '' },
      running: this.started,
      nextCheckAt: this.nextCheckAt,
      lastCheck: {
        at: state.lastCheckAt || null,
        reason: state.lastCheckReason || '',
        durationMs: state.lastDurationMs || 0,
        checkCount: state.checkCount || 0,
      },
      snapshot: state.snapshot || null,
      drifts: state.drifts || [],
      changes: state.changes || [],
      lastChangeAt: state.lastChangeAt || null,
      alerts: {
        lastAlertAt: state.alerts?.lastAlertAt || null,
        active: activeAlerts,
        recent: items.slice(0, 20),
      },
      clientReports: state.clientReports || {},
      summary: {
        driftCount: (state.drifts || []).length,
        activeAlertCount: activeAlerts.length,
        changeCount: (state.changes || []).length,
      },
    });
  }
}

export function createVersionMonitor(options = {}) {
  return new VersionMonitor(options);
}