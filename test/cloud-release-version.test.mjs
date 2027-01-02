import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createReleaseVersionChecker, normalizeVersion, compareVersions, RELEASE_VERSION_SCHEMA,
} from '../src/cloud/release-version.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

function tempDir(prefix = 'dcd-release-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function releaseResponse(tag, overrides = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: tag,
      name: `${tag} — 测试发布`,
      html_url: `https://github.com/athlon18/doubao-cloud-dispatch/releases/tag/${tag}`,
      published_at: '2026-12-31T12:00:00Z',
      ...overrides,
    }),
  };
}

test('release-version：版本规范化与比较', () => {
  assert.equal(normalizeVersion('v0.6.0'), '0.6.0');
  assert.equal(normalizeVersion(' 2.43.6 '), '2.43.6');
  assert.equal(normalizeVersion('bad'), '');
  assert.equal(compareVersions('0.6.0', '0.6.0'), 0);
  assert.equal(compareVersions('0.7.0', '0.6.0'), 1);
  assert.equal(compareVersions('0.6.1', '0.6.0'), 1);
  assert.equal(compareVersions('0.6.0', '0.6.1'), -1);
  assert.equal(compareVersions('1.0.0', '1.0'), 0);
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.1'), 1);
  assert.equal(compareVersions('bad', '1.0.0'), null);
});

test('release-version：最新 Release 检查、缓存复用与旧缓存降级', async () => {
  const dir = tempDir();
  const cacheFile = path.join(dir, 'release-version-cache.json');
  let clock = Date.parse('2026-12-31T12:00:00Z');
  let calls = 0;
  let next = async () => { calls += 1; return releaseResponse('v0.7.0'); };
  const checker = createReleaseVersionChecker({
    cacheFile,
    fetchImpl: (...args) => next(...args),
    now: () => clock,
    ttlMs: 60_000,
    failureTtlMs: 30_000,
    timeoutMs: 500,
  });

  const initial = checker.snapshot('0.6.0');
  assert.equal(initial.schema, RELEASE_VERSION_SCHEMA);
  assert.equal(initial.currentVersion, '0.6.0');
  assert.equal(initial.latestVersion, null);
  assert.equal(initial.status, 'unknown');
  assert.equal(initial.stale, true);

  const first = await checker.check('0.6.0');
  assert.equal(calls, 1);
  assert.equal(first.currentVersion, '0.6.0');
  assert.equal(first.latestVersion, '0.7.0');
  assert.equal(first.status, 'update_available');
  assert.equal(first.updateAvailable, true);
  assert.equal(first.ahead, false);
  assert.equal(first.fetched, true);
  assert.equal(first.stale, false);
  assert.equal(first.source, 'github-releases');
  assert.match(first.releaseUrl, /^https:\/\/github\.com\/athlon18\/doubao-cloud-dispatch\/releases\/tag\/v0\.7\.0$/);
  assert.equal(fs.existsSync(cacheFile), true);
  const cachedRaw = fs.readFileSync(cacheFile, 'utf8');
  assert.ok(cachedRaw.includes('0.7.0'));
  assert.ok(!/cookie|token|device_id|sessionid/i.test(cachedRaw));

  const second = await checker.check('0.6.0');
  assert.equal(calls, 1);
  assert.equal(second.latestVersion, '0.7.0');
  assert.equal(second.fetched, undefined);

  // 重启后从磁盘缓存恢复，无需再次联网。
  const restarted = createReleaseVersionChecker({ cacheFile, fetchImpl: () => { throw new Error('should not fetch'); }, now: () => clock });
  const snap = restarted.snapshot('0.6.0');
  assert.equal(snap.latestVersion, '0.7.0');
  assert.equal(snap.status, 'update_available');
  assert.equal(snap.stale, false);

  // 缓存过期时先立即返回旧快照并后台刷新；网络失败后保留旧快照并带出错误，不阻塞概览。
  clock += 120_000;
  next = async () => { calls += 1; throw new Error('network down'); };
  const stale = await checker.check('0.6.0');
  assert.equal(calls, 2);
  assert.equal(stale.refreshing, true);
  assert.equal(stale.latestVersion, '0.7.0');
  await checker.waitForRefresh();
  const degraded = await checker.check('0.6.0');
  assert.equal(calls, 2);
  assert.equal(degraded.latestVersion, '0.7.0');
  assert.equal(degraded.status, 'update_available');
  assert.equal(degraded.stale, true);
  assert.match(degraded.error, /network down/);

  // 失败冷却期内不重复请求 GitHub。
  const throttled = await checker.check('0.6.0');
  assert.equal(calls, 2);
  assert.match(throttled.error, /network down/);

  // force 绕过冷却并更新到最新版本；当前版本等于最新版本时状态为已是最新。
  next = async () => { calls += 1; return releaseResponse('v0.7.0'); };
  const recovered = await checker.check('0.7.0', { force: true });
  assert.equal(calls, 3);
  assert.equal(recovered.status, 'up_to_date');
  assert.equal(recovered.updateAvailable, false);
  assert.equal(recovered.stale, false);
  assert.equal(recovered.error, undefined);

  // 当前版本高于公开 Release 时标记 ahead，但不提示升级。
  const ahead = await checker.check('0.8.0', { force: true });
  assert.equal(ahead.status, 'up_to_date');
  assert.equal(ahead.ahead, true);
  assert.equal(ahead.updateAvailable, false);

  // 刚校验过的缓存即使低于当前运行版本也不重复打 GitHub；超过复核间隔后才后台复查，
  // 复查完成后下次请求拿到新的公开版本。
  next = async () => { calls += 1; return releaseResponse('v0.8.0'); };
  const recentAhead = await checker.check('0.8.0');
  assert.equal(calls, 4);
  assert.equal(recentAhead.refreshing, undefined);
  assert.equal(recentAhead.ahead, true);
  clock += 6 * 60_000;
  const pendingHeal = await checker.check('0.8.0');
  assert.equal(calls, 5);
  assert.equal(pendingHeal.refreshing, true);
  assert.equal(pendingHeal.ahead, true);
  assert.equal(pendingHeal.fetched, undefined);
  await checker.waitForRefresh();
  const healed = await checker.check('0.8.0');
  assert.equal(calls, 5);
  assert.equal(healed.latestVersion, '0.8.0');
  assert.equal(healed.status, 'up_to_date');
  assert.equal(healed.ahead, false);
  assert.equal(healed.refreshing, undefined);
  const settled = await checker.check('0.8.0');
  assert.equal(calls, 5);
  assert.equal(settled.ahead, false);
});

