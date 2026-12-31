import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createVersionMonitor, resolveVersionMonitorConfig, sanitizeClientVersionReport,
} from '../src/gateway/version-monitor.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function tempDir(prefix = 'dcd-version-monitor-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function quietLogger() {
  const lines = [];
  return {
    lines,
    log() {},
    info() {},
    warn(message) { lines.push(String(message)); },
    error(message) { lines.push(String(message)); },
  };
}

function baseInputs(overrides = {}) {
  const adapters = [
    {
      surface: 'windows-client', label: 'Windows 客户端', profile: 'desktop', channel: 'win:samantha', endpoint: '/samantha/chat/completion', verification: 'live-verified',
      baseline: { pcVersion: '2.40.20', runtimeVersion: '3.50.3', chromiumVersion: '147.0.7727.149', channel: 'win' },
      effective: { pcVersion: '2.40.20', runtimeVersion: '3.50.3', chromiumVersion: '147.0.7727.149', channel: 'win', runtimeSource: 'hot-update' },
      localBuild: null,
    },
    {
      surface: 'mac-client', label: 'Mac 客户端', profile: 'mac', channel: 'mac:samantha', endpoint: '/samantha/chat/completion', verification: 'live-verified',
      baseline: { pcVersion: '2.41.14', runtimeVersion: '3.50.7', chromiumVersion: '147.0.7727.149', channel: 'mac_official' },
      effective: { pcVersion: '2.41.14', runtimeVersion: '3.50.7', chromiumVersion: '147.0.7727.149', channel: 'mac_official', runtimeSource: 'hot-update' },
      localBuild: null,
    },
  ];
  return {
    gatewayVersion: '0.4.0',
    gateway: { ok: true, status: 'ok', model: 'model-a', profile: 'desktop', routingStrategy: 'round_robin', protocols: ['openai-responses'] },
    accounts: { total: 2, enabled: 2, disabled: 0, usable: 2, available: 2, manualVerification: 0, coolingDown: 0, channelBlocked: 0, allUnavailable: false },
    adapters,
    ...overrides,
  };
}

function makeMonitor(dir, inputs, extraOptions = {}) {
  const clock = { t: 1800000000000 };
  const monitor = createVersionMonitor({
    enabled: false,
    intervalSec: 1800,
    jitterSec: 10,
    cooldownSec: 600,
    startupDelaySec: 60,
    stateFile: path.join(dir, 'state', 'version-monitor.json'),
    now: () => clock.t,
    random: () => 0,
    logger: quietLogger(),
    getGatewayVersion: () => inputs.gatewayVersion,
    getGatewayHealth: () => inputs.gateway,
    getAccountSummary: () => inputs.accounts,
    getAdapters: () => ({ adapters: inputs.adapters }),
    ...extraOptions,
  });
  return { monitor, clock };
}

test('version monitor：默认配置为 30 分钟间隔 / 60s 启动延迟，并支持环境变量覆盖', () => {
  const defaults = resolveVersionMonitorConfig({ env: {} });
  assert.deepEqual(defaults, {
    enabled: true,
    intervalSec: 1800,
    jitterSec: 30,
    cooldownSec: 1800,
    startupDelaySec: 60,
    stateFile: '',
  });
  const custom = resolveVersionMonitorConfig({
    env: {
      DCD_VERSION_MONITOR_ENABLED: 'false',
      DCD_VERSION_MONITOR_INTERVAL_SEC: '900',
      DCD_VERSION_MONITOR_JITTER_SEC: '5',
      DCD_VERSION_MONITOR_COOLDOWN_SEC: '120',
      DCD_VERSION_MONITOR_STARTUP_DELAY_SEC: '10',
    },
    configDir: '/tmp/dcd-vm-config',
  });
  assert.equal(custom.enabled, false);
  assert.equal(custom.intervalSec, 900);
  assert.equal(custom.jitterSec, 5);
  assert.equal(custom.cooldownSec, 120);
  assert.equal(custom.startupDelaySec, 10);
  assert.equal(custom.stateFile, path.join(path.resolve('/tmp/dcd-vm-config'), 'version-monitor.json'));
});

