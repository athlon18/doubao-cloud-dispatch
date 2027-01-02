import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { deriveAndroidSessionKey } from '../src/cloud/android-offline.mjs';
import {
  generateAndroidKeyhubEeInfo,
  buildKeyhubHandshakeRequest,
  maybeAutoRefreshAndroidBundleFile,
  needsAndroidEeRefresh,
  encryptAndroidEeKey,
  ANDROID_EE_LONG_ID,
  ANDROID_EE_REFRESH_MARGIN_MS,
} from '../src/cloud/android-keyhub.mjs';
import { buildAndroidBundleFromAccount } from '../src/cloud/android-route-session.mjs';

const HMAC_KEY = Buffer.alloc(16, 0x5a);
const AES_KEY = Buffer.alloc(16, 0x6b);
const UID = '1234567890123456';
const SID = 'b'.repeat(32);
const COOKIE = `sessionid=${SID}; sessionid_ss=${SID}; uid_tt=android-user`;
const UA = 'com.larus.nova/16020040 (Linux; U; Android 12; zh_CN; 2107119DC; Build/SKQ1.220213.001; Cronet/TTNetVersion:54e7c344 2026-11-26 QuicVersion:a02c7990 2026-11-23)';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-android-route-'));
}

function validTemplate() {
  return {
    version: 1,
    profile: 'android',
    endpoint: 'https://api0-normal-gl.doubao.com/chat/completion',
    url: 'https://api0-normal-gl.doubao.com/chat/completion?uid=9999999999999999&device_id=9999999999999999&iid=9999999999999998',
    identity: { uid: '9999999999999999', deviceId: '9999999999999999', iid: '9999999999999998', klinkEgdi: 'K'.repeat(56), flowProcessId: '' },
    headers: {
      Cookie: 'sessionid=template-secret; uid_tt=template',
      'X-Tt-Token': 'template-token-secret',
      'User-Agent': UA,
      'x-tt-e-t': 'stale-template-ticket',
    },
    android: {
      kdf: { hmacKeyB64: HMAC_KEY.toString('base64'), aesKeyB64: AES_KEY.toString('base64') },
      signer: { command: 'python3', args: ['scripts/android-dynamic-signer-cli.py', '--manifest', '/android-private/android_dynamic_profile_16.2.0.json'], cwd: '/app', timeoutMs: 30000 },
    },
  };
}

function b64uToBuf(s) { return Buffer.from(s, 'base64url'); }
function rawPublicKey(pub) {
  const jwk = pub.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), b64uToBuf(jwk.x), b64uToBuf(jwk.y)]);
}
function publicKeyFromRaw(raw) {
  return crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33, 65).toString('base64url') }, format: 'jwk' });
}
function hkdf32(shared, salt, info) {
  return Buffer.from(crypto.hkdfSync('sha256', shared, salt, Buffer.from(info, 'ascii'), 32));
}

/** 模拟 keyhub + passport account/info，并校验握手请求字段与 ECDSA 签名。 */
function makeMockFetch({ uid = UID } = {}) {
  const calls = [];
  const issued = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, headers: init.headers || {} });
    if (u.includes('/passport/account/info/v2/')) {
      return { status: 200, async text() { return JSON.stringify({ data: { user_id_str: uid } }); } };
    }
    if (u === 'https://keyhub.zijieapi.com/handshake') {
      const headers = init.headers || {};
      assert.equal(headers.cookie, undefined);
      assert.equal(headers['x-tt-token'], undefined);
      const req = JSON.parse(String(init.body || '{}'));
      assert.equal(req.app_id, '482431');
      assert.equal(req.version, 2);
      assert.equal(req.key_shares[0].curve, 'secp256r1');
      const clientPubRaw = Buffer.from(req.key_shares[0].pubkey, 'base64');
      assert.equal(clientPubRaw.length, 65);
      assert.equal(crypto.verify('sha256', Buffer.from(String(init.body), 'utf8'), publicKeyFromRaw(clientPubRaw), Buffer.from(String(headers['x-tt-s-sign'] || ''), 'base64')), true);
      const { publicKey: serverPub, privateKey: serverPriv } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const shared = crypto.diffieHellman({ privateKey: serverPriv, publicKey: publicKeyFromRaw(clientPubRaw) });
      const clientRandom = Buffer.from(req.random, 'base64');
      const serverRandom = crypto.randomBytes(32);
      const salt = Buffer.concat([clientRandom, serverRandom]);
      issued.push({
        did: req.did,
        keyShort: hkdf32(shared, salt, '4e30514609050cd3'),
        keyLong: hkdf32(shared, salt, 'cab4ac74f61b5835'),
      });
      const obj = {
        version: 2,
        cipher_suite: 4097,
        key_share: { pubkey: rawPublicKey(serverPub).toString('base64') },
        random: serverRandom.toString('base64'),
        ticket: 'T'.repeat(192),
        ticket_exp: 10800,
        ticket_long: 'L'.repeat(192),
        ticket_long_exp: 259200,
      };
      return { status: 200, async text() { return JSON.stringify(obj); } };
    }
    throw new Error(`unexpected fetch: ${u}`);
  };
  return { fetchImpl, calls, issued };
}

