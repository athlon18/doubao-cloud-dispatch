import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { markProfileRateLimited } from '../src/cloud/failover.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { accountRouteStates, summarizeAccountAvailability, summarizeRouteAvailability } from '../src/gateway/account-health.mjs';

const logger = { log() {}, warn() {}, error() {} };

function setupBlocked() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-health-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: '主账号', cookie: 'sessionid=aaa; x=1', primary: true });
  const b = store.addAccount({ label: '助手', cookie: 'sessionid=bbb; y=2' });
  for (const acc of [a, b]) {
    markProfileRateLimited('mac', { kind: 'verification', code: 710022004, subtype: 'semantic_reasoning', verifyScene: 'doubao_message_web' }, {
      file: store.paths.rateLimit, accountId: acc.id,
    });
  }
  return { dir, store, a, b };
}

test('账号可用性摘要：全部待人工验证时 usable=0 / manual=2 / allUnavailable=true', () => {
  const { store, a, b } = setupBlocked();
  const s = summarizeAccountAvailability(store);
  assert.equal(s.total, 2);
  assert.equal(s.enabled, 2);
  assert.equal(s.usable, 0);
  assert.equal(s.manualVerification, 2);
  assert.equal(s.coolingDown, 0);
  assert.equal(s.allUnavailable, true);
  assert.ok(a.id && b.id);
});

test('/health 不再在全部账号不可用时只报 ok=true + accounts=N', async () => {
  const { store } = setupBlocked();
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'mac' };
  const { server } = createGatewayServer({ cfg, logger, chat: async () => ({ text: 'x', meta: {} }), catalogClient: { list: async () => [] }, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const h = await (await fetch(base + '/health')).json();
    assert.equal(h.ok, false);
    assert.equal(h.status, 'all_accounts_unavailable');
    assert.equal(h.accounts, 2);
    assert.equal(h.availableAccounts, 0);
    assert.equal(h.usableAccounts, 0);
    assert.equal(h.manualVerificationAccounts, 2);
    assert.equal(h.allAccountsUnavailable, true);
    assert.deepEqual(h.accountStatus, { total: 2, enabled: 2, disabled: 0, parked: 0, usable: 0, available: 0, manualVerification: 2, coolingDown: 0, channelBlocked: 0, allUnavailable: true });
    assert.ok(!JSON.stringify(h).includes('sessionid'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test('iOS 离线会话包过期时线路在健康摘要中标记为 blocked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-health-ios-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = store.addAccount({ label: '助手', cookie: 'sessionid=ccc; z=3', profile: 'mac', primary: true });
  const bundleFile = path.join(dir, 'mobile-ios-test.json');
  fs.writeFileSync(bundleFile, JSON.stringify({
    version: 1,
    profile: 'ios',
    capturedAt: '2026-12-19T21:16:36+08:00',
    expiresAt: '2026-12-26T21:16:36+08:00',
  }), { mode: 0o600 });
  store.updateAccount(acc.id, {
    routes: [
      { profile: 'ios', label: 'iOS 离线通道', offlineFile: bundleFile },
      { profile: 'mac', label: 'Mac 官方通道' },
    ],
  });
  const now = Date.parse('2026-12-27T10:00:00Z');
  const summary = summarizeRouteAvailability(store, { file: store.paths.rateLimit, now });
  assert.deepEqual(summary, { totalRoutes: 2, usableRoutes: 1, blockedRoutes: 1, manualVerificationRoutes: 0 });
  const states = accountRouteStates(store.getAccount(acc.id), { file: store.paths.rateLimit, now });
  assert.equal(states.routes.find((r) => r.profile === 'ios').blocked, true);
  assert.equal(states.routes.find((r) => r.profile === 'ios').block.code, 'MOBILE_OFFLINE_PROFILE_EXPIRED');
  assert.equal(states.routes.find((r) => r.profile === 'mac').blocked, false);
});

test('账号可用性摘要：全部线路停用的挂起账号单独计数，不触发全部不可用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-health-parked-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const parked = store.addAccount({ label: '挂起号', cookie: 'sessionid=ppp; z=1', profile: 'mac' });
  store.updateAccount(parked.id, { routes: [{ profile: 'mac', label: 'Mac 官方通道' }] });
  store.updateAccount(parked.id, { routeEnabled: { profile: 'mac', enabled: false } });
  const active = store.addAccount({ label: '正常号', cookie: 'sessionid=aaa; x=1', profile: 'mac' });
  store.updateAccount(active.id, { routes: [{ profile: 'mac', label: 'Mac 官方通道' }] });
  const s = summarizeAccountAvailability(store);
  assert.equal(s.total, 2);
  assert.equal(s.enabled, 1);
  assert.equal(s.parked, 1);
  assert.equal(s.disabled, 0);
  assert.equal(s.usable, 1);
  assert.equal(s.coolingDown, 0);
  assert.equal(s.allUnavailable, false);
  assert.deepEqual(summarizeRouteAvailability(store, { file: store.paths.rateLimit }), {
    totalRoutes: 1, usableRoutes: 1, blockedRoutes: 0, manualVerificationRoutes: 0,
  });
});

test('/health 在全部账号主动挂起时返回 no_traffic_accounts，不报全部不可用', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-health-parked-all-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = store.addAccount({ label: '挂起号', cookie: 'sessionid=ppp; z=1', profile: 'mac', primary: true });
  store.updateAccount(acc.id, { routes: [{ profile: 'mac', label: 'Mac 官方通道' }] });
  store.updateAccount(acc.id, { routeEnabled: { profile: 'mac', enabled: false } });
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'mac' };
  const { server } = createGatewayServer({ cfg, logger, chat: async () => ({ text: 'x', meta: {} }), catalogClient: { list: async () => [] }, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const h = await (await fetch(base + '/health')).json();
    assert.equal(h.ok, true);
    assert.equal(h.status, 'no_traffic_accounts');
    assert.equal(h.allAccountsUnavailable, false);
    assert.equal(h.accountsEnabled, 0);
    assert.equal(h.parkedAccounts, 1);
    assert.equal(h.accountStatus.parked, 1);
    assert.equal(h.accountStatus.allUnavailable, false);
    const ready = await fetch(base + '/readyz');
    assert.equal(ready.status, 503);
    assert.equal((await ready.json()).status, 'no_traffic_accounts');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