test('version monitor：无变化快照、状态原子落盘与 0700/0600 权限', async () => {
  const dir = tempDir();
  const inputs = baseInputs();
  const { monitor } = makeMonitor(dir, inputs);

  const first = await monitor.checkNow('manual');
  assert.equal(first.ok, true);
  assert.equal(first.drifts.length, 0);
  assert.equal(first.alerts.length, 0);
  assert.equal(first.snapshot.gatewayVersion, '0.4.0');
  assert.equal(first.snapshot.adapters.length, 2);
  assert.equal(first.snapshot.accounts.usable, 2);

  const second = await monitor.checkNow('manual');
  assert.equal(second.drifts.length, 0);
  assert.equal(second.changes.length, 0);
  assert.equal(second.alerts.length, 0);

  const status = monitor.getStatus();
  assert.equal(status.lastCheck.checkCount, 2);
  assert.equal(status.snapshot.adapters[0].surface, 'windows-client');
  const stateFile = path.join(dir, 'state', 'version-monitor.json');
  assert.equal(fs.existsSync(stateFile), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(stateFile)).mode & 0o777, 0o700);
  }
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.ok(saved.lastCheckAt);
  assert.equal(saved.snapshot.gatewayVersion, '0.4.0');
  assert.ok(!JSON.stringify(saved).includes('cookie'));

  const reloaded = createVersionMonitor({
    enabled: false,
    stateFile: stateFile,
    logger: quietLogger(),
    getGatewayVersion: () => inputs.gatewayVersion,
    getGatewayHealth: () => inputs.gateway,
    getAccountSummary: () => inputs.accounts,
    getAdapters: () => ({ adapters: inputs.adapters }),
  });
  assert.equal(reloaded.getStatus().lastCheck.checkCount, 2);
});

test('version monitor：漂移告警、版本变化记录与相同告警冷却去重', async () => {
  const dir = tempDir();
  const inputs = baseInputs();
  const { monitor, clock } = makeMonitor(dir, inputs);
  await monitor.checkNow('manual');

  inputs.adapters[1].effective.runtimeVersion = '3.51.0';
  const first = await monitor.checkNow('manual');
  assert.equal(first.drifts.length, 1);
  assert.equal(first.drifts[0].key, 'manifest:mac-client:runtimeVersion');
  assert.equal(first.drifts[0].kind, 'manifest_drift');
  assert.equal(first.alerts.length, 1);
  assert.equal(first.alerts[0].key, 'manifest:mac-client:runtimeVersion');
  assert.equal(first.suppressedAlerts, 0);
  assert.equal(first.changes.length, 1);
  assert.equal(first.changes[0].key, 'version:adapter:mac-client:runtimeVersion');
  assert.equal(first.changes[0].from, '3.50.7');
  assert.equal(first.changes[0].to, '3.51.0');

  clock.t += 60 * 1000;
  const second = await monitor.checkNow('manual');
  assert.equal(second.alerts.length, 0);
  assert.equal(second.suppressedAlerts, 1);
  assert.equal(second.changes.length, 0);
  let status = monitor.getStatus();
  assert.equal(status.alerts.active.length, 1);
  assert.equal(status.alerts.active[0].alertCount, 1);
  assert.equal(status.alerts.active[0].suppressedCount, 1);
  assert.equal(status.alerts.active[0].lastAlertedAt, first.alerts[0].lastAlertedAt);

  clock.t += 600 * 1000;
  const third = await monitor.checkNow('manual');
  assert.equal(third.alerts.length, 1);
  assert.equal(third.alerts[0].alertCount, 2);
  assert.equal(third.suppressedAlerts, 0);

  inputs.adapters[1].effective.runtimeVersion = '3.50.7';
  const fourth = await monitor.checkNow('manual');
  assert.equal(fourth.drifts.length, 0);
  assert.equal(fourth.alerts.length, 0);
  assert.equal(fourth.changes.length, 1);
  assert.equal(fourth.changes[0].to, '3.50.7');
  status = monitor.getStatus();
  assert.equal(status.alerts.active.length, 0);
  assert.equal(status.alerts.recent[0].active, false);
});

