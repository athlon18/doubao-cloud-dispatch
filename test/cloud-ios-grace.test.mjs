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
  extractPlain30,
  patchBody,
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

function encodeVarintForTest(value) {
  let v = BigInt(value);
  assert.ok(v >= 0n);
  const out = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function readVarintForTest(buf, start) {
  let result = 0n;
  let shift = 0n;
  let i = start;
  while (true) {
    assert.ok(i < buf.length, 'truncated varint');
    const b = buf[i];
    i += 1;
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result, i];
    shift += 7n;
  }
}

function parsePbForTest(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    const start = i;
    const [tag, afterTag] = readVarintForTest(buf, i);
    const fn = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    let varint = null;
    let bytes = null;
    if (wire === 0) {
      const [v, end] = readVarintForTest(buf, afterTag);
      varint = v;
      i = end;
    } else if (wire === 2) {
      const [len, afterLen] = readVarintForTest(buf, afterTag);
      const n = Number(len);
      bytes = buf.subarray(afterLen, afterLen + n);
      i = afterLen + n;
    } else if (wire === 5) {
      i = afterTag + 4;
    } else if (wire === 1) {
      i = afterTag + 8;
    } else {
      throw new Error(`unexpected wire type ${wire}`);
    }
    out.push({ fn, wire, varint, bytes, raw: buf.subarray(start, i) });
  }
  return out;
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

test('边界校验：uint32 越界与负时间戳拒绝静默回绕', () => {
  const baseArgs = {
    url: 'https://example.test/chat/completion?a=1&b=2',
    body: FIXTURE_BODY,
    pbTemplate: FIXTURE_PB,
    randomBytes: fixtureRandomBytes([0x4482c969, 0x66752fa2, 0x12345678]),
  };
  for (const call of [
    () => mask4(2 ** 32),
    () => buildIosHelios(2 ** 32, FIXTURE_KH),
    () => buildIosHelios(1, 2 ** 32),
    () => f13V12(FIXTURE_QUERY_SM3, md5(FIXTURE_BODY), 2 ** 32),
    () => findGraceV12Query('https://example.test/chat/completion?a=1&b=2', md5(FIXTURE_BODY), 2 ** 32),
    () => syncIosGracePbClock(FIXTURE_PB, 2 ** 32),
    () => signIosGraceRequest({ ...baseArgs, kh: 2 ** 32 }),
    () => signIosGraceRequest({ ...baseArgs, nowMs: -1 }),
    () => signIosGraceRequest({ ...baseArgs, nowMs: 2 ** 32 * 1000 }),
  ]) {
    assert.throws(call, /32-bit|uint32|non-negative|nowMs|kh/u);
  }
  assert.equal(mask4(0xffffffff).toString('hex'), 'fff807f8');
  assert.equal(buildIosHelios(0xffffffff, 0xffffffff).raw.length, 36);
  const maxSigned = signIosGraceRequest({ ...baseArgs, kh: 0xffffffff });
  assert.equal(maxSigned.kh, 0xffffffff);
  assert.equal(maxSigned.headers['X-Khronos'], '4294967295');
});

test('PB 尺寸边界：ksTransform 209/463 通过、208/464 拒绝；f23 增长到 464 时 sign 明确失败', () => {
  assert.equal(ksTransform(Buffer.alloc(209, 1), 1).length, 464);
  assert.equal(ksTransform(Buffer.alloc(463, 1), 1).length, 464);
  assert.throws(() => ksTransform(Buffer.alloc(208, 1), 1), /209 and 463|between 209 and 463/u);
  assert.throws(() => ksTransform(Buffer.alloc(464, 1), 1), /209 and 463|between 209 and 463/u);
  const clockTemplate = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    23: Buffer.from('08b6221003209003', 'hex'),
  });
  const padTotal = 463 - clockTemplate.length;
  const payloadLen = padTotal - 3;
  const padded = Buffer.concat([
    clockTemplate,
    encodeVarintForTest((31n << 3n) | 2n),
    Buffer.from([payloadLen]),
    Buffer.alloc(payloadLen, 0x41),
  ]);
  assert.equal(padded.length, 463);
  assert.throws(
    () => signIosGraceRequest({
      url: 'https://example.test/chat/completion?a=1&b=2',
      body: FIXTURE_BODY,
      pbTemplate: padded,
      kh: FIXTURE_KH + 34000,
      randomBytes: fixtureRandomBytes([1, 2, 3]),
    }),
    /signed PB length 464|209-463/u,
  );
});

