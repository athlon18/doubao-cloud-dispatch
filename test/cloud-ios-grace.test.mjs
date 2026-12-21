import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  sm3,
  sumMd5,
  getIV,
  f13Variant,
  f13V12,
  findGraceV12Query,
  buildIosHelios,
  mask4,
  applyCopy472,
  ksTransform,
  hash32,
  buildIosMedusa,
  buildIosGraceSeed8,
  syncIosGracePbClock,
  rewriteIosGracePb,
  signIosGraceRequest,
} from '../src/cloud/ios-grace.mjs';
import {
  buildMobileOfflineRequestPreview,
  validateMobileOfflineBundle,
  saveMobileOfflineBundle,
  dispatchMobileOffline,
  MobileOfflineError,
} from '../src/cloud/mobile-offline.mjs';
import { buildBundleFromCapture, normalizePbTemplateInput } from '../scripts/import-mobile-offline.mjs';

// Deterministic, synthetic PB fixture (no real capture / cookie material).
const FIXTURE_PB_B64 = 'ChAtS0/KSXUNQz+1riwibcxWGMTmiIkBYNIJahQAAQIDBAUGBwgJCgsMDQ4PEBESE3IGYWJjZGVmegtmMTUtZml4dHVyZYIBC2YxNi1maXh0dXJliAHSCboBC2YyMy1maXh0dXJlwgELZjI0LWZpeHR1cmXyAawCcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBw';
const FIXTURE_PB = Buffer.from(FIXTURE_PB_B64, 'base64');
const FIXTURE_KH = 1797811932;
const FIXTURE_BODY = Buffer.alloc(512);
for (let i = 0; i < FIXTURE_BODY.length; i += 1) FIXTURE_BODY[i] = i % 256;
const FIXTURE_QUERY_SM3 = Buffer.from('f6621db0b06b79cc7a8af67d39a87a07bd2bcb713f0218a481e8f8710b3db581', 'hex');
const FIXTURE_F13 = Buffer.from('1745660c070cb02437dd193b6985ef27ee46e07c', 'hex');
const FIXTURE_F14 = Buffer.from('f6621db0b06b', 'hex');
const FIXTURE_SEED8 = Buffer.from('a22f756601971d18', 'hex');
const FIXTURE_F13_SEL = Buffer.from('2768f0d0329fb43f15e23eff87f56b538c923d05', 'hex');
const FIXTURE_F14_SEL = Buffer.from('71598bd39022', 'hex');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const md5 = (buf) => crypto.createHash('md5').update(buf).digest();
const SSE_OK = [
  'id: 0\nevent: SSE_ACK\ndata: {"ack_client_meta":{"conversation_id":"conv-grace","section_id":"sec-1"},"query_list":[{"question_id":"q-1","local_message_id":"lm-1","message_index":1}]}\n\n',
  'id: 1\nevent: CHUNK_DELTA\ndata: {"text":"Grace 离线签名验收"}\n\n',
  'id: 2\nevent: SSE_REPLY_END\ndata: {"end_type":3}\n\n',
].join('');

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-ios-grace-'));
  return path.join(dir, name);
}

function fixtureRandomBytes(values) {
  let i = 0;
  return (size) => {
    assert.equal(size, 4);
    assert.ok(i < values.length, 'unexpected extra random draw');
    const b = Buffer.alloc(4);
    b.writeUInt32LE(values[i] >>> 0, 0);
    i += 1;
    return b;
  };
}

test('SM3 与标准向量一致，且 sumMd5/getIV 为确定性 32/4 字节实现', () => {
  assert.equal(sm3('abc').toString('hex'), '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0');
  assert.equal(sm3('abcd'.repeat(16)).length, 32);
  assert.equal(sumMd5(FIXTURE_F13.subarray(0, 16)), sumMd5(FIXTURE_F13.subarray(0, 16)));
  assert.equal(getIV(0x20230928, FIXTURE_QUERY_SM3) >>> 0, getIV(0x20230928, FIXTURE_QUERY_SM3) >>> 0);
});

