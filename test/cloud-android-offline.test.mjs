import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  deriveAndroidSessionKey,
  chacha20Xor,
  chacha20XorAtByteOffset,
  prepareAndroidOfflineRequest,
  ANDROID_SIGN_BLOB_HEADERS,
  ANDROID_DYNAMIC_SIGN_HEADERS,
} from '../src/cloud/android-offline.mjs';
import { dispatchMobileOffline, saveMobileOfflineBundle, loadMobileOfflineBundle } from '../src/cloud/mobile-offline.mjs';
import { buildAndroidPayload } from '../src/cloud/mobile-protocol.mjs';

const HMAC_KEY = Buffer.alloc(16, 0x11);
const AES_KEY = Buffer.alloc(16, 0x22);
const UID = '10001';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-android-offline-'));
}

function makeEeKey(sessionKey, hmacKey = HMAC_KEY, aesKey = AES_KEY) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-128-cbc', aesKey, iv);
  const body = Buffer.concat([cipher.update(sessionKey), cipher.final()]);
  assert.equal(body.length, 48);
  const tag = crypto.createHmac('sha256', hmacKey).update(Buffer.concat([iv, body])).digest();
  return Buffer.concat([iv, body, tag]).toString('base64');
}

function androidHeaders() {
  const values = {};
  for (const k of ANDROID_SIGN_BLOB_HEADERS) {
    if (k === 'cookie') values.Cookie = 'sessionid=fixture; sid_guard=fixture';
    else if (k === 'content-length') continue; // fetch / gateway 自己刷新
    else if (k === 'x-tt-e-b') values[k] = '1';
    else if (k === 'x-tt-e-t' || k === 'x-tt-e-p' || k === 'x-ss-req-ticket' || k === 'x-tt-trace-id') values[k] = 'stale';
    else values[k] = k === 'content-type' ? 'application/json; encoding=utf-8' : `v-${k}`;
  }
  values['X-OMNI-REQUEST'] = '1';
  return values;
}

