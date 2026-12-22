import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import {
  recordVersionEvent,
  loadVersionHistory,
  getVersionTimeline,
  queryVersionHistory,
  recordOverviewEvents,
  countAccountsBySurface,
  normalizeAccountSurface,
  historyFilePath,
  sanitizeVersionEvent,
} from '../src/cloud/client-version-history.mjs';

function tempDir(prefix = 'dcd-version-history-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function envFor(dir) {
  return { ...process.env, HOME: dir, USERPROFILE: dir, DCD_CONFIG_DIR: path.join(dir, 'cfg') };
}

test('历史持久化：事件落盘可回读，且不写 Cookie/device_id/iid/fp/绝对路径', () => {
  const dir = tempDir();
  const env = envFor(dir);
  recordVersionEvent({ surface: 'mac-client', type: 'first_seen', appVersion: '2.41.16', runtimeVersion: '3.50.7', verification: 'resource-inspected', note: 'manifest 核对', env, nowMs: Date.parse('2026-12-22T07:00:00Z') });
  recordVersionEvent({ surface: 'android', type: 'candidate_unverified', appVersion: '16.2.1', signerVersion: '16.2.1', env, nowMs: Date.parse('2026-12-22T07:05:00Z') });

  const history = loadVersionHistory({ env });
  assert.equal(history.events.length, 2);
  const mac = history.events.find((e) => e.surface === 'mac-client');
  assert.equal(mac.type, 'first_seen');
  assert.equal(mac.appVersion, '2.41.16');
  assert.equal(mac.runtimeVersion, '3.50.7');

  const file = historyFilePath(env);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('SECRET-COOKIE'));
  assert.ok(!raw.includes('device_id'));
  assert.ok(!raw.includes('iid'));
  assert.ok(!raw.includes('fp'));
  assert.ok(!raw.includes(dir), 'no local absolute path in history file');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('历史持久化：损坏 JSON 回退为空历史，不抛错', () => {
  const dir = tempDir();
  const env = envFor(dir);
  fs.mkdirSync(path.dirname(historyFilePath(env)), { recursive: true });
  fs.writeFileSync(historyFilePath(env), '{not-json!!!');
  const history = loadVersionHistory({ env });
  assert.deepEqual(history.events, []);
  // 损坏后仍可正常写入新事件
  recordVersionEvent({ surface: 'ios', type: 'baseline_registered', appVersion: '16.2.1', env, nowMs: Date.now() });
  assert.equal(loadVersionHistory({ env }).events.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sanitize：敏感键与本机绝对路径被剔除', () => {
  const clean = sanitizeVersionEvent({
    surface: 'mac-client',
    appVersion: '2.41.16',
    cookie: 'sessionid=SECRET',
    deviceId: 'SECRET-DEVICE',
    iid: 'SECRET-IID',
    fp: 'verify_SECRET',
    offlineFile: '/Users/qianyi/private/mobile-ios.json',
    note: 'ok',
  });
  assert.equal(clean.appVersion, '2.41.16');
  assert.equal(clean.note, 'ok');
  assert.equal(clean.cookie, undefined);
  assert.equal(clean.deviceId, undefined);
  assert.equal(clean.iid, undefined);
  assert.equal(clean.fp, undefined);
  assert.equal(clean.offlineFile, undefined);
});

test('账号计数：按四端归并，网页端不计入，禁用账号跳过', () => {
  const accounts = [
    { identity: { surface: 'mac-client' }, enabled: true },
    { identity: { surface: 'windows-client' }, enabled: true },
    { identity: { surface: 'ipados' }, enabled: true },
    { identity: { surface: 'android' }, enabled: true },
    { identity: { surface: 'android' }, enabled: false },
    { identity: { surface: 'web-macos' }, enabled: true },
    { profile: 'desktop', enabled: true },
  ];
  const counts = countAccountsBySurface(accounts);
  assert.equal(counts['mac-client'], 1);
  assert.equal(counts['windows-client'], 2); // windows-client + profile=desktop
  assert.equal(counts.ios, 1);
  assert.equal(counts.android, 1);
  assert.equal(normalizeAccountSurface({ identity: { surface: 'web-linux' } }), '');
});

test('时间线：当前版本 / 待验证版本 / 适配耗时 / 最近事件', () => {
  const dir = tempDir();
  const env = envFor(dir);
  const t0 = Date.parse('2026-12-22T06:00:00Z');
  recordVersionEvent({ surface: 'windows-client', type: 'first_seen', appVersion: '2.40.20', env, nowMs: t0 });
  recordVersionEvent({ surface: 'windows-client', type: 'live_verified', appVersion: '2.40.20', env, nowMs: t0 + 30 * 60 * 1000 });
  recordVersionEvent({ surface: 'mac-client', type: 'first_seen', appVersion: '2.41.16', env, nowMs: t0 + 60 * 60 * 1000 });
  recordVersionEvent({ surface: 'mac-client', type: 'candidate_unverified', appVersion: '2.41.16', note: 'appVersion,runtimeVersion', env, nowMs: t0 + 61 * 60 * 1000 });

  const timeline = getVersionTimeline({ env, accounts: [
    { identity: { surface: 'windows-client' }, enabled: true },
    { identity: { surface: 'mac-client' }, enabled: true },
    { identity: { surface: 'mac-client' }, enabled: true },
  ] });
  assert.equal(timeline.schema, 'dcd.client-version-history/v1');

  const win = timeline.surfaces['windows-client'];
  assert.equal(win.currentVersion, '2.40.20');
  assert.equal(win.candidateVersion, '');
  assert.equal(win.activeAccounts, 1);
  assert.equal(win.adaptationDurationMs, 30 * 60 * 1000);
  assert.ok(win.adaptationDuration.includes('30m'));

  const mac = timeline.surfaces['mac-client'];
  assert.equal(mac.currentVersion, '2.41.16');
  assert.equal(mac.candidateVersion, ''); // 当前版本即待验证版本，不再单列 candidate
  assert.equal(mac.activeAccounts, 2);
  assert.equal(mac.adaptationDurationMs, null);
  assert.equal(mac.recentEvents[0].type, 'candidate_unverified');

  const ios = timeline.surfaces.ios;
  assert.equal(ios.currentVersion, '');
  assert.equal(ios.activeAccounts, 0);
  assert.equal(ios.recentEvents.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('时间线：旧版本收口后，待验证版本指向未验收的新候选', () => {
  const dir = tempDir();
  const env = envFor(dir);
  const t0 = Date.parse('2026-12-22T06:00:00Z');
  recordVersionEvent({ surface: 'mac-client', type: 'first_seen', appVersion: '2.41.14', env, nowMs: t0 });
  recordVersionEvent({ surface: 'mac-client', type: 'live_verified', appVersion: '2.41.14', env, nowMs: t0 + 1000 });
  recordVersionEvent({ surface: 'mac-client', type: 'first_seen', appVersion: '2.41.17', env, nowMs: t0 + 2000 });
  recordVersionEvent({ surface: 'mac-client', type: 'candidate_unverified', appVersion: '2.41.17', env, nowMs: t0 + 3000 });

  const timeline = getVersionTimeline({ env, snapshots: [{ surface: 'mac-client', appVersion: '2.41.17', compatibility: 'candidate_unverified', verification: 'resource-inspected' }] });
  const mac = timeline.surfaces['mac-client'];
  assert.equal(mac.currentVersion, '2.41.17');
  assert.equal(mac.candidateVersion, ''); // 当前即候选
  // 用旧快照视角：current=2.41.14 时，候选应为 2.41.17
  const oldView = getVersionTimeline({ env, snapshots: [{ surface: 'mac-client', appVersion: '2.41.14', compatibility: 'verified', verification: 'live-verified' }] });
  assert.equal(oldView.surfaces['mac-client'].candidateVersion, '2.41.17');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('recordOverviewEvents：幂等落盘，重复快照不产生重复事件', () => {
  const dir = tempDir();
  const env = envFor(dir);
  const overview = {
    surfaces: [
      { surface: 'android', appVersion: '16.2.0', runtimeVersion: '', signerVersion: '16.2.0', verification: 'verified-live', compatibility: 'verified', drift: { isDrifted: false, fields: [] } },
      { surface: 'ios', appVersion: '16.2.1', runtimeVersion: '', signerVersion: '16.2.1', verification: 'resource-inspected', compatibility: 'candidate_unverified', drift: { isDrifted: true, fields: [{ field: 'appVersion' }] } },
    ],
  };
  const first = recordOverviewEvents(overview, { env, nowMs: Date.parse('2026-12-22T07:00:00Z') });
  assert.equal(first.length, 4); // android first_seen+live_verified；ios first_seen+resource_inspected
  const second = recordOverviewEvents(overview, { env, nowMs: Date.parse('2026-12-22T07:01:00Z') });
  assert.equal(second.length, 0);
  const history = loadVersionHistory({ env });
  assert.equal(history.events.length, 4);
  const android = history.events.filter((e) => e.surface === 'android');
  assert.ok(android.some((e) => e.type === 'first_seen'));
  assert.ok(android.some((e) => e.type === 'live_verified'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('后台：overview 带出版本时间线，/client-versions/history 只读返回事件', async () => {
  const dir = tempDir('dcd-http-history-');
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: path.join(dir, 'cfg') };
  const store = createAdminStore({ configDir: path.join(dir, 'cfg'), env });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  store.saveGatewayConfig({ defaultModel: 'model-a', timeoutSec: 5, profile: 'desktop' });
  recordVersionEvent({ surface: 'mac-client', type: 'first_seen', appVersion: '2.41.16', env, nowMs: Date.parse('2026-12-22T07:00:00Z') });

  const catalog = { async getCatalog() { return { models: [{ id: 'model-a', name: 'Model A', modeId: '3', agentMode: 1, modeName: '工作' }] }; } };
  const chat = async () => ({ text: 'pong', meta: {} });
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop', timeoutSec: 5 };
  const { server } = createGatewayServer({ cfg, logger: { log() {}, error() {} }, chat, catalogClient: catalog, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }) });
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const overview = await fetch(`${base}/api/admin/overview`, { headers: { cookie } });
    const ov = await overview.json();
    assert.equal(overview.status, 200);
    assert.ok(ov.clientVersionTimeline, 'overview carries clientVersionTimeline');
    assert.ok(ov.clientVersionTimeline.surfaces['mac-client']);
    assert.equal(ov.clientVersionTimeline.surfaces['mac-client'].currentVersion, '2.41.16');

    const historyRes = await fetch(`${base}/api/admin/client-versions/history?surface=mac-client`, { headers: { cookie } });
    const hj = await historyRes.json();
    assert.equal(historyRes.status, 200);
    assert.equal(hj.events.length, 1);
    assert.equal(hj.events[0].surface, 'mac-client');
    assert.ok(!JSON.stringify(hj).includes(dir));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
