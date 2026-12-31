import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { runAdminCli } from '../src/admin/cli.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { createAccountPoolChat } from '../src/gateway/account-pool.mjs';

const logger = { log() {}, error() {} };
const tempDir = (p = 'dcd-adv-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const catalog = {
  async getCatalog() {
    return { botId: 'b', models: [{ id: 'model-a', name: 'Model A', modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: { total_window_size: '300000' } }], fetchedAt: Date.now() };
  },
};

test('配置存储：流式/路由/协议/请求限制字段校验与默认值', () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const defaults = store.getGatewayConfig();
  assert.equal(defaults.streamEnabled, true);
  assert.equal(defaults.nonStreamEnabled, true);
  assert.equal(defaults.streamKeepaliveMs, 15000);
  assert.equal(defaults.chatStreamIncludeUsage, false);
  assert.equal(defaults.routingStrategy, 'round_robin');
  assert.equal(defaults.failoverEnabled, true);
  assert.equal(defaults.maxAccountAttempts, 0);
  assert.equal(defaults.cooldownSec, 0);
  assert.equal(defaults.enableResponses, true);
  assert.equal(defaults.enableChatCompletions, true);
  assert.equal(defaults.enableAnthropic, true);
  assert.equal(defaults.maxBodyMb, 20);

  const saved = store.saveGatewayConfig({
    streamEnabled: 'false', nonStreamEnabled: true, streamKeepaliveMs: '2500', chatStreamIncludeUsage: 'true',
    routingStrategy: 'priority', failoverEnabled: false, maxAccountAttempts: 3, cooldownSec: 90,
    enableResponses: false, enableChatCompletions: true, enableAnthropic: false, maxBodyMb: 5,
  });
  assert.equal(saved.streamEnabled, false);
  assert.equal(saved.streamKeepaliveMs, 2500);
  assert.equal(saved.chatStreamIncludeUsage, true);
  assert.equal(saved.routingStrategy, 'priority');
  assert.equal(saved.failoverEnabled, false);
  assert.equal(saved.maxAccountAttempts, 3);
  assert.equal(saved.cooldownSec, 90);
  assert.equal(saved.enableResponses, false);
  assert.equal(saved.enableAnthropic, false);
  assert.equal(saved.maxBodyMb, 5);
  assert.throws(() => store.saveGatewayConfig({ maxBodyMb: 0 }), /maxBodyMb/);
  assert.throws(() => store.saveGatewayConfig({ streamKeepaliveMs: -1 }), /streamKeepaliveMs/);
  assert.throws(() => store.saveGatewayConfig({ routingStrategy: 'random' }), /routingStrategy/);
  assert.throws(() => store.saveGatewayConfig({ streamEnabled: 'maybe' }), /streamEnabled/);
});

test('账号池管理：profile 覆盖、排序、批量启停/删除与主账号继承', () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa', primary: true, profile: 'desktop' });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=bbb', priority: 2 });
  const c = store.addAccount({ label: 'C', cookie: 'sessionid=ccc', priority: 3 });
  assert.equal(a.profile, 'desktop');
  assert.equal(b.profile, '');
  assert.throws(() => store.addAccount({ label: 'bad', cookie: 'sessionid=x', profile: 'weird' }), /profile/);
  assert.throws(() => store.updateAccount(b.id, { profile: 'weird' }), /profile/);

  const reordered = store.reorderAccounts([c.id, a.id, b.id]);
  assert.deepEqual(reordered.accounts.map((x) => x.label), ['C', 'A', 'B']);
  assert.equal(store.getAccount(c.id).primary, true);
  assert.equal(store.getAccount(a.id).primary, false);
  assert.equal(store.getAccount(c.id).priority, 0);
  assert.equal(store.getAccount(b.id).priority, 2);
  assert.throws(() => store.reorderAccounts([c.id, a.id]), /exactly once/);

  assert.equal(store.updateAccount(b.id, { profile: 'mac' }).profile, 'mac');
  assert.equal(store.updateAccount(b.id, { profile: '' }).profile, '');
  const disabled = store.batchUpdateAccounts([a.id, b.id], { enabled: false });
  assert.equal(disabled.updated, 2);
  assert.equal(store.getAccount(a.id).enabled, false);
  assert.equal(store.getAccount(b.id).enabled, false);
  assert.equal(store.getEnabledAccounts().length, 1);

  const removed = store.batchRemoveAccounts([c.id]);
  assert.deepEqual(removed.removed, [c.id]);
  assert.equal(store.listAccounts().length, 2);
  assert.equal(store.listAccounts()[0].primary, true);
  assert.throws(() => store.batchRemoveAccounts([c.id]), /not found/);
});

