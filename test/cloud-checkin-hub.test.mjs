import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCheckinHub } from '../src/checkin/hub.mjs';
import { normalizeCheckinProvider } from '../src/checkin/contract.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

function tempDir(prefix = 'dcd-checkin-hub-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakeProvider(id, title, calls) {
  return {
    id,
    title,
    short_title: title,
    description: `${title} provider`,
    icon: 'check',
    createService() {
      return {
        start() { calls.push(`start:${id}`); },
        stop() { calls.push(`stop:${id}`); },
        close() { calls.push(`close:${id}`); },
        statusView() { return { provider: id, ok: true }; },
      };
    },
    admin: {
      handle({ service, req, res, sub, sendJson }) {
        return sendJson(res, 200, { provider: id, sub, status: service.statusView() });
      },
    },
    cli: {
      run({ service, action, stdout }) {
        stdout(`${id}:${action}:${service.statusView().provider}`);
        return 0;
      },
    },
  };
}

async function login(base, token) {
  const res = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
  });
  assert.equal(res.status, 200);
  return String(res.headers.get('set-cookie') || '').split(';')[0];
}

async function getJson(base, cookie, pathname, init = {}) {
  const res = await fetch(base + pathname, {
    ...init,
    headers: { ...(init.headers || {}), cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  return { status: res.status, body: await res.json() };
}

test('签到提供方契约：校验 id/title，hub 可注册多提供方并统一生命周期', () => {
  assert.throws(() => normalizeCheckinProvider({ id: 'Bad ID', title: 'x' }), /id 非法/);
  assert.throws(() => normalizeCheckinProvider({ id: 'ok', title: '' }), /缺少 title/);
  const def = normalizeCheckinProvider({ id: 'workbuddy', title: 'WorkBuddy 签到', description: '未来接入' });
  assert.equal(def.icon, 'check');
  assert.equal(def.short_title, 'WorkBuddy 签到');

  const calls = [];
  const dir = tempDir();
  const hub = createCheckinHub({
    configDir: dir,
    logger: { log() {}, warn() {}, error() {} },
    providers: [fakeProvider('qoder', 'Qoder 签到', calls), fakeProvider('workbuddy', 'WorkBuddy 签到', calls)],
  });
  assert.deepEqual(hub.list().map((p) => p.id), ['qoder', 'workbuddy']);
  assert.equal(hub.has('workbuddy'), true);
  assert.equal(hub.get('none'), null);
  assert.equal(hub.getService('qoder').statusView().provider, 'qoder');
  assert.deepEqual(hub.start(), ['qoder', 'workbuddy']);
  hub.stop();
  hub.close();
  assert.deepEqual(calls, ['start:qoder', 'start:workbuddy', 'stop:qoder', 'stop:workbuddy', 'close:qoder', 'close:workbuddy']);
});

test('签到管理路由：/api/admin/checkin 列出提供方，按 provider 分发且兼容旧 /qoder 别名', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const logger = { log() {}, warn() {}, error() {} };
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' },
    logger, adminStore: store, chat: async () => ({ text: 'ok', meta: {} }),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = await login(base, adminToken);
    const providers = await getJson(base, cookie, '/api/admin/checkin');
    assert.equal(providers.status, 200);
    assert.equal(providers.body.providers.length, 3);
    assert.deepEqual(providers.body.providers.map((p) => p.id), ['qoder', 'doubao', 'workbuddy']);
    assert.equal(providers.body.providers[0].title, 'Qoder 签到');
    assert.equal(providers.body.providers[0].icon, 'qoder');
    assert.equal(providers.body.providers[0].schedule.reset_at, '10:00');
    assert.equal(providers.body.providers[0].schedule.run_at, '10:00');
    assert.equal(providers.body.providers[0].schedule.driver, 'service');
    assert.equal(providers.body.providers[1].title, '豆包签到');
    assert.equal(providers.body.providers[1].schedule.reset_at, '00:00');
    assert.equal(providers.body.providers[1].schedule.run_at, '00:05');
    assert.equal(providers.body.providers[1].schedule.driver, 'gateway');
    assert.equal(providers.body.providers[2].title, 'WorkBuddy 签到');
    assert.equal(providers.body.providers[2].schedule.reset_at, '00:00');
    assert.equal(providers.body.providers[2].schedule.run_at, '00:05');
    assert.equal(providers.body.providers[2].schedule.driver, 'hub');
    const workbuddy = await getJson(base, cookie, '/api/admin/checkin/workbuddy/status');
    assert.equal(workbuddy.status, 200);
    assert.equal(workbuddy.body.provider, 'workbuddy');
    assert.deepEqual(workbuddy.body.accounts, []);
    assert.equal(workbuddy.body.schedule.driver, 'hub');

    const doubao = await getJson(base, cookie, '/api/admin/checkin/doubao/status');
    assert.equal(doubao.status, 200);
    assert.equal(doubao.body.provider, 'doubao');
    assert.equal(doubao.body.today.length, 10);
    assert.deepEqual(doubao.body.accounts, []);
    assert.equal(doubao.body.stats.total, 0);
    assert.equal(doubao.body.schedule.reset_at, '00:00');
    assert.equal(doubao.body.scheduler.available, true);

    const generic = await getJson(base, cookie, '/api/admin/checkin/qoder/status');
    const legacy = await getJson(base, cookie, '/api/admin/qoder/status');
    assert.equal(generic.status, 200);
    assert.equal(legacy.status, 200);
    assert.equal(typeof generic.body.today, 'string');
    assert.deepEqual(generic.body.accounts, []);
    assert.deepEqual(legacy.body.accounts, []);
    assert.equal(legacy.body.timezone, generic.body.timezone);

    const unknown = await getJson(base, cookie, '/api/admin/checkin/not-exist/status');
    assert.equal(unknown.status, 404);
    assert.match(unknown.body.message, /未知签到提供方/);

    const added = await getJson(base, cookie, '/api/admin/checkin/qoder/accounts', {
      method: 'POST', body: JSON.stringify({ name: 'hub-pat', pat: 'pt-hubtest1234567890', realm: 'cn' }),
    });
    assert.equal(added.status, 200);
    assert.equal(added.body.name, 'hub-pat');
    const accounts = await getJson(base, cookie, '/api/admin/checkin/qoder/accounts');
    assert.equal(accounts.status, 200);
    assert.equal(accounts.body[0].credential, 'pt-hub***7890');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('新增 WorkBuddy 提供方无需修改网关/HTTP：通过 hub 注入即可用通用路由访问', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const logger = { log() {}, warn() {}, error() {} };
  const customHub = createCheckinHub({
    configDir: dir, logger,
    providers: [fakeProvider('workbuddy', 'WorkBuddy 签到', [])],
  });
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' },
    logger, adminStore: store, chat: async () => ({ text: 'ok', meta: {} }), checkinHub: customHub,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = await login(base, adminToken);
    const list = await getJson(base, cookie, '/api/admin/checkin');
    assert.deepEqual(list.body.providers.map((p) => p.id), ['workbuddy']);
    const res = await getJson(base, cookie, '/api/admin/checkin/workbuddy/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.provider, 'workbuddy');
    assert.equal(res.body.sub, '/status');
    assert.equal(res.body.status.ok, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    customHub.close();
  }
});
