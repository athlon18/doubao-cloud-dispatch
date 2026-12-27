import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyCloudFailure, parseSharkDecision, computeCooldownMs,
  markProfileRateLimited, isProfileBlocked, getAccountBlock,
  clearProfileBlock, clearCooldownEntry, dispatchWithFallback, CloudFailoverError,
} from '../src/cloud/failover.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { freshClientIdentity } from '../src/cloud/identity.mjs';
import { riskListBlocks } from '../src/cloud/risk-ledger.mjs';
import { createAccountPoolChat, createAccountStats } from '../src/gateway/account-pool.mjs';

const logger = { log() {}, warn() {}, error() {} };

function tmpFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-risk-'));
  return path.join(dir, name);
}

function makePoolStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-risk-pool-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa; x=1', primary: true });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=bbb; y=2' });
  return { store, a, b, dir };
}

function realVerificationError() {
  const decision = JSON.stringify({
    code: '10000',
    from: 'shark_admin',
    type: 'verify',
    subtype: 'semantic_reasoning',
    verify_scene: 'doubao_message_web',
    log_id: '20261130095544F63C59B79DADB7EDD8FD',
  });
  const frame = JSON.stringify({
    error_code: 710022004,
    error_msg: 'rate limited',
    extra: { ack: 0, decision },
  });
  return new Error(`dispatch: response had no SSE_ACK body=STREAM_ERROR ${frame}`);
}

test('shark_admin decision：解析 JSON 字符串内嵌帧，710022004 归为普通限流冷却而非永久挂起', () => {
  const err = realVerificationError();
  const d = parseSharkDecision(err.message);
  assert.equal(d.from, 'shark_admin');
  assert.equal(d.type, 'verify');
  assert.equal(d.subtype, 'semantic_reasoning');
  assert.equal(d.verifyScene, 'doubao_message_web');
  assert.equal(d.logId, '20261130095544F63C59B79DADB7EDD8FD');
  const cls = classifyCloudFailure(err);
  assert.equal(cls.code, 710022004);
  assert.equal(cls.kind, 'rate_limit');
  assert.equal(cls.verification, false);
  assert.equal(cls.rateLimited, true);
  assert.equal(cls.retryable, true);
  assert.equal(cls.subtype, 'semantic_reasoning');
  assert.equal(cls.verifyScene, 'doubao_message_web');
});

test('风险分级：710022002 是网关限流；429/710012004 带 verify decision 归为人工验证', () => {
  const busy = classifyCloudFailure(new Error('710022002 当前服务访问频繁，请稍后重试'));
  assert.equal(busy.kind, 'rate_limit');
  assert.equal(busy.verification, false);
  assert.equal(busy.retryable, true);
  assert.equal(busy.code, 710022002);

  const risk429 = new Error('doubao /chat/completion HTTP 429');
  risk429.status = 429;
  risk429.body = JSON.stringify({
    error_code: 710012004,
    extra: { decision: JSON.stringify({ from: 'shark_admin', type: 'verify', subtype: 'slide', verify_scene: 'doubao_message_web' }) },
  });
  const r = classifyCloudFailure(risk429);
  assert.equal(r.code, 710012004);
  assert.equal(r.kind, 'verification');
  assert.equal(r.retryable, false);
  assert.equal(r.subtype, 'slide');

  const plain429 = Object.assign(new Error('HTTP 429 too many requests'), { status: 429, retryAfter: '120' });
  const p = classifyCloudFailure(plain429);
  assert.equal(p.kind, 'rate_limit');
  assert.equal(p.code, 429);
  assert.equal(p.retryAfterMs, 120000);
});

