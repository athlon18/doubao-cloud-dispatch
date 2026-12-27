import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import {
  freshClientIdentity, normalizeAccountIdentity, publicIdentity, profileForSurface,
  backfillClientIdentity, isRegisteredClientIdentity,
} from '../src/cloud/identity.mjs';
import { buildQuery } from '../src/cloud/protocol.mjs';
import { dispatchWithFallback } from '../src/cloud/failover.mjs';
import { createQrLoginManager } from '../src/cloud/qr-login.mjs';
import { createAccountPoolChat } from '../src/gateway/account-pool.mjs';

const tempDir = (p = 'dcd-ident-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

function jsonResponse(data, setCookies = []) {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(data), { status: 200, headers });
}

function registeredIdentity(surface = 'mac-client') {
  return {
    ...freshClientIdentity(surface),
    deviceToken: `test-device-token-${Math.random().toString(16).slice(2)}`,
    deviceRegistered: true,
    registrationSource: 'desktop-device-register',
    registeredAt: new Date().toISOString(),
    deviceModel: surface === 'windows-client' ? 'PC' : 'MacBookPro17,1',
  };
}

function fakeDeviceRegistrar() {
  return async (surface) => registeredIdentity(surface);
}

test('账号身份：新身份每次独立生成，Mac/Windows 元数据成套且公开展示脱敏', () => {
  const mac1 = freshClientIdentity('mac-client', { now: 1000 });
  const mac2 = freshClientIdentity('mac-client', { now: 2000 });
  const win = freshClientIdentity('windows-client', { now: 3000 });
  assert.match(mac1.deviceId, /^\d{16}$/);
  assert.match(mac1.iid, /^\d{16}$/);
  assert.notEqual(mac1.deviceId, mac2.deviceId);
  assert.notEqual(mac1.iid, mac2.iid);
  assert.equal(mac1.profile, 'mac');
  assert.equal(mac1.fp, 'verify_' + mac1.deviceId);
  assert.equal(mac1.channel, 'mac_official');
  assert.equal(mac1.pcVersion, '2.42.12');
  assert.equal(mac1.runtimeVersion, '3.51.3');
  assert.equal(mac1.teaUuid, mac1.deviceId);
  assert.match(mac1.userAgent, /Chrome\/147\.0\.0\.0.*SamanthaDoubao\/2\.42\.12/);
  assert.equal(mac1.osType, 3);
  assert.match(mac1.userAgent, /Macintosh/);
  assert.equal(win.profile, 'desktop');
  assert.equal(win.channel, 'win');
  assert.equal(win.osType, 1);
  assert.match(win.userAgent, /Windows NT 10\.0/);
  assert.equal(profileForSurface('ipados'), 'ios');
  const pub = publicIdentity(mac1);
  assert.equal(pub.surface, 'mac-client');
  assert.equal(pub.label, 'Mac 客户端');
  assert.ok(!JSON.stringify(pub).includes(mac1.deviceId));
  assert.ok(!JSON.stringify(pub).includes(mac1.fp));
  assert.match(pub.deviceIdMasked, /…/);
  assert.match(mac1.webTabId, /^[0-9a-f-]{36}$/);
  assert.notEqual(mac1.webTabId, mac2.webTabId);
  assert.equal(mac1.browserLanguage, 'zh-CN');
  assert.equal(pub.hasWebTabId, true);
  assert.equal(pub.hasWebId, true);
  assert.equal(pub.hasTeaUuid, true);
  assert.ok(!JSON.stringify(pub).includes(mac1.webTabId));
  assert.ok(!JSON.stringify(pub).includes(mac1.teaUuid));
  assert.throws(() => normalizeAccountIdentity({ surface: 'weird-client' }), /invalid identity surface/);
});

test('账号存储：独立身份随账号持久化，安全视图脱敏，禁止改成与身份不匹配的 profile', () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') } });
  const identity = freshClientIdentity('mac-client');
  const created = store.addAccount({ label: 'Mac 号', cookie: 'sessionid=aaa', identity });
  assert.equal(created.profile, 'mac');
  assert.equal(created.identityBound, true);
  assert.equal(created.identity.surface, 'mac-client');
  assert.ok(!JSON.stringify(created).includes(identity.deviceId));
  const raw = store.getAccount(created.id);
  assert.equal(raw.identity.deviceId, identity.deviceId);
  assert.equal(raw.identity.iid, identity.iid);
  assert.throws(() => store.updateAccount(created.id, { profile: 'desktop' }), /does not match identity/);
  assert.equal(store.updateAccount(created.id, { profile: 'mac', label: 'Mac 号2' }).profile, 'mac');
  const freshWin = freshClientIdentity('windows-client');
  const switched = store.updateAccount(created.id, { identity: freshWin, profile: 'desktop', cookie: 'sessionid=bbb' });
  assert.equal(switched.profile, 'desktop');
  assert.equal(switched.identity.surface, 'windows-client');
  assert.equal(store.getAccount(created.id).identity.deviceId, freshWin.deviceId);
});

