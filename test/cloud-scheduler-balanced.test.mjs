import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createAccountPoolChat } from '../src/gateway/account-pool.mjs';
import {
  createSessionAwareChat, createSessionCache, deriveSessionKey,
} from '../src/gateway/session-affinity.mjs';
import { summarizeQuotaForRouting } from '../src/cloud/account-quota.mjs';
import { getAccountBlock, markProfileRateLimited } from '../src/cloud/failover.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const logger = { log() {}, info() {}, warn() {}, error() {} };

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makePoolStore() {
  const dir = tmpDir('dcd-balanced-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa; x=1', primary: true });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=bbb; y=2' });
  const c = store.addAccount({ label: 'C', cookie: 'sessionid=ccc; z=3' });
  const d = store.addAccount({ label: 'D', cookie: 'sessionid=ddd; w=4' });
  return { dir, store, a, b, c, d };
}

test('配置：balanced 策略、会话粘性与上下文续聊开关可持久化并校验', () => {
  const dir = tmpDir('dcd-cfg-balanced-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const defaults = store.getGatewayConfig();
  assert.equal(defaults.routingStrategy, 'round_robin');
  assert.equal(defaults.sessionStickyEnabled, true);
  assert.equal(defaults.contextReuseEnabled, true);

  store.saveGatewayConfig({
    routingStrategy: 'balanced', sessionStickyEnabled: false, contextReuseEnabled: false,
  });
  const saved = store.getGatewayConfig();
  assert.equal(saved.routingStrategy, 'balanced');
  assert.equal(saved.sessionStickyEnabled, false);
  assert.equal(saved.contextReuseEnabled, false);
  assert.throws(() => store.saveGatewayConfig({ routingStrategy: 'random' }), /routingStrategy/);
});

test('会话键：优先 Codex 请求头与 prompt_cache_key，缺失时用模型+首块生成弱粘性键', () => {
  assert.equal(deriveSessionKey({ headers: { 'session-id': 'sess-header' }, body: { prompt_cache_key: 'pck' } }), 'sess-header');
  assert.equal(deriveSessionKey({ headers: { 'thread-id': 'thread-1' }, body: {} }), 'thread-1');
  assert.equal(deriveSessionKey({ headers: {}, body: { prompt_cache_key: 'pck-1' } }), 'pck-1');
  assert.equal(deriveSessionKey({ headers: {}, body: { metadata: { session_id: 'meta-1' } } }), 'meta-1');
  const k1 = deriveSessionKey({ body: { model: 'm' }, blocks: ['[SYSTEM]\ns', '[USER]\nhello'] });
  const k2 = deriveSessionKey({ body: { model: 'm' }, blocks: ['[SYSTEM]\ns2', '[USER]\nhello', '[TOOL RESULT]\nx'] });
  const k3 = deriveSessionKey({ body: { model: 'other' }, blocks: ['[SYSTEM]\ns', '[USER]\nhello'] });
  assert.match(k1, /^weak:/);
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test('账号池：会话粘性优先固定同账号，其他会话仍按轮询分配', async () => {
  const { store, a, b, c } = makePoolStore();
  store.saveGatewayConfig({ routingStrategy: 'round_robin', failoverEnabled: true });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => { calls.push(args.accountId); return { text: 'ok', meta: {} }; },
  });
  await pooled({ text: 'turn1', model: 'm', sessionKey: 'sess-1' });
  assert.equal(calls[0], a.id);
  // 同一会话：即使轮询游标已经前进，仍优先落在第一次成功绑定的暖账号。
  await pooled({ text: 'turn2', model: 'm', sessionKey: 'sess-1' });
  assert.equal(calls[1], a.id);
  // 新会话正常轮询到下一个账号（游标已走两格，主账号之后的下一顺位是 C）。
  await pooled({ text: 'other', model: 'm', sessionKey: 'sess-2' });
  assert.notEqual(calls[2], a.id);
  assert.equal(calls[2], c.id);
});

test('账号池：暖账号失败时按 warm 列表接力并 promote 新账号', async () => {
  const { store, a, b, c, d } = makePoolStore();
  store.saveGatewayConfig({ routingStrategy: 'round_robin', failoverEnabled: true });
  const calls = [];
  let failA = false;
  let failB = false;
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => {
      calls.push(args.accountId);
      if (args.accountId === a.id && failA) { failA = false; throw new Error('A temporary error'); }
      if (args.accountId === b.id && failB) { failB = false; throw new Error('B temporary error'); }
      return { text: 'ok', meta: {} };
    },
  });
  // 第 1 轮成功绑定 A。
  const first = await pooled({ text: 'one', model: 'm', sessionKey: 'warm-sess' });
  assert.equal(first.meta.accountId, a.id);
  // 第 2 轮 A 失败 -> 切到 B 成功；暖列表变为 [B, A]。
  failA = true;
  calls.length = 0;
  const second = await pooled({ text: 'two', model: 'm', sessionKey: 'warm-sess' });
  assert.deepEqual(calls, [a.id, b.id]);
  assert.equal(second.meta.accountId, b.id);
  // 第 3 轮 B 失败 -> warm 列表里下一个是 A，因此直接接力 A，而不是跳去池里的 C/D。
  failB = true;
  calls.length = 0;
  const third = await pooled({ text: 'three', model: 'm', sessionKey: 'warm-sess' });
  assert.deepEqual(calls, [b.id, a.id]);
  assert.equal(third.meta.accountId, a.id);
  assert.equal(calls.includes(c.id) || calls.includes(d.id), false);
});