test('version monitor：客户端上报严格白名单（拒绝 Cookie/Token/device_id/fp）并检测上报漂移', async () => {
  assert.throws(() => sanitizeClientVersionReport(null), /JSON object/);
  assert.throws(() => sanitizeClientVersionReport([]), /JSON object/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', cookie: 'sessionid=secret-cookie' }), /forbidden field: cookie/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', token: 'secret-token' }), /forbidden field: token/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', device_id: 'secret-device' }), /forbidden field: device_id/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', deviceId: 'secret-device' }), /forbidden field: deviceId/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', fp: 'secret-fp' }), /forbidden field: fp/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', iid: 'secret-iid' }), /forbidden field: iid/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: '2.40.20', extra: 'x' }), /unsupported field: extra/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'ios', pcVersion: '2.40.20' }), /invalid surface/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: 'bad version!' }), /invalid pcVersion/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client', pcVersion: { nested: 'x' } }), /must be a string/);
  assert.throws(() => sanitizeClientVersionReport({ surface: 'windows-client' }), /at least one version field/);
  const good = sanitizeClientVersionReport({ surface: 'mac-client', runtimeVersion: '3.50.7' }, { now: 1700000000000 });
  assert.deepEqual(good, { surface: 'mac-client', runtimeVersion: '3.50.7', reportedAt: new Date(1700000000000).toISOString() });

  const dir = tempDir();
  const inputs = baseInputs();
  const { monitor } = makeMonitor(dir, inputs);
  assert.throws(() => monitor.reportClientVersion({ surface: 'windows-client', pcVersion: '2.40.20', cookie: 'sessionid=secret-cookie' }), /forbidden field/);
  const report = monitor.reportClientVersion({
    surface: 'windows-client', pcVersion: '2.40.20', runtimeVersion: '3.50.3', chromiumVersion: '147.0.7727.149', channel: 'win',
  });
  assert.equal(report.surface, 'windows-client');
  let result = await monitor.checkNow('manual');
  assert.equal(result.drifts.length, 0);
  assert.equal(result.snapshot.clientReports['windows-client'].runtimeVersion, '3.50.3');

  monitor.reportClientVersion({ surface: 'windows-client', runtimeVersion: '3.49.0' });
  result = await monitor.checkNow('manual');
  assert.equal(result.drifts.length, 1);
  assert.equal(result.drifts[0].key, 'client:windows-client:runtimeVersion');
  assert.equal(result.drifts[0].kind, 'client_report_drift');
  assert.equal(result.alerts.length, 1);
  const raw = fs.readFileSync(path.join(dir, 'state', 'version-monitor.json'), 'utf8');
  assert.ok(!raw.includes('secret-cookie'));
  assert.ok(!raw.includes('device_id'));
});

test('version monitor：网关健康异常与账号池全不可用会生成告警', async () => {
  const dir = tempDir();
  const inputs = baseInputs({
    gateway: { ok: false, status: 'all_accounts_unavailable', model: 'model-a', profile: 'desktop', routingStrategy: 'round_robin', protocols: [] },
    accounts: { total: 2, enabled: 2, disabled: 0, usable: 0, available: 0, manualVerification: 1, coolingDown: 1, channelBlocked: 0, allUnavailable: true },
  });
  const { monitor } = makeMonitor(dir, inputs);
  const result = await monitor.checkNow('manual');
  const keys = result.drifts.map((d) => d.key).sort();
  assert.deepEqual(keys, ['accounts:all_unavailable', 'gateway:health:all_accounts_unavailable']);
  assert.equal(result.alerts.length, 2);
  assert.ok(result.drifts.every((d) => d.severity === 'danger'));
});