test('syncIosGracePbClock：field23.field1 由 2 字节 varint 增长到 3 字节时重算嵌套长度并保留其余字段', () => {
  const clockTemplate = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    23: Buffer.from('08b6221003209003', 'hex'),
  });
  const synced = syncIosGracePbClock(clockTemplate, FIXTURE_KH + 34000);
  assert.equal(synced.length, clockTemplate.length + 1);
  const fields = parsePbForTest(synced);
  const f23 = fields.find((f) => f.fn === 23);
  const inner = parsePbForTest(f23.bytes);
  assert.equal(inner.find((f) => f.fn === 1).varint, 72406n);
  assert.equal(inner.find((f) => f.fn === 2).varint, 3n);
  assert.equal(inner.find((f) => f.fn === 4).varint, 400n);
  assert.deepEqual(
    fields.filter((f) => f.fn !== 23).map((f) => f.raw),
    parsePbForTest(clockTemplate).filter((f) => f.fn !== 23).map((f) => f.raw),
  );
});

test('syncIosGracePbClock：f12 奇数、时钟回退为负或 f23 非 protobuf 时保持模板原样', () => {
  const odd = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH + 1,
    23: Buffer.from('08b6221003209003', 'hex'),
  });
  assert.deepEqual(syncIosGracePbClock(odd, FIXTURE_KH + 123), odd);
  const clockTemplate = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    23: Buffer.from('08b6221003209003', 'hex'),
  });
  assert.deepEqual(syncIosGracePbClock(clockTemplate, 0), clockTemplate);
  const nonProto = rewriteIosGracePb(FIXTURE_PB, { 12: 2 * FIXTURE_KH });
  assert.deepEqual(syncIosGracePbClock(nonProto, FIXTURE_KH + 123), nonProto);
});

test('rewriteIosGracePb：保留未知 varint/bytes/fixed32/fixed64 字段顺序与字节并支持双倍 uint32 时间', () => {
  const extra = Buffer.concat([
    encodeVarintForTest((40n << 3n) | 0n), encodeVarintForTest(300n),
    encodeVarintForTest((41n << 3n) | 5n), Buffer.from([1, 2, 3, 4]),
    encodeVarintForTest((42n << 3n) | 1n), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]),
  ]);
  const input = Buffer.concat([FIXTURE_PB, extra]);
  const updated = rewriteIosGracePb(input, {
    12: 2n * 0xffffffffn,
    13: FIXTURE_F13,
    14: FIXTURE_F14,
    17: 2n * 0xffffffffn,
  });
  const parsed = parsePbForTest(updated);
  assert.equal(parsed.find((f) => f.fn === 12).varint, 2n * 0xffffffffn);
  assert.equal(parsed.find((f) => f.fn === 17).varint, 2n * 0xffffffffn);
  const before = parsePbForTest(input);
  for (const fn of [40, 41, 42]) {
    assert.deepEqual(parsed.find((f) => f.fn === fn).raw, before.find((f) => f.fn === fn).raw);
  }
  assert.deepEqual(parsed.map((f) => f.fn), before.map((f) => f.fn));
  assert.throws(() => rewriteIosGracePb(input, { 41: 1 }), /unsupported update for field 41 wire 5/u);
});