test('账号池：balanced 备用账号按额度权重选号，主账号不参与日常轮抽、只在最后兜底', async () => {
  const { store, a, b, c, d } = makePoolStore();
  store.updateAccount(d.id, { enabled: false });
  store.saveGatewayConfig({ routingStrategy: 'balanced', failoverEnabled: true });
  store.saveAccountQuotaSnapshot(a.id, { ok: true, totalRemaining: 1000 });
  store.saveAccountQuotaSnapshot(b.id, { ok: true, totalRemaining: 100 });
  store.saveAccountQuotaSnapshot(c.id, { ok: true, totalRemaining: 0 });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0, random: () => 0,
    baseChat: async (args) => {
      calls.push(args.accountId);
      if (calls.length <= 2) throw new Error(`benign failure ${calls.length}`);
      return { text: 'ok', meta: {} };
    },
  });
  await pooled({ text: 'hi', model: 'm' });
  // 日常只抽备用账号 B/C；两个备用都失败后才轮到主账号 A 兜底。
  assert.deepEqual(calls, [b.id, c.id, a.id]);
});

test('账号池：zeroQuotaWeight 可配置，调高后零额度账号参与 balanced 路由', async () => {
  const { store, a, c } = makePoolStore();
  // 把主账号标记挪到配额未参与比较的占位账号上，确保 a/c 都是日常备用账号。
  store.updateAccount(store.getEnabledAccounts().find((acc) => acc.id !== a.id && acc.id !== c.id).id, { primary: true });
  store.getEnabledAccounts().forEach((acc) => {
    if (acc.id !== a.id && acc.id !== c.id) store.updateAccount(acc.id, { enabled: false });
  });
  store.saveGatewayConfig({ routingStrategy: 'balanced', failoverEnabled: true, zeroQuotaWeight: 5 });
  store.saveAccountQuotaSnapshot(a.id, { ok: true, totalRemaining: 1000 });
  store.saveAccountQuotaSnapshot(c.id, { ok: true, totalRemaining: 0 });
  store.recordAccountUsage(a.id, { at: new Date().toISOString(), totalTokens: 1 });
  const found = store.getGatewayConfig();
  assert.equal(found.zeroQuotaWeight, 5);
  assert.throws(() => store.saveGatewayConfig({ zeroQuotaWeight: -1 }), /zeroQuotaWeight/);
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0, random: () => 0.6,
    baseChat: async (args) => { calls.push(args.accountId); return { text: 'ok', meta: {} }; },
  });
  const res = await pooled({ text: 'hi', model: 'm' });
  assert.deepEqual(calls, [c.id]);
  assert.equal(res.meta.accountId, c.id);
});

