import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { buildIosBundleFromAccount, fetchAccountUidForSession, sessionIdFromCookieHeader } from '../src/cloud/mobile-route-session.mjs';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-ios-route-'));
}

function validTemplate() {
  return {
    version: 1,
    profile: 'ios',
    endpoint: 'https://api-normal.doubao.com/chat/completion',
    url: 'https://api-normal.doubao.com/chat/completion?uid=9999999999999999&device_id=9999999999999999',
    identity: { uid: '9999999999999999', deviceId: '9999999999999999', iid: '9999999999999998', klinkEgdi: 'K'.repeat(56), flowProcessId: '44145' },
    headers: {
      'User-Agent': 'Grace 16.2.1 rv:16020101 (iPad; iPadOS 15.7.7; zh_CN) Cronet',
      Cookie: 'sessionid=template-secret; uid_tt=template',
      'X-SS-Cookie': 'sessionid=template-secret; uid_tt=template',
      'x-Tt-Token': 'template-secret',
      'x-tt-passport-mfa-token': 'template-mfa-static',
      'bd-ticket-guard-client-data': 'template-tg',
    },
    ticketGuard: { algorithm: 'hmac-sha256', keyType: 'ree_ecdh_hmac', hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'template-ts-sign' },
    pbTemplateB64: Buffer.alloc(240, 3).toString('base64'),
    capturedAt: '2027-01-01T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
}

const sid = 'a'.repeat(32);
const cookie = `sessionid=${sid}; sessionid_ss=${sid}; uid_tt=user-cookie`;

test('iOS 线路生成：账号 Cookie 的 sessionid 作为 x-Tt-Token，使用共享模板材料并重建身份 query', async () => {
  const out = await buildIosBundleFromAccount({
    templateBundle: validTemplate(),
    cookieHeader: cookie,
    uid: '1234567890123456',
    now: Date.parse('2027-01-02T00:00:00.000Z'),
    ttlDays: 30,
  });
  assert.equal(out.bundle.headers['x-Tt-Token'], sid);
  assert.equal(out.bundle.headers.Cookie.includes(`sessionid=${sid}`), true);
  assert.equal(out.bundle.headers['X-SS-Cookie'], out.bundle.headers.Cookie);
  assert.equal(out.bundle.headers['x-tt-token-supplement'], '');
  assert.equal(out.bundle.headers['x-tt-passport-mfa-token'], 'template-mfa-static');
  assert.equal(out.bundle.pbTemplateB64, validTemplate().pbTemplateB64);
  assert.deepEqual(out.bundle.ticketGuard, validTemplate().ticketGuard);
  assert.equal(out.bundle.identity.uid, '1234567890123456');
  assert.notEqual(out.bundle.identity.deviceId, '9999999999999999');
  assert.notEqual(out.bundle.identity.iid, '9999999999999998');
  assert.equal(out.bundle.identity.klinkEgdi, 'K'.repeat(56));
  const u = new URL(out.bundle.url);
  assert.equal(u.searchParams.get('uid'), '1234567890123456');
  assert.equal(u.searchParams.get('device_id'), out.bundle.identity.deviceId);
  assert.equal(u.searchParams.get('iid'), out.bundle.identity.iid);
  assert.equal(u.searchParams.get('device_id') === '9999999999999999', false);
  assert.equal(out.bundle.expiresAt, '2027-02-01T00:00:00.000Z');
});

test('iOS 线路生成：缺少 sessionid 直接拒绝；账号信息接口返回无效登录态也拒绝', async () => {
  await assert.rejects(() => buildIosBundleFromAccount({ templateBundle: validTemplate(), cookieHeader: 'foo=bar', uid: '1234567890123456' }), /sessionid/);
  assert.equal(sessionIdFromCookieHeader('foo=bar').sessionId, '');
  let called = 0;
  await assert.rejects(() => fetchAccountUidForSession(cookie, {
    fetchImpl: async () => { called += 1; return { status: 200, async text() { return JSON.stringify({ data: { description: '登录已失效' } }); } }; },
  }), /登录态无效或已过期/);
  assert.equal(called, 1);
});

test('admin store：账号用当前登录态生成 iOS 线路（不导入离线包、不覆盖模板、权限 0600）', async () => {
  const dir = tempDir();
  const template = validTemplate();
  fs.writeFileSync(path.join(dir, 'mobile-ios.json'), JSON.stringify(template));
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const account = store.addAccount({ label: '新账号', cookie, profile: 'mac' });
  const fetchImpl = async (url) => {
    assert.ok(String(url).includes('/passport/account/info/v2/'));
    return { status: 200, async text() { return JSON.stringify({ data: { user_id_str: '2234567890123456' } }); } };
  };
  const res = await store.generateIosRouteFromAccount(account.id, {
    fetchImpl,
    now: Date.parse('2027-01-02T00:00:00.000Z'),
  });
  assert.equal(res.route.profile, 'ios');
  assert.equal(res.route.enabled, true);
  assert.equal(res.route.label, 'iOS 移动端通道');
  assert.equal(res.generated.offlineFile, `mobile-ios-${account.id.replace(/^acc_/, '').slice(0, 12)}.json`);
  // iOS 线路排在原有 Mac 线路前，Mac 仍保留为兜底
  assert.deepEqual(res.account.routes.map((r) => r.profile), ['ios', 'mac']);
  // 共享模板没有被覆盖
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'mobile-ios.json'), 'utf8')).identity.uid, '9999999999999999');
  // 独立线路文件为 0600，且登录态与身份匹配
  const file = path.join(dir, res.generated.offlineFile);
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777), 0o600);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.headers['x-Tt-Token'], sid);
  assert.equal(saved.headers.Cookie, cookie);
  assert.equal(saved.identity.uid, '2234567890123456');
  assert.equal(new URL(saved.url).searchParams.get('uid'), '2234567890123456');
  assert.deepEqual(saved.ticketGuard, template.ticketGuard);
  // 管理接口返回值与离线包列表均不泄漏 Cookie/sessionid/设备ID
  const safeRaw = JSON.stringify(res);
  for (const secret of [sid, 'template-secret', 'user-cookie']) assert.equal(safeRaw.includes(secret), false);
  const listed = store.listMobileOfflineBundles();
  const listedRaw = JSON.stringify(listed);
  for (const secret of [sid, 'template-secret', cookie]) assert.equal(listedRaw.includes(secret), false);
  // 重复生成复用同一个独立文件，不新建第二份、不动模板
  const again = await store.generateIosRouteFromAccount(account.id, { fetchImpl, now: Date.parse('2027-01-03T00:00:00.000Z') });
  assert.equal(again.generated.offlineFile, res.generated.offlineFile);
  assert.deepEqual(again.account.routes.map((r) => r.profile), ['ios', 'mac']);
});

test('admin store：已有 iOS 线路引用共享模板时，刷新只写独立文件，不覆盖 mobile-ios.json', async () => {
  const dir = tempDir();
  const template = validTemplate();
  fs.writeFileSync(path.join(dir, 'mobile-ios.json'), JSON.stringify(template));
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const account = store.addAccount({ label: '主账号', cookie, profile: 'mac' });
  store.updateAccount(account.id, { routes: [{ profile: 'mac', enabled: true }, { profile: 'ios', enabled: true, offlineFile: 'mobile-ios.json' }] });
  const res = await store.generateIosRouteFromAccount(account.id, {
    fetchImpl: async () => ({ status: 200, async text() { return JSON.stringify({ data: { user_id_str: '3234567890123456' } }); } }),
    now: Date.parse('2027-01-02T00:00:00.000Z'),
  });
  assert.notEqual(res.generated.offlineFile, 'mobile-ios.json');
  assert.equal(store.getAccount(account.id).routes.find((r) => r.profile === 'ios').offlineFile, res.generated.offlineFile);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'mobile-ios.json'), 'utf8')).identity.uid, '9999999999999999');
});