test('signIosGraceRequest：头部大小写不敏感覆盖、旧 X-Gorgon 清除、keepGorgon 保留且不修改入参', () => {
  const headers = {
    'x-gorgon': 'old-gorgon',
    'x-khronos': '1',
    'x-helios': 'old-helios',
    'x-medusa': 'old-medusa',
    'X-Argus': 'old-argus',
    'x-ladon': 'old-ladon',
    Cookie: 'sid=fixture',
  };
  const snapshot = { ...headers };
  const baseArgs = () => ({
    url: 'https://example.test/chat/completion?a=1&b=2',
    body: FIXTURE_BODY,
    pbTemplate: FIXTURE_PB,
    kh: FIXTURE_KH,
    randomBytes: fixtureRandomBytes([0x4482c969, 0x66752fa2, 0x12345678]),
  });
  const signed = signIosGraceRequest({ ...baseArgs(), headers });
  assert.equal(Object.keys(signed.headers).some((k) => k.toLowerCase() === 'x-gorgon'), false);
  for (const name of ['x-khronos', 'x-helios', 'x-medusa', 'x-argus', 'x-ladon']) {
    assert.equal(Object.keys(signed.headers).filter((k) => k.toLowerCase() === name).length, 1);
  }
  assert.equal(signed.headers.Cookie, 'sid=fixture');
  assert.deepEqual(headers, snapshot);
  const kept = signIosGraceRequest({ ...baseArgs(), headers, keepGorgon: true });
  assert.equal(kept.headers['x-gorgon'], 'old-gorgon');
  assert.equal('X-Gorgon' in kept.headers, false);
});

test('signIosGraceRequest：randomizeF3 在缺 f3 模板上明确报错，开启时改写 f3', () => {
  const withoutF3 = Buffer.concat(parsePbForTest(FIXTURE_PB).filter((f) => f.fn !== 3).map((f) => f.raw));
  assert.equal(parsePbForTest(withoutF3).some((f) => f.fn === 3), false);
  const base = {
    url: 'https://example.test/chat/completion?a=1&b=2',
    body: FIXTURE_BODY,
    kh: FIXTURE_KH,
  };
  assert.throws(
    () => signIosGraceRequest({
      ...base,
      pbTemplate: withoutF3,
      randomizeF3: true,
      randomBytes: fixtureRandomBytes([0x11223344, 0x4482c969, 0x66752fa2, 0x12345678]),
    }),
    /missing required field\(s\): 3|missing required field/u,
  );
  const untouched = signIosGraceRequest({
    ...base,
    pbTemplate: withoutF3,
    randomBytes: fixtureRandomBytes([0x4482c969, 0x66752fa2, 0x12345678]),
  });
  assert.equal(parsePbForTest(untouched.pb).some((f) => f.fn === 3), false);
  const randomized = signIosGraceRequest({
    ...base,
    pbTemplate: FIXTURE_PB,
    randomizeF3: true,
    randomBytes: fixtureRandomBytes([0x11223344, 0x4482c969, 0x66752fa2, 0x12345678]),
  });
  assert.equal(parsePbForTest(randomized.pb).find((f) => f.fn === 3).varint, 0x11223344n);
});

test('findGraceV12Query：无查询串/已有 _rticket/自定义参数与 maxAttempts 边界', () => {
  const bodyMd5 = md5(FIXTURE_BODY);
  const plain = findGraceV12Query('https://example.test/chat/completion', bodyMd5, FIXTURE_KH);
  assert.match(plain.url, /^https:\/\/example\.test\/chat\/completion\?_rticket=\d+$/u);
  assert.equal(f13Variant(plain.querySm3, bodyMd5, FIXTURE_KH), 12);
  const existing = findGraceV12Query('https://example.test/chat/completion?a=1&_rticket=99', bodyMd5, FIXTURE_KH);
  assert.match(existing.url, /\?a=1&_rticket=99&_rticket=\d+$/u);
  assert.equal(f13Variant(existing.querySm3, bodyMd5, FIXTURE_KH), 12);
  const custom = findGraceV12Query('https://example.test/chat/completion?a=1&b=2', bodyMd5, FIXTURE_KH, { param: '_foo' });
  assert.match(custom.url, /&_foo=\d+$/u);
  assert.equal(f13Variant(custom.querySm3, bodyMd5, FIXTURE_KH), 12);
  assert.throws(() => findGraceV12Query('https://example.test/chat/completion?a=1', bodyMd5, FIXTURE_KH, { maxAttempts: 0 }), /maxAttempts/u);
  assert.throws(() => findGraceV12Query('https://example.test/chat/completion?a=1', Buffer.alloc(15), FIXTURE_KH), /16 bytes/u);
});