test('冷却公式：710022002 首档 120s 起指数翻倍封顶 15min，验证无自动冷却', () => {
  const info = { kind: 'rate_limit', code: 710022002 };
  assert.equal(computeCooldownMs(info, {}, 0, { strikes: 1 }), 120000);
  assert.equal(computeCooldownMs(info, {}, 0, { strikes: 2 }), 240000);
  assert.equal(computeCooldownMs(info, {}, 0, { strikes: 3 }), 480000);
  assert.equal(computeCooldownMs(info, {}, 0, { strikes: 4 }), 900000);
  assert.equal(computeCooldownMs({ kind: 'rate_limit', code: 429 }, {}, 0, { strikes: 2 }), 120000);
  assert.equal(computeCooldownMs({ kind: 'verification', code: 710022004 }, {}, 30, { strikes: 1 }), 0);
});

test('验证台账：账号级持久挂起，自动成功清理不能解除，仅显式清除可恢复', () => {
  const file = tmpFile('rl.json');
  const now = 1_800_000_000_000;
  markProfileRateLimited('desktop', {
    kind: 'verification', code: 710022004, subtype: 'semantic_reasoning', message: 'rate limited',
  }, { file, now, accountId: 'acc_a' });
  const direct = getAccountBlock('acc_a', { file, now: now + 30 * 86400000 });
  assert.equal(direct.requiresManualVerification, true);
  assert.equal(direct.remainingMs, null);
  assert.equal(direct.scope, 'account');
  assert.equal(isProfileBlocked('mac', { file, accountId: 'acc_a', now: now + 30 * 86400000 }).kind, 'verification');
  assert.equal(getAccountBlock('acc_b', { file, now }), null);
  assert.equal(clearProfileBlock('mac', { file, accountId: 'acc_a' }), false);
  assert.equal(getAccountBlock('acc_a', { file, now: now + 30 * 86400000 }).requiresManualVerification, true);
  assert.equal(clearCooldownEntry('acc_a:*', { file }), true);
  assert.equal(getAccountBlock('acc_a', { file, now }), null);
});

test('限流台账：同账号连续命中 710022002 记录 strikes 并指数加长冷却', () => {
  const file = tmpFile('rl.json');
  let now = 1_800_000_000_000;
  markProfileRateLimited('desktop', { kind: 'rate_limit', code: 710022002 }, { file, now, accountId: 'acc_a' });
  let rec = isProfileBlocked('desktop', { file, accountId: 'acc_a', now: now + 1 });
  assert.equal(rec.strikes, 1);
  assert.equal(rec.cooldownMs, 120000);
  now += 120000;
  markProfileRateLimited('desktop', { kind: 'rate_limit', code: 710022002 }, { file, now, accountId: 'acc_a' });
  rec = isProfileBlocked('mac', { file, accountId: 'acc_a', now: now + 1 });
  assert.equal(rec.strikes, 2);
  assert.equal(rec.cooldownMs, 240000);
  now += 240000;
  markProfileRateLimited('desktop', { kind: 'rate_limit', code: 710022002 }, { file, now, accountId: 'acc_a' });
  rec = getAccountBlock('acc_a', { file, now: now + 1 });
  assert.equal(rec.strikes, 3);
  assert.equal(rec.cooldownMs, 480000);
  assert.equal(rec.scope, 'account');
});

