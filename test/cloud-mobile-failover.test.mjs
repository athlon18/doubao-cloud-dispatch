import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPayload, buildQuery, buildQueryEntries, buildMobileHeaders } from '../src/cloud/protocol.mjs';
import { dispatch } from '../src/cloud/dispatch.mjs';
import {
  dispatchWithFallback, callMobileBridge, classifyCloudFailure, resolveBridgeCommand,
  isProfileBlocked, markProfileRateLimited, clearProfileBlock, computeCooldownMs,
  parseProfileList, resolveProfileChain, collectCloudStatus, clearProfileCooldowns, CloudFailoverError,
} from '../src/cloud/failover.mjs';
import { parseExtArgs } from '../src/ext.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, 'fixtures', 'mobile-bridge-echo.mjs');
const BRIDGE_CMD = JSON.stringify([process.execPath, FIXTURE]);

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-failover-'));
  return path.join(dir, name);
}
const identity = { uid: '10001', deviceId: 'device-xyz', iid: 'iid-xyz', klinkEgdi: 'klink-xyz', flowProcessId: '99' };

test('Android 兼容 profile：工作模式字段与抓包一致（office + chat_entry_source）', () => {
  const p = buildPayload('跑一下 hostname', { clientProfile: 'android', mobileIdentity: identity });
  assert.equal(p.option.chat_entry_source.biz_ext.conversation_mode, 'office');
  assert.equal(p.option.chat_entry_source.biz_ext.agent_mode, undefined);
  assert.equal(p.option.aggregate_params.conversation_mode, 'office');
  assert.equal('conversation_mode' in p.option, false);
  assert.equal(p.option.agent_mode, 1);
  assert.equal(p.option.need_deep_think, 10001);
  assert.equal(p.option.reasoning_effort, undefined);
  assert.equal(p.option.aggregate_params.model_item_key, 'person-deepseek-v4-1-flash-261017');
  assert.equal(p.option.chat_entry_source.biz_ext.reasoning_effort, '5');
  assert.equal(typeof p.ext.general_task_param, 'string');
  assert.equal(JSON.parse(p.ext.general_task_param).runtime_type, 1);
  assert.equal(JSON.parse(p.option.general_task_param.task_input_json).local_connectors.length, 6);
  assert.equal(p.client_meta.bot_id, '7234781073513644036');
  assert.match(p.client_meta.local_conversation_id, /^main_[0-9a-f-]+_7234781073513644036-local$/);
  assert.equal(p.messages[0].content_block[0].content.text_block.text, '跑一下 hostname');
  assert.equal(p.option.conversation_init_option.need_ack_conversation, true);
  assert.equal(JSON.parse(p.option.conversation_init_ext.agent_task_param).selected_device_id, null);
  assert.equal('need_create_conversation' in p.option, true);
});

test('Android 兼容 profile：query 48 项 / 47 唯一键，region 重复，不含 a_bogus', () => {
  const entries = buildQueryEntries({ clientProfile: 'android', rticket: '1700000000000', mobileIdentity: identity });
  assert.equal(entries.length, 48);
  assert.equal(new Set(entries.map(([k]) => k)).size, 47);
  assert.equal(entries[0][0], 'flow_im_arch');
  assert.equal(entries[1][0], 'is_retry');
  assert.equal(entries.filter(([k]) => k === 'region').length, 2);
  assert.equal(entries.find(([k]) => k === 'uid')[1], '10001');
  assert.equal(entries.find(([k]) => k === 'device_id')[1], 'device-xyz');
  assert.equal(entries.find(([k]) => k === '_rticket')[1], '1700000000000');
  assert.equal(entries.find(([k]) => k === 'device_platform')[1], 'android');
  assert.equal(entries.some(([k]) => k === 'a_bogus'), false);
  const q = buildQuery({ clientProfile: 'android', rticket: '1', mobileIdentity: identity });
  assert.equal(q.doubao_device_brand, 'Xiaomi');
});