test('账号池：全部额度为 0 时仍保留加性基线，不会把低额度/零额度账号永久饿死', async () => {
  const { store, a, b, c, d } = makePoolStore();
  store.saveGatewayConfig({ routingStrategy: 'balanced', failoverEnabled: true, maxAccountAttempts: 1 });
  for (const acc of [a, b, c, d]) {
    store.saveAccountQuotaSnapshot(acc.id, { ok: true, totalRemaining: 0 });
  }
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0, random: () => 0.99,
    baseChat: async (args) => { calls.push(args.accountId); return { text: 'ok', meta: {} }; },
  });
  await pooled({ text: 'hi', model: 'm' });
  assert.equal(calls.length, 1);
  assert.ok([a.id, b.id, c.id, d.id].includes(calls[0]));
});

test('账号池：单次请求连续 2 个账号触发人机验证即熔断，不再把剩余账号打出验证码', async () => {
  const { store, a, b, c, d } = makePoolStore();
  store.saveGatewayConfig({ routingStrategy: 'priority', failoverEnabled: true });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => {
      calls.push(args.accountId);
      throw new Error('stream error 710012004: requirement verify; decision shark_admin verify');
    },
  });
  await assert.rejects(
    () => pooled({ text: 'hi', model: 'm' }),
    (err) => err.code === 'ALL_ACCOUNTS_FAILED' && err.statusCode === 403 && err.accountErrors.length === 2,
  );
  assert.deepEqual(calls, [a.id, b.id]);
  const file = store.paths.rateLimit;
  assert.equal(getAccountBlock(a.id, { file }).requiresManualVerification, true);
  assert.equal(getAccountBlock(b.id, { file }).requiresManualVerification, true);
  assert.equal(getAccountBlock(c.id, { file }), null);
  assert.equal(getAccountBlock(d.id, { file }), null);
});

test('云端会话复用：前缀增长只发新增 block 并续 conversationId；换号/协议变更/历史改写回退全量', async () => {
  const dir = tmpDir('dcd-session-cache-');
  const file = path.join(dir, 'gateway-sessions.json');
  const cache = createSessionCache({ file, ttlMs: 30 * 60 * 1000 });
  const calls = [];
  let convSeq = 0;
  const baseChat = async (args) => {
    calls.push({ ...args });
    convSeq += 1;
    return {
      text: 'ok',
      meta: {
        conversationId: args.conversationId || `conv-${convSeq}`,
        sectionId: `sec-${convSeq}`,
        lastMessageIndex: (calls.length - 1) * 2,
      },
    };
  };
  const chat = createSessionAwareChat({ baseChat, sessionCache: cache, logger });
  const protocol = 'PROTOCOL-V1';
  const reminder = '[REMINDER] tools';
  const b1 = ['[DEVELOPER]\nstay terse', '[USER]\nhi'];
  const common = {
    model: 'm', accountId: 'acc-a', sessionKey: 'sess-a', sessionProtocol: protocol, sessionReminder: reminder,
  };

  const r1 = await chat({ ...common, text: 'FULL-1', sessionBlocks: b1 });
  assert.equal(calls[0].text, 'FULL-1');
  assert.equal(calls[0].conversationId, undefined);
  assert.equal(r1.meta.sessionReused, false);
  assert.equal(r1.meta.conversationId, 'conv-1');

  const b2 = [...b1, '[ASSISTANT TOOL CALL]\ncall', '[TOOL RESULT]\nRESULT-1'];
  const r2 = await chat({ ...common, text: 'FULL-2', sessionBlocks: b2 });
  assert.equal(r2.meta.sessionReused, true);
  assert.equal(r2.meta.sessionDeltaBlocks, 2);
  assert.equal(calls[1].conversationId, 'conv-1');
  assert.equal(calls[1].lastSectionId, 'sec-1');
  assert.equal(calls[1].lastMessageIndex, 0);
  assert.match(calls[1].text, /SESSION CONTINUATION/u);
  assert.match(calls[1].text, /\[TOOL RESULT\]\nRESULT-1/u);
  assert.equal(calls[1].text.includes('[DEVELOPER]\nstay terse'), false);
  assert.equal(r2.meta.conversationId, 'conv-1');

  const b3 = [...b2, '[USER]\nnext'];
  const r3 = await chat({ ...common, text: 'FULL-3', sessionBlocks: b3 });
  assert.equal(r3.meta.sessionReused, true);
  assert.equal(calls[2].conversationId, 'conv-1');
  assert.equal(calls[2].lastSectionId, 'sec-2');
  assert.equal(calls[2].lastMessageIndex, 2);
  assert.match(calls[2].text, /\[USER\]\nnext/u);

  // 换账号：不能把上一个账号的 conversationId 带过去，必须全量新会话。
  const c1 = await chat({ ...common, accountId: 'acc-b', text: 'FULL-B1', sessionBlocks: b3 });
  assert.equal(c1.meta.sessionReused, false);
  assert.equal(calls[3].conversationId, undefined);
  assert.notEqual(c1.meta.conversationId, 'conv-1');
  // 换号后的下一轮在新账号上继续续聊。
  const b4 = [...b3, '[USER]\nnew-account-turn'];
  const c2 = await chat({ ...common, accountId: 'acc-b', text: 'FULL-B2', sessionBlocks: b4 });
  assert.equal(c2.meta.sessionReused, true);
  assert.equal(calls[4].conversationId, c1.meta.conversationId);

  // 协议变化：工具定义不同，回退全量新会话。
  await chat({ ...common, accountId: 'acc-b', sessionProtocol: 'PROTOCOL-V2', text: 'FULL-V2', sessionBlocks: [...b4, '[USER]\nv2'] });
  assert.equal(calls[5].conversationId, undefined);

  // 历史不是严格前缀（上下文被压缩/改写）：回退全量新会话。
  await chat({ ...common, accountId: 'acc-b', text: 'FULL-CHANGED', sessionBlocks: ['[DEVELOPER]\nchanged', '[USER]\nhi'] });
  assert.equal(calls.at(-1).conversationId, undefined);

  // 会话映射已落盘，重建缓存仍可读取。
  const cache2 = createSessionCache({ file, ttlMs: 30 * 60 * 1000 });
  assert.ok(cache2.get('sess-a'));
});