test('dispatchWithFallback：710022004 按账号+通道线路冷却，只停当前线路，其它通道与账号不受影响', async () => {
  const file = tmpFile('rl.json');
  const home = path.dirname(file);
  const env = { ...process.env, HOME: home };
  delete env.DCD_IOS_OFFLINE_PROFILE; delete env.DCD_ANDROID_OFFLINE_PROFILE; delete env.DCD_MOBILE_OFFLINE_PROFILE;
  delete env.DCD_IOS_BRIDGE_CMD; delete env.DCD_ANDROID_BRIDGE_CMD; delete env.DCD_MOBILE_BRIDGE_CMD;
  let calls = 0;
  await assert.rejects(
    () => dispatchWithFallback({
      text: 'hi', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios', 'android'],
      env, rateLimitFile: file, now: 1_000_000, accountId: 'acc_v',
      dispatchImpl: async () => { calls += 1; throw realVerificationError(); },
    }),
    (e) => {
      assert.equal(e instanceof CloudFailoverError, true);
      assert.equal(e.kind, 'rate_limit');
      assert.equal(e.verification, false);
      assert.equal(e.retryable, true);
      assert.equal(e.statusCode, 429);
      assert.equal(e.code, 710022004);
      assert.equal(e.subtype, 'semantic_reasoning');
      assert.equal(e.attempts.length, 3);
      assert.equal(e.attempts[0].profile, 'desktop');
      assert.equal(e.attempts[0].status, 'failed');
      return true;
    },
  );
  assert.equal(calls, 1);
  // 710022004 按「账号+通道线路」冷却：不整号挂起、不封通道，其它账号不受影响。
  assert.equal(getAccountBlock('acc_v', { file, now: 1_000_001 }), null);
  const { isProfileBlocked, getChannelBlock } = await import('../src/cloud/failover.mjs');
  const routeBlock = isProfileBlocked('desktop', { file, now: 1_000_001, accountId: 'acc_v' });
  assert.equal(routeBlock.kind, 'rate_limit');
  assert.equal(routeBlock.requiresManualVerification, false);
  assert.equal(routeBlock.blockedUntil, 1_000_000 + 120000);
  assert.equal(isProfileBlocked('desktop', { file, now: 1_000_001 + 120001, accountId: 'acc_v' }), null);
  assert.equal(isProfileBlocked('desktop', { file, now: 1_000_001, accountId: 'acc_other' }), null);
  assert.equal(getChannelBlock('desktop:work', { file, now: 1_000_001 }), null);

  let calls2 = 0;
  await assert.rejects(
    () => dispatchWithFallback({
      text: 'hi again', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios', 'android'],
      env, rateLimitFile: file, now: 1_000_500, accountId: 'acc_v',
      dispatchImpl: async () => { calls2 += 1; throw new Error('must not call'); },
    }),
    (e) => {
      assert.equal(e.kind, 'rate_limit');
      assert.equal(e.statusCode, 429);
      assert.equal(e.attempts.length, 3);
      assert.equal(e.attempts.every((x) => x.status === 'skipped'), true);
      assert.equal(e.attempts[0].reason, 'cooldown');
      assert.equal(e.attempts[0].scope, 'profile');
      return true;
    },
  );
  assert.equal(calls2, 0);
});

test('dispatchWithFallback：710022002 按账号冷却，不再拿同一账号逐个 profile 试探', async () => {
  const file = tmpFile('rl.json');
  let desktopCalls = 0;
  let iosCalls = 0;
  await assert.rejects(
    () => dispatchWithFallback({
      text: 'hi', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios'], env: {}, rateLimitFile: file, now: 2_000_000, accountId: 'acc_r',
      dispatchImpl: async () => { desktopCalls += 1; throw new Error('710022002 当前服务访问频繁，请稍后重试'); },
      offlineImpl: async () => { iosCalls += 1; return { ok: true, text: 'ios' }; },
    }),
    (e) => {
      assert.equal(e.kind, 'rate_limit');
      assert.equal(e.rateLimited, true);
      assert.equal(e.statusCode, 429);
      assert.equal(e.code, 710022002);
      return true;
    },
  );
  assert.equal(desktopCalls, 1);
  assert.equal(iosCalls, 0);
  const blocked = getAccountBlock('acc_r', { file, now: 2_000_001 });
  assert.equal(blocked.kind, 'rate_limit');
  assert.equal(blocked.strikes, 1);
  assert.equal(blocked.blockedUntil, 2_000_000 + 120000);

  let laterCalls = 0;
  await assert.rejects(
    () => dispatchWithFallback({
      text: 'again', clientProfile: 'auto', fallbackProfiles: ['desktop', 'ios'], env: {}, rateLimitFile: file, now: 2_000_500, accountId: 'acc_r',
      dispatchImpl: async () => { laterCalls += 1; throw new Error('must not call'); },
      offlineImpl: async () => { laterCalls += 1; return { ok: true }; },
    }),
    (e) => e.kind === 'rate_limit' && e.attempts.every((a) => a.status === 'skipped'),
  );
  assert.equal(laterCalls, 0);
});

