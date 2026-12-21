import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  buildBundleFromCapture,
  extractUrlAndHeaders,
  extractTicketGuard,
  normalizeHeaders,
  parseBodyState,
} from '../scripts/import-mobile-offline.mjs';
import { saveMobileOfflineBundle, loadMobileOfflineBundle, validateMobileOfflineBundle } from '../src/cloud/mobile-offline.mjs';

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-mobile-import-'));
  return path.join(dir, name);
}

const KEY_B64 = Buffer.alloc(32, 9).toString('base64');
const TS_SIGN = 'ts.1.' + 'b'.repeat(128);
const URL_BASE = 'https://api-normal.doubao.com/chat/completion?uid=4493082515222874&device_id=3621114300868602&iid=3621114300872698&klink_egdi=k-link&flow_process_id=51593';

function makeClientData(tsSignRee = TS_SIGN) {
  return Buffer.from(JSON.stringify({ ts_sign_ree: tsSignRee, req_content: 'ticket,path,timestamp' })).toString('base64');
}

function syntheticEventsCapture(extraHeaders = {}) {
  return [
    { ev: 'loaded' },
    {
      ev: 'hdr',
      url: URL_BASE,
      headers: {
        Cookie: 'sessionid=synthetic-cookie; sid_tt=synthetic',
        'X-Tt-Token': 'ticket-synthetic',
        'bd-ticket-guard-client-data': makeClientData(),
        'Content-Length': '1234',
        Host: 'api-normal.doubao.com',
        'x-tt-e-k': 'ek-synthetic',
        Accept: 'text/event-stream',
        ...extraHeaders,
      },
    },
    { ev: 'body', url: URL_BASE, len: 999 },
  ];
}

test('import capture：从 Frida hdr 事件数组提取最后一条完整 URL 与 headers，并剔除 hop-by-hop 头', () => {
  const capture = syntheticEventsCapture({ connection: 'keep-alive' });
  const { url, headers } = extractUrlAndHeaders(capture);
  assert.equal(url, URL_BASE);
  assert.equal(headers.Cookie, 'sessionid=synthetic-cookie; sid_tt=synthetic');
  assert.equal(headers['x-tt-e-k'], 'ek-synthetic');
  assert.equal('Content-Length' in headers, false);
  assert.equal('Host' in headers, false);
  assert.equal('connection' in headers, false);
});

test('import capture：从 ticket material 的 hmacKeysB64 + 抓包 ts_sign_ree 组装 ticketGuard', () => {
  const headers = normalizeHeaders(syntheticEventsCapture()[1].headers);
  const tg = extractTicketGuard({
    headers,
    ticketMaterial: { hmacKeysB64: [KEY_B64, Buffer.alloc(32, 1).toString('base64')] },
    keyIndex: 0,
  });
  assert.deepEqual(tg, { algorithm: 'HMAC-SHA256', keyType: 'REE', hmacKeyB64: KEY_B64, tsSignRee: TS_SIGN });
});