function makeBundle({ port = 0, signerArgs = [], sessionKey = Buffer.alloc(32, 0x33) } = {}) {
  return {
    version: 1,
    profile: 'android',
    endpoint: `http://127.0.0.1:${port}/chat/completion`,
    url: `http://127.0.0.1:${port}/chat/completion?_rticket=111&aid=482431`,
    identity: { uid: UID, deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' },
    headers: androidHeaders(),
    android: {
      eeInfo: [{ id: `${UID}+chat_complet`, type: 1, key: makeEeKey(sessionKey), ticket: 'ticket-chat-complet-fixture', expire: 4102444800 }],
      kdf: { hmacKeyB64: HMAC_KEY.toString('base64'), aesKeyB64: AES_KEY.toString('base64') },
      signer: { command: process.execPath, args: signerArgs, timeoutMs: 15000 },
    },
    conversationId: '',
    needCreateConversation: false,
  };
}

function writeFakeSigner(dir, blobOut = '') {
  const script = path.join(dir, 'fake-signer.mjs');
  fs.writeFileSync(script, `
import fs from 'node:fs';
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const parts = input.headerBlob.split('\\r\\n');
if (parts.length !== 60) { console.error('expected 30 pairs, got ' + parts.length); process.exit(1); }
const keys = [];
for (let i = 0; i < parts.length; i += 2) keys.push(parts[i]);
if (keys.join(',') !== ${JSON.stringify(ANDROID_SIGN_BLOB_HEADERS.join(','))}) { console.error('bad key order'); process.exit(1); }
if (${JSON.stringify(blobOut)}) fs.writeFileSync(${JSON.stringify(blobOut)}, input.headerBlob, 'utf8');
const headers = {
  'X-Perseus': 'P'.repeat(600),
  'X-Medusa': 'M'.repeat(368),
  'X-Gorgon': 'g'.repeat(52),
  'X-Helios': 'h'.repeat(48),
  'X-Ladon': 'L'.repeat(8),
  'X-Argus': 'A'.repeat(8),
  'X-Khronos': String(Math.floor(input.nowMs / 1000) - 1),
};
console.log(JSON.stringify({ ok: true, headers }));
`);
  return script;
}

test('android-offline：ee.info KDF 与 ChaCha20 字节偏移加解密', () => {
  const sk = crypto.createHash('sha256').update('android-offline-test-session-key').digest();
  const keyB64 = makeEeKey(sk);
  assert.equal(Buffer.from(keyB64, 'base64').length, 96);
  assert.deepEqual(deriveAndroidSessionKey(keyB64, HMAC_KEY, AES_KEY), sk);
  const nonce = Buffer.alloc(12, 0x5a);
  const msg = Buffer.from('Android 16.2.0 offline ChaCha20 payload '.repeat(5));
  assert.deepEqual(chacha20Xor(sk, nonce, 0, chacha20Xor(sk, nonce, 0, msg)), msg);
  for (const off of [0, 1, 63, 64, 70, 130]) {
    const enc = chacha20XorAtByteOffset(sk, nonce, off, msg);
    assert.deepEqual(chacha20XorAtByteOffset(sk, nonce, off, enc), msg);
  }
});

test('android-offline：prepareAndroidOfflineRequest 刷新字段、30 对 blob 并加密 body', () => {
  const dir = tmpDir();
  const blobFile = path.join(dir, 'hdrblob.txt');
  const fake = writeFakeSigner(dir, blobFile);
  const bundle = makeBundle({ signerArgs: [fake, blobFile] });
  const payload = { client_meta: { conversation_id: '' }, messages: [{ content_block: [{ content: { text_block: { text: 'probe' } } }] }], option: { unique_key: 'k' } };
  const payloadJson = JSON.stringify(payload);
  const nowMs = 1797840885271;
  const prepared = prepareAndroidOfflineRequest({
    bundle,
    payloadJson,
    url: bundle.url,
    headers: { ...bundle.headers },
    nowMs,
  });
  assert.match(prepared.url, /_rticket=1797840885271/);
  assert.equal(prepared.body instanceof Buffer, true);
  assert.equal(prepared.body.toString('utf8').startsWith('{'), false);
  assert.equal(prepared.headers['content-length'], undefined);
  assert.equal(prepared.headers['x-tt-e-t'], 'ticket-chat-complet-fixture');
  assert.equal(prepared.headers['x-ss-req-ticket'], String(nowMs + 1));
  assert.match(prepared.headers['x-tt-trace-id'], /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  const nonce = Buffer.from(prepared.headers['x-tt-e-p'], 'base64');
  assert.equal(nonce.length, 12);
  assert.deepEqual(chacha20Xor(prepared.android.sessionKey, nonce, 0, prepared.body), Buffer.from(payloadJson, 'utf8'));
  // 响应解密：用同一 sessionKey/新 nonce 对响应流做字节偏移解密
  const respPlain = Buffer.from('id: 0\nevent: SSE_ACK\ndata: {"ok":1}\n\n');
  const rn = Buffer.alloc(12, 0x44);
  const enc1 = chacha20XorAtByteOffset(prepared.android.sessionKey, rn, 0, respPlain.subarray(0, 17));
  const enc2 = chacha20XorAtByteOffset(prepared.android.sessionKey, rn, 17, respPlain.subarray(17));
  assert.deepEqual(Buffer.concat([enc1, enc2]), chacha20XorAtByteOffset(prepared.android.sessionKey, rn, 0, respPlain));
  for (const name of ANDROID_DYNAMIC_SIGN_HEADERS) assert.equal(Boolean(prepared.headers[name]), true, name);
  assert.equal(prepared.headers['X-Khronos'], '1797840884');
  // 不暴露 sessionKey 到 JSON 日志
  assert.equal(JSON.stringify(prepared.android).includes('sessionKey'), false);
  // headerBlob 30 对顺序与 content-length 正确
  const blob = fs.readFileSync(blobFile, 'utf8');
  const parts = blob.split('\r\n');
  assert.equal(parts.length, 60);
  assert.deepEqual(parts.filter((_, i) => i % 2 === 0), [...ANDROID_SIGN_BLOB_HEADERS]);
  const map = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [parts[i * 2], parts[i * 2 + 1]]));
  assert.equal(map['content-length'], String(prepared.body.length));
  assert.equal(map['x-tt-e-p'], prepared.headers['x-tt-e-p']);
  assert.equal(map['x-ss-req-ticket'], String(nowMs + 1));
  assert.equal(map['x-tt-e-t'], 'ticket-chat-complet-fixture');
});

