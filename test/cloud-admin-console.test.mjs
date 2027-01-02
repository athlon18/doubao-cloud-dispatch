import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { runAdminCli } from '../src/admin/cli.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { freshClientIdentity } from '../src/cloud/identity.mjs';

const logger = { log() {}, error() {} };
const COOKIE = 'sessionid=secret-cookie-value; sid_guard=xyz';

function tempDir(prefix = 'dcd-admin-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakeDeviceRegistrar() {
  return async (surface) => ({
    ...freshClientIdentity(surface),
    deviceToken: `test-device-token-${Math.random().toString(16).slice(2)}`,
    deviceRegistered: true,
    registrationSource: 'desktop-device-register',
    registeredAt: new Date().toISOString(),
    deviceModel: surface === 'windows-client' ? 'PC' : 'MacBookPro17,1',
  });
}

function catalogRecorder() {
  const calls = [];
  const models = [{ id: 'model-a', name: 'Model A', modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: { total_window_size: '300000' } }];
  return {
    calls,
    async getCatalog(args = {}) {
      calls.push(args);
      return { botId: 'test-bot', models: models.map((m) => ({ ...m })), fetchedAt: Date.now() };
    },
  };
}

function readFrontendSource() {
  const root = new URL('../src/admin/', import.meta.url);
  let out = fs.readFileSync(new URL('ui.html', root), 'utf8');
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'web-dist') continue;
      const child = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) walk(child);
      else out += '\n' + fs.readFileSync(child, 'utf8');
    }
  };
  walk(new URL('web/', root));
  return out;
}

test('admin store：配置文件 0600、管理员令牌只存哈希、账号/密钥 CRUD 不泄漏 Cookie', () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  assert.equal(store.hasStoredConfig(), false);
  assert.equal(store.adminConfigured(), false);
  const token = store.setAdminToken('test-admin-token-123456');
  assert.equal(store.adminConfigured(), true);
  assert.equal(store.verifyAdmin('wrong'), false);
  assert.equal(store.verifyAdmin(token), true);
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(path.join(dir, 'config.json')).mode & 0o777), 0o600);
  const rawConfig = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  assert.ok(!rawConfig.includes(token));
  assert.ok(rawConfig.includes('scrypt$'));

  const session = store.createSessionToken(3600);
  assert.equal(store.verifySessionToken(session), true);
  assert.equal(store.verifySessionToken('v1.1.x.bad'), false);

  const acc = store.addAccount({ label: '主账号', cookie: COOKIE, primary: true });
  assert.equal(acc.hasSession, true);
  assert.equal(acc.cookieCount, 2);
  assert.ok(!JSON.stringify(acc).includes('secret-cookie-value'));
  const rawAccount = store.getAccount(acc.id);
  assert.equal(rawAccount.cookieHeader, 'sessionid=secret-cookie-value; sid_guard=xyz');
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(path.join(dir, 'accounts.json')).mode & 0o777), 0o600);
  assert.throws(() => store.addAccount({ label: 'bad', cookie: 'foo=bar' }), /sessionid/);
  const updated = store.updateAccount(acc.id, { cookie: 'sessionid=new-secret; a=b', label: '主号' });
  assert.equal(updated.label, '主号');
  assert.equal(updated.hasSession, true);
  assert.ok(!JSON.stringify(updated).includes('new-secret'));
  assert.equal(store.getAccount(acc.id).cookieHeader, 'sessionid=new-secret; a=b');

  const key = store.addKey({ label: 'codex' });
  assert.match(key.key, /^dcd_[A-Za-z0-9_-]{20,}$/);
  assert.equal(store.enabledApiKeys().includes(key.key), true);
  assert.equal(store.updateKey(key.id, { enabled: false }).key.enabled, false);
  assert.equal(store.enabledApiKeys().includes(key.key), false);
  assert.equal(store.removeKey(key.id), true);
  assert.equal(store.removeAccount(acc.id), true);
});