test('账号池路由：priority / round_robin、failover 开关、最大尝试数与账号 profile 覆盖', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa', primary: true, profile: 'mac' });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=bbb' });
  const c = store.addAccount({ label: 'C', cookie: 'sessionid=ccc' });

  store.saveGatewayConfig({ routingStrategy: 'priority', failoverEnabled: true, maxAccountAttempts: 2 });
  const calls = [];
  const base = async (args) => {
    calls.push(args);
    if (args.accountId === a.id || args.accountId === b.id) throw new Error('temporary upstream failure');
    return { text: 'ok', meta: {} };
  };
  const pooled = createAccountPoolChat({ baseChat: base, store, logger });
  await assert.rejects(() => pooled({ text: 'hi', model: 'm', cfg: { profile: 'auto', timeoutSec: 5 } }), /all accounts failed/);
  assert.deepEqual(calls.map((x) => x.accountId), [a.id, b.id]);
  assert.equal(calls[0].cfg.profile, 'mac');
  assert.equal(calls[0].cfg.timeoutSec, 5);
  assert.equal(calls[1].cfg.profile, 'auto');

  store.saveGatewayConfig({ maxAccountAttempts: 0, failoverEnabled: true });
  calls.length = 0;
  const res = await pooled({ text: 'hi', model: 'm', cfg: { profile: 'auto' } });
  assert.equal(res.meta.accountId, c.id);
  assert.equal(calls.length, 3);

  store.saveGatewayConfig({ failoverEnabled: false, maxAccountAttempts: 0 });
  calls.length = 0;
  await assert.rejects(() => pooled({ text: 'hi', model: 'm' }), /all accounts failed/);
  assert.deepEqual(calls.map((x) => x.accountId), [a.id]);

  store.saveGatewayConfig({ failoverEnabled: true, routingStrategy: 'priority' });
  calls.length = 0;
  const okBase = async (args) => { calls.push(args); return { text: 'ok', meta: {} }; };
  const priorityPool = createAccountPoolChat({ baseChat: okBase, store, logger });
  await priorityPool({ text: '1' }); await priorityPool({ text: '2' }); await priorityPool({ text: '3' });
  assert.deepEqual(calls.map((x) => x.accountId), [a.id, a.id, a.id]);

  calls.length = 0;
  store.saveGatewayConfig({ routingStrategy: 'round_robin' });
  const rrPool = createAccountPoolChat({ baseChat: okBase, store, logger });
  await rrPool({ text: '1' }); await rrPool({ text: '2' }); await rrPool({ text: '3' });
  assert.deepEqual(calls.map((x) => x.accountId), [a.id, b.id, c.id]);
});