test('dispatchMobileOffline android：离线签名+加密请求+加密 SSE 响应端到端', async () => {
  const dir = tmpDir();
  const fake = writeFakeSigner(dir);
  const sessionKey = Buffer.alloc(32, 0x33);
  const file = path.join(dir, 'mobile-android.json');
  const ssePlain = [
    'id: 0\nevent: SSE_ACK\ndata: {"ack_client_meta":{"conversation_id":"conv-android","section_id":"sec-a"},"query_list":[{"question_id":"q-9","local_message_id":"lm-9","message_index":1}]}\n\n',
    'id: 1\nevent: CHUNK_DELTA\ndata: {"text":"安卓脱机回复"}\n\n',
    'id: 2\nevent: SSE_REPLY_END\ndata: {"end_type":3}\n\n',
  ].join('');
  const responseNonce = Buffer.alloc(12, 0x66);
  let seen = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      seen = { url: req.url, headers: req.headers, body };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-tt-e-p': responseNonce.toString('base64'), 'x-tt-e-b': '1' });
      const cuts = [0, 13, 64, 107, ssePlain.length];
      const plain = Buffer.from(ssePlain, 'utf8');
      for (let i = 0; i + 1 < cuts.length; i++) {
        const part = plain.subarray(cuts[i], cuts[i + 1]);
        res.write(chacha20XorAtByteOffset(sessionKey, responseNonce, cuts[i], part));
      }
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const bundle = makeBundle({ port, signerArgs: [fake], sessionKey });
    saveMobileOfflineBundle(bundle, { file });
    const res = await dispatchMobileOffline('android', { text: '安卓离线测试', file, timeoutMs: 10000, persistState: true });
    assert.equal(res.ok, true);
    assert.equal(res.text, '安卓脱机回复');
    assert.equal(res.conversationId, 'conv-android');
    assert.equal(res.android.responseEncrypted, true);
    // 服务端看到的应是密文 body、刷新后的 query/headers
    const rticketMatch = seen.url.match(/[?&]_rticket=(\d+)/);
    assert.ok(rticketMatch, seen.url);
    const nowMs = Number(rticketMatch[1]);
    assert.equal(res.android.signedHeaders['X-Khronos'], String(Math.floor(nowMs / 1000) - 1));
    assert.equal(seen.body.toString('utf8').startsWith('{'), false);
    assert.equal(Number(seen.headers['x-tt-e-b']), 1);
    assert.equal(seen.headers['x-tt-e-t'], 'ticket-chat-complet-fixture');
    assert.equal(seen.headers['x-ss-req-ticket'], String(nowMs + 1));
    assert.equal(seen.headers['content-length'], String(seen.body.length));
    const nonce = Buffer.from(seen.headers['x-tt-e-p'], 'base64');
    const plain = chacha20Xor(sessionKey, nonce, 0, seen.body);
    const payload = JSON.parse(plain.toString('utf8'));
    assert.equal(payload.messages[0].content_block[0].content.text_block.text, '安卓离线测试');
    assert.equal(seen.headers['x-perseus'], 'P'.repeat(600));
    assert.equal(seen.headers['x-medusa'], 'M'.repeat(368));
    assert.equal(seen.headers['x-gorgon'], 'g'.repeat(52));
    assert.equal(seen.headers['x-helios'], 'h'.repeat(48));
    assert.equal(seen.headers['x-ladon'], 'L'.repeat(8));
    assert.equal(seen.headers['x-argus'], 'A'.repeat(8));
    // 状态回写会话包
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.conversationId, 'conv-android');
    assert.equal(saved.lastSectionId, 'sec-a');
    assert.equal(saved.lastMessageIndex, 1);
    assert.equal(saved.needCreateConversation, false);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('android-offline：普通聊天 conversationMode=chat 载荷与真机 295 抓包字段一致', () => {
  const p = buildAndroidPayload('295', { mobileIdentity: { uid: '10001' }, conversationMode: 'chat' });
  assert.deepEqual(p.option.aggregate_params, {
    conversation_mode: 'chat', mode_id: '1', model_item_key: '0', provider_id: '', reasoning_effort: '5',
  });
  assert.deepEqual(p.option.chat_entry_source.biz_ext, p.option.aggregate_params);
  assert.equal(p.option.agent_mode, 2);
  assert.equal(p.ext.agent_mode, '2');
  assert.equal(p.option.need_deep_think, 0);
  assert.equal(p.ext.need_deep_think, '0');
  assert.deepEqual(p.option.conversation_init_ext, { mode_id: '1', model_item_key: '0', reasoning_effort: '5' });
  assert.deepEqual(p.option.model_config, { additional_list: [], model_extra_params: {}, model_item_key: '0', reasoning_effort: 5 });
  const extGtp = JSON.parse(p.ext.general_task_param);
  assert.deepEqual(Object.keys(extGtp), ['need_modify_conversation', 'server_do_compare', 'task_input_json']);
  assert.equal(extGtp.need_modify_conversation, false);
  assert.equal(extGtp.server_do_compare, true);
  assert.equal(p.option.general_task_param.source_type, 0);
  assert.equal(p.option.general_task_param.action, 0);
  assert.equal('agent_task_param' in p.option.general_task_param, false);
  assert.equal('runtime_type' in p.option.general_task_param, false);
  // 默认仍是工作台 office 载荷，避免影响既有调用方
  const office = buildAndroidPayload('295', { mobileIdentity: { uid: '10001' } });
  assert.equal(office.option.aggregate_params.conversation_mode, 'office');
  assert.equal(office.option.aggregate_params.mode_id, '3');
  assert.equal(office.option.aggregate_params.agent_mode, undefined);
  assert.equal(office.option.agent_mode, 1);
  assert.equal(office.ext.need_deep_think, '10001');
});

test('android-offline：缺签名材料/非法 KDF 时结构化报错', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'mobile-android-invalid.json');
  saveMobileOfflineBundle({ version: 1, profile: 'android', headers: { Cookie: 'sid=x' }, android: { eeInfo: [], kdf: {}, signer: {} } }, { file });
  assert.throws(() => loadMobileOfflineBundle('android', { file }), (e) => e.code === 'MOBILE_OFFLINE_ANDROID_MATERIAL_MISSING');
  const badKdf = path.join(dir, 'mobile-android-bad-kdf.json');
  saveMobileOfflineBundle({ version: 1, profile: 'android', headers: { Cookie: 'sid=x' }, android: { eeInfo: [{ id: `${UID}+chat_complet`, key: 'x', ticket: 't' }], kdf: { hmacKeyB64: 'bad', aesKeyB64: 'bad' }, signer: { command: 'python' } } }, { file: badKdf });
  assert.throws(() => loadMobileOfflineBundle('android', { file: badKdf }), (e) => e.code === 'MOBILE_OFFLINE_ANDROID_KDF_INVALID');
  const missingSigner = path.join(dir, 'mobile-android-missing-signer.json');
  saveMobileOfflineBundle({ version: 1, profile: 'android', headers: { Cookie: 'sid=x' }, android: { eeInfo: [{ id: `${UID}+chat_complet`, key: 'x', ticket: 't' }], kdf: { hmacKeyB64: HMAC_KEY.toString('base64'), aesKeyB64: AES_KEY.toString('base64') } } }, { file: missingSigner });
  assert.throws(() => loadMobileOfflineBundle('android', { file: missingSigner }), (e) => e.code === 'MOBILE_OFFLINE_ANDROID_SIGNER_MISSING');
});