test('dcd CLI：setup 一键生成配置/令牌/密钥并导入旧 Cookie，doctor --offline 通过', async () => {
  const home = tempDir('dcd-cli-home-');
  const configDir = path.join(home, '.config', 'doubao-cloud-dispatch');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'cookies.json'), JSON.stringify({ sessionid: 'legacy-secret-cookie', extra: '1' }), { mode: 0o600 });
  const env = { ...process.env, HOME: home, DCD_CONFIG_DIR: configDir };
  delete env.DOUBAO_GATEWAY_API_KEY;
  delete env.DOUBAO_GATEWAY_API_KEY_FILE;
  const out = [];
  const err = [];
  const code = await runAdminCli(['setup', '--host', '127.0.0.1', '--port', '19999', '--timeout', '77'], { env, stdout: (l) => out.push(String(l)), stderr: (l) => err.push(String(l)) });
  assert.equal(code, 0);
  const text = out.join('\n');
  assert.match(text, /dcd_admin_[A-Za-z0-9_-]+/);
  assert.match(text, /dcd_[A-Za-z0-9_-]{20,}/);
  assert.match(text, /已导入豆包账号/);
  assert.ok(!text.includes('legacy-secret-cookie'));
  assert.equal(fs.existsSync(path.join(configDir, 'config.json')), true);
  assert.equal(fs.existsSync(path.join(configDir, 'accounts.json')), true);
  assert.equal(fs.existsSync(path.join(configDir, 'keys.json')), true);
  const store = createAdminStore({ configDir, env });
  assert.equal(store.getGatewayConfig().port, 19999);
  assert.equal(store.getGatewayConfig().timeoutSec, 77);
  assert.equal(store.listAccounts().length, 1);
  assert.equal(store.listKeys().keys.length, 1);
  const adminToken = text.match(/dcd_admin_[A-Za-z0-9_-]+/)[0];
  assert.equal(store.verifyAdmin(adminToken), true);

  const out2 = [];
  const code2 = await runAdminCli(['setup'], { env, stdout: (l) => out2.push(String(l)), stderr: () => {} });
  assert.equal(code2, 0);
  const text2 = out2.join('\n');
  assert.match(text2, /管理员令牌已存在/);
  assert.match(text2, /已有 1 个网关 API 密钥/);
  assert.equal(store.listKeys().keys.length, 1);
  assert.equal(store.listAccounts().length, 1);

  const out3 = [];
  const code3 = await runAdminCli(['accounts', 'add', '--label', '备用', '--cookie', 'sessionid=backup-cookie'], { env, stdout: (l) => out3.push(String(l)), stderr: () => {} });
  assert.equal(code3, 0);
  assert.equal(store.listAccounts().length, 2);
  assert.ok(!out3.join('\n').includes('backup-cookie'));
  const out4 = [];
  const code4 = await runAdminCli(['accounts', 'list'], { env, stdout: (l) => out4.push(String(l)), stderr: () => {} });
  assert.equal(code4, 0);
  assert.ok(!out4.join('\n').includes('backup-cookie'));
  assert.ok(!out4.join('\n').includes('legacy-secret-cookie'));

  const out5 = [];
  const code5 = await runAdminCli(['keys', 'add', '--label', 'ci'], { env, stdout: (l) => out5.push(String(l)), stderr: () => {} });
  assert.equal(code5, 0);
  assert.match(out5.join('\n'), /dcd_[A-Za-z0-9_-]{20,}/);
  assert.equal(store.listKeys().keys.length, 2);
  const out6 = [];
  const code6 = await runAdminCli(['config', 'set', '--default-model', 'model-x', '--profile', 'desktop', '--fallback-profiles', 'desktop,mac', '--timeout', '90'], { env, stdout: (l) => out6.push(String(l)), stderr: () => {} });
  assert.equal(code6, 0);
  assert.equal(store.getGatewayConfig().defaultModel, 'model-x');
  assert.deepEqual(store.getGatewayConfig().fallbackProfiles, ['desktop', 'mac']);
  assert.equal(store.getGatewayConfig().timeoutSec, 90);

  const out7 = [];
  const code7 = await runAdminCli(['doctor', '--offline'], { env, stdout: (l) => out7.push(String(l)), stderr: () => {} });
  assert.equal(code7, 0);
  assert.match(out7.join('\n'), /诊断完成：全部正常/);
});