test('CLI：config set 新高级参数与 accounts update/reorder', async () => {
  const home = tempDir('dcd-cli-adv-');
  const configDir = path.join(home, '.config', 'doubao-cloud-dispatch');
  const env = { ...process.env, HOME: home, DCD_CONFIG_DIR: configDir };
  const out = [];
  const run = async (argv) => { out.length = 0; const code = await runAdminCli(argv, { env, stdout: (l) => out.push(String(l)), stderr: () => {} }); return { code, text: out.join('\n') }; };
  assert.equal((await run(['setup'])).code, 0);
  const cliIn = await run(['config', 'set', '--stream-enabled', 'false', '--non-stream-enabled', 'true', '--stream-keepalive-ms', '1200', '--first-byte-timeout-sec', '30', '--stream-idle-timeout-sec', '40', '--routing-strategy', 'priority', '--failover-enabled', 'false', '--session-sticky-enabled', 'false', '--context-reuse-enabled', 'false', '--max-account-attempts', '2', '--zero-quota-weight', '2.5', '--cooldown-sec', '45', '--account-min-interval-ms', '800', '--enable-anthropic', 'false', '--max-body-mb', '8']);
  assert.equal(cliIn.code, 0);
  assert.match(cliIn.text, /firstByteTimeout=30s streamIdleTimeout=40s/);
  assert.match(cliIn.text, /zeroQuotaWeight=2\.5/);
  const cfg = createAdminStore({ configDir, env }).getGatewayConfig();
  assert.equal(cfg.streamEnabled, false);
  assert.equal(cfg.nonStreamEnabled, true);
  assert.equal(cfg.streamKeepaliveMs, 1200);
  assert.equal(cfg.firstByteTimeoutSec, 30);
  assert.equal(cfg.streamIdleTimeoutSec, 40);
  assert.equal(cfg.routingStrategy, 'priority');
  assert.equal(cfg.failoverEnabled, false);
  assert.equal(cfg.sessionStickyEnabled, false);
  assert.equal(cfg.contextReuseEnabled, false);
  assert.equal(cfg.maxAccountAttempts, 2);
  assert.equal(cfg.zeroQuotaWeight, 2.5);
  assert.equal(cfg.cooldownSec, 45);
  assert.equal(cfg.accountMinIntervalMs, 800);
  assert.equal(cfg.enableAnthropic, false);
  assert.equal(cfg.maxBodyMb, 8);
  const help = await run(['config', '--help']);
  assert.match(help.text, /--first-byte-timeout-sec <sec>/);
  assert.match(help.text, /--stream-idle-timeout-sec <sec>/);
  assert.match(help.text, /--zero-quota-weight <n>/);
  assert.equal((await run(['config', 'set', '--default-model', 'model-x', '--fallback-models', 'a,b', '--fallback-profiles', 'desktop,mac'])).code, 0);
  assert.equal((await run(['config', 'set', '--default-model', '', '--fallback-models', '', '--fallback-profiles', ''])).code, 0);
  const cleared = createAdminStore({ configDir, env }).getGatewayConfig();
  assert.equal(cleared.defaultModel, '');
  assert.deepEqual(cleared.fallbackModels, []);
  assert.deepEqual(cleared.fallbackProfiles, []);

  await run(['accounts', 'add', '--label', 'one', '--cookie', 'sessionid=one', '--primary', '--profile', 'desktop']);
  await run(['accounts', 'add', '--label', 'two', '--cookie', 'sessionid=two']);
  const two = (await run(['accounts', 'update', 'two', '--label', 'second', '--priority', '9', '--profile', 'mac'])).text;
  assert.match(two, /second/);
  assert.match(two, /profile=mac/);
  const store = createAdminStore({ configDir, env });
  const b = store.resolveAccountRef('second');
  assert.equal(b.priority, 9);
  assert.equal(b.profile, 'mac');
  await run(['accounts', 'reorder', 'second,one']);
  assert.deepEqual(store.listAccounts().map((x) => x.label), ['second', 'one']);
  assert.equal(store.getAccount(b.id).primary, true);
});