test('release-version：当前版本持续高于公开 Release 时不会无限停在后台刷新', async () => {
  let clock = Date.parse('2027-01-02T08:00:00Z');
  let calls = 0;
  const checker = createReleaseVersionChecker({
    cacheFile: '',
    aheadRefreshMs: 60_000,
    ttlMs: 60 * 60_000,
    now: () => clock,
    fetchImpl: async () => { calls += 1; return releaseResponse('v0.21.6'); },
  });
  const first = await checker.check('0.22.4');
  assert.equal(calls, 1);
  assert.equal(first.status, 'up_to_date');
  assert.equal(first.ahead, true);
  assert.equal(first.updateAvailable, false);
  assert.equal(first.refreshing, undefined);

  const cached = await checker.check('0.22.4');
  assert.equal(calls, 1);
  assert.equal(cached.ahead, true);
  assert.equal(cached.refreshing, undefined);

  clock += 61_000;
  const rechecking = await checker.check('0.22.4');
  assert.equal(calls, 2);
  assert.equal(rechecking.ahead, true);
  assert.equal(rechecking.refreshing, true);
  await checker.waitForRefresh();

  const settled = await checker.check('0.22.4');
  assert.equal(calls, 2);
  assert.equal(settled.ahead, true);
  assert.equal(settled.status, 'up_to_date');
  assert.equal(settled.refreshing, undefined);
});

test('release-version：无缓存且接口失败返回 unknown，不伪造最新版本', async () => {
  let calls = 0;
  const checker = createReleaseVersionChecker({
    cacheFile: '',
    now: () => Date.parse('2026-12-31T12:00:00Z'),
    fetchImpl: async () => { calls += 1; return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) }; },
  });
  const res = await checker.check('0.6.0');
  assert.equal(calls, 1);
  assert.equal(res.latestVersion, null);
  assert.equal(res.status, 'unknown');
  assert.equal(res.updateAvailable, null);
  assert.match(res.error, /GitHub releases HTTP 404/);
  const again = await checker.check('0.6.0');
  assert.equal(calls, 1);
  assert.equal(again.status, 'unknown');
});

test('admin API：overview 带出 releaseVersion，/release-version 可刷新', async () => {
  const dir = tempDir('dcd-release-http-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-release-123456');
  store.saveGatewayConfig({ defaultModel: 'model-a', timeoutSec: 5, profile: 'desktop' });
  let latest = '0.6.0';
  let checkCalls = 0;
  const fakeChecker = {
    snapshot(currentVersion) {
      return {
        schema: RELEASE_VERSION_SCHEMA, currentVersion, latestVersion: latest,
        updateAvailable: compareVersions(latest, currentVersion) > 0,
        status: compareVersions(latest, currentVersion) > 0 ? 'update_available' : 'up_to_date',
        ahead: false, releaseUrl: `https://github.com/athlon18/doubao-cloud-dispatch/releases/tag/v${latest}`,
        checkedAt: '2026-12-31T12:00:00.000Z', source: 'github-releases', repo: 'athlon18/doubao-cloud-dispatch', stale: false,
      };
    },
    async check(currentVersion) {
      checkCalls += 1;
      return this.snapshot(currentVersion);
    },
  };
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop', timeoutSec: 5 };
  const { server } = createGatewayServer({
    cfg, logger: { log() {}, error() {}, warn() {} },
    chat: async () => ({ text: 'pong', meta: {} }),
    catalogClient: { async getCatalog() { return { botId: 'x', models: [], fetchedAt: Date.now() }; } },
    adminStore: store, releaseVersionChecker: fakeChecker,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await fetch(base + '/api/admin/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }),
    });
    assert.equal(login.status, 200);
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

    const overview = await (await fetch(base + '/api/admin/overview', { headers: { cookie } })).json();
    assert.equal(overview.version, pkgVersion);
    assert.equal(overview.releaseVersion.currentVersion, pkgVersion);
    assert.equal(overview.releaseVersion.latestVersion, '0.6.0');

    latest = '9.9.9';
    const refreshed = await (await fetch(base + '/api/admin/release-version?force=1', { headers: { cookie } })).json();
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.releaseVersion.latestVersion, '9.9.9');
    assert.equal(refreshed.releaseVersion.status, 'update_available');
    assert.equal(checkCalls, 1);

    const unauth = await fetch(base + '/api/admin/release-version');
    assert.equal(unauth.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