test('管理后台 HTTP：登录会话、账号池、密钥鉴权、配置、状态与快速测试', async () => {
  const dir = tempDir('dcd-http-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  store.saveGatewayConfig({ defaultModel: 'model-a', timeoutSec: 5, profile: 'desktop' });
  const catalog = catalogRecorder();
  const chatCalls = [];
  const chat = async (args) => {
    chatCalls.push(args);
    return { text: 'pong', meta: { profile: 'fake', accountLabel: args.accountId || '' } };
  };
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop', timeoutSec: 5 };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: catalog, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(p, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && cookie) headers.cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { res, data, text };
  }
  try {
    const page = await api('/admin', { auth: false });
    assert.equal(page.res.status, 200);
    assert.match(page.text, /Doubao Cloud Dispatch/);
    const root = await fetch(base + '/', { redirect: 'manual' });
    assert.equal(root.status, 302);
    assert.equal(root.headers.get('location'), '/admin');

    assert.equal((await api('/api/admin/overview', { auth: false })).res.status, 401);
    assert.equal((await api('/api/admin/session', { auth: false })).data.authenticated, false);
    assert.equal((await api('/api/admin/login', { method: 'POST', body: { token: 'wrong' }, auth: false })).res.status, 401);
    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken }, auth: false });
    assert.equal(login.res.status, 200);
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];
    assert.match(cookie, /^dcd_admin=/);
    assert.equal((await api('/api/admin/session')).data.authenticated, true);

    const overview = await api('/api/admin/overview');
    assert.equal(overview.res.status, 200);
    assert.equal(overview.data.counts.accounts, 0);
    assert.equal(overview.data.gateway.defaultModel, 'model-a');
    assert.ok(!JSON.stringify(overview.data).includes(adminToken));

    // 未配置密钥前沿用旧行为：本机无鉴权。
    const modelsOpen = await api('/v1/models', { auth: false });
    assert.equal(modelsOpen.res.status, 200);
    assert.equal(modelsOpen.data.data[0].id, 'model-a');

    const added = await api('/api/admin/accounts', { method: 'POST', body: { label: '主账号', cookie: COOKIE } });
    assert.equal(added.res.status, 201);
    const accId = added.data.account.id;
    assert.ok(!added.text.includes('secret-cookie-value'));
    const list = await api('/api/admin/accounts');
    assert.equal(list.data.accounts.length, 1);
    assert.ok(!list.text.includes('secret-cookie-value'));

    const testAcc = await api(`/api/admin/accounts/${accId}/test`, { method: 'POST' });
    assert.equal(testAcc.data.ok, true);
    assert.equal(testAcc.data.modelCount, 1);
    assert.ok(catalog.calls.at(-1).account.cookieHeader.includes('secret-cookie-value'));

    const modelsAcct = await api('/api/admin/models');
    assert.equal(modelsAcct.res.status, 200);
    assert.equal(modelsAcct.data.models[0].id, 'model-a');
    assert.ok(catalog.calls.at(-1).account.cookieHeader.includes('secret-cookie-value'));

    const keyAdded = await api('/api/admin/keys', { method: 'POST', body: { label: 'codex' } });
    assert.equal(keyAdded.res.status, 201);
    const apiKey = keyAdded.data.key.key;
    assert.equal((await api('/v1/models', { auth: false })).res.status, 401);
    const authed = await fetch(base + '/v1/models', { headers: { authorization: `Bearer ${apiKey}` } });
    assert.equal(authed.status, 200);
    const keyId = keyAdded.data.key.id;
    const disabled = await api(`/api/admin/keys/${keyId}`, { method: 'PATCH', body: { enabled: false } });
    assert.equal(disabled.data.key.enabled, false);
    assert.equal((await fetch(base + '/v1/models', { headers: { authorization: `Bearer ${apiKey}` } })).status, 401);
    await api(`/api/admin/keys/${keyId}`, { method: 'PATCH', body: { enabled: true } });
    assert.equal((await fetch(base + '/v1/models', { headers: { authorization: `Bearer ${apiKey}` } })).status, 200);

    const cfgGet = await api('/api/admin/config');
    assert.equal(cfgGet.res.status, 200);
    assert.equal(cfgGet.data.gateway.timeoutSec, 5);
    const cfgPut = await api('/api/admin/config', { method: 'PUT', body: { gateway: { defaultModel: 'model-a', profile: 'desktop', timeoutSec: 42, fallbackProfiles: ['desktop'] } } });
    assert.equal(cfgPut.res.status, 200);
    assert.equal(cfgPut.data.gateway.timeoutSec, 42);
    assert.deepEqual(cfgPut.data.gateway.fallbackProfiles, ['desktop']);

    const quick = await api('/api/admin/test', { method: 'POST', body: { model: 'model-a', message: 'hello', system: '你是测试助手' } });
    assert.equal(quick.res.status, 200);
    assert.equal(quick.data.ok, true);
    assert.equal(quick.data.text, 'pong');
    assert.equal(quick.data.protocol, 'openai-chat-completions');
    assert.equal(quick.data.label, 'OpenAI Chat Completions');
    assert.equal(quick.data.endpoint, '/v1/chat/completions');
    assert.equal(quick.data.status, 200);
    assert.equal(quick.data.stream, false);
    assert.equal(quick.data.model, 'model-a');
    assert.ok(quick.data.durationMs >= 0);
    assert.equal(quick.data.meta.profile, 'fake');
    assert.equal(quick.data.meta.accountLabel, '主账号');
    assert.match(quick.data.raw, /pong/);
    assert.equal(chatCalls.length, 1);
    assert.equal(chatCalls[0].accountId, accId);
    assert.ok(chatCalls[0].cookies.includes('secret-cookie-value'));
    assert.match(chatCalls[0].text, /hello/);
    assert.match(chatCalls[0].text, /你是测试助手/);

    const quickResponses = await api('/api/admin/test', { method: 'POST', body: { model: 'model-a', protocol: 'openai-responses', message: 'hello responses', system: '响应协议系统提示' } });
    assert.equal(quickResponses.res.status, 200);
    assert.equal(quickResponses.data.ok, true);
    assert.equal(quickResponses.data.protocol, 'openai-responses');
    assert.equal(quickResponses.data.endpoint, '/v1/responses');
    assert.equal(quickResponses.data.text, 'pong');
    assert.equal(chatCalls.length, 2);
    assert.match(chatCalls[1].text, /响应协议系统提示/);

    const quickStream = await api('/api/admin/test', { method: 'POST', body: { model: 'model-a', protocol: 'anthropic-messages', message: 'stream hello', system: '流式系统提示', stream: true } });
    assert.equal(quickStream.res.status, 200);
    assert.match(String(quickStream.res.headers.get('content-type')), /text\/event-stream/);
    const streamEvents = String(quickStream.text).split(/\n\n/).map((b) => b.split(/\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')).filter(Boolean).map((x) => JSON.parse(x));
    assert.equal(streamEvents[0].type, 'start');
    assert.equal(streamEvents[0].protocol, 'anthropic-messages');
    assert.ok(streamEvents.some((e) => e.type === 'delta' && /pong/.test(e.text || '')));
    const doneEvt = streamEvents.find((e) => e.type === 'done');
    assert.ok(doneEvt);
    assert.equal(doneEvt.ok, true);
    assert.equal(doneEvt.protocol, 'anthropic-messages');
    assert.equal(doneEvt.endpoint, '/v1/messages');
    assert.equal(doneEvt.stream, true);
    assert.equal(doneEvt.status, 200);
    assert.match(doneEvt.text, /pong/);
    assert.equal(doneEvt.meta.profile, 'fake');
    assert.ok(doneEvt.meta.accountId);
    assert.ok(doneEvt.durationMs >= 0);
    assert.match(String(doneEvt.raw || ''), /event: message_start/);
    assert.equal(chatCalls.length, 3);
    assert.match(chatCalls[2].text, /流式系统提示/);

    const normalRes = await fetch(base + '/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'model-a', messages: [{ role: 'user', content: 'normal' }] }) });
    assert.equal(normalRes.status, 200);
    assert.equal(normalRes.headers.get('x-dcd-profile'), null);
    await normalRes.json();

    const status = await api('/api/admin/status');
    assert.equal(status.res.status, 200);
    assert.equal(status.data.stats[accId].requests, 4);
    assert.equal(status.data.stats[accId].successes, 4);
    assert.equal(status.data.stats[accId].lastError, '');
    assert.equal(status.data.availableAccounts, 1);
    assert.equal(status.data.manualVerificationAccounts, 0);
    assert.equal(status.data.allAccountsUnavailable, false);

    const logout = await api('/api/admin/logout', { method: 'POST' });
    assert.equal(logout.res.status, 200);
    cookie = String(logout.res.headers.get('set-cookie') || '').split(';')[0];
    const afterLogout = await api('/api/admin/overview');
    assert.equal(afterLogout.res.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('管理后台 HTTP：扫码登录创建/更新账号，接口不泄漏 Cookie', async () => {
  const dir = tempDir('dcd-http-qr-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  let pollStep = 0;
  const qrFetch = async (url, init = {}) => {
    const href = String(url);
    const json = (obj, setCookies = []) => {
      const headers = new Headers({ 'content-type': 'application/json' });
      for (const c of setCookies) headers.append('set-cookie', c);
      return new Response(JSON.stringify(obj), { status: 200, headers });
    };
    if (href === 'https://www.doubao.com/chat/login' || href === 'https://www.doubao.com/') return new Response('', { status: 302, headers: { location: '/chat/', 'set-cookie': 'ttwid=web-token-1; Path=/' } });
    if (href === 'https://www.doubao.com/chat/') return json({ ok: true });
    if (href.includes('/csrf_token')) return json({ data: { passport_csrf_token: 'csrf-qr-1' }, message: 'success' });
    if (href.includes('/anonymity_user/biz_auth/')) return json({ data: { access_token: 'anon-1' }, message: 'success' }, ['user_token=anon-user; Path=/', 'LARK_SUITE_ACCESS_TOKEN=anon-lark; Path=/']);
    if (href.includes('/passport/web/send_code/')) return json({ data: { error_code: 0, sms_code_key: 'sms-key-1' }, message: 'success' });
    if (href.includes('/passport/web/sms_login/')) return json({ data: { error_code: 0, redirect_url: 'https://www.doubao.com/passport/web/web_login_success/page?ticket=sms1' }, message: 'success' });
    if (href.includes('/get_qrcode')) return json({ data: { error_code: 0, token: 'token-qr-1', qrcode: Buffer.from('fake-png').toString('base64'), expire_time: Math.floor(Date.now() / 1000) + 300 }, message: 'success' });
    if (href.includes('/check_qrconnect')) {
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'csrf-qr-1');
      pollStep += 1;
      if (pollStep === 1) return json({ data: { error_code: 0, status: 'scanned' }, message: 'success' });
      return json({ data: { error_code: 0, status: 'confirmed', redirect_url: 'https://www.doubao.com/passport/web/web_login_success/page?ticket=1' }, message: 'success' });
    }
    if (href.includes('/web_login_success/page')) return new Response('', { status: 302, headers: { location: '/chat/', 'set-cookie': `sessionid=qr-secret-cookie-${pollStep}; Path=/; HttpOnly` } });
    return new Response('not found', { status: 404 });
  };
  const catalog = catalogRecorder();
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'auto', timeoutSec: 5 };
  const qrSigner = { ua: 'Fake-Mac-Client/1.0', async sign(url, init = {}) { return { url: `${url}${url.includes('?') ? '&' : '?'}a_bogus=fake-bogus`, method: 'GET', headers: init.headers || {} }; } };
  const { server } = createGatewayServer({ cfg, logger, chat: async () => ({ text: 'ok' }), catalogClient: catalog, adminStore: store, qrFetch, qrSigner, deviceRegistrar: fakeDeviceRegistrar() });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(p, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && cookie) headers.cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = null; }
    return { res, data, text };
  }
  try {
    assert.equal((await api('/api/admin/accounts/qr', { method: 'POST', body: { label: '扫码号' }, auth: false })).res.status, 401);
    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken }, auth: false });
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];

    const started = await api('/api/admin/accounts/qr', { method: 'POST', body: { label: '扫码号', enabled: true } });
    assert.equal(started.res.status, 200);
    assert.equal(started.data.status, 'waiting_scan');
    assert.match(started.data.qrImage, /^data:image\/png;base64,/);
    const sid = started.data.id;
    assert.ok(!started.text.includes('qr-secret-cookie'));

    const p1 = await api(`/api/admin/accounts/qr/${sid}`);
    assert.equal(p1.data.status, 'scanned');
    await new Promise((r) => setTimeout(r, 2100));
    const p2 = await api(`/api/admin/accounts/qr/${sid}`);
    assert.equal(p2.data.status, 'confirmed');
    assert.equal(p2.data.account.label, '扫码号');
    assert.ok(!p2.text.includes('qr-secret-cookie'));
    const accountId = p2.data.account.id;
    const list = await api('/api/admin/accounts');
    assert.equal(list.data.accounts.length, 1);
    assert.equal(list.data.accounts[0].hasSession, true);
    assert.ok(!list.text.includes('qr-secret-cookie'));
    assert.match(store.getAccount(accountId).cookieHeader, /sessionid=qr-secret-cookie-/);

    // 对已有账号扫码更新登录态
    pollStep = 0;
    const upd = await api('/api/admin/accounts/qr', { method: 'POST', body: { accountId, label: '扫码号' } });
    assert.equal(upd.res.status, 200);
    const u1 = await api(`/api/admin/accounts/qr/${upd.data.id}`);
    await new Promise((r) => setTimeout(r, 2100));
    const u2 = await api(`/api/admin/accounts/qr/${upd.data.id}`);
    assert.equal(u1.data.status, 'scanned');
    assert.equal(u2.data.status, 'confirmed');
    assert.equal(u2.data.mode, 'update');
    assert.equal(u2.data.account.id, accountId);
    assert.match(store.getAccount(accountId).cookieHeader, /sessionid=qr-secret-cookie-2/);
    assert.equal(store.listAccounts().length, 1);

    const diag = await api('/api/admin/qr/diagnostics');
    assert.equal(diag.res.status, 200);
    assert.ok(Array.isArray(diag.data.events));
    assert.ok(diag.data.events.some((e) => e.event === 'start-ok'));
    assert.ok(!diag.text.includes('token-qr-1'));
    assert.ok(!diag.text.includes('qr-secret-cookie'));

    const missing = await api('/api/admin/accounts/qr/not-a-session');
    assert.equal(missing.res.status, 404);

    const smsBad = await api('/api/admin/accounts/sms', { method: 'POST', body: { label: '手机号', mobile: '12345' }, auth: false });
    assert.equal(smsBad.res.status, 401);
    const smsStart = await api('/api/admin/accounts/sms', { method: 'POST', body: { label: '手机号', mobile: '13800138000' } });
    assert.equal(smsStart.res.status, 200);
    assert.equal(smsStart.data.status, 'code_sent');
    assert.equal(smsStart.data.mobile, '+86 138****8000');
    assert.ok(!smsStart.text.includes('13800138000'));
    const smsDone = await api(`/api/admin/accounts/sms/${smsStart.data.id}/verify`, { method: 'POST', body: { code: '123456' } });
    assert.equal(smsDone.res.status, 200);
    assert.equal(smsDone.data.status, 'confirmed');
    assert.equal(smsDone.data.account.label, '手机号');
    assert.ok(!smsDone.text.includes('qr-secret-cookie'));
    assert.equal(store.listAccounts().filter((a) => a.label === '手机号').length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('后台二维码 UI：约 50 秒自动刷新，scanned 确认阶段不换码', () => {
  const html = readFrontendSource();
  assert.match(html, /QR_AUTO_REFRESH_MS = 50000/);
  assert.match(html, /function scheduleQrAutoRefresh\(\)/);
  assert.match(html, /if \(view\.status === 'waiting_scan'\) \{[\s\S]*startQrSession\(payload, \{ autoRefresh: true \}\)/);
  assert.match(html, /status === 'scanned'[\s\S]*stopQrAutoRefresh\(\)/);
  assert.match(html, /约 50 秒后自动刷新/);
});

test('后台管理 UI：窄屏响应式、CSP 自包含与配置预览展开', () => {
  const html = readFrontendSource();
  const vm = fs.readFileSync(new URL('../src/admin/web/components/version-center/version-monitor-view.js', import.meta.url), 'utf8');
  assert.match(html, /\.stack\{display:grid;grid-template-columns:minmax\(0,1fr\)/);
  assert.match(html, /\.card-head\{[^}]*flex-wrap:wrap/);
  assert.match(html, /\.form-grid\.test-setup-grid\{grid-template-columns:1fr\}/);
  assert.match(html, /@media \(max-width:560px\)[\s\S]*?\.cb-selected\{flex-direction:column/);
  assert.ok(!html.includes('lf-flow-web-cdn.doubao.com'), '不应在 CSP 页面里引用外部 logo');
  assert.ok(!html.includes('qrLogoImg'));
  assert.match(html, /id="qrLogo"[^>]*>豆包 · 飞书</);
  assert.match(html, /id="cfgCliToggle"/);
  assert.match(html, /\.cfg-preview\.expanded\{max-height:none\}/);
  assert.match(html, /offlineConfigured \? ' <span class="badge">离线会话<\/span>'/);
  assert.match(vm, /toLocaleString\('zh-CN', \{ hour12: false \}\)/);
});

test('风控中心最近事件：每页 20 条分页并支持上一页/下一页', () => {
  const html = readFrontendSource();
  assert.match(html, /const RISK_EVENT_PAGE_SIZE = 20;/);
  assert.match(html, /function paintRiskEvents\(\)/);
  assert.match(html, /id="riskEventPager"/);
  assert.match(html, /id="riskEventRange"/);
  assert.match(html, /id="riskEventPageInfo"/);
  assert.match(html, /id="riskEventPrev"/);
  assert.match(html, /id="riskEventNext"/);
  assert.match(html, /riskEventPage\s*-=\s*1;\s*paintRiskEvents\(\)/);
  assert.match(html, /riskEventPage\s*\+=\s*1;\s*paintRiskEvents\(\)/);
  assert.match(html, /events\.slice\(start, start \+ RISK_EVENT_PAGE_SIZE\)/);
});