test('import capture：iOS bundle 汇总 31 全头、identity、ticketGuard 和 body 会话状态，并通过校验写盘', () => {
  const body = {
    client_meta: { conversation_id: 'conv-import', last_section_id: 'sec-import', last_message_index: 8475 },
    option: { need_create_conversation: false },
  };
  const capture = syntheticEventsCapture();
  // 4 个基础真头（Cookie/X-Tt-Token/client-data/x-tt-e-k）+ Accept + 上方 26 个补充头 = 31；Hop 头已剔除
  const fridaHeaders = capture[1].headers;
  const extra = [
    'x-vc-bdturing-sdk-version', 'x-tt-token-supplement', 'x-tt-e-b', 'x-tt-passport-mfa-token',
    'bd-ticket-guard-ree-public-key', 'doubao_device_platform', 'session-tlb-tag', 'x-tt-request-tag',
    'passport-sdk-version', 'bd-ticket-guard-version', 'X-SS-Cookie', 'bd-ticket-guard-key-sign',
    'doubao_os_version', 'User-Agent', 'Content-Type', 'doubao_device_brand', 'x-ttnet-request-api-type',
    'x-ttnet-req-biz-id', 'imsdk_is_auto', 'token-tlb-tag', 'X-OMNI-REQUEST', 'sdk-version',
    'bd-ticket-guard-iteration-version', 'tt-request-time', 'doubao_update_version_code', 'doubao_device_type',
  ];
  for (const k of extra) fridaHeaders[k] = `synthetic-${k}`;
  // 当前合成头为 5 + 26 = 31（其中 Content-Length/Host/connection 被剔除后需保持真实 31 头语义：见下）
  const bundle = buildBundleFromCapture({
    profile: 'ios',
    capture,
    body,
    ticketMaterial: { hmacKeysB64: [KEY_B64] },
  });
  assert.equal(bundle.profile, 'ios');
  assert.match(bundle.url, /^https:\/\/api-normal\.doubao\.com\/chat\/completion\?/);
  assert.equal(bundle.identity.uid, '4493082515222874');
  assert.equal(bundle.identity.deviceId, '3621114300868602');
  assert.equal(bundle.identity.flowProcessId, '51593');
  assert.equal(bundle.ticketGuard.hmacKeyB64, KEY_B64);
  assert.equal(bundle.ticketGuard.tsSignRee, TS_SIGN);
  assert.equal(bundle.conversationId, 'conv-import');
  assert.equal(bundle.lastSectionId, 'sec-import');
  assert.equal(bundle.lastMessageIndex, 8475);
  assert.equal(bundle.needCreateConversation, false);
  assert.equal(Object.keys(bundle.headers).length, 31);
  assert.equal('Content-Length' in bundle.headers, false);
  assert.equal('Host' in bundle.headers, false);

  const file = tmpFile('mobile-ios.json');
  saveMobileOfflineBundle(bundle, { file });
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777), 0o600);
  const loaded = loadMobileOfflineBundle('ios', { file });
  assert.equal(loaded.ticketGuard.hmacKeyB64, KEY_B64);
  assert.equal(loaded.lastMessageIndex, 8475);
});

test('import capture：iOS 缺少 ticketGuard 时拒绝生成会话包；显式覆盖状态优先于 body', () => {
  const capture = syntheticEventsCapture();
  assert.throws(
    () => buildBundleFromCapture({ profile: 'ios', capture }),
    /ticketGuard/u,
  );
  const bundle = buildBundleFromCapture({
    profile: 'ios',
    capture,
    body: { client_meta: { conversation_id: 'conv-body', last_section_id: 'sec-body', last_message_index: 10 } },
    ticketMaterial: { hmacKeysB64: [KEY_B64] },
    conversationId: 'conv-override',
    lastMessageIndex: '20',
    needCreateConversation: true,
  });
  assert.equal(bundle.conversationId, 'conv-override');
  assert.equal(bundle.lastSectionId, 'sec-body');
  assert.equal(bundle.lastMessageIndex, 20);
  assert.equal(bundle.needCreateConversation, true);
});

test('import capture：Android 不要求 ticketGuard，但缺 Cookie 会拒绝', () => {
  const capture = syntheticEventsCapture();
  const bundle = buildBundleFromCapture({ profile: 'android', capture });
  assert.equal('ticketGuard' in bundle, false);
  assert.equal(bundle.profile, 'android');
  assert.throws(
    () => buildBundleFromCapture({
      profile: 'android',
      capture: [{ ev: 'hdr', url: URL_BASE, headers: { 'X-Tt-Token': 'ticket-only' } }],
    }),
    /Cookie/u,
  );
});

test('bundle 校验：缺 Cookie / 非法 hmac key 给出结构化错误码', () => {
  const base = {
    version: 1,
    profile: 'ios',
    headers: { Cookie: 'sessionid=x', 'X-Tt-Token': 'ticket' },
    ticketGuard: { hmacKeyB64: KEY_B64, tsSignRee: TS_SIGN },
  };
  assert.throws(
    () => validateMobileOfflineBundle('ios', { ...base, headers: { 'X-Tt-Token': 'ticket' } }),
    (e) => e.code === 'MOBILE_OFFLINE_COOKIE_MISSING',
  );
  assert.throws(
    () => validateMobileOfflineBundle('ios', { ...base, ticketGuard: { hmacKeyB64: 'AA==', tsSignRee: TS_SIGN } }),
    (e) => e.code === 'MOBILE_OFFLINE_TICKET_GUARD_INVALID',
  );
});

test('parseBodyState：解析 conversation_id / last_section_id / last_message_index / need_create_conversation', () => {
  assert.deepEqual(
    parseBodyState(JSON.stringify({
      client_meta: { conversation_id: 123, last_section_id: 's1', last_message_index: '45' },
      option: { need_create_conversation: true },
    })),
    { conversationId: '123', lastSectionId: 's1', lastMessageIndex: 45, needCreateConversation: true },
  );
  assert.deepEqual(parseBodyState('not json'), {});
});