test('账号池：跳过人工验证挂起账号；全部挂起返回 403 且不触发上游', async () => {
  const { store, a, b } = makePoolStore();
  store.saveGatewayConfig({ accountMinIntervalMs: 0 });
  const file = store.paths.rateLimit;
  markProfileRateLimited('desktop', { kind: 'verification', code: 710012004, subtype: 'slide' }, { file, accountId: a.id });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => { calls.push(args.accountId); return { text: 'ok', meta: {} }; },
  });
  const res = await pooled({ text: 'hi', model: 'm1' });
  assert.equal(res.meta.accountId, b.id);
  assert.deepEqual(calls, [b.id]);

  markProfileRateLimited('desktop', { kind: 'verification', code: 710012004 }, { file, accountId: b.id });
  calls.length = 0;
  await assert.rejects(
    () => pooled({ text: 'hi', model: 'm1' }),
    (err) => {
      assert.equal(err.code, 'ALL_ACCOUNTS_FAILED');
      assert.equal(err.statusCode, 403);
      assert.equal(err.retryable, false);
      assert.equal(err.accountErrors.length, 2);
      assert.equal(err.accountErrors.every((e) => e.skipped && e.requiresManualVerification), true);
      assert.match(err.message, /上游验证挂起/u);
      return true;
    },
  );
  assert.deepEqual(calls, []);
});

test('账号池：同账号请求串行执行，不并发', async () => {
  const { store, a } = makePoolStore();
  store.updateAccount(a.id, { primary: true });
  const pending = [];
  let active = 0;
  let maxActive = 0;
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: () => new Promise((resolve) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      pending.push(() => { active -= 1; resolve({ text: 'ok', meta: {} }); });
    }),
  });
  const p1 = pooled({ text: 'one', model: 'm1', accountId: a.id });
  const p2 = pooled({ text: 'two', model: 'm1', accountId: a.id });
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 1);
  pending[0]();
  await p1;
  await new Promise((r) => setImmediate(r));
  assert.equal(pending.length, 2);
  pending[1]();
  await p2;
  assert.equal(maxActive, 1);
});

test('账号池：同账号最小间隔 + 限流后间隔翻倍 + 成功回落 20%', async () => {
  const { store, a } = makePoolStore();
  store.updateAccount(a.id, { enabled: true, primary: true });
  // 只留一个账号，避免轮询切到 B
  for (const acc of store.listAccounts()) if (acc.id !== a.id) store.updateAccount(acc.id, { enabled: false });
  store.saveGatewayConfig({ routingStrategy: 'priority', failoverEnabled: true, accountMinIntervalMs: 100 });
  let clock = 0;
  const sleeps = [];
  let calls = 0;
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 100, maxIntervalMs: 400,
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    baseChat: async () => {
      calls += 1;
      if (calls === 2) throw new Error('710022002 当前服务访问频繁，请稍后重试');
      return { text: 'ok', meta: {} };
    },
  });
  await pooled({ text: '1', model: 'm1' }); // gap=100, lastStart=0
  await assert.rejects(() => pooled({ text: '2', model: 'm1' }), (e) => e.statusCode === 429); // wait 100, 失败 -> gap=200
  assert.deepEqual(sleeps, [100]);
  // 清除账号级限流后立刻再请求：保留自适应翻倍后的 200ms 间隔
  clearCooldownEntry(`${a.id}:*`, { file: store.paths.rateLimit });
  await pooled({ text: '3', model: 'm1' }); // wait 200, 成功 -> gap=160
  await pooled({ text: '4', model: 'm1' }); // wait 160
  assert.deepEqual(sleeps, [100, 200, 160]);
  assert.equal(calls, 4);
  assert.equal(getAccountBlock(a.id, { file: store.paths.rateLimit, now: clock }), null);
});