test('X-Medusa mask4 闭式公式覆盖边界与真实样式 dyn4', () => {
  assert.equal(mask4(0).toString('hex'), 'ffffffff');
  assert.equal(mask4(0xffffffff).toString('hex'), 'fff807f8');
  assert.equal(mask4(0x4482c969).toString('hex'), 'fffbef3d');
  const b472 = Buffer.alloc(472);
  for (let i = 0; i < b472.length; i += 1) b472[i] = i & 0xff;
  const out = applyCopy472(b472, 0x4482c969);
  assert.equal(out.length, 472);
  assert.equal(out[0], (b472[471] ^ 0xff) & 0xff);
});

test('X-Helios 固定向量：MD5(LE32(rand1)||aid) + AES-128-OFB 逐字节匹配', () => {
  const helios = buildIosHelios(0x12345678, FIXTURE_KH);
  assert.equal(helios.header, 'eFY0EqY0m8M4My10tH3vD8HQwccp+HzZU3cQ2TFe5EVe137K');
  assert.equal(sha256(helios.raw), '31728b8b16cd3aeaa02ce335f9db6fe38d545f5d0aa9c28d525228061e9c3c88');
  assert.equal(helios.raw.length, 4 + 32);
});

test('Grace f13 low-nibble=12：SM3/bodyMD5/ts 输入与查询后缀搜索', () => {
  const bodyMd5 = md5(FIXTURE_BODY);
  assert.equal(bodyMd5.toString('hex'), 'f5c8e3c31c044bae0e65569560b54332');
  assert.equal(sm3('a=1&b=2&_rticket=7').toString('hex'), FIXTURE_QUERY_SM3.toString('hex'));
  assert.equal(f13V12(FIXTURE_QUERY_SM3, bodyMd5, FIXTURE_KH).toString('hex'), FIXTURE_F13.toString('hex'));
  const selected = findGraceV12Query('https://example.test/chat/completion?a=1&b=2', bodyMd5, FIXTURE_KH);
  assert.equal(selected.suffix, 3);
  assert.match(selected.url, /[?&]_rticket=3$/u);
  assert.equal(selected.querySm3.toString('hex'), '71598bd390222fceb6b785102f9b35cf14afb9ea74e2b1b6d8a08208ecec60a7');
  assert.equal(f13Variant(selected.querySm3, bodyMd5, FIXTURE_KH), 12);
  assert.equal(f13V12(selected.querySm3, bodyMd5, FIXTURE_KH).toString('hex'), FIXTURE_F13_SEL.toString('hex'));
});

test('PB 重写与 X-Medusa 固定向量：26B header + 483B body 逐字节闭合', () => {
  const updated = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    13: FIXTURE_F13_SEL,
    14: FIXTURE_F14_SEL,
    17: 2 * FIXTURE_KH,
  });
  assert.equal(updated.length, 426);
  assert.equal(sha256(updated), '29828a5ff4fe91714e0b11ba368ba772cd0c1bc7841a1df0ced129a461ec48e0');
  const seed8 = buildIosGraceSeed8(FIXTURE_F13, FIXTURE_F14, 0x66752fa2);
  assert.equal(seed8.toString('hex'), FIXTURE_SEED8.toString('hex'));
  const medusa = buildIosMedusa(FIXTURE_PB, 0x4482c969, FIXTURE_KH, seed8);
  assert.equal(medusa.raw.length, 509);
  assert.equal(medusa.header.toString('hex'), 'd96e286bf12567a1951b2528e3db8647fe03e43d69c90102c6bd');
  assert.equal(sha256(medusa.raw), 'acaf32e86dc6709e03b5579e56c08842614eb9fa5cf5e1569b878000ec08c570');
  assert.equal(medusa.digest.toString('hex'), '0896df917f813e8b5a6f8498876181063158f9463515798305b0f882cd46c6bd');
  const seed8Sel = buildIosGraceSeed8(FIXTURE_F13_SEL, FIXTURE_F14_SEL, 0x66752fa2);
  const medusa2 = buildIosMedusa(updated, 0x4482c969, FIXTURE_KH, seed8Sel);
  assert.equal(medusa2.header.toString('hex'), 'd96e286bf12567a1951b2528e3db8647fe03e43d69c901025677');
  assert.equal(sha256(medusa2.raw), '2df868779dfe8efd1925b40f13aaffd37678f24be24514dc077cf11346122f6c');
});