test('iOS 兼容 profile：无 chat_entry_source / 无 office，query 100 项 / 52 唯一键', () => {
  const p = buildPayload('跑一下 hostname', { clientProfile: 'ios', mobileIdentity: identity });
  assert.equal('chat_entry_source' in p.option, false);
  assert.equal('conversation_mode' in p.option, false);
  assert.equal('conversation_mode' in p.option.aggregate_params, false);
  assert.equal(p.option.aggregate_params.agent_mode, '1');
  assert.equal(p.option.aggregate_params.computer_type, 'cloud');
  assert.equal(p.option.aggregate_params.computer_status, 'online');
  assert.equal(p.option.aggregate_params.reasoning_effort, '5');
  assert.deepEqual(p.option.conversation_init_ext, {});
  assert.equal('general_task_param' in p.ext, false);
  assert.equal(p.chat_ability.ability_type, 0);
  assert.equal(JSON.parse(p.option.general_task_param.task_input_json).local_connectors.length, 4);
  assert.equal(p.option.general_task_param.project_id, '');
  assert.equal(p.client_meta.local_permissions.every(x => x.status === 3), true);
  const entries = buildQueryEntries({ clientProfile: 'ios', mobileIdentity: identity });
  assert.equal(entries.length, 100);
  assert.equal(new Set(entries.map(([k]) => k)).size, 52);
  assert.equal(entries.filter(([k]) => k === 'flow_im_arch').length, 1);
  assert.equal(entries.filter(([k]) => k === 'is_retry').length, 1);
  assert.equal(entries.filter(([k]) => k === 'ttnet_timeout_millis').length, 1);
  assert.equal(entries.some(([k]) => k === 'a_bogus'), false);
});

test('原生 header 形态：不自动混入桌面 Cookie / a_bogus', () => {
  const h = buildMobileHeaders('android', {});
  assert.equal(h['X-OMNI-REQUEST'], '1');
  assert.equal(h['Accept'], 'application/json');
  assert.equal(h['Content-Type'], 'application/json');
  assert.match(h['User-Agent'], /^Doubao\/16\.2\.0/u);
  assert.equal('Cookie' in h, false);
  const hi = buildMobileHeaders('ios', {});
  assert.equal(hi['X-OMNI-REQUEST'], '1');
  assert.equal(hi['Content-Type'], 'application/json; encoding=utf-8');
  assert.equal('bd-ticket-guard-client-data' in hi, false); // 动态值必须由桥/设备提供
  const over = buildMobileHeaders('ios', {
    mobileHeaders: {
      'bd-ticket-guard-client-data': 'devsig',
      'cookie': 'sessionid=test',
      'user-agent': 'override-ua',
    },
  });
  assert.equal(over['bd-ticket-guard-client-data'], 'devsig');
  assert.equal(over['cookie'], 'sessionid=test');
  assert.equal(over['user-agent'], 'override-ua');
  assert.equal('Cookie' in over, false);
  assert.equal('User-Agent' in over, false);
  assert.equal(Object.keys(over).filter(k => k.toLowerCase() === 'cookie').length, 1);
});

test('限流分类：710022004 / 710022002 / 429 + Retry-After / shark_admin verify', () => {
  const c1 = classifyCloudFailure(new Error('dispatch: response had no SSE_ACK; body=STREAM_ERROR {"error_code":710022004,"decision":{"decision_type":"verify","source":"shark_admin"}}'));
  assert.equal(c1.rateLimited, true);
  assert.equal(c1.code, 710022004);
  assert.equal(c1.kind, 'rate_limit');
  assert.equal(c1.verification, false);
  assert.equal(c1.retryable, true);
  const c2 = classifyCloudFailure(new Error('710022002 当前服务访问频繁，请稍后重试'));
  assert.equal(c2.rateLimited, true);
  assert.equal(c2.code, 710022002);
  assert.equal(c2.kind, 'rate_limit');
  const e429 = new Error('doubao /chat/completion HTTP 429');
  e429.status = 429;
  e429.retryAfter = '120';
  const c3 = classifyCloudFailure(e429);
  assert.equal(c3.rateLimited, true);
  assert.equal(c3.code, 429);
  assert.equal(c3.retryAfterMs, 120000);
  assert.equal(computeCooldownMs(c3, {}), 120000);
  const c4 = classifyCloudFailure(new Error('connect ECONNREFUSED'));
  assert.equal(c4.rateLimited, false);
});