test('配置：accountMinIntervalMs 默认 1200ms，支持保存与范围校验', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-risk-cfg-'));
  const store = createAdminStore({ configDir: dir, env: { HOME: dir } });
  assert.equal(store.getGatewayConfig().accountMinIntervalMs, 1200);
  store.saveGatewayConfig({ accountMinIntervalMs: 800 });
  assert.equal(store.getGatewayConfig().accountMinIntervalMs, 800);
  assert.throws(() => store.saveGatewayConfig({ accountMinIntervalMs: -1 }), /accountMinIntervalMs/u);
});

test('验证台账：旧版全局 profile 级挂起不应拦住已绑定独立身份的账号请求', () => {
  const file = tmpFile('rl-legacy-profile.json');
  const now = 1_800_000_000_000;
  markProfileRateLimited('mac', {
    kind: 'verification', code: 710022004, subtype: 'semantic_reasoning',
  }, { file, now });
  assert.equal(isProfileBlocked('mac', { file, now: now + 1 }).requiresManualVerification, true);
  assert.equal(isProfileBlocked('mac', { file, now: now + 1, accountId: 'acc_a' }), null);
  assert.equal(isProfileBlocked('mac', { file, now: now + 1, accountId: 'acc_b' }), null);
  markProfileRateLimited('mac', { kind: 'rate_limit', code: 710022002 }, { file, now, accountId: 'acc_a' });
  assert.equal(isProfileBlocked('mac', { file, now: now + 1, accountId: 'acc_a' }).code, 710022002);
});

test('账号池：同账号多通道线路独立隔离，mac 命中 710022004 后自动切 ios 线路', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-route-pool-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const macId = freshClientIdentity('mac-client');
  const iosId = { surface: 'ios', profile: 'ios', deviceId: '3621114300868602', iid: '3621114300872698' };
  const a = store.addAccount({
    label: '多线路账号', cookie: 'sessionid=route-cookie; x=1', primary: true,
    profile: 'mac', identity: macId,
  });
  store.updateAccount(a.id, {
    routes: [
      { profile: 'mac', label: 'Mac 主通道', identity: macId },
      { profile: 'ios', label: 'iOS 通道', identity: iosId, offlineFile: '/tmp/mobile-ios.json' },
    ],
  });
  store.saveGatewayConfig({ routingStrategy: 'balanced', accountMinIntervalMs: 0, maxAccountAttempts: 0 });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => {
      calls.push(String(args.cfg?.profile || ''));
      if (args.cfg?.profile === 'mac') throw realVerificationError();
      return { text: 'ios-ok', meta: { profile: 'ios' } };
    },
  });
  const res = await pooled({ text: 'hi', model: 'm1', accountId: a.id });
  assert.equal(res.text, 'ios-ok');
  assert.equal(res.meta.routeProfile, 'ios');
  assert.deepEqual(calls, ['mac', 'ios']);

  // 仅 mac 线路被冷却，账号本身与 ios 线路仍可用
  assert.equal(getAccountBlock(a.id, { file: store.paths.rateLimit }), null);
  const blocks = riskListBlocks(store.paths.rateLimit);
  assert.equal(Boolean(blocks[`${a.id}:mac`]?.blockedUntil), true);
  assert.equal(blocks[`${a.id}:ios`], undefined);

  // 下一次请求直接跳过 mac 冷却线路，仍走 ios
  const res2 = await pooled({ text: 'again', model: 'm1', accountId: a.id });
  assert.equal(res2.text, 'ios-ok');
  assert.deepEqual(calls, ['mac', 'ios', 'ios']);
});
