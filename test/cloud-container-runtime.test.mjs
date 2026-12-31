import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { defaultMobileOfflineFile, resolveMobileOfflineFile } from '../src/cloud/mobile-offline.mjs';
import { defaultStateFile } from '../src/cloud/sessions.mjs';
import { defaultCookieFile } from '../src/cloud/cookies.mjs';
import { defaultRateLimitFile } from '../src/cloud/failover.mjs';
import { resolveRiskDbFile } from '../src/cloud/risk-ledger.mjs';

const logger = { log() {}, warn() {}, error() {} };
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function tmpDir(prefix = 'dcd-container-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function withServer(store, cfg = {}, fn) {
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: 'test-key', profile: 'mac', ...cfg },
    logger,
    chat: async () => ({ text: 'ok', meta: {} }),
    catalogClient: { list: async () => [] },
    adminStore: store,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('DCD_CONFIG_DIR 统一驱动全部运行数据路径', () => {
  const dataDir = path.join(os.tmpdir(), 'dcd-data');
  const env = { HOME: path.join(os.tmpdir(), 'old-home'), DCD_CONFIG_DIR: dataDir };
  assert.equal(defaultMobileOfflineFile('ios', env), path.join(dataDir, 'mobile-ios.json'));
  assert.equal(resolveMobileOfflineFile('mobile-ios-a.json', 'ios', env), path.join(dataDir, 'mobile-ios-a.json'));
  const absFile = path.join(os.tmpdir(), 'abs-mobile-ios.json');
  assert.equal(resolveMobileOfflineFile(absFile, 'ios', env), absFile);
  assert.equal(defaultStateFile(env), path.join(dataDir, 'sessions.json'));
  assert.equal(defaultCookieFile(env), path.join(dataDir, 'cookies.json'));
  assert.equal(defaultRateLimitFile(env), path.join(dataDir, 'risk-ledger.sqlite3'));
  assert.equal(resolveRiskDbFile('', env), path.join(dataDir, 'risk-ledger.sqlite3'));
});

test('/healthz 无鉴权存活；/readyz 按账号池返回 200/503；/health 带版本号', async () => {
  const dir = tmpDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  await withServer(store, { apiKey: 'test-key' }, async (base) => {
    const hz = await fetch(`${base}/healthz`);
    assert.equal(hz.status, 200);
    const hzBody = await hz.json();
    assert.equal(hzBody.ok, true);
    assert.equal(hzBody.version, pkg.version);

    const rz0 = await fetch(`${base}/readyz`);
    assert.equal(rz0.status, 503);
    const rz0Body = await rz0.json();
    assert.equal(rz0Body.ready, false);
    assert.equal(rz0Body.status, 'no_accounts');

    store.addAccount({ label: '主账号', cookie: 'sessionid=aaa; x=1', profile: 'mac', primary: true });
    const rz1 = await fetch(`${base}/readyz`);
    assert.equal(rz1.status, 200);
    const rz1Body = await rz1.json();
    assert.equal(rz1Body.ready, true);
    assert.equal(rz1Body.version, pkg.version);

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.version, pkg.version);
  });
});

test('migrate-config 将 accounts.json 中旧目录 offlineFile 改写为相对路径并按 0600 复制', () => {
  const root = tmpDir('dcd-migrate-');
  const src = path.join(root, 'old');
  const dst = path.join(root, 'data');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'config.json'), JSON.stringify({ gateway: { port: 18787 } }), { mode: 0o600 });
  fs.writeFileSync(path.join(src, 'mobile-ios-a.json'), JSON.stringify({ version: 1, profile: 'ios' }), { mode: 0o600 });
  fs.writeFileSync(path.join(src, 'accounts.json'), JSON.stringify({
    version: 1,
    accounts: [{
      id: 'acc_x',
      routes: [
        { profile: 'ios', offlineFile: path.join(src, 'mobile-ios-a.json') },
        { profile: 'mac' },
      ],
    }],
  }, null, 2), { mode: 0o600 });
  const script = fileURLToPath(new URL('../scripts/migrate-config.mjs', import.meta.url));
  const dry = JSON.parse(execFileSync(process.execPath, [script, '--from', src, '--to', dst], { encoding: 'utf8' }));
  assert.equal(dry.mode, 'dry-run');
  assert.equal(dry.offlinePathsRewritten, 1);
  assert.equal(fs.existsSync(dst), false);

  const applied = JSON.parse(execFileSync(process.execPath, [script, '--from', src, '--to', dst, '--apply'], { encoding: 'utf8' }));
  assert.equal(applied.ok, true);
  const migrated = JSON.parse(fs.readFileSync(path.join(dst, 'accounts.json'), 'utf8'));
  assert.equal(migrated.accounts[0].routes[0].offlineFile, 'mobile-ios-a.json');
  if (process.platform !== 'win32') assert.equal((fs.statSync(path.join(dst, 'accounts.json')).mode & 0o777), 0o600);
  assert.throws(() => execFileSync(process.execPath, [script, '--from', src, '--to', dst, '--apply'], { encoding: 'utf8', stdio: 'pipe' }));
});
