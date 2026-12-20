import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { dispatchMobileOffline, saveMobileOfflineBundle, loadMobileOfflineBundle, MobileOfflineError } from '../src/cloud/mobile-offline.mjs';
import { buildIosPayload, buildIosTicketGuardClientData, signIosTicketGuardHeaders } from '../src/cloud/mobile-protocol.mjs';
import crypto from 'node:crypto';
import { dispatchWithFallback, classifyCloudFailure, isProfileBlocked, CloudFailoverError } from '../src/cloud/failover.mjs';

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-mobile-offline-'));
  return path.join(dir, name);
}

const SSE_OK = [
  'id: 0\nevent: SSE_ACK\ndata: {"ack_client_meta":{"conversation_id":"conv-offline","section_id":"sec-1"},"query_list":[{"question_id":"q-1","local_message_id":"lm-1","message_index":1}]}\n\n',
  'id: 1\nevent: CHUNK_DELTA\ndata: {"text":"脱机通道回复"}\n\n',
  'id: 2\nevent: SSE_REPLY_END\ndata: {"end_type":3}\n\n',
].join('');
const SSE_RATE_LIMIT = 'id: 0\nevent: STREAM_ERROR\ndata: {"error_code":710022002,"error_msg":"当前服务访问频繁，请稍后重试"}\n\nid: 1\nevent: SSE_REPLY_END\ndata: {"end_type":3}\n\n';

async function withServer(handler, fn) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => handler(req, res, Buffer.concat(chunks).toString('utf8')));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    return await fn(server.address().port);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

for (const profile of ['android', 'ios']) {
  test(`dispatchMobileOffline ${profile}: 脱机会话包直发原生工作协议并解析 SSE`, async () => {
    const file = tmpFile(`mobile-${profile}.json`);
    let seen = null;
    await withServer((req, res, body) => {
      seen = { url: req.url, headers: req.headers, body: JSON.parse(body) };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(SSE_OK);
    }, async (port) => {
      const bundle = {
        version: 1, profile,
        endpoint: `http://127.0.0.1:${port}/chat/completion`,
        identity: { uid: '10001', deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' },
        headers: { Cookie: 'sessionid=fixture', 'X-OMNI-REQUEST': '1', ...(profile === 'ios' ? { 'x-Tt-Token': 'ticket-fixture', 'tt-request-time': '1' } : {}) },
        ...(profile === 'ios' ? { ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) } } : {}),
      };
      saveMobileOfflineBundle(bundle, { file });
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      const res = await dispatchMobileOffline(profile, { text: '跑一下 hostname', file, timeoutMs: 5000 });
      assert.equal(res.ok, true);
      assert.equal(res.profile, profile);
      assert.equal(res.profileKind, 'mobile-offline');
      assert.equal(res.text, '脱机通道回复');
      assert.equal(res.conversationId, 'conv-offline');
      // 成功后状态应回写会话包，下一轮续聊不再沿用旧游标
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(saved.conversationId, 'conv-offline');
      assert.equal(saved.lastSectionId, 'sec-1');
      assert.equal(saved.lastMessageIndex, 1);
      assert.equal(saved.needCreateConversation, false);
      assert.equal(seen.url.startsWith('/chat/completion?'), true);
      const u = new URL(seen.url, 'http://local');
      assert.equal(seen.headers.cookie, 'sessionid=fixture');
      assert.equal(seen.headers['x-omni-request'], '1');
      assert.equal(seen.body.messages[0].content_block[0].content.text_block.text, '跑一下 hostname');
      if (profile === 'android') {
        assert.equal([...u.searchParams].length, 48);
        assert.equal(u.searchParams.getAll('region').length, 2);
        assert.equal(seen.body.option.chat_entry_source.biz_ext.conversation_mode, 'office');
      } else {
        assert.equal([...u.searchParams].length, 100);
        assert.equal(u.searchParams.getAll('flow_im_arch').length, 1);
        assert.equal('chat_entry_source' in seen.body.option, false);
        assert.equal(seen.body.option.aggregate_params.agent_mode, '1');
        // iOS REE ticket-guard 头应本地动态重算，而不是照抄快照
        const cd = JSON.parse(Buffer.from(seen.headers['bd-ticket-guard-client-data'], 'base64').toString('utf8'));
        assert.equal(cd.req_content, 'ticket,path,timestamp');
        assert.equal(cd.ts_sign_ree, 'ts.1.' + 'a'.repeat(128));
        const expected = crypto.createHmac('sha256', Buffer.alloc(32, 7))
          .update(`ticket=ticket-fixture&path=/chat/completion&timestamp=${cd.timestamp}`).digest('base64');
        assert.equal(cd.req_sign_ree, expected);
        assert.equal(Number(seen.headers['tt-request-time']) >= cd.timestamp * 1000, true);
      }
    });
  });
}