test('云端会话复用：续聊失败时清掉旧映射，下一次回退全量', async () => {
  const cache = createSessionCache();
  let calls = 0;
  let failSecond = true;
  const chat = createSessionAwareChat({
    sessionCache: cache, logger,
    baseChat: async (args) => {
      calls += 1;
      if (calls === 1) return { text: 'ok', meta: { conversationId: 'conv-1', sectionId: 'sec-1', lastMessageIndex: 0 } };
      if (failSecond) { failSecond = false; throw new Error('conversation not found'); }
      return { text: 'fresh', meta: { conversationId: 'conv-2', sectionId: 'sec-2', lastMessageIndex: 0 } };
    },
  });
  const common = { accountId: 'a', sessionKey: 's', sessionProtocol: 'P', sessionReminder: '' };
  await chat({ ...common, text: 'F1', sessionBlocks: ['[USER]\none'] });
  await assert.rejects(() => chat({ ...common, text: 'F2', sessionBlocks: ['[USER]\none', '[USER]\ntwo'] }), /conversation not found/);
  assert.equal(cache.get('s'), null);
  const res = await chat({ ...common, text: 'F3', sessionBlocks: ['[USER]\none', '[USER]\ntwo', '[USER]\nthree'] });
  assert.equal(res.meta.sessionReused, false);
  assert.equal(res.meta.conversationId, 'conv-2');
});

