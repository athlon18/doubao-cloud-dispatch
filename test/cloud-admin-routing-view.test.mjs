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