test('冷却台账：人机验证持久挂起直到显式清除，不随冷却时间自动过期', () => {
  const file = tmpFile('rl.json');
  const now = 1_800_000_000_000;
  markProfileRateLimited('desktop', { code: 710022004, kind: 'verification', subtype: 'semantic_reasoning' }, { file, now, cooldownMs: 600000 });
  const first = isProfileBlocked('desktop', { file, now: now + 1000 });
  assert.equal(first.code, 710022004);
  assert.equal(first.requiresManualVerification, true);
  assert.equal(first.remainingMs, null);
  assert.equal(first.subtype, 'semantic_reasoning');
  assert.equal(isProfileBlocked('desktop', { file, now: now + 600001 }).requiresManualVerification, true);
  assert.equal(isProfileBlocked('ios', { file, now }), null);
  assert.equal(clearProfileBlock('desktop', { file }), false);
  assert.equal(isProfileBlocked('desktop', { file, now }).requiresManualVerification, true);
  const cleared = clearProfileCooldowns({ target: 'all', file });
  assert.deepEqual(cleared.cleared, ['desktop']);
  assert.equal(isProfileBlocked('desktop', { file, now }), null);
});

test('cloud 通道状态：结构化诊断冷却、凭据与脱机会话包，不发网络请求', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-status-'));
  const rateLimitFile = path.join(dir, 'rl.json');
  const now = 1_800_000_000_000;
  const baseEnv = {
    HOME: dir,
    DCD_COOKIE_FILE: path.join(dir, 'missing-cookies.json'),
    DCD_IOS_OFFLINE_PROFILE: path.join(dir, 'missing-ios.json'),
    DCD_ANDROID_OFFLINE_PROFILE: path.join(dir, 'missing-android.json'),
  };
  markProfileRateLimited('desktop', { code: 710022004, kind: 'verification' }, { file: rateLimitFile, now, cooldownMs: 600000 });

  const status = collectCloudStatus({ env: baseEnv, rateLimitFile, now: now + 1000 });
  assert.deepEqual(status.fallbackOrder, ['desktop', 'mac', 'ios', 'android']);
  assert.equal(status.profiles[0].blocked, true);
  assert.equal(status.profiles[0].cooldown.requiresManualVerification, true);
  assert.equal(status.profiles[0].cooldown.remainingMs, null);
  assert.equal(status.profiles[0].availableNow, false);
  assert.equal(status.profiles[0].ready, false);
  assert.equal(status.profiles[0].checks.cookie.error, 'cookie_file_missing');
  assert.equal(status.profiles[1].ready, false);
  assert.ok(status.profiles[1].issues.includes('mac_device_id_not_configured'));
  assert.ok(status.profiles[1].issues.includes('mac_iid_not_configured'));
  assert.equal(status.profiles[2].ready, false);
  assert.equal(status.profiles[2].issues[0], 'MOBILE_OFFLINE_PROFILE_MISSING');
  assert.equal(status.recommendedProfile, null);

  const cookieFile = path.join(dir, 'cookies.json');
  fs.writeFileSync(cookieFile, JSON.stringify({ sessionid: 'test-cookie' }), { mode: 0o600 });
  const iosFile = path.join(dir, 'mobile-ios.json');
  fs.writeFileSync(iosFile, JSON.stringify({
    profile: 'ios',
    headers: { Cookie: 'sessionid=test-cookie' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 1).toString('base64'), tsSignRee: 'dummy-ts-sign' },
  }), { mode: 0o600 });
  const env2 = {
    ...baseEnv,
    DCD_COOKIE_FILE: cookieFile,
    DCD_IOS_OFFLINE_PROFILE: iosFile,
    DCD_CLIENT_DEVICE_ID: 'mac-device-id',
    DCD_CLIENT_IID: 'mac-iid',
  };
  const status2 = collectCloudStatus({ env: env2, rateLimitFile, now: now + 1000 });
  assert.equal(status2.profiles[0].ready, true);
  assert.equal(status2.profiles[1].ready, true);
  assert.deepEqual(status2.profiles[1].issues, []);
  assert.equal(status2.profiles[2].ready, true);
  assert.equal(status2.profiles[2].checks.bundle.hasTicketGuard, true);
  assert.equal(status2.profiles[3].ready, false);
  assert.equal(status2.recommendedProfile, 'mac');
});