test('配额快照：提取总剩余与最早到期时间；失败结果不覆盖成功快照', () => {
  const nowMs = Date.parse('2026-12-21T00:00:00Z');
  const quota = {
    ok: true,
    balance: {
      totalRemaining: 321,
      groups: [{
        items: [
          { remainingAmount: 100, endTime: '2026-12-23T00:00:00Z' },
          { remainingAmount: 0, endTime: '2026-12-22T00:00:00Z' },
          { remainingAmount: 50, endTime: '2026-12-22T12:00:00Z' },
        ],
      }],
    },
  };
  assert.deepEqual(summarizeQuotaForRouting(quota, nowMs), {
    ok: true, totalRemaining: 321, expiringAt: '2026-12-22T12:00:00.000Z',
  });
  assert.equal(summarizeQuotaForRouting({ ok: false }, nowMs).ok, false);

  const dir = tmpDir('dcd-quota-store-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = store.addAccount({ label: 'Q', cookie: 'sessionid=q; x=1' });
  const saved = store.saveAccountQuotaSnapshot(acc.id, { ok: true, totalRemaining: 777, expiringAt: null });
  assert.equal(saved.totalRemaining, 777);
  assert.equal(store.getAccountQuotaSnapshot(acc.id).totalRemaining, 777);
  // 失败结果不覆盖旧的成功快照。
  assert.equal(store.saveAccountQuotaSnapshot(acc.id, { ok: false, error: 'timeout' }), null);
  assert.equal(store.getAccountQuotaSnapshot(acc.id).totalRemaining, 777);
  assert.equal(Object.keys(store.getAllAccountQuotaSnapshots()).length, 1);
});

test('网关集成：Codex session-id 跨请求触发云端会话续聊，且固定落同一账号', async () => {
  const dir = tmpDir('dcd-gateway-session-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa; x=1', primary: true });
  store.addAccount({ label: 'B', cookie: 'sessionid=bbb; y=2' });
  store.saveGatewayConfig({ routingStrategy: 'priority', failoverEnabled: true, accountMinIntervalMs: 0 });

  const captured = [];
  const chat = async (args) => {
    captured.push(args);
    return {
      text: 'plain answer',
      meta: {
        conversationId: args.conversationId || 'conv-new-1',
        sectionId: `sec-${captured.length}`,
        lastMessageIndex: captured.length,
      },
    };
  };
  const catalogClient = {
    async getCatalog() {
      return {
        botId: 'test-bot',
        models: [{ id: 'model-a', name: 'Model A', modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: {} }],
        fetchedAt: Date.now(),
      };
    },
  };
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'auto', timeoutSec: 10 };
  const { server } = createGatewayServer({
    cfg, logger, chat, catalogClient, adminStore: store,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    authorization: 'Bearer test-key',
    'content-type': 'application/json',
    'session-id': 'codex-session-integration',
  };
  const firstInput = [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: '查一下目录' }] },
  ];
  try {
    const r1 = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers,
      body: JSON.stringify({
        model: 'model-a', instructions: 'dev rules', stream: false,
        tools: [{ type: 'function', name: 'Bash', description: 'run', parameters: { type: 'object', properties: { cmd: { type: 'string' } } } }],
        input: firstInput,
      }),
    });
    assert.equal(r1.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].accountId, a.id);
    assert.equal(captured[0].conversationId, undefined);
    assert.equal(captured[0].text.includes('SESSION CONTINUATION'), false);

    const r2 = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers,
      body: JSON.stringify({
        model: 'model-a', instructions: 'dev rules', stream: false,
        tools: [{ type: 'function', name: 'Bash', description: 'run', parameters: { type: 'object', properties: { cmd: { type: 'string' } } } }],
        input: [
          ...firstInput,
          { type: 'function_call', call_id: 'call_1', name: 'Bash', arguments: '{"cmd":"ls"}' },
          { type: 'function_call_output', call_id: 'call_1', output: 'file-a\nfile-b' },
        ],
      }),
    });
    assert.equal(r2.status, 200);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].accountId, a.id);
    assert.equal(captured[1].conversationId, 'conv-new-1');
    assert.equal(captured[1].lastSectionId, 'sec-1');
    assert.equal(captured[1].lastMessageIndex, 1);
    assert.match(captured[1].text, /SESSION CONTINUATION/u);
    assert.match(captured[1].text, /file-a\nfile-b/u);
    assert.equal(captured[1].text.includes('[DEVELOPER]\ndev rules'), false);
    assert.ok(captured[1].text.length < captured[0].text.length + 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('账号池：过期额度快照不参与加权，避免旧高余额缓存把流量拽回旧账号', async () => {
  const { store, a, b, c, d } = makePoolStore();
  const now = Date.parse('2026-12-23T02:00:00.000Z');
  store.updateAccount(a.id, { enabled: false });
  store.updateAccount(d.id, { enabled: false });
  store.saveGatewayConfig({ routingStrategy: 'balanced', failoverEnabled: true, maxAccountAttempts: 1, sessionStickyEnabled: false });
  store.saveAccountQuotaSnapshot(b.id, { ok: true, totalRemaining: 8000, fetchedAt: '2026-12-21T16:22:56.000Z' });
  store.saveAccountQuotaSnapshot(c.id, { ok: true, totalRemaining: 300, fetchedAt: '2026-12-23T01:55:00.000Z' });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0, now: () => now, random: () => 0.5,
    baseChat: async (args) => { calls.push(args.accountId); return { text: 'ok', meta: {} }; },
  });
  await pooled({ text: 'hi', model: 'm' });
  assert.deepEqual(calls, [c.id]);
});