test('网关策略：流式/非流式开关、协议开关、请求体上限与强制 usage', async () => {
  const dir = tempDir('dcd-gw-pol-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  store.saveGatewayConfig({
    defaultModel: 'model-a', streamEnabled: false, nonStreamEnabled: true, enableAnthropic: false,
    maxBodyMb: 1, streamKeepaliveMs: 0, chatStreamIncludeUsage: true,
  });
  const chatCalls = [];
  const chat = async (args) => {
    chatCalls.push(args);
    if (typeof args.onEvent === 'function') args.onEvent({ type: 'text', state: { text: 'hello' } });
    return { text: 'hello', meta: { profile: 'desktop' } };
  };
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop' };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: catalog, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }) });
  const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
  async function putConfig(patch) {
    const res = await fetch(base + '/api/admin/config', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ gateway: patch }) });
    assert.equal(res.status, 200);
  }
  try {
    const health = await (await fetch(base + '/health')).json();
    assert.equal(health.streaming.enabled, false);
    assert.equal(health.streaming.keepaliveMs, 0);
    assert.deepEqual(health.protocols, ['openai-responses', 'openai-chat-completions']);

    const chatBody = { model: 'model-a', messages: [{ role: 'user', content: 'hi' }], stream: true };
    let res = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(chatBody) });
    let data = await res.json();
    assert.equal(res.status, 400);
    assert.equal(data.error.code, 'streaming_disabled');

    res = await fetch(base + '/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'model-a', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }) });
    data = await res.json();
    assert.equal(res.status, 404);
    assert.match(data.error.message, /disabled by gateway configuration/);

    await putConfig({ streamEnabled: true, nonStreamEnabled: false });
    res = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...chatBody, stream: false }) });
    data = await res.json();
    assert.equal(res.status, 400);
    assert.equal(data.error.code, 'non_streaming_disabled');

    res = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(chatBody) });
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    assert.match(text, /"usage"/);
    assert.match(text, /hello/);

    await putConfig({ streamEnabled: true, nonStreamEnabled: true });
    const big = JSON.stringify({ model: 'model-a', messages: [{ role: 'user', content: 'x'.repeat(1100000) }] });
    res = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: big });
    assert.equal(res.status, 413);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('管理后台 HTTP：账号批量启停/删除、排序与账号 profile 编辑', async () => {
  const dir = tempDir('dcd-http-adv-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const { server } = createGatewayServer({ cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, chat: async () => ({ text: 'ok' }), catalogClient: catalog, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }) });
  const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
  async function api(p, { method = 'GET', body } = {}) {
    const headers = { cookie };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + '/api/admin' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, data: JSON.parse(text), text };
  }
  try {
    const a = (await api('/accounts', { method: 'POST', body: { label: 'A', cookie: 'sessionid=aaa', profile: 'desktop' } })).data.account;
    const b = (await api('/accounts', { method: 'POST', body: { label: 'B', cookie: 'sessionid=bbb' } })).data.account;
    const c = (await api('/accounts', { method: 'POST', body: { label: 'C', cookie: 'sessionid=ccc' } })).data.account;
    assert.equal(a.profile, 'desktop');
    const patched = await api('/accounts/' + b.id, { method: 'PATCH', body: { profile: 'mac', label: 'B2' } });
    assert.equal(patched.data.account.profile, 'mac');
    assert.ok(!patched.text.includes('sessionid=bbb'));

    const reordered = await api('/accounts/reorder', { method: 'POST', body: { ids: [c.id, a.id, b.id] } });
    assert.equal(reordered.status, 200);
    assert.deepEqual(reordered.data.accounts.map((x) => x.id), [c.id, a.id, b.id]);
    assert.equal(reordered.data.accounts[0].primary, true);

    const disabled = await api('/accounts/batch', { method: 'POST', body: { ids: [a.id, b.id], action: 'disable' } });
    assert.equal(disabled.data.updated, 2);
    assert.equal((await api('/accounts')).data.accounts.filter((x) => x.enabled).length, 1);

    const removed = await api('/accounts/batch', { method: 'POST', body: { ids: [c.id], action: 'delete' } });
    assert.deepEqual(removed.data.removed, [c.id]);
    const list = await api('/accounts');
    assert.equal(list.data.accounts.length, 2);
    assert.equal(list.data.accounts.some((x) => x.primary), true);

    const clear = await api('/accounts/' + b.id + '/clear-cooldowns', { method: 'POST' });
    assert.equal(clear.status, 200);
    assert.equal(clear.data.ok, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