test('协议参数：buildQuery 优先使用账号绑定身份，不被全局 DCD_CLIENT_DEVICE_ID 覆盖', () => {
  const mac = registeredIdentity('mac-client');
  const qMac = buildQuery({ clientProfile: 'mac', accountIdentity: mac, env: { DCD_CLIENT_DEVICE_ID: 'global-id', DCD_CLIENT_IID: 'global-iid' } });
  assert.equal(qMac.device_id, mac.deviceId);
  assert.equal(qMac.iid, mac.iid);
  assert.equal(qMac.fp, mac.fp);
  assert.equal(qMac.channel, mac.channel);
  assert.equal(qMac.runtime_version, mac.runtimeVersion);
  const win = freshClientIdentity('windows-client');
  const qWin = buildQuery({ clientProfile: 'desktop', accountIdentity: win, env: { DCD_CLIENT_DEVICE_ID: 'global-id' } });
  assert.equal(qWin.device_id, win.deviceId);
  assert.equal(qWin.tea_uuid, win.teaUuid);
  assert.equal(qWin.tea_uuid, win.deviceId);
  assert.equal(qWin.web_id, win.webId);
  assert.match(win.webId, /^\d{19}$/);
  assert.notEqual(win.webId, win.deviceId);
  assert.equal(qWin.fp, win.fp);
  assert.equal(qWin.channel, win.channel);
  assert.equal(qWin.os, 'windows');
});

test('账号池：绑定身份的账号带上自己的身份，且锁定单一 profile 不回退到其它端', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') } });
  const mac = registeredIdentity('mac-client');
  const account = store.addAccount({ label: 'Mac', cookie: 'sessionid=aaa', identity: mac });
  const calls = [];
  const baseChat = async (args) => { calls.push(args); return { text: 'ok', meta: {} }; };
  const pooled = createAccountPoolChat({ baseChat, store, logger: { info() {}, warn() {}, error() {} }, minIntervalMs: 0 });
  const res = await pooled({ text: 'hi', model: 'm', cfg: { profile: 'auto', fallbackProfiles: ['desktop', 'mac', 'ios', 'android'] } });
  assert.equal(res.text, 'ok');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].accountId, account.id);
  assert.equal(calls[0].accountIdentity.deviceId, mac.deviceId);
  assert.equal(calls[0].cfg.profile, 'mac');
  assert.deepEqual(calls[0].cfg.fallbackProfiles, []);
});

test('dispatchWithFallback：绑定账号的单端链在限流后不会拿同一 Cookie 去套下一个端', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'rate.json');
  const mac = registeredIdentity('mac-client');
  const seen = [];
  const err = new Error('当前服务访问频繁');
  err.code = 710022002;
  await assert.rejects(() => dispatchWithFallback({
    text: 'hi', clientProfile: 'mac', fallbackProfiles: [], accountId: 'acc_x', accountIdentity: mac,
    rateLimitFile: file, noCooldown: true, now: 1000,
    dispatchImpl: async (args) => { seen.push({ profile: args.clientProfile, identity: args.accountIdentity }); throw err; },
  }), /710022002/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].profile, 'mac');
  assert.equal(seen[0].identity.deviceId, mac.deviceId);
});