test('clearProfileCooldowns：按通道或全部清空冷却台账', () => {
  const file = tmpFile('rl.json');
  const now = 1_800_000_000_000;
  markProfileRateLimited('desktop', { code: 710022004, kind: 'verification' }, { file, now, cooldownMs: 600000 });
  markProfileRateLimited('ios', { code: 710022002, kind: 'rate_limit' }, { file, now, cooldownMs: 1800000 });
  const r1 = clearProfileCooldowns({ target: 'ios', file });
  assert.deepEqual(r1.cleared, ['ios']);
  assert.equal(isProfileBlocked('ios', { file, now: now + 1000 }), null);
  assert.equal(isProfileBlocked('desktop', { file, now: now + 1000 }).code, 710022004);
  const r2 = clearProfileCooldowns({ target: 'all', file });
  assert.deepEqual(r2.cleared, ['desktop']);
  assert.equal(isProfileBlocked('desktop', { file, now: now + 1000 }), null);
  assert.throws(() => clearProfileCooldowns({ target: 'bogus', file }), /invalid cooldown target/u);
  assert.deepEqual(resolveProfileChain({ clientProfile: 'auto', env: { DCD_FALLBACK_PROFILES: 'mac,ios' } }).chain, ['mac', 'ios']);
  assert.deepEqual(resolveProfileChain({ clientProfile: 'desktop', fallbackProfiles: ['mac', 'ios'] }).chain, ['desktop', 'mac', 'ios']);
  assert.deepEqual(resolveProfileChain({ clientProfile: 'auto', fallbackProfiles: [], env: {} }).chain, ['desktop', 'mac', 'ios', 'android']);
  assert.deepEqual(resolveProfileChain({ clientProfile: 'auto', fallbackProfiles: [], env: { DCD_FALLBACK_PROFILES: 'desktop,ios' } }).chain, ['desktop', 'ios']);
});

test('dispatchWithFallback：桌面 710022002 → 自动切 iOS 设备桥并写入 120s 起冷却', async () => {
  const rateLimitFile = tmpFile('rl.json');
  const env = { ...process.env, DCD_IOS_OFFLINE_PROFILE: tmpFile('no-ios.json'), DCD_IOS_BRIDGE_CMD: BRIDGE_CMD };
  const desktopErr = new Error('dispatch: response had no SSE_ACK body=STREAM_ERROR {"error_code":710022002,"error_msg":"当前服务访问频繁，请稍后重试"}');
  let desktopCalls = 0;
  const res = await dispatchWithFallback({
    text: '跑一下 hostname', workspace: '/tmp/ws', timeoutSec: 30, clientProfile: 'auto',
    fallbackProfiles: ['desktop', 'ios'], env, rateLimitFile, now: 1000000, bridgeTimeoutMs: 10000,
    dispatchImpl: async () => { desktopCalls += 1; throw desktopErr; },
  });
  assert.equal(desktopCalls, 1);
  assert.equal(res.ok, true);
  assert.equal(res.profile, 'ios');
  assert.equal(res.profileKind, 'mobile-bridge');
  assert.equal(res.text, 'bridge:ios:跑一下 hostname');
  assert.equal(res.conversationId, 'bridge-conv-1');
  assert.deepEqual(res.attempts.map(a => `${a.profile}:${a.status}`), ['desktop:failed', 'ios:ok']);
  assert.equal(res.attempts[0].code, 710022002);
  const blocked = isProfileBlocked('desktop', { file: rateLimitFile, now: 1000000 });
  assert.equal(blocked.kind, 'rate_limit');
  assert.equal(blocked.blockedUntil, 1000000 + 120000);
  assert.equal(blocked.strikes, 1);

  // 第二次：桌面冷却中直接跳过，不再打桌面，直接走 iOS 桥
  let desktopCalls2 = 0;
  const res2 = await dispatchWithFallback({
    text: '第二次', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios'],
    env, rateLimitFile, now: 1001000, bridgeTimeoutMs: 10000,
    dispatchImpl: async () => { desktopCalls2 += 1; throw desktopErr; },
  });
  assert.equal(desktopCalls2, 0);
  assert.equal(res2.profile, 'ios');
  assert.equal(res2.attempts[0].status, 'skipped');
  assert.equal(res2.attempts[0].reason, 'cooldown');
});