test('Android keyhub：支持按接口覆盖 app_id 与 UA（小豆独立 App 1068172）', () => {
  const req = buildKeyhubHandshakeRequest({
    did: '1234567890123457',
    nowMs: Date.parse('2027-01-02T00:00:00.000Z'),
    appId: '1068172',
    userAgent: 'com.larus.doubaom/15090040 (Linux; U; Android 12; zh_CN)',
  });
  assert.equal(req.payload.app_id, '1068172');
  assert.equal(req.payload.did, '1234567890123457');
  assert.equal(req.headers['user-agent'], 'com.larus.doubaom/15090040 (Linux; U; Android 12; zh_CN)');
  assert.equal(typeof req.headers['x-tt-s-sign'], 'string');
  assert.ok(req.headers['x-tt-s-sign'].length > 20);
});

test('Android keyhub：纯协议握手字段/签名正确，HKDF 短长票密钥可解出且封装为 ee.info key', async () => {
  const now = Date.parse('2027-01-02T00:00:00.000Z');
  const { fetchImpl, calls, issued } = makeMockFetch();
  const out = await generateAndroidKeyhubEeInfo({
    did: '1234567890123457',
    uid: UID,
    hmacKeyB64: HMAC_KEY.toString('base64'),
    aesKeyB64: AES_KEY.toString('base64'),
    fetchImpl,
    nowMs: now,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://keyhub.zijieapi.com/handshake');
  assert.equal(issued.length, 1);
  assert.equal(issued[0].did, '1234567890123457');
  assert.equal(out.entries.length, 2);
  const short = out.entries.find((e) => e.id === `${UID}+chat_complet`);
  const long = out.entries.find((e) => e.id === ANDROID_EE_LONG_ID);
  assert.ok(short && long);
  assert.equal(short.type, 1);
  assert.equal(short.ticket, 'T'.repeat(192));
  assert.equal(long.type, 2);
  assert.equal(long.ticket, 'L'.repeat(192));
  assert.equal(short.r_exp, 10800);
  assert.equal(long.r_exp, 259200);
  assert.equal(short.expire, Math.floor(now / 1000) + 10800);
  assert.equal(long.expire, Math.floor(now / 1000) + 259200);
  assert.deepEqual(deriveAndroidSessionKey(short.key, HMAC_KEY, AES_KEY), issued[0].keyShort);
  assert.deepEqual(deriveAndroidSessionKey(long.key, HMAC_KEY, AES_KEY), issued[0].keyLong);
  assert.equal(JSON.stringify(out.meta).includes('T'.repeat(20)), false);
  assert.equal(JSON.stringify(out.meta).includes('L'.repeat(20)), false);
});

test('Android 线路生成：账号 sessionid 作 X-Tt-Token，独立设备身份 + 重建 query + 自动刷新 ee.info', async () => {
  const now = Date.parse('2027-01-02T00:00:00.000Z');
  const { fetchImpl, issued } = makeMockFetch();
  const out = await buildAndroidBundleFromAccount({
    templateBundle: validTemplate(),
    cookieHeader: COOKIE,
    uid: UID,
    fetchImpl,
    now,
    ttlDays: 30,
  });
  assert.equal(out.bundle.profile, 'android');
  assert.equal(out.bundle.headers.Cookie, COOKIE);
  assert.equal(out.bundle.headers['X-Tt-Token'], SID);
  assert.equal(out.bundle.identity.uid, UID);
  assert.notEqual(out.bundle.identity.deviceId, '9999999999999999');
  assert.notEqual(out.bundle.identity.iid, '9999999999999998');
  assert.match(out.bundle.identity.deviceId, /^\d{16}$/);
  assert.equal(out.bundle.identity.klinkEgdi, 'K'.repeat(56));
  assert.equal(issued.length, 1);
  assert.equal(issued[0].did, out.bundle.identity.deviceId);
  const u = new URL(out.bundle.url);
  assert.equal(u.searchParams.get('uid'), UID);
  assert.equal(u.searchParams.get('device_id'), out.bundle.identity.deviceId);
  assert.equal(u.searchParams.get('iid'), out.bundle.identity.iid);
  assert.equal(u.searchParams.get('device_id') === '9999999999999999', false);
  assert.equal(out.bundle.android.autoRefresh, true);
  assert.equal(out.bundle.android.eeInfo.length, 2);
  assert.equal(out.bundle.android.eeInfo[0].id, `${UID}+chat_complet`);
  assert.equal(out.bundle.android.eeInfo[1].id, ANDROID_EE_LONG_ID);
  assert.equal(out.bundle.android.signer.cwd, '/app');
  assert.equal(out.bundle.expiresAt, '2027-02-01T00:00:00.000Z');
});

test('Android 线路生成：缺少 sessionid 直接拒绝；模板缺 keyhub/签名材料时明确报错', async () => {
  await assert.rejects(() => buildAndroidBundleFromAccount({
    templateBundle: validTemplate(),
    cookieHeader: 'foo=bar',
    uid: UID,
  }), /sessionid/);
  const missingKdf = validTemplate();
  delete missingKdf.android.kdf;
  await assert.rejects(() => buildAndroidBundleFromAccount({
    templateBundle: missingKdf,
    cookieHeader: COOKIE,
    uid: UID,
  }), /KDF/);
});

test('admin store：账号用当前登录态一键生成 Android 线路（无需离线包、复用文件、模板不覆盖、接口脱敏）', async () => {
  const dir = tempDir();
  const template = validTemplate();
  fs.writeFileSync(path.join(dir, 'mobile-android.json'), JSON.stringify(template));
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const account = store.addAccount({ label: '新账号', cookie: COOKIE, profile: 'mac' });
  const { fetchImpl } = makeMockFetch({ uid: UID });
  const res = await store.generateAndroidRouteFromAccount(account.id, {
    fetchImpl,
    now: Date.parse('2027-01-02T00:00:00.000Z'),
  });
  assert.equal(res.route.profile, 'android');
  assert.equal(res.route.enabled, true);
  assert.equal(res.route.label, 'Android 移动端通道');
  assert.equal(res.generated.offlineFile, `mobile-android-${account.id.replace(/^acc_/, '').slice(0, 12)}.json`);
  assert.deepEqual(res.account.routes.map((r) => r.profile), ['android', 'mac']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'mobile-android.json'), 'utf8')).identity.uid, '9999999999999999');
  const file = path.join(dir, res.generated.offlineFile);
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777), 0o600);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.headers['X-Tt-Token'], SID);
  assert.equal(saved.headers.Cookie, COOKIE);
  assert.equal(saved.identity.uid, UID);
  assert.equal(saved.android.autoRefresh, true);
  assert.equal(saved.android.eeInfo.length, 2);
  assert.equal(new URL(saved.url).searchParams.get('uid'), UID);
  const safeRaw = JSON.stringify(res);
  for (const secret of [SID, COOKIE, 'template-secret', 'template-token-secret']) assert.equal(safeRaw.includes(secret), false);
  const listedRaw = JSON.stringify(store.listMobileOfflineBundles());
  for (const secret of [SID, COOKIE]) assert.equal(listedRaw.includes(secret), false);
  // 重复生成复用同一个独立文件，不新建第二份、不动模板
  const again = await store.generateAndroidRouteFromAccount(account.id, {
    fetchImpl,
    now: Date.parse('2027-01-03T00:00:00.000Z'),
  });
  assert.equal(again.generated.offlineFile, res.generated.offlineFile);
  assert.deepEqual(again.account.routes.map((r) => r.profile), ['android', 'mac']);
});