test('扫码登录：Windows 客户端使用独立 Windows 身份与参数；新会话不复用全局 DCD_MAC_* 身份', async () => {
  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, headers: init.headers || {}, body: init.body });
    if (href.startsWith('https://www.doubao.com/client-login-modal')) {
      return jsonResponse({ ok: true }, ['ttwid=win-ttwid; Path=/']);
    }
    if (href.includes('/csrf_token/')) return jsonResponse({ data: { passport_csrf_token: 'csrf-win' }, message: 'success' }, ['passport_csrf_token=csrf-win; Path=/']);
    if (href.includes('/auth/get_oauth_token/')) return jsonResponse({ data: { error_code: 1, description: '会话过期' }, message: 'error' });
    if (href.includes('/biz_auth/')) return jsonResponse({ data: { access_token: 'anon' }, message: 'success' }, ['user_token=anon; Path=/']);
    if (href.includes('/get_qrcode/')) {
      return jsonResponse({ data: { error_code: 0, token: 'qr-win', qrcode: Buffer.from('png').toString('base64'), expire_time: Math.floor(Date.now() / 1000) + 300 }, message: 'success' });
    }
    throw new Error('unexpected url ' + href);
  };
  const oldDev = process.env.DCD_MAC_DEVICE_ID;
  const oldIid = process.env.DCD_MAC_IID;
  process.env.DCD_MAC_DEVICE_ID = '1111111111111111';
  process.env.DCD_MAC_IID = '2222222222222222';
  try {
    const manager = createQrLoginManager({ fetchImpl: fakeFetch, signer: false, deviceRegistrar: fakeDeviceRegistrar(), onConfirmed: () => ({}) });
    const a = await manager.start({ surface: 'windows-client', label: 'Win A' });
    const b = await manager.start({ surface: 'windows-client', label: 'Win B' });
    assert.equal(a.status, 'waiting_scan');
    assert.equal(b.status, 'waiting_scan');
    assert.equal(a.surface, 'windows-client');
    assert.equal(a.profile, 'desktop');
    const loginCalls = calls.filter((c) => c.href.startsWith('https://www.doubao.com/client-login-modal'));
    assert.equal(loginCalls.length, 2);
    assert.match(loginCalls[0].href, /[?&]channel=win/);
    assert.match(loginCalls[0].headers['User-Agent'], /Windows NT 10\.0.*SamanthaDoubao\/2\.41\.16/);
    const qrCalls = calls.filter((c) => c.href.includes('/get_qrcode/'));
    assert.equal(qrCalls.length, 2);
    const u1 = new URL(qrCalls[0].href); const u2 = new URL(qrCalls[1].href);
    assert.equal(u1.searchParams.get('aid'), '582478');
    assert.equal(u1.searchParams.get('os_type'), '1');
    assert.equal(u1.searchParams.get('terminal_type'), '1');
    assert.equal(u1.searchParams.get('device_platform'), 'desktop');
    assert.match(u1.searchParams.get('device_id') || '', /^\d{16}$/);
    assert.equal(u1.searchParams.get('did'), null);
    assert.match(u1.searchParams.get('fp') || '', /^verify_/);
    assert.equal(u1.searchParams.get('fp'), u1.searchParams.get('verifyFp'));
    assert.match(u2.searchParams.get('fp') || '', /^verify_/);
    assert.notEqual(u1.searchParams.get('fp'), u2.searchParams.get('fp'));
    assert.equal(qrCalls[0].headers['sec-ch-ua-platform'], '"Windows"');
    assert.match(qrCalls[0].headers['User-Agent'], /Windows NT 10\.0.*SamanthaDoubao\/2\.41\.16/);
    const loginUrl1 = new URL(loginCalls[0].href);
    const loginUrl2 = new URL(loginCalls[1].href);
    assert.notEqual(loginUrl1.searchParams.get('device_id'), '1111111111111111');
    assert.notEqual(loginUrl1.searchParams.get('iid'), '2222222222222222');
    assert.notEqual(loginUrl1.searchParams.get('device_id'), loginUrl2.searchParams.get('device_id'));
    assert.notEqual(loginUrl1.searchParams.get('iid'), loginUrl2.searchParams.get('iid'));
    assert.equal(loginUrl1.searchParams.get('fp'), 'verify_' + loginUrl1.searchParams.get('device_id'));
    assert.equal(loginUrl1.searchParams.get('tea_uuid'), loginUrl1.searchParams.get('device_id'));
    assert.match(loginUrl1.searchParams.get('web_id') || '', /^\d{19}$/);
    assert.notEqual(loginUrl1.searchParams.get('web_id'), loginUrl1.searchParams.get('device_id'));
  } finally {
    if (oldDev === undefined) delete process.env.DCD_MAC_DEVICE_ID; else process.env.DCD_MAC_DEVICE_ID = oldDev;
    if (oldIid === undefined) delete process.env.DCD_MAC_IID; else process.env.DCD_MAC_IID = oldIid;
  }
});

