import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { markProfileRateLimited } from '../src/cloud/failover.mjs';

const logger = { log() {}, error() {} };

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-routing-'));
}

const catalog = {
  async getCatalog() {
    return {
      botId: 'b',
      models: [{ id: 'model-a', name: 'Model A', modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: { total_window_size: '300000' } }],
      fetchedAt: Date.now(),
    };
  },
};

function accountRoutes() {
  return [
    { profile: 'ios', label: 'iOS 离线通道', offlineFile: 'ios.pb' },
    { profile: 'mac', label: 'Mac 官方通道' },
  ];
}

test('admin 后台：账号池真实分流展示 + 线路冷却状态（balanced）', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-routing-123456');
  const primary = store.addAccount({ label: '主账号', cookie: 'sessionid=primary-secret; a=1', primary: true });
  store.updateAccount(primary.id, { routes: accountRoutes() });
  const backup = store.addAccount({ label: '备用一号', cookie: 'sessionid=backup-secret; b=2' });
  store.updateAccount(backup.id, { routes: accountRoutes() });
  store.saveGatewayConfig({ routingStrategy: 'balanced' });
  store.saveAccountQuotaSnapshot(primary.id, { ok: true, totalRemaining: 100, fetchedAt: new Date().toISOString() });
  store.saveAccountQuotaSnapshot(backup.id, { ok: true, totalRemaining: 80, fetchedAt: new Date().toISOString() });

  // 冷却备用号的 ios 线路（profile 作用域：账号ID:profile），mac 线路保持可用。
  markProfileRateLimited('ios', { kind: 'rate_limit', code: 710022004, subtype: 'limit' }, {
    file: store.paths.rateLimit, accountId: backup.id, channel: 'ios:mobile-offline', scope: 'profile', cooldownMs: 60000,
  });

  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop' };
  const { server } = createGatewayServer({
    cfg,
    logger,
    chat: async () => { throw new Error('upstream'); },
    catalogClient: catalog,
    adminStore: store,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + '/api/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: adminToken }),
    });
    assert.equal(login.status, 200);
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];

    const accRes = await fetch(base + '/api/admin/accounts', { headers: { cookie } });
    assert.equal(accRes.status, 200);
    const body = await accRes.json();
    const raw = JSON.stringify(body);
    // 不泄漏 Cookie / sessionid 明文
    assert.ok(!raw.includes('primary-secret'));
    assert.ok(!raw.includes('backup-secret'));
    assert.ok(!/sessionid=[^"&]/.test(raw));

    // routing：balanced，主账号兜底不进日常池，备用账号加权占比 > 0
    assert.equal(body.routing.strategy, 'balanced');
    assert.equal(body.routing.primaryReserve, true);
    const primaryRoute = body.routing.accounts.find((x) => x.id === primary.id);
    assert.equal(primaryRoute.role, 'primary');
    assert.equal(primaryRoute.inDailyPool, false);
    assert.equal(primaryRoute.weight, null);
    assert.equal(primaryRoute.share, 0);
    const backupRoute = body.routing.accounts.find((x) => x.id === backup.id);
    assert.equal(backupRoute.role, 'backup');
    assert.equal(backupRoute.inDailyPool, true);
    assert.ok(backupRoute.share > 0);

    // routeSummary：4 条线路，ios 线路冷却 1 条，其余 3 条可用
    assert.deepEqual(body.routeSummary, { totalRoutes: 4, usableRoutes: 3, blockedRoutes: 1, manualVerificationRoutes: 0 });

    const backupAcc = body.accounts.find((x) => x.id === backup.id);
    const primaryAcc = body.accounts.find((x) => x.id === primary.id);
    assert.equal(backupAcc.accountBlock, null);
    assert.equal(primaryAcc.accountBlock, null);
    const ios = backupAcc.routes.find((r) => r.profile === 'ios');
    const mac = backupAcc.routes.find((r) => r.profile === 'mac');
    assert.equal(ios.blocked, true);
    assert.equal(ios.block.code, 710022004);
    assert.equal(ios.block.scope, 'profile');
    assert.ok(ios.block.remainingMs > 0);
    assert.equal(ios.block.accountId, backup.id);
    assert.equal(mac.blocked, false);
    assert.equal(mac.block, null);
    assert.equal(ios.offlineConfigured, true);

    // overview / status 都带 routeSummary
    const overview = await (await fetch(base + '/api/admin/overview', { headers: { cookie } })).json();
    assert.ok(overview.routeSummary);
    assert.equal(overview.routeSummary.totalRoutes, 4);
    const status = await (await fetch(base + '/api/admin/status', { headers: { cookie } })).json();
    assert.ok(status.routeSummary);
    assert.equal(status.routeSummary.blockedRoutes, 1);

    // /health 既有字段未被改动
    const health = await (await fetch(base + '/health')).json();
    assert.ok(health.accountStatus);
    assert.ok('usable' in health.accountStatus);
    assert.ok('total' in health.accountStatus);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('admin 后台：账号线路可停用最后一条并挂起，保留停用线路展示且不覆盖身份与 Cookie', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const account = store.addAccount({ label: '双线号', cookie: 'sessionid=secret-line; a=1', profile: 'mac' });
  store.updateAccount(account.id, { routes: accountRoutes() });
  const token = store.setAdminToken('test-admin-token-routes-toggle-123456');
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop' };
  const { server } = createGatewayServer({
    cfg, logger, chat: async () => { throw new Error('upstream'); }, catalogClient: catalog, adminStore: store,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + '/api/admin/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
    });
    assert.equal(login.status, 200);
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const api = async (url, init = {}) => fetch(base + url, {
      ...init, headers: { cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });

    const disabled = await api(`/api/admin/accounts/${account.id}`, {
      method: 'PATCH', body: JSON.stringify({ routeEnabled: { profile: 'ios', enabled: false } }),
    });
    assert.equal(disabled.status, 200);
    const disabledBody = await disabled.json();
    const iosDisabled = disabledBody.account.routes.find((r) => r.profile === 'ios');
    assert.equal(iosDisabled.enabled, false);
    assert.equal(iosDisabled.offlineConfigured, true);
    assert.ok(!JSON.stringify(disabledBody).includes('secret-line'));

    const listed = await (await api('/api/admin/accounts')).json();
    const row = listed.accounts.find((a) => a.id === account.id);
    assert.deepEqual(row.routes.map((r) => [r.profile, r.enabled]), [['ios', false], ['mac', true]]);
    assert.equal(listed.routeSummary.totalRoutes, 1);

    // 停用最后一条线路后账号仍留在池里，但网关派发不再选中它（挂起不接流量）。
    const last = await api(`/api/admin/accounts/${account.id}`, {
      method: 'PATCH', body: JSON.stringify({ routeEnabled: { profile: 'mac', enabled: false } }),
    });
    assert.equal(last.status, 200);
    const parkedBody = await last.json();
    assert.deepEqual(parkedBody.account.routes.map((r) => [r.profile, r.enabled]), [['ios', false], ['mac', false]]);
    assert.equal(store.getEnabledAccounts().some((a) => a.id === account.id), false);
    const parkedListed = await (await api('/api/admin/accounts')).json();
    assert.equal(parkedListed.routeSummary.totalRoutes, 0);
    const parkedRow = parkedListed.routing.accounts.find((x) => x.id === account.id);
    assert.equal(parkedRow.routable, false);
    assert.equal(parkedRow.inDailyPool, false);

    // 重新启用 ios，且原 Cookie / 离线配置没有被脱敏对象覆盖。
    const reenabled = await api(`/api/admin/accounts/${account.id}`, {
      method: 'PATCH', body: JSON.stringify({ routeEnabled: { profile: 'ios', enabled: true } }),
    });
    assert.equal(reenabled.status, 200);
    const reenabledMac = await api(`/api/admin/accounts/${account.id}`, {
      method: 'PATCH', body: JSON.stringify({ routeEnabled: { profile: 'mac', enabled: true } }),
    });
    assert.equal(reenabledMac.status, 200);
    const raw = store.getAccount(account.id);
    assert.equal(raw.cookieHeader.includes('secret-line'), true);
    assert.equal(raw.routes.find((r) => r.profile === 'ios').enabled, true);
    assert.equal(raw.routes.find((r) => r.profile === 'mac').enabled, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('admin 后台：账号可添加 iOS/Android 离线线路，离线包校验、过期与跨账号占用拦截', () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const bundle = (file, profile, expiresAt, extra = {}) => fs.writeFileSync(path.join(dir, file), JSON.stringify({
    version: 1, profile, capturedAt: '2027-01-01T00:00:00.000Z', expiresAt,
    identity: { uid: 'uid-secret-1234', deviceId: `dev-${profile}-secret`, iid: 'iid-secret' },
    headers: { Cookie: 'sessionid=top-secret; a=1', 'User-Agent': 'TestApp/1.0' },
    ...extra,
  }));
  bundle('mobile-ios-acc-alice.json', 'ios', '2099-01-01T00:00:00.000Z');
  bundle('mobile-android-acc-alice.json', 'android', '2099-01-01T00:00:00.000Z');
  bundle('mobile-ios-old.json', 'ios', '2020-01-01T00:00:00.000Z');

  const alice = store.addAccount({ label: 'Alice', cookie: 'sessionid=alice-secret', profile: 'mac' });
  const bob = store.addAccount({ label: 'Bob', cookie: 'sessionid=bob-secret', profile: 'mac' });

  const listed = store.listMobileOfflineBundles();
  assert.equal(listed.length, 3);
  assert.equal(JSON.stringify(listed).includes('top-secret'), false);
  assert.equal(JSON.stringify(listed).includes('dev-ios-secret'), false);
  const old = listed.find((b) => b.file === 'mobile-ios-old.json');
  assert.equal(old.expired, true);

  const added = store.updateAccount(alice.id, { routeAdd: { profile: 'ios', offlineFile: 'mobile-ios-acc-alice.json' } });
  assert.deepEqual(added.routes.map((r) => r.profile), ['mac', 'ios']);
  const ios = added.routes.find((r) => r.profile === 'ios');
  assert.equal(ios.label, 'iOS 离线通道');
  assert.equal(ios.offlineConfigured, true);
  assert.equal(ios.enabled, true);
  assert.equal(JSON.stringify(added).includes('top-secret'), false);
  assert.equal(JSON.stringify(added).includes('alice-secret'), false);
  const raw = store.getAccount(alice.id);
  assert.equal(raw.routes.find((r) => r.profile === 'ios').offlineFile, 'mobile-ios-acc-alice.json');
  assert.equal(raw.routes.find((r) => r.profile === 'ios').identity.profile, 'ios');

  assert.throws(() => store.updateAccount(alice.id, { routeAdd: { profile: 'ios', offlineFile: 'mobile-ios-acc-alice.json' } }), /已配置/);
  assert.throws(() => store.updateAccount(bob.id, { routeAdd: { profile: 'ios', offlineFile: 'mobile-ios-acc-alice.json' } }), /已用于账号/);
  assert.throws(() => store.updateAccount(bob.id, { routeAdd: { profile: 'ios', offlineFile: 'mobile-ios-old.json' } }), /已过期/);
  assert.throws(() => store.updateAccount(bob.id, { routeAdd: { profile: 'ios', offlineFile: '../mobile-ios-acc-alice.json' } }), /文件名/);
  assert.throws(() => store.updateAccount(bob.id, { routeAdd: { profile: 'ios', offlineFile: 'missing.json' } }), /不存在/);
  assert.throws(() => store.updateAccount(bob.id, { routeAdd: { profile: 'desktop' } }), /不能直接添加/);
  assert.throws(() => store.updateAccount(bob.id, { routeAdd: { profile: 'android', offlineFile: 'mobile-ios-acc-alice.json' } }), /不存在|无效/);

  const addedAndroid = store.updateAccount(bob.id, { routeAdd: { profile: 'android', offlineFile: 'mobile-android-acc-alice.json' } });
  assert.deepEqual(addedAndroid.routes.map((r) => r.profile), ['mac', 'android']);
  const android = addedAndroid.routes.find((r) => r.profile === 'android');
  assert.equal(android.label, 'Android 离线通道');
  assert.equal(android.offlineConfigured, true);
});