test('dispatchWithFallback：无设备桥时返回结构化失败，不冒充系统故障', async () => {
  const rateLimitFile = tmpFile('rl.json');
  const env = { ...process.env, DCD_IOS_OFFLINE_PROFILE: tmpFile('no-ios.json'), DCD_ANDROID_OFFLINE_PROFILE: tmpFile('no-android.json') };
  delete env.DCD_IOS_BRIDGE_CMD;
  delete env.DCD_ANDROID_BRIDGE_CMD;
  delete env.DCD_MOBILE_BRIDGE_CMD;
  const err = Object.assign(new Error('710022002 capacity_exceeded'), { status: 200 });
  await assert.rejects(
    dispatchWithFallback({
      text: 'probe', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios', 'android'],
      env, rateLimitFile, noCooldown: true,
      dispatchImpl: async () => { throw err; },
    }),
    (e) => {
      assert.equal(e instanceof CloudFailoverError, true);
      assert.equal(e.rateLimited, true);
      assert.deepEqual(e.attempts.map(a => `${a.profile}:${a.status}`), ['desktop:failed', 'ios:skipped', 'android:skipped']);
      assert.equal(e.attempts[1].reason, 'offline_profile_missing');
      assert.match(e.message, /mobile-ios\.json/u);
      return true;
    },
  );
});

test('dispatchWithFallback：显式 --client-profile ios 只走 iOS 桥，不混桌面', async () => {
  const rateLimitFile = tmpFile('rl.json');
  const env = { ...process.env, DCD_IOS_OFFLINE_PROFILE: tmpFile('no-ios.json'), DCD_IOS_BRIDGE_CMD: BRIDGE_CMD };
  let desktopCalls = 0;
  const res = await dispatchWithFallback({
    text: 'hello', clientProfile: 'ios', env, rateLimitFile, timeoutSec: 15, bridgeTimeoutMs: 10000,
    dispatchImpl: async () => { desktopCalls += 1; throw new Error('must not be called'); },
  });
  assert.equal(desktopCalls, 0);
  assert.equal(res.profile, 'ios');
  assert.equal(res.text, 'bridge:ios:hello');

  await assert.rejects(
    dispatchWithFallback({
      text: 'FAIL_OTHER', clientProfile: 'ios', env, rateLimitFile, bridgeTimeoutMs: 10000,
      dispatchImpl: async () => { throw new Error('must not be called'); },
    }),
    (e) => e.code === 'MOBILE_BRIDGE_EXIT' || /设备桥失败/u.test(e.message),
  );
});

test('dispatchWithFallback：设备桥报限流 710022002 → 冷却 iOS 并继续切 Android', async () => {
  const rateLimitFile = tmpFile('rl.json');
  const env = {
    ...process.env,
    DCD_IOS_OFFLINE_PROFILE: tmpFile('no-ios.json'),
    DCD_ANDROID_OFFLINE_PROFILE: tmpFile('no-android.json'),
    DCD_IOS_BRIDGE_CMD: BRIDGE_CMD,
    DCD_ANDROID_BRIDGE_CMD: JSON.stringify([process.execPath, FIXTURE, '--android']),
  };
  const res = await dispatchWithFallback({
    text: 'FAIL_RATE', clientProfile: 'auto', fallbackProfiles: ['ios', 'android'],
    env, rateLimitFile, bridgeTimeoutMs: 10000,
    dispatchImpl: async () => { throw new Error('must not be called'); },
  });
  assert.equal(res.ok, true);
  assert.equal(res.profile, 'android');
  assert.equal(res.text, 'bridge:android:FAIL_RATE');
  assert.equal(res.attempts[0].code, 710022002);
  assert.equal(res.attempts[1].status, 'ok');
  assert.equal(isProfileBlocked('ios', { file: rateLimitFile }).kind, 'rate_limit');
});