test('syncIosGracePbClock：按模板 f12 推导进程时钟偏移并只推进 f23.field1', () => {
  // Synthetic nested f23: field1=4406, field2=3, field4=400. Root f12=2*FIXTURE_KH.
  const clockTemplate = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    23: Buffer.from('08b6221003209003', 'hex'),
  });
  assert.deepEqual(syncIosGracePbClock(clockTemplate, FIXTURE_KH), clockTemplate);
  const expected = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    23: Buffer.from('08ac241003209003', 'hex'), // field1 = 4406 + 2*123 = 4652
  });
  assert.deepEqual(syncIosGracePbClock(clockTemplate, FIXTURE_KH + 123), expected);
  // Non-protobuf/absent f23 in synthetic fixtures must be left untouched.
  assert.deepEqual(syncIosGracePbClock(FIXTURE_PB, FIXTURE_KH + 123), FIXTURE_PB);
});

test('signIosGraceRequest：离线生成全部动态头并覆盖旧快照安全头', () => {
  const randomBytes = fixtureRandomBytes([0x4482c969, 0x66752fa2, 0x12345678]);
  const signed = signIosGraceRequest({
    url: 'https://example.test/chat/completion?a=1&b=2',
    headers: { Cookie: 'sid=fixture', 'X-Gorgon': 'stale', 'X-Khronos': '1' },
    body: FIXTURE_BODY,
    pbTemplate: FIXTURE_PB,
    kh: FIXTURE_KH,
    randomBytes,
  });
  assert.equal(signed.url, 'https://example.test/chat/completion?a=1&b=2&_rticket=3');
  assert.equal(signed.headers.Cookie, 'sid=fixture');
  assert.equal('X-Gorgon' in signed.headers, false);
  assert.equal(signed.headers['X-Khronos'], String(FIXTURE_KH));
  assert.equal(signed.headers['X-Argus'], (() => { const b = Buffer.alloc(4); b.writeUInt32LE(FIXTURE_KH, 0); return b.toString('base64'); })());
  assert.equal(signed.headers['X-Ladon'], 'AAAAAA==');
  assert.equal(signed.headers['X-Helios'], 'eFY0EqY0m8M4My10tH3vD8HQwccp+HzZU3cQ2TFe5EVe137K');
  assert.equal(signed.pb.length, 426);
  assert.equal(sha256(signed.pb), '29828a5ff4fe91714e0b11ba368ba772cd0c1bc7841a1df0ced129a461ec48e0');
  assert.equal(sha256(signed.medusa.raw), '2df868779dfe8efd1925b40f13aaffd37678f24be24514dc077cf11346122f6c');
  assert.equal(signed.headers['X-Medusa'], signed.medusa.raw.toString('base64'));
  assert.equal(signed.f13.toString('hex'), '2768f0d0329fb43f15e23eff87f56b538c923d05');
  assert.equal(signed.f14.toString('hex'), '71598bd39022');
});

test('rewriteIosGracePb：缺少必需字段时拒绝静默生成错误 PB', () => {
  const pb = Buffer.from(FIXTURE_PB);
  // Build a tiny PB with only field 1, then request f13.
  const truncated = Buffer.from([0x0a, 0x02, 0x01, 0x02]);
  assert.throws(() => rewriteIosGracePb(truncated, { 13: FIXTURE_F13 }), /missing required field|missing required fields/u);
  assert.throws(() => ksTransform(Buffer.alloc(100), 0), /209 and 463|between 209 and 463/u);
  assert.equal(pb.length, 420);
});