test('扫码登录：更新已有账号复用其身份，切换登录端则生成新身份', async () => {
  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, headers: init.headers || {}, body: init.body });
    if (href.startsWith('https://www.doubao.com/client-login-modal')) return jsonResponse({}, ['ttwid=t; Path=/']);
    if (href.includes('/csrf_token/')) return jsonResponse({ data: { passport_csrf_token: 'c' }, message: 'success' }, ['passport_csrf_token=c; Path=/']);
    if (href.includes('/auth/get_oauth_token/')) return jsonResponse({ data: { error_code: 1 }, message: 'error' });
    if (href.includes('/biz_auth/')) return jsonResponse({ data: { access_token: 'a' }, message: 'success' }, ['user_token=u; Path=/']);
    if (href.includes('/get_qrcode/')) return jsonResponse({ data: { error_code: 0, token: 't', qrcode: Buffer.from('png').toString('base64'), expire_time: Math.floor(Date.now() / 1000) + 300 }, message: 'success' });
    throw new Error('unexpected ' + href);
  };
  const manager = createQrLoginManager({ fetchImpl: fakeFetch, signer: false, deviceRegistrar: fakeDeviceRegistrar(), onConfirmed: () => ({}) });
  const mac = registeredIdentity('mac-client');
  const same = await manager.start({ surface: 'mac-client', identity: mac });
  assert.equal(same.surface, 'mac-client');
  const qr = calls.filter((c) => c.href.includes('/get_qrcode/'));
  const u1 = new URL(qr[0].href);
  assert.equal(u1.searchParams.get('aid'), '582478');
  assert.match(u1.searchParams.get('device_id') || '', /^\d{16}$/);
  assert.match(u1.searchParams.get('fp') || '', /^verify_/);
  const loginSame = new URL(calls.find((c) => c.href.startsWith('https://www.doubao.com/client-login-modal')).href);
  assert.equal(loginSame.searchParams.get('device_id'), mac.deviceId);
  assert.equal(loginSame.searchParams.get('iid'), mac.iid);
  assert.equal(loginSame.searchParams.get('fp'), mac.fp);
  assert.equal(loginSame.searchParams.get('tea_uuid'), mac.teaUuid);
  assert.equal(loginSame.searchParams.get('web_id'), mac.webId);
  assert.equal(loginSame.searchParams.get('tea_uuid'), mac.deviceId);
  calls.length = 0;
  const switched = await manager.start({ surface: 'windows-client', identity: mac });
  assert.equal(switched.surface, 'windows-client');
  const loginSwitched = new URL(calls.find((c) => c.href.startsWith('https://www.doubao.com/client-login-modal')).href);
  assert.notEqual(loginSwitched.searchParams.get('device_id'), mac.deviceId);
  assert.equal(loginSwitched.searchParams.get('channel'), 'win');
  const u2 = new URL(calls.find((c) => c.href.includes('/get_qrcode/')).href);
  assert.equal(u2.searchParams.get('aid'), '582478');
  assert.equal(u2.searchParams.get('os_type'), '1');
  assert.equal(u2.searchParams.get('terminal_type'), '1');
  assert.equal(u2.searchParams.get('device_platform'), 'desktop');
  assert.match(u2.searchParams.get('fp') || '', /^verify_/);
});


test('旧账号启动回填：webId/teaUuid 固化持久化，tea_uuid=deviceId 且版本同步到 2.42.12/3.51.3', () => {
  const dir = tempDir();
  const accountsPath = path.join(dir, 'accounts.json');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(accountsPath, JSON.stringify({
    version: 1,
    accounts: [{
      id: 'acc_legacy', label: '旧号', cookie: 'sessionid=legacy', enabled: true, primary: true,
      profile: 'mac', createdAt: '2026-12-20T00:00:00.000Z',
      identity: {
        surface: 'mac-client', platform: 'macos', profile: 'mac',
        deviceId: '1234567890123456', iid: '6543210987654321', fp: 'verify_1234567890123456',
        teaUuid: '6543210987654321', pcVersion: '2.40.20', runtimeVersion: '3.49.14',
        channel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.7727.149 Safari/537.36 SamanthaDoubao/2.40.20',
      },
    }],
  }), { mode: 0o600 });
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') } });
  const acc = store.getAccount('acc_legacy');
  assert.match(acc.identity.webId, /^\d{19}$/);
  assert.equal(acc.identity.teaUuid, '1234567890123456');
  assert.equal(acc.identity.pcVersion, '2.42.12');
  assert.equal(acc.identity.runtimeVersion, '3.51.3');
  assert.equal(acc.identity.samanthaRuntimeVersion, '3.51.3');
  assert.equal(acc.identity.channel, 'mac_official');
  assert.match(acc.identity.userAgent, /Chrome\/147\.0\.0\.0.*SamanthaDoubao\/2\.42\.12/);
  assert.match(acc.identity.webTabId, /^[0-9a-f-]{36}$/);
  assert.equal(acc.identity.browserLanguage, 'zh-CN');
  const onDisk = JSON.parse(fs.readFileSync(accountsPath, 'utf8')).accounts[0].identity;
  assert.equal(onDisk.webId, acc.identity.webId);
  assert.equal(onDisk.teaUuid, acc.identity.teaUuid);
  assert.equal(onDisk.webTabId, acc.identity.webTabId);
  assert.equal(onDisk.browserLanguage, 'zh-CN');
});