test('账号池：闲置零额度账号不得因闲置加成压过刚用过的高余额账号', async () => {
  const { store, a, b, c, d } = makePoolStore();
  const now = Date.parse('2026-12-21T00:00:00.000Z');
  // b 作为主账号保留兜底，a/c 都是日常备用账号，直接比较权重。
  store.updateAccount(b.id, { primary: true });
  store.saveGatewayConfig({ routingStrategy: 'balanced', failoverEnabled: true, maxAccountAttempts: 1 });
  store.updateAccount(b.id, { enabled: true });
  store.updateAccount(d.id, { enabled: false });
  store.saveAccountQuotaSnapshot(a.id, { ok: true, totalRemaining: 1000 });
  store.saveAccountQuotaSnapshot(c.id, { ok: true, totalRemaining: 0 });
  store.recordAccountUsage(a.id, { at: now - 10 * 60 * 1000, totalTokens: 1 });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0, now: () => now, random: () => 0.9,
    baseChat: async (args) => { calls.push(args.accountId); return { text: 'ok', meta: {} }; },
  });
  await pooled({ text: 'hi', model: 'm' });
  assert.deepEqual(calls, [a.id]);
});

test('账号池：首包超时自动中止当前账号并切换下一个账号', async () => {
  const { store, a, b } = makePoolStore();
  store.saveGatewayConfig({ routingStrategy: 'priority', failoverEnabled: true, firstByteTimeoutSec: 1, streamIdleTimeoutSec: 1 });
  const calls = [];
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => {
      calls.push(args.accountId);
      if (args.accountId === a.id) {
        return new Promise((_, reject) => {
          args.signal?.addEventListener('abort', () => reject(args.signal.reason || new Error('aborted')), { once: true });
        });
      }
      return { text: 'fallback-ok', meta: {} };
    },
  });
  const started = Date.now();
  const res = await pooled({ text: 'hi', model: 'm' });
  assert.deepEqual(calls, [a.id, b.id]);
  assert.equal(res.text, 'fallback-ok');
  assert.equal(res.meta.accountId, b.id);
  assert.ok(Date.now() - started >= 900);
});

test('账号池：流式事件会重置空闲超时，不会误杀持续输出的账号', async () => {
  const { store, a } = makePoolStore();
  for (const acc of store.getEnabledAccounts()) {
    if (acc.id !== a.id) store.updateAccount(acc.id, { enabled: false });
  }
  store.saveGatewayConfig({ routingStrategy: 'priority', failoverEnabled: true, firstByteTimeoutSec: 1, streamIdleTimeoutSec: 1 });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pooled = createAccountPoolChat({
    store, logger, minIntervalMs: 0,
    baseChat: async (args) => {
      for (let i = 0; i < 4; i += 1) {
        await sleep(400);
        args.onEvent?.({ state: { text: `chunk-${i}` }, delta: `chunk-${i}` });
      }
      return { text: 'stream-ok', meta: {} };
    },
  });
  const res = await pooled({ text: 'hi', model: 'm', onEvent: () => {} });
  assert.equal(res.text, 'stream-ok');
  assert.equal(res.meta.accountId, a.id);
});
