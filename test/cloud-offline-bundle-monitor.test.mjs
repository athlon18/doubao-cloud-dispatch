import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSelfCheckMonitor } from '../src/gateway/offline-bundle-monitor.mjs';

function writeBundle(dir, name, expiresAt) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    profile: 'ios',
    capturedAt: '2026-12-19T21:16:36+08:00',
    expiresAt,
  }), { mode: 0o600 });
  return file;
}

test('离线包自检：识别临期/过期，重复周期不重复刷日志', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-selfcheck-'));
  const soon = writeBundle(dir, 'soon.json', '2026-12-29T00:00:00Z');
  const expired = writeBundle(dir, 'expired.json', '2026-12-26T00:00:00Z');
  const healthy = writeBundle(dir, 'healthy.json', '2027-01-26T00:00:00Z');
  const accounts = [
    { id: 'a1', label: '临期号', enabled: true, routes: [{ profile: 'ios', offlineFile: soon }, { profile: 'mac' }] },
    { id: 'a2', label: '过期号', enabled: true, routes: [{ profile: 'ios', offlineFile: expired }] },
    { id: 'a3', label: '正常号', enabled: true, routes: [{ profile: 'ios', offlineFile: healthy }] },
    { id: 'a4', label: '停用号', enabled: false, routes: [{ profile: 'ios', offlineFile: expired }] },
  ];
  const logs = [];
  const logger = { info() {}, warn: (msg) => logs.push(String(msg)) };
  const store = { listAccounts: () => accounts, getAccount: (id) => accounts.find((a) => a.id === id) };
  const now = Date.parse('2026-12-27T10:00:00Z');
  const monitor = createSelfCheckMonitor({ store, logger, now: () => now, expiringSoonDays: 3 });
  const first = await monitor.runCycle({ trigger: 'test' });
  assert.equal(first.report.ok, false);
  assert.equal(first.report.issueCount, 2);
  assert.deepEqual(first.report.issues.map((i) => i.code).sort(), ['MOBILE_OFFLINE_PROFILE_EXPIRED', 'MOBILE_OFFLINE_PROFILE_EXPIRING_SOON']);
  assert.ok(logs.some((l) => l.includes('MOBILE_OFFLINE_PROFILE_EXPIRING_SOON') && l.includes('account=a1')));
  assert.ok(logs.some((l) => l.includes('MOBILE_OFFLINE_PROFILE_EXPIRED') && l.includes('account=a2')));
  const logCount = logs.length;
  await monitor.runCycle({ trigger: 'test' });
  assert.equal(logs.length, logCount);
  assert.deepEqual(monitor.getLastReport().issues.map((i) => i.accountId).sort(), ['a1', 'a2']);
});