test('dispatchMobileOffline：STREAM_ERROR 710022002 结构化抛出并可被限流分类识别', async () => {
  const file = tmpFile('mobile-ios.json');
  await withServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(SSE_RATE_LIMIT);
  }, async (port) => {
    saveMobileOfflineBundle({ version: 1, profile: 'ios', url: `http://127.0.0.1:${port}/chat/completion?x=1`, headers: { Cookie: 'sessionid=x', 'x-Tt-Token': 'ticket-fixture' }, ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) } }, { file });
    await assert.rejects(
      dispatchMobileOffline('ios', { text: 'probe', file, timeoutMs: 5000 }),
      (e) => {
        assert.equal(e instanceof MobileOfflineError, true);
        assert.equal(e.code, 710022002);
        assert.equal(classifyCloudFailure(e).rateLimited, true);
        assert.equal(classifyCloudFailure(e).code, 710022002);
        return true;
      },
    );
  });
});

test('dispatchMobileOffline：缺少会话包时抛出可区分的 MOBILE_OFFLINE_PROFILE_MISSING', async () => {
  const file = tmpFile('missing.json');
  assert.throws(() => loadMobileOfflineBundle('ios', { file }), (e) => e.code === 'MOBILE_OFFLINE_PROFILE_MISSING' && /mobile-ios\.json|missing/u.test(e.message));
  await assert.rejects(dispatchMobileOffline('ios', { text: 'probe', file }), (e) => e.code === 'MOBILE_OFFLINE_PROFILE_MISSING');
});

test('dispatchWithFallback：桌面限流后走 iOS 脱机协议，不调用设备桥', async () => {
  const rateLimitFile = tmpFile('rl.json');
  let bridgeCalls = 0;
  let offlineProfile = null;
  const res = await dispatchWithFallback({
    text: 'hello', conversationId: 'desktop-conv-should-not-leak', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios'],
    env: {}, rateLimitFile, now: 5000000, timeoutSec: 30,
    dispatchImpl: async () => { throw new Error('STREAM_ERROR {"error_code":710022004,"decision":{"decision_type":"verify","source":"shark_admin"}}'); },
    offlineImpl: async (profile, args) => { offlineProfile = profile; assert.equal(args.conversationId, undefined); return { ok: true, profile, profileKind: 'mobile-offline', text: 'offline-ok', conversationId: 'conv-1' }; },
    bridgeImpl: async () => { bridgeCalls += 1; throw new Error('bridge must not be used'); },
  });
  assert.equal(offlineProfile, 'ios');
  assert.equal(bridgeCalls, 0);
  assert.equal(res.profile, 'ios');
  assert.equal(res.profileKind, 'mobile-offline');
  assert.equal(res.text, 'offline-ok');
  assert.equal(isProfileBlocked('desktop', { file: rateLimitFile, now: 5000000 }).code, 710022004);
});