test('账号池 samantha：同一 sessionKey 固定粘住同一账号与身份，换会话才轮转，绝不跨账号复用 cookie/identity', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') } });
  const macA = freshClientIdentity('mac-client');
  const macB = freshClientIdentity('mac-client');
  const macC = freshClientIdentity('mac-client');
  const a = store.addAccount({ label: 'Mac A', cookie: 'sessionid=aaa', identity: macA, primary: true });
  const b = store.addAccount({ label: 'Mac B', cookie: 'sessionid=bbb', identity: macB });
  const c = store.addAccount({ label: 'Mac C', cookie: 'sessionid=ccc', identity: macC });
  const calls = [];
  const baseChat = async (args) => {
    calls.push({ accountId: args.accountId, cookies: args.cookies, identity: args.accountIdentity, sessionKey: args.sessionKey });
    return { text: 'ok', meta: { transport: 'samantha' } };
  };
  const pooled = createAccountPoolChat({ baseChat, store, logger: { info() {}, warn() {}, error() {} }, minIntervalMs: 0 });
  const cfg = { profile: 'auto', routingStrategy: 'round_robin', sessionStickyEnabled: true };
  await pooled({ text: 's1-1', model: 'm', cfg, sessionKey: 'sess-one' });
  await pooled({ text: 's1-2', model: 'm', cfg, sessionKey: 'sess-one' });
  await pooled({ text: 's2-1', model: 'm', cfg, sessionKey: 'sess-two' });
  assert.equal(calls[0].accountId, a.id);
  assert.equal(calls[1].accountId, a.id);
  assert.equal(calls[0].cookies, 'sessionid=aaa');
  assert.equal(calls[1].cookies, 'sessionid=aaa');
  assert.equal(calls[0].identity.deviceId, macA.deviceId);
  assert.equal(calls[1].identity.deviceId, macA.deviceId);
  assert.equal(calls[2].accountId, c.id);
  assert.equal(calls[2].cookies, 'sessionid=ccc');
  assert.equal(calls[2].identity.deviceId, macC.deviceId);
  assert.notEqual(macA.webId, macB.webId);
  assert.notEqual(macA.teaUuid, macB.teaUuid);
  assert.notEqual(macA.webTabId, macB.webTabId);
  assert.notEqual(macB.webId, macC.webId);
  assert.notEqual(macB.webTabId, macC.webTabId);
  assert.equal(store.getAccount(a.id).identity.webId, macA.webId);
  assert.equal(store.getAccount(b.id).identity.webId, macB.webId);
  assert.equal(store.getAccount(c.id).identity.webId, macC.webId);
});

test('Mac 账号身份隔离：不再读取宿主机 DCD_MAC_* 覆盖，各账号保留独立 deviceId/iid/fp', () => {
  const env = { DCD_MAC_DEVICE_ID: '2861383456918528', DCD_MAC_IID: '982284124832488' };
  const a = freshClientIdentity('mac-client');
  const b = freshClientIdentity('mac-client');
  const patchedA = backfillClientIdentity(a, { env });
  const patchedB = backfillClientIdentity(b, { env });
  assert.equal(patchedA.identity.deviceId, a.deviceId);
  assert.equal(patchedA.identity.iid, a.iid);
  assert.equal(patchedA.identity.fp, 'verify_' + a.deviceId);
  assert.equal(patchedA.identity.teaUuid, a.deviceId);
  assert.notEqual(patchedA.identity.deviceId, env.DCD_MAC_DEVICE_ID);
  assert.notEqual(patchedA.identity.deviceId, patchedB.identity.deviceId);
  assert.notEqual(patchedA.identity.iid, patchedB.identity.iid);
  // 缺设备标识的旧 Mac 身份不再本地随机伪造 DID/iid，也不再套用宿主机身份；留给扫码流程重新向官方注册。
  const legacy = backfillClientIdentity({ surface: 'mac-client', profile: 'mac' }, { env });
  assert.equal(legacy.identity.deviceId, undefined);
  assert.equal(legacy.identity.iid, undefined);
  assert.equal(legacy.identity.fp, undefined);
  assert.equal(legacy.identity.teaUuid, undefined);
  assert.equal(isRegisteredClientIdentity(legacy.identity), false);
});