test('mobile-offline iOS 集成：pbTemplateB64 启用 Grace 离线签名，保留 ticket guard', () => {
  const bundle = {
    version: 1,
    profile: 'ios',
    url: 'https://example.test/chat/completion?a=1&b=2',
    identity: { uid: '10001', deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' },
    headers: { Cookie: 'sid=fixture', 'x-Tt-Token': 'ticket-fixture', 'tt-request-time': '1' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
    pbTemplateB64: FIXTURE_PB_B64,
  };
  validateMobileOfflineBundle('ios', bundle);
  const preview = buildMobileOfflineRequestPreview('ios', bundle, {
    text: '只回复 OK',
    nowMs: FIXTURE_KH * 1000 + 123,
  });
  assert.equal(preview.iosGrace.kh, FIXTURE_KH);
  assert.match(preview.url, /[?&]_rticket=\d+$/u);
  assert.equal(preview.headers['X-Khronos'], String(FIXTURE_KH));
  assert.equal(preview.headers['X-Ladon'], 'AAAAAA==');
  assert.match(preview.headers['X-Helios'], /^[A-Za-z0-9+/]+=*$/u);
  assert.equal(Buffer.from(preview.headers['X-Medusa'], 'base64').length, 509);
  assert.equal(JSON.parse(Buffer.from(preview.headers['bd-ticket-guard-client-data'], 'base64').toString('utf8')).req_content, 'ticket,path,timestamp');
  const q = preview.url.slice(preview.url.indexOf('?') + 1);
  const sm3q = sm3(q);
  const bodyMd5 = md5(Buffer.from(preview.body, 'utf8'));
  assert.equal(f13Variant(sm3q, bodyMd5, FIXTURE_KH), 12);
  assert.equal(f13V12(sm3q, bodyMd5, FIXTURE_KH).toString('hex'), preview.iosGrace.f13Hex);
  assert.equal(sm3q.subarray(0, 6).toString('hex'), preview.iosGrace.f14Hex);
});

test('validateMobileOfflineBundle：非法 pbTemplateB64 结构化报 MOBILE_OFFLINE_PB_TEMPLATE_INVALID', () => {
  const base = {
    version: 1, profile: 'ios', headers: { Cookie: 'sid=fixture' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
  };
  for (const bad of ['not-base64!!', Buffer.alloc(100).toString('base64'), Buffer.alloc(470).toString('base64')]) {
    assert.throws(
      () => validateMobileOfflineBundle('ios', { ...base, pbTemplateB64: bad }),
      (e) => e instanceof MobileOfflineError && e.code === 'MOBILE_OFFLINE_PB_TEMPLATE_INVALID',
    );
  }
});

test('import-mobile-offline：--pb-template 输入归一化并写入会话包', () => {
  assert.equal(normalizePbTemplateInput(FIXTURE_PB_B64), FIXTURE_PB_B64);
  assert.equal(normalizePbTemplateInput(FIXTURE_PB.toString('hex')), FIXTURE_PB_B64);
  assert.equal(normalizePbTemplateInput(JSON.stringify({ pb: FIXTURE_PB.toString('hex') })), FIXTURE_PB_B64);
  const bundle = buildBundleFromCapture({
    profile: 'ios',
    capture: { url: 'https://api-normal.doubao.com/chat/completion?a=1', headers: { Cookie: 'sid=fixture' } },
    ticketMaterial: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
    pbTemplate: JSON.stringify({ pb: FIXTURE_PB.toString('hex') }),
    capturedAt: '2026-12-21T00:00:00Z',
    expiresAt: '2026-12-22T00:00:00Z',
  });
  assert.equal(bundle.pbTemplateB64, FIXTURE_PB_B64);
});

test('dispatchMobileOffline iOS：带 pbTemplateB64 时 fetch 使用追加 _rticket 后的签名 URL', async () => {
  const file = tmpFile('mobile-ios-grace.json');
  let seen = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen = { url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(SSE_OK);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    saveMobileOfflineBundle({
      version: 1, profile: 'ios',
      url: `http://127.0.0.1:${port}/chat/completion?a=1&b=2`,
      headers: { Cookie: 'sid=fixture', 'x-Tt-Token': 'ticket-fixture', 'tt-request-time': '1' },
      ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
      pbTemplateB64: FIXTURE_PB_B64,
    }, { file });
    const res = await dispatchMobileOffline('ios', { text: '只回复 OK', file, timeoutMs: 5000 });
    assert.equal(res.ok, true);
    assert.equal(res.text, 'Grace 离线签名验收');
    assert.ok(seen);
    assert.match(seen.url, /^\/chat\/completion\?a=1&b=2&_rticket=\d+$/u);
    assert.equal(seen.headers['x-ladon'], 'AAAAAA==');
    assert.equal(Buffer.from(seen.headers['x-medusa'], 'base64').length, 509);
    assert.equal(seen.headers['x-gorgon'], undefined);
    assert.equal(JSON.parse(seen.body).messages[0].content_block[0].content.text_block.text, '只回复 OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