test('dispatchWithFallback：无脱机会话包且无桥时标记 offline_profile_missing，不冒充系统故障', async () => {
  const rateLimitFile = tmpFile('rl.json');
  const env = { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-home-')) };
  delete env.DCD_IOS_OFFLINE_PROFILE; delete env.DCD_ANDROID_OFFLINE_PROFILE; delete env.DCD_MOBILE_OFFLINE_PROFILE;
  delete env.DCD_IOS_BRIDGE_CMD; delete env.DCD_ANDROID_BRIDGE_CMD; delete env.DCD_MOBILE_BRIDGE_CMD;
  await assert.rejects(
    dispatchWithFallback({
      text: 'probe', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios', 'android'],
      env, rateLimitFile, noCooldown: true,
      dispatchImpl: async () => { throw new Error('710022004 capacity_exceeded'); },
    }),
    (e) => {
      assert.equal(e instanceof CloudFailoverError, true);
      assert.deepEqual(e.attempts.map(a => `${a.profile}:${a.status}`), ['desktop:failed', 'ios:skipped', 'android:skipped']);
      assert.equal(e.attempts[1].reason, 'offline_profile_missing');
      assert.match(e.attempts[1].file, /mobile-ios\.json/u);
      assert.match(e.message, /mobile-ios\.json/u);
      return true;
    },
  );
});


test('buildIosPayload：与真机 16.2.1 请求结构对齐（UUID 大小写 / permissions 顺序 / string 时间戳）', () => {
  const payload = buildIosPayload('probe', {
    mobileIdentity: { uid: '4493082515222874' },
    conversationId: 'conv-1', lastSectionId: 'sec-1', lastMessageIndex: 42,
  });
  const msg = payload.messages[0];
  assert.match(msg.local_message_id, /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
  assert.match(msg.content_block[0].block_id, /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
  assert.match(payload.option.unique_key, /^4493082515222874_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(payload.client_meta.local_permissions.map((p) => p.permission_name), [
    'BLUETOOTH', 'CALENDAR', 'ACCESS_FINE_LOCATION', 'CAMERA', 'WRITE_CONTACTS',
    'ACCESS_BACKGROUND_LOCATION', 'ACCESS_COARSE_LOCATION', 'RECORD_AUDIO',
  ]);
  assert.equal(typeof payload.ext.create_time_ms, 'string');
  assert.equal('enable_lark_switch' in payload.option, false);
  assert.equal(payload.client_meta.last_message_index, 42);
});

test('buildIosTicketGuardClientData：HMAC-SHA256 签名算法与占位 req_content 固定向量', () => {
  const hmacKeyB64 = Buffer.alloc(32, 7).toString('base64');
  const tsSignRee = 'ts.1.' + 'a'.repeat(128);
  const b64 = buildIosTicketGuardClientData({ ticket: 'ticket-fixture', requestPath: '/chat/completion', timestamp: 1797660112, tsSignRee, hmacKeyB64 });
  const cd = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  assert.equal(cd.req_content, 'ticket,path,timestamp');
  assert.equal(cd.timestamp, 1797660112);
  assert.equal(cd.ts_sign_ree, tsSignRee);
  assert.equal(cd.req_sign_ree, 'JoehZBWnnWuCenY6XKcjwigc7Dvf1awN0QNEiHLX3CQ=');
});

test('signIosTicketGuardHeaders：刷新 tt-request-time 与 bd-ticket-guard-client-data，不修改 Cookie', () => {
  const hmacKeyB64 = Buffer.alloc(32, 7).toString('base64');
  const tsSignRee = 'ts.1.' + 'a'.repeat(128);
  const headers = signIosTicketGuardHeaders({ Cookie: 'sid=x', 'x-Tt-Token': 'ticket-fixture', 'tt-request-time': '1' }, { requestPath: '/chat/completion', nowMs: 1797660112123, hmacKeyB64, tsSignRee });
  assert.equal(headers.Cookie, 'sid=x');
  assert.equal(headers['x-Tt-Token'], 'ticket-fixture');
  assert.equal(headers['tt-request-time'], '1797660112123');
  const cd = JSON.parse(Buffer.from(headers['bd-ticket-guard-client-data'], 'base64').toString('utf8'));
  assert.equal(cd.timestamp, 1797660112);
  assert.equal(cd.req_content, 'ticket,path,timestamp');
});

test('dispatchMobileOffline ios：缺少 ticketGuard 材料时结构化报 MOBILE_OFFLINE_TICKET_GUARD_MISSING', async () => {
  const file = tmpFile('mobile-ios.json');
  saveMobileOfflineBundle({ version: 1, profile: 'ios', headers: { Cookie: 'sid=x', 'x-Tt-Token': 'ticket-fixture' } }, { file });
  assert.throws(() => loadMobileOfflineBundle('ios', { file }), (e) => e.code === 'MOBILE_OFFLINE_TICKET_GUARD_MISSING');
  await assert.rejects(dispatchMobileOffline('ios', { text: 'probe', file }), (e) => e.code === 'MOBILE_OFFLINE_TICKET_GUARD_MISSING');
});
