import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  buildMobileHeaders,
  IOS_WIRE_SECURITY_HEADERS,
  missingMobileWireHeaders,
} from '../src/cloud/mobile-protocol.mjs';
import {
  buildMobileOfflineRequestPreview,
  dispatchMobileOffline,
  saveMobileOfflineBundle,
} from '../src/cloud/mobile-offline.mjs';
import {
  diffBodies,
  diffHeaders,
  diffMobileRequest,
  diffQueryEntries,
  diffUrls,
  valueFingerprint,
} from '../src/cloud/mobile-request-diff.mjs';
import { collectCloudStatus } from '../src/cloud/failover.mjs';

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-mobile-diff-'));
  return path.join(dir, name);
}

function iosBundle(extra = {}) {
  return {
    version: 1,
    profile: 'ios',
    endpoint: 'https://api-normal.doubao.com/chat/completion',
    url: 'https://api-normal.doubao.com/chat/completion?k=1&k=2',
    identity: { uid: '10001', deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' },
    headers: {
      Cookie: 'sessionid=fixture',
      'X-Tt-Token': 'ticket-fixture',
      'tt-request-time': '1',
    },
    ticketGuard: {
      hmacKeyB64: Buffer.alloc(32, 7).toString('base64'),
      tsSignRee: 'ts.1.' + 'a'.repeat(128),
    },
    ...extra,
  };
}

test('missingMobileWireHeaders：iOS 缺 wire 安全头按大小写不敏感列出，Android 不检查', () => {
  assert.deepEqual(missingMobileWireHeaders('android', {}), []);
  assert.deepEqual(missingMobileWireHeaders('ios', {}), [...IOS_WIRE_SECURITY_HEADERS]);
  const headers = Object.fromEntries(IOS_WIRE_SECURITY_HEADERS.map((h) => [h.toUpperCase(), 'x']));
  assert.deepEqual(missingMobileWireHeaders('ios', headers), []);
  delete headers[IOS_WIRE_SECURITY_HEADERS[2].toUpperCase()];
  assert.deepEqual(missingMobileWireHeaders('ios', headers), [IOS_WIRE_SECURITY_HEADERS[2]]);
});

test('buildMobileOfflineRequestPreview：默认与 dispatch 使用同一 URL/头/体构造逻辑', async () => {
  const file = tmpFile('mobile-ios.json');
  let seen = null;
  const sse = 'id: 0\nevent: SSE_ACK\ndata: {"ack_client_meta":{"conversation_id":"conv-1","section_id":"sec-1"}}\n\nid: 1\nevent: CHUNK_DELTA\ndata: {"text":"ok"}\n\nid: 2\nevent: SSE_REPLY_END\ndata: {"end_type":3}\n\n';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen = { url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const bundle = iosBundle({ url: `http://127.0.0.1:${port}/chat/completion?fixed=1&fixed=2` });
    saveMobileOfflineBundle(bundle, { file });
    const preview = buildMobileOfflineRequestPreview('ios', bundle, { text: '只回复 OK', nowMs: 1_800_000_000_000 });
    assert.equal(preview.url, bundle.url);
    await dispatchMobileOffline('ios', { text: '只回复 OK', file, timeoutMs: 5000 });
    assert.equal(seen.url, new URL(preview.url).pathname + new URL(preview.url).search);
    const seenBody = JSON.parse(seen.body);
    assert.equal(seenBody.messages[0].content_block[0].content.text_block.text, '只回复 OK');
    assert.deepEqual(Object.keys(seenBody).sort(), Object.keys(preview.payload).sort());
    assert.deepEqual(Object.keys(seenBody.option).sort(), Object.keys(preview.payload.option).sort());
    const seenHeaderKeys = new Set(Object.keys(seen.headers));
    for (const key of Object.keys(preview.headers)) assert.equal(seenHeaderKeys.has(key.toLowerCase()), true, key);
    assert.equal(seen.headers.cookie, preview.headers.Cookie);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('buildMobileOfflineRequestPreview：rebuildQuery 用 endpoint 重建 query（iOS 100 项，Android 48 项）', () => {
  for (const [profile, expected] of [['ios', 100], ['android', 48]]) {
    const bundle = {
      profile,
      endpoint: 'https://api-normal.doubao.com/chat/completion',
      url: 'https://api-normal.doubao.com/chat/completion?stale=1',
      identity: { uid: '10001', deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' },
      headers: { Cookie: 'sessionid=fixture' },
      ...(profile === 'ios' ? { ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) } } : {}),
    };
    if (profile === 'ios') bundle.headers['X-Tt-Token'] = 'ticket-fixture';
    const preview = buildMobileOfflineRequestPreview(profile, bundle, { text: 'hi', rebuildQuery: true, nowMs: 1_800_000_000_000 });
    const u = new URL(preview.url);
    assert.equal(u.origin + u.pathname, bundle.endpoint);
    assert.equal([...u.searchParams].length, expected);
    assert.equal(u.searchParams.has('stale'), false);
  }
});

test('diffQueryEntries/diffUrls：检测缺失、重复计数与值差异；真机随机 query 顺序不阻塞结构判定', () => {
  const localUrl = 'https://api-normal.doubao.com/chat/completion?a=1&b=2&b=3';
  const capturedUrl = 'https://api-normal.doubao.com/chat/completion?b=2&a=1&b=3';
  const local = diffUrls(localUrl, capturedUrl);
  assert.equal(local.originSame, true);
  assert.equal(local.pathSame, true);
  assert.equal(local.query.orderChanged, true);
  assert.equal(local.query.sharedOrderChanged, true);
  assert.deepEqual(local.query.missingInLocal, []);
  assert.deepEqual(local.query.countDiffs, []);
  const d = diffMobileRequest({
    profile: 'ios',
    capture: { url: capturedUrl, headers: { 'X-OMNI-REQUEST': '1' }, body: '{"a":1}' },
    local: { url: localUrl, headers: { 'X-OMNI-REQUEST': '1' }, payload: { a: 1 } },
  });
  assert.equal(d.structuralMatch, true);
  assert.equal(d.findings.some((f) => f.kind === 'query_order_mismatch' && f.level === 'info' && f.randomizedOnWire === true), true);

  const changed = diffQueryEntries([['a', '1'], ['b', '2']], [['a', '9'], ['c', '3']]);
  assert.deepEqual(changed.missingInLocal, ['c']);
  assert.deepEqual(changed.extraInLocal, ['b']);
  assert.deepEqual(changed.countDiffs, [
    { key: 'b', localCount: 1, capturedCount: 0 },
    { key: 'c', localCount: 0, capturedCount: 1 },
  ]);
  assert.deepEqual(changed.valueDiffs.map((v) => v.key), ['a']);
});

test('diffHeaders：wire-only 缺失、额外头、大小写与敏感值只输出指纹', () => {
  const local = { Cookie: 'sessionid=super-secret-local', 'X-OMNI-REQUEST': '1', 'X-Extra-Local': '1' };
  const captured = { cookie: 'sessionid=super-secret-captured', 'X-OMNI-REQUEST': '1', 'X-Wire-Stub': '1' };
  const out = diffHeaders(local, captured);
  assert.deepEqual(out.missingInLocal, ['X-Wire-Stub']);
  assert.deepEqual(out.wireOnlyMissing, ['X-Wire-Stub']);
  assert.deepEqual(out.extraInLocal, ['X-Extra-Local']);
  assert.deepEqual(out.caseMismatches, [{ lower: 'cookie', local: 'Cookie', captured: 'cookie' }]);
  const cookieDiff = out.valueDiffs.find((v) => v.lower === undefined && v.key === 'Cookie');
  assert.equal(cookieDiff.sensitive, true);
  assert.equal(cookieDiff.dynamic, true);
  assert.deepEqual(cookieDiff.local, valueFingerprint('sessionid=super-secret-local'));
  const serialized = JSON.stringify(out);
  assert.equal(serialized.includes('super-secret'), false);
  const d = diffMobileRequest({ profile: 'ios', capture: { url: 'https://a/x', headers: captured, body: '{}' }, local: { url: 'https://a/x', headers: local, body: '{}' } });
  assert.equal(d.structuralMatch, false);
  assert.equal(d.findings.some((f) => f.kind === 'header_missing_in_local' && f.level === 'high' && f.key === 'X-Wire-Stub'), true);
});

test('diffBodies：缺失/多余/类型/数组长度/值差异与 invalid json', () => {
  const out = diffBodies(
    { a: 1, arr: [1, 2], extra: true, t: 'x' },
    { a: 2, arr: [1], missing: true, t: 3 },
  );
  assert.deepEqual(out.missingInLocal, [{ path: 'missing', capturedType: 'boolean' }]);
  assert.deepEqual(out.extraInLocal, [{ path: 'extra', localType: 'boolean' }]);
  assert.deepEqual(out.typeMismatches, [{ path: 't', localType: 'string', capturedType: 'number' }]);
  assert.deepEqual(out.arrayLengthDiffs, [{ path: 'arr', localLength: 2, capturedLength: 1 }]);
  assert.deepEqual(out.valueDiffs.find((v) => v.path === 'a').dynamic, false);
  assert.equal(diffBodies('{bad', '{}').error, 'local_invalid_json');
  assert.equal(diffBodies('{}', '{}').capturedBodyMissing, undefined);
  assert.equal(diffBodies('{}', undefined).capturedBodyMissing, true);
});

test('collectCloudStatus：iOS 会话包缺 wire 安全头给出 bundle_wire_headers_missing 警告', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-mobile-diff-status-'));
  const iosFile = path.join(dir, 'mobile-ios.json');
  const env = {
    HOME: dir,
    DCD_COOKIE_FILE: path.join(dir, 'missing-cookies.json'),
    DCD_IOS_OFFLINE_PROFILE: iosFile,
    DCD_ANDROID_OFFLINE_PROFILE: path.join(dir, 'missing-android.json'),
  };
  saveMobileOfflineBundle({
    version: 1,
    profile: 'ios',
    headers: { Cookie: 'sessionid=fixture' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 1).toString('base64'), tsSignRee: 'dummy' },
  }, { file: iosFile });
  const status = collectCloudStatus({ env, rateLimitFile: path.join(dir, 'rl.json'), now: Date.now() });
  const ios = status.profiles.find((p) => p.profile === 'ios');
  assert.equal(ios.checks.bundle.warnings.includes('bundle_wire_headers_missing'), true);
  assert.deepEqual(ios.checks.bundle.missingWireHeaders, [...IOS_WIRE_SECURITY_HEADERS]);
  assert.equal(JSON.stringify(status).includes('sessionid=fixture'), false);
});

test('buildMobileHeaders：iOS 头顺序与 wire 快照保持原生大小写，不重复生成同名头', () => {
  const headers = buildMobileHeaders('ios', { mobileHeaders: { cookie: 'sessionid=x', 'x-tt-e-b': '9', accept: 'custom' } });
  const keys = Object.keys(headers);
  assert.equal(keys.filter((k) => k.toLowerCase() === 'cookie').length, 1);
  assert.equal(keys.filter((k) => k.toLowerCase() === 'accept').length, 1);
  assert.equal(headers.accept, 'custom');
  assert.equal(headers['x-tt-e-b'], '9');
});