test('admin store：已有 iOS 线路时 Android 排在 iOS 之后、Mac 之前', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'mobile-android.json'), JSON.stringify(validTemplate()));
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const account = store.addAccount({ label: '多端账号', cookie: COOKIE, profile: 'mac' });
  store.updateAccount(account.id, { routes: [{ profile: 'ios', enabled: true, offlineFile: 'mobile-ios-x.json' }, { profile: 'mac', enabled: true }] });
  const { fetchImpl } = makeMockFetch();
  const res = await store.generateAndroidRouteFromAccount(account.id, { fetchImpl, now: Date.parse('2027-01-02T00:00:00.000Z') });
  assert.deepEqual(res.account.routes.map((r) => r.profile), ['ios', 'android', 'mac']);
});

test('Android 线路模板缺失时返回 409 明确提示', async () => {
  const dir = tempDir();
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const account = store.addAccount({ label: '新账号', cookie: COOKIE, profile: 'mac' });
  await assert.rejects(() => store.generateAndroidRouteFromAccount(account.id, { fetchImpl: makeMockFetch().fetchImpl }), (e) => e.statusCode === 409 && /Android 签名模板/.test(e.message));
});

test('Android ee.info 自动刷新：临近过期时向 keyhub 重新握手并写回 0600 文件，保留线路 expiresAt', async () => {
  const dir = tempDir();
  const now = Date.parse('2027-01-02T00:00:00.000Z');
  const file = path.join(dir, 'mobile-android-refresh.json');
  const bundle = {
    version: 1,
    profile: 'android',
    identity: { uid: UID, deviceId: '1234567890123457', iid: '1234567890123458' },
    headers: { Cookie: COOKIE, 'X-Tt-Token': SID },
    android: {
      kdf: { hmacKeyB64: HMAC_KEY.toString('base64'), aesKeyB64: AES_KEY.toString('base64') },
      signer: { command: 'python3', args: [] },
      eeInfo: [{ id: `${UID}+chat_complet`, type: 1, ticket: 'old', key: encryptAndroidEeKey(Buffer.alloc(32, 1), HMAC_KEY, AES_KEY), expire: Math.floor(now / 1000) + 60 }],
      autoRefresh: true,
    },
    capturesAt: undefined,
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  fs.writeFileSync(file, JSON.stringify(bundle), { mode: 0o600 });
  assert.equal(needsAndroidEeRefresh(bundle, { now, marginMs: ANDROID_EE_REFRESH_MARGIN_MS }), true);
  const { fetchImpl, calls } = makeMockFetch();
  const res = await maybeAutoRefreshAndroidBundleFile(file, { fetchImpl, now });
  assert.equal(res.refreshed, true);
  assert.equal(calls.length, 1);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777), 0o600);
  assert.equal(saved.expiresAt, '2099-01-01T00:00:00.000Z');
  assert.equal(saved.android.eeInfo.length, 2);
  assert.ok(saved.android.eeInfo[0].expire > Math.floor(now / 1000) + 10000);
  assert.equal(saved.android.autoRefresh, true);
  assert.equal(needsAndroidEeRefresh(saved, { now, marginMs: ANDROID_EE_REFRESH_MARGIN_MS }), false);
  // autoRefresh=false 的历史手工包不会被自动改写
  const manual = JSON.parse(JSON.stringify(saved));
  manual.android.autoRefresh = false;
  manual.android.eeInfo[0].expire = Math.floor(now / 1000) + 60;
  fs.writeFileSync(file, JSON.stringify(manual), { mode: 0o600 });
  const before = fs.readFileSync(file, 'utf8');
  const skipped = await maybeAutoRefreshAndroidBundleFile(file, { fetchImpl, now });
  assert.equal(skipped, null);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});