test('X-Medusa 载荷位边界：patchBody/extractPlain30 在随机 pre 与全 0/全 ff 摘要上往返一致', () => {
  for (const digest of [Buffer.alloc(32, 0x00), Buffer.alloc(32, 0xff), crypto.randomBytes(32)]) {
    const pre = crypto.randomBytes(483);
    const body = patchBody(pre, digest);
    assert.equal(body.length, 483);
    assert.deepEqual(extractPlain30(body), digest.subarray(0, 30));
  }
  assert.throws(() => extractPlain30(Buffer.alloc(482)), /483/u);
  assert.throws(() => patchBody(Buffer.alloc(484), Buffer.alloc(32)), /483/u);
  assert.throws(() => patchBody(Buffer.alloc(483), Buffer.alloc(31)), /32/u);
});

test('mobile-offline iOS 载荷边界：Unicode/大文本签名自洽、预览不改写入参、时钟同步跨 varint 边界', () => {
  const clockTemplate = rewriteIosGracePb(FIXTURE_PB, {
    12: 2 * FIXTURE_KH,
    23: Buffer.from('08b6221003209003', 'hex'),
  });
  const bundle = {
    version: 1,
    profile: 'ios',
    url: 'https://example.test/chat/completion?a=1&b=2',
    identity: { uid: '10001', deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' },
    headers: { Cookie: 'sid=fixture', 'x-Tt-Token': 'ticket-fixture', 'tt-request-time': '1' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
    pbTemplateB64: clockTemplate.toString('base64'),
  };
  const snapshot = JSON.parse(JSON.stringify(bundle));
  const ts = FIXTURE_KH + 34000;
  const text = '中文🙂\n"quotes"\\slash — ' + 'x'.repeat(8000);
  const preview = buildMobileOfflineRequestPreview('ios', bundle, { text, nowMs: ts * 1000 + 456 });
  assert.equal(preview.iosGrace.kh, ts);
  assert.equal(preview.headers['X-Khronos'], String(ts));
  assert.equal(Buffer.from(preview.headers['X-Medusa'], 'base64').length, 509);
  const q = preview.url.slice(preview.url.indexOf('?') + 1);
  const sm3q = sm3(q);
  const bodyMd5 = md5(Buffer.from(preview.body, 'utf8'));
  assert.equal(f13Variant(sm3q, bodyMd5, ts), 12);
  assert.equal(f13V12(sm3q, bodyMd5, ts).toString('hex'), preview.iosGrace.f13Hex);
  assert.equal(sm3q.subarray(0, 6).toString('hex'), preview.iosGrace.f14Hex);
  assert.ok(Buffer.byteLength(preview.body, 'utf8') > 8000);
  assert.deepEqual(bundle, snapshot);
});

test('validateMobileOfflineBundle：pbTemplate 209/463 字节边界放行、208/464 拒绝，容忍 base64 空白', () => {
  const base = {
    version: 1, profile: 'ios', headers: { Cookie: 'sid=fixture' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
  };
  validateMobileOfflineBundle('ios', { ...base, pbTemplateB64: Buffer.alloc(209, 0x11).toString('base64') });
  const b64 = Buffer.alloc(463, 0x11).toString('base64');
  validateMobileOfflineBundle('ios', { ...base, pbTemplateB64: `\n${b64.slice(0, 40)}\n  ${b64.slice(40)}\n` });
  for (const n of [208, 464]) {
    assert.throws(
      () => validateMobileOfflineBundle('ios', { ...base, pbTemplateB64: Buffer.alloc(n, 0x11).toString('base64') }),
      (e) => e instanceof MobileOfflineError && e.code === 'MOBILE_OFFLINE_PB_TEMPLATE_INVALID',
    );
  }
});