test('callMobileBridge：stdin/stdout 协议、workspace/timeout 透传、退出码错误', async () => {
  const env = { DCD_IOS_BRIDGE_CMD: BRIDGE_CMD };
  const res = await callMobileBridge('ios', { text: 'ping', workspace: '/tmp/w', timeoutSec: 42, conversationId: 'conv-9' }, { env });
  assert.equal(res.ok, true);
  assert.equal(res.profile, 'ios');
  assert.equal(res.text, 'bridge:ios:ping');
  assert.equal(res.conversationId, 'conv-9');
  assert.equal(res.bridge, 'DCD_IOS_BRIDGE_CMD');
  await assert.rejects(
    callMobileBridge('ios', { text: 'FAIL_OTHER' }, { env }),
    (e) => e.code === 'MOBILE_BRIDGE_EXIT' && /app crashed/u.test(e.message),
  );
  await assert.rejects(
    callMobileBridge('android', { text: 'x' }, { env: {} }),
    (e) => e.code === 'MOBILE_BRIDGE_UNAVAILABLE',
  );
});

test('resolveBridgeCommand：支持 shell 字符串和 JSON 数组；profile 列表校验', () => {
  assert.equal(resolveBridgeCommand('ios', {}), null);
  assert.deepEqual(resolveBridgeCommand('ios', { DCD_IOS_BRIDGE_CMD: 'node bridge.js' }).args, ['-c', 'node bridge.js']);
  assert.deepEqual(resolveBridgeCommand('ios', { DCD_IOS_BRIDGE_CMD: '["node","bridge.js"]' }).cmd, 'node');
  assert.deepEqual(parseProfileList('desktop, ios,android,ios'), ['desktop', 'ios', 'android']);
  assert.deepEqual(parseProfileList('desktop, mac, ios'), ['desktop', 'mac', 'ios']);
  assert.throws(() => parseProfileList('auto'), /auto/u);
});

test('parseExtArgs 支持 --client-profile / --fallback-profiles', () => {
  const opts = parseExtArgs(['--runtime', 'cloud', '--client-profile', 'ios', '--fallback-profiles', 'desktop,android', 'hello']);
  assert.equal(opts.clientProfile, 'ios');
  assert.deepEqual(opts.fallbackProfiles, ['desktop', 'android']);
  assert.equal(parseExtArgs(['--runtime', 'cloud', '--client-profile', 'mac', 'hello']).clientProfile, 'mac');
  assert.equal(parseExtArgs(['--runtime', 'cloud', 'hello']).clientProfile, 'auto');
  assert.throws(() => parseExtArgs(['--runtime', 'cloud', '--client-profile', 'win', 'hello']), /invalid client profile/u);
  assert.throws(() => parseExtArgs(['--runtime', 'cloud', '--fallback-profiles', 'auto', 'hello']), /invalid fallback profiles/u);
});

test('parseExtArgs 支持 --cloud-status / --clear-cooldown', () => {
  const status = parseExtArgs(['--runtime', 'cloud', '--cloud-status', '--json']);
  assert.equal(status.cloudStatus, true);
  assert.equal(status.json, true);
  assert.equal(parseExtArgs(['--runtime', 'cloud', '--channel-status']).cloudStatus, true);
  const clear = parseExtArgs(['--runtime', 'cloud', '--clear-cooldown', 'ios']);
  assert.equal(clear.clearCooldown, 'ios');
  assert.equal(parseExtArgs(['--runtime', 'cloud', '--reset-cooldown', 'all']).clearCooldown, 'all');
  assert.throws(() => parseExtArgs(['--cloud-status']), /require --runtime cloud/u);
  assert.throws(() => parseExtArgs(['--runtime', 'cloud', '--clear-cooldown', 'bogus']), /invalid cooldown target/u);
});