test('version monitor：进程内定时循环按启动延迟触发并可停止', async () => {
  const dir = tempDir();
  const inputs = baseInputs();
  const { monitor } = makeMonitor(dir, inputs, { enabled: true, startupDelaySec: 0.01, intervalSec: 60, jitterSec: 0 });
  monitor.start();
  assert.equal(monitor.getStatus().running, true);
  assert.ok(monitor.getStatus().nextCheckAt);
  const deadline = Date.now() + 1000;
  while (monitor.getStatus().lastCheck.checkCount === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(monitor.getStatus().lastCheck.checkCount, 1);
  assert.equal(monitor.getStatus().lastCheck.reason, 'timer');
  monitor.stop();
  assert.equal(monitor.getStatus().running, false);
  assert.equal(monitor.nextCheckAt, null);
});

test('version monitor：管理 API 复用 admin 鉴权、手动检查、客户端上报校验与 UI 注入', async () => {
  const dir = tempDir('dcd-vm-http-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  store.saveGatewayConfig({ defaultModel: 'model-a', timeoutSec: 5, profile: 'desktop' });
  const inputs = baseInputs();
  const monitor = createVersionMonitor({
    enabled: false,
    stateFile: path.join(dir, 'version-monitor.json'),
    logger: quietLogger(),
    getGatewayVersion: () => inputs.gatewayVersion,
    getGatewayHealth: () => inputs.gateway,
    getAccountSummary: () => inputs.accounts,
    getAdapters: () => ({ adapters: inputs.adapters }),
  });
  const catalog = { async getCatalog() { return { models: [{ id: 'model-a', name: 'Model A' }], fetchedAt: Date.now() }; } };
  const logger = quietLogger();
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop', timeoutSec: 5 },
    logger, chat: async () => ({ text: 'ok' }), catalogClient: catalog, adminStore: store, versionMonitor: monitor,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(p, { method = 'GET', body, rawBody, auth = true, headers = {} } = {}) {
    const h = { ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (auth && cookie) h.cookie = cookie;
    const res = await fetch(base + p, { method, headers: h, body: rawBody !== undefined ? rawBody : (body === undefined ? undefined : JSON.stringify(body)) });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { res, data, text };
  }
  try {
    assert.equal((await api('/api/admin/version-monitor', { auth: false })).res.status, 401);
    assert.equal((await api('/api/admin/version-monitor/check', { method: 'POST', auth: false })).res.status, 401);

    const page = await api('/admin', { auth: false });
    assert.equal(page.res.status, 200);
    assert.match(page.text, /\/api\/admin\/ui\.js/);
    const ui = await api('/api/admin/ui.js', { auth: false });
    assert.equal(ui.res.status, 200);
    assert.match(ui.text, /立即检查/);
    assert.match(ui.text, /\/api\/admin\/version-monitor\/check/);
    const css = await api('/api/admin/ui.css', { auth: false });
    assert.equal(css.res.status, 200);
    assert.match(css.text, /data-theme=("?|'?)dark/);
    assert.match(css.text, /quick-links/);

    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken }, auth: false });
    assert.equal(login.res.status, 200);
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];

    const before = await api('/api/admin/version-monitor');
    assert.equal(before.res.status, 200);
    assert.equal(before.data.ok, true);
    assert.equal(before.data.lastCheck.at, null);
    assert.equal(before.data.config.enabled, false);

    const checked = await api('/api/admin/version-monitor/check', { method: 'POST' });
    assert.equal(checked.res.status, 200);
    assert.equal(checked.data.ok, true);
    assert.equal(checked.data.snapshot.gatewayVersion, '0.4.0');
    assert.equal(checked.data.drifts.length, 0);
    const status = await api('/api/admin/version-monitor');
    assert.equal(status.data.lastCheck.checkCount, 1);

    inputs.adapters[1].effective.runtimeVersion = '3.51.0';
    const drift = await api('/api/admin/version-monitor/check', { method: 'POST' });
    assert.equal(drift.data.drifts.length, 1);
    assert.equal(drift.data.alerts.length, 1);
    const suppressed = await api('/api/admin/version-monitor/check', { method: 'POST' });
    assert.equal(suppressed.data.alerts.length, 0);
    assert.equal(suppressed.data.suppressedAlerts, 1);

    const reportRes = await api('/api/client/version/report', {
      method: 'POST', auth: false,
      body: { surface: 'windows-client', pcVersion: '2.40.20', runtimeVersion: '3.50.3' },
    });
    assert.equal(reportRes.res.status, 200);
    assert.equal(reportRes.data.report.surface, 'windows-client');
    assert.ok(!reportRes.text.includes('cookie'));
    const statusAfterReport = await api('/api/admin/version-monitor');
    assert.equal(statusAfterReport.data.clientReports['windows-client'].runtimeVersion, '3.50.3');

    const forbiddenPayloads = [
      { surface: 'windows-client', pcVersion: '2.40.20', cookie: 'sessionid=secret-cookie' },
      { surface: 'windows-client', pcVersion: '2.40.20', token: 'secret-token' },
      { surface: 'windows-client', pcVersion: '2.40.20', device_id: 'secret-device' },
      { surface: 'windows-client', pcVersion: '2.40.20', fp: 'secret-fp' },
      { surface: 'ios', pcVersion: '2.40.20' },
      { surface: 'windows-client', foo: 'bar' },
      { surface: 'windows-client', pcVersion: 'bad version!' },
    ];
    for (const payload of forbiddenPayloads) {
      const bad = await api('/api/client/version/report', { method: 'POST', auth: false, body: payload });
      assert.equal(bad.res.status, 400, JSON.stringify(payload));
      assert.ok(!bad.text.includes('secret-'));
    }
    assert.equal((await api('/api/client/version/report', { method: 'POST', auth: false, rawBody: '{bad' })).res.status, 400);
    assert.equal((await api('/api/client/version/report', { auth: false })).res.status, 405);
    const rawState = fs.readFileSync(path.join(dir, 'version-monitor.json'), 'utf8');
    assert.ok(!rawState.includes('secret-cookie'));
    assert.ok(!rawState.includes('secret-token'));
    assert.ok(!rawState.includes('secret-device'));
    assert.ok(!rawState.includes('secret-fp'));

    const keyEntry = store.addKey({ label: 'client-key' });
    assert.equal((await api('/api/client/version/report', { method: 'POST', auth: false, body: { surface: 'mac-client', runtimeVersion: '3.50.7' } })).res.status, 401);
    const withKey = await api('/api/client/version/report', {
      method: 'POST', auth: false, headers: { authorization: `Bearer ${keyEntry.key}` },
      body: { surface: 'mac-client', runtimeVersion: '3.50.7' },
    });
    assert.equal(withKey.res.status, 200);
    assert.equal(withKey.data.report.surface, 'mac-client');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('version monitor：CLI status/check 入口可读写状态文件', () => {
  const dir = tempDir('dcd-vm-cli-');
  const configDir = path.join(dir, 'cfg');
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: configDir };
  for (const key of Object.keys(env)) {
    if (key.startsWith('DCD_VERSION_MONITOR_')) delete env[key];
  }
  const script = path.join(ROOT, 'scripts', 'version-monitor.mjs');
  const statusRun = spawnSync(process.execPath, [script, 'status', '--json'], { env, encoding: 'utf8' });
  assert.equal(statusRun.status, 0, statusRun.stderr);
  const status = JSON.parse(statusRun.stdout);
  assert.equal(status.config.intervalSec, 1800);
  assert.equal(status.config.startupDelaySec, 60);
  assert.equal(status.lastCheck.at, null);

  const checkRun = spawnSync(process.execPath, [script, 'check', '--json'], { env, encoding: 'utf8' });
  assert.equal(checkRun.status, 0, checkRun.stderr);
  const checked = JSON.parse(checkRun.stdout);
  assert.equal(checked.ok, true);
  assert.equal(checked.snapshot.gatewayVersion, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.equal(checked.snapshot.adapters.length, 2);
  const stateFile = path.join(configDir, 'version-monitor.json');
  assert.equal(fs.existsSync(stateFile), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);
    assert.equal(fs.statSync(configDir).mode & 0o777, 0o700);
  }

  const statusRun2 = spawnSync(process.execPath, [script, 'status', '--json'], { env, encoding: 'utf8' });
  assert.equal(statusRun2.status, 0, statusRun2.stderr);
  const after = JSON.parse(statusRun2.stdout);
  assert.equal(after.lastCheck.checkCount, 1);
  assert.equal(after.lastCheck.reason, 'cli');
});