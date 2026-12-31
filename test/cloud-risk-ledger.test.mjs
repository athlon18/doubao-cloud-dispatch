import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { createAccountPoolChat, createAccountStats } from '../src/gateway/account-pool.mjs';
import {
  recordRiskFailure, getRiskPolicy, saveRiskPolicy, getRiskOverview,
  getAccountBlock, getChannelBlock, clearRiskBlocks, isProfileBlocked,
} from '../src/cloud/failover.mjs';
import { riskImportLegacyJson, riskListBlocks, riskListEvents } from '../src/cloud/risk-ledger.mjs';

const logger = { log() {}, error() {} };
function tmpDir(prefix = 'dcd-risk-ledger-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function cls(code, extra = {}) {
  return { rateLimited: true, verification: false, kind: 'rate_limit', code, subtype: 'semantic_reasoning', verifyScene: 'doubao_message_web', message: `error ${code}`, ...extra };
}

test('风控台账：SQLite 持久化策略，默认 710022004 只冷却当前账号的当前通道线路、不整号熔断', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'risk.sqlite3');
  const policy = getRiskPolicy(file);
  assert.equal(policy.codeScopes['710022004'], 'profile');
  assert.equal(policy.sharedFailureThreshold, 1);
  const updated = saveRiskPolicy({ accountCooldownBaseMs: 45678, maxConcurrentPerChannel: 1, channelMinIntervalMs: 250 }, { file });
  assert.equal(updated.accountCooldownBaseMs, 45678);
  assert.equal(updated.maxConcurrentPerChannel, 1);
  assert.equal(updated.channelMinIntervalMs, 250);
  // 新连接重新读取仍一致
  assert.equal(getRiskPolicy(file).accountCooldownBaseMs, 45678);
  assert.throws(() => saveRiskPolicy({ codeScopes: { '710022004': 'bogus' } }, { file }), /invalid code scope/);
  assert.throws(() => saveRiskPolicy({ maxConcurrentPerChannel: 0 }, { file }), /maxConcurrentPerChannel/);

  const res = recordRiskFailure({
    file, now: 500000, accountId: 'acc_a', profile: 'mac', channel: 'mac:samantha', cls: cls(710022004),
    latencyMs: 395, responseBytes: 214, endpoint: '/samantha/chat/completion', transport: 'samantha', message: 'shout secret sessionid=abc 710022004',
  });
  assert.equal(res.scope, 'profile');
  assert.equal(res.block.key, 'acc_a:mac');
  assert.equal(res.block.blockedUntil, 500000 + 45678);
  // 线路冷却：账号本身不挂起，仍可用其它通道；通道级也没熔断。
  assert.equal(getAccountBlock('acc_a', { file, now: 500001 }), null);
  assert.equal(getChannelBlock('mac:samantha', { file, now: 500001 }), null);
  assert.equal(isProfileBlocked('mac', { file, now: 500001, accountId: 'acc_a' }).code, 710022004);
  assert.equal(isProfileBlocked('ios', { file, now: 500001, accountId: 'acc_a' }), null);
  assert.equal(isProfileBlocked('mac', { file, now: 500001, accountId: 'acc_b' }), null);
  const events = riskListEvents(file, { limit: 10 });
  assert.equal(events.length, 1);
  assert.equal(events[0].latencyMs, 395);
  assert.equal(events[0].responseBytes, 214);
  assert.equal(events[0].verifyScene, 'doubao_message_web');
  assert.match(events[0].channel, /^mac:samantha$/);
  assert.equal(events[0].message.includes('sessionid=abc'), false);

  // 显式把策略改成通道作用域时才封通道，默认不会连坐其它账号。
  saveRiskPolicy({ codeScopes: { '710022004': 'channel' } }, { file });
  const res2 = recordRiskFailure({ file, now: 600000, accountId: 'acc_b', profile: 'mac', channel: 'mac:samantha', cls: cls(710022004) });
  assert.equal(res2.scope, 'channel');
  assert.equal(res2.block.key, 'channel:mac:samantha');
  assert.equal(getChannelBlock('mac:samantha', { file, now: 600001 }).code, 710022004);
  assert.equal(getAccountBlock('acc_b', { file, now: 600001 }), null);
});

test('风控台账：默认关闭跨账号通道升级，多账号同码失败各自只冷却自己的账号', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'risk.sqlite3');
  const now = 2_000_000;
  const first = recordRiskFailure({ file, now, accountId: 'acc_1', profile: 'mac', channel: 'mac:samantha', cls: cls(710022002) });
  assert.equal(first.scope, 'account');
  assert.equal(first.escalated, false);
  assert.ok(getAccountBlock('acc_1', { file, now: now + 1 }));
  const second = recordRiskFailure({ file, now: now + 800, accountId: 'acc_2', profile: 'mac', channel: 'mac:samantha', cls: cls(710022002) });
  assert.equal(second.scope, 'account');
  assert.equal(second.escalated, false);
  assert.ok(getAccountBlock('acc_1', { file, now: now + 1000 }));
  assert.ok(getAccountBlock('acc_2', { file, now: now + 1000 }));
  assert.equal(getChannelBlock('mac:samantha', { file, now: now + 1000 }), null);
});

test('风控台账：旧 rate-limit.json 迁移保留人工验证、丢弃旧的 710022004 整号瞬态冷却', () => {
  const dir = tmpDir();
  const legacy = path.join(dir, 'rate-limit.json');
  const db = path.join(dir, 'risk-ledger.sqlite3');
  fs.writeFileSync(legacy, JSON.stringify({
    version: 1,
    profiles: {
      'acc_old:*': {
        blockedUntil: Date.now() + 600000, code: 710022004, kind: 'rate_limit', scope: 'account', strikes: 4,
        cooldownMs: 900000, requiresManualVerification: false, reason: 'old account-wide', markedAt: Date.now(),
      },
      'acc_manual:*': {
        blockedUntil: null, code: 710012004, kind: 'verification', scope: 'account', strikes: 1,
        requiresManualVerification: true, subtype: 'slider', reason: 'manual', markedAt: Date.now(),
      },
    },
  }), { mode: 0o600 });
  const out = riskImportLegacyJson(legacy, db);
  assert.equal(out.imported, 1);
  assert.equal(out.skipped, 1);
  const blocks = riskListBlocks(db);
  assert.equal(blocks['acc_old:*'], undefined);
  assert.equal(blocks['acc_manual:*'].requiresManualVerification, true);
  // 重复迁移幂等
  assert.equal(riskImportLegacyJson(legacy, db).reason, 'already');
});

test('账号池：通道闸门按 SQLite 动态策略串行并节流跨账号请求', async () => {
  const dir = tmpDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa; x=1', primary: true });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=bbb; y=2' });
  saveRiskPolicy({ maxConcurrentPerChannel: 1, channelMinIntervalMs: 70 }, { file: store.paths.rateLimit });
  let active = 0;
  let maxActive = 0;
  const starts = [];
  const baseChat = async () => {
    active += 1; maxActive = Math.max(maxActive, active); starts.push(Date.now());
    await new Promise((r) => setTimeout(r, 25));
    active -= 1;
    return { text: 'ok', meta: { profile: 'desktop' } };
  };
  const pooled = createAccountPoolChat({ baseChat, store, stats: createAccountStats(), logger });
  const [r1, r2] = await Promise.all([
    pooled({ text: 'one', model: 'm1', onEvent: () => {} }),
    pooled({ text: 'two', model: 'm1', onEvent: () => {} }),
  ]);
  assert.equal(r1.text, 'ok');
  assert.equal(r2.text, 'ok');
  assert.equal(maxActive, 1);
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 65, `gap=${starts[1] - starts[0]}ms`);
  assert.ok([a.id, b.id].includes(r1.meta.accountId));
});

test('账号池：通道闸门排队请求在客户端断开后立即退出且不占用通道', async () => {
  const dir = tmpDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  store.addAccount({ label: 'A', cookie: 'sessionid=aaa; x=1', primary: true });
  saveRiskPolicy({ maxConcurrentPerChannel: 1, channelMinIntervalMs: 0 }, { file: store.paths.rateLimit });
  let releaseFirst;
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const calls = [];
  const baseChat = async (args) => {
    calls.push(args.text);
    if (args.text === 'hold') { await firstGate; return { text: 'held', meta: { profile: 'desktop' } }; }
    return { text: 'ok', meta: { profile: 'desktop' } };
  };
  const pooled = createAccountPoolChat({ baseChat, store, stats: createAccountStats(), logger });
  const first = pooled({ text: 'hold', model: 'm1' });
  await new Promise((r) => setTimeout(r, 20));
  const ac = new AbortController();
  const queued = pooled({ text: 'queued', model: 'm1', signal: ac.signal });
  await new Promise((r) => setTimeout(r, 20));
  ac.abort(new Error('client disconnected'));
  await assert.rejects(queued, (err) => err.code === 'CLIENT_ABORTED' && err.name === 'AbortError');
  releaseFirst();
  assert.equal((await first).text, 'held');
  const after = await pooled({ text: 'after', model: 'm1' });
  assert.equal(after.text, 'ok');
  assert.deepEqual(calls, ['hold', 'after']);
});

test('管理后台 HTTP：/risk 读取、动态策略保存与清除熔断', async () => {
  const dir = tmpDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  store.saveGatewayConfig({ defaultModel: 'model-a', timeoutSec: 5, profile: 'desktop' });
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'desktop', timeoutSec: 5 };
  const { server } = createGatewayServer({ cfg, logger, chat: async () => ({ text: 'ok' }), catalogClient: { async getCatalog() { return { botId: 'b', models: [], fetchedAt: Date.now() }; } }, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(p, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && cookie) headers.cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch { data = text; }
    return { res, data, text };
  }
  try {
    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken }, auth: false });
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];
    recordRiskFailure({ file: store.paths.rateLimit, accountId: 'acc_ui', profile: 'mac', channel: 'mac:samantha', cls: cls(710022004), latencyMs: 380, responseBytes: 210 });
    let r = await api('/api/admin/risk');
    assert.equal(r.res.status, 200);
    assert.equal(r.data.policy.codeScopes['710022004'], 'profile');
    assert.equal(r.data.summary.activeChannelBlocks, 0);
    assert.equal(r.data.summary.activeAccountBlocks, 0);
    assert.equal(r.data.summary.activeRouteBlocks, 1);
    assert.equal(r.data.channels.some((c) => c.channel === 'mac:samantha' && c.lastResponseBytes === 210), true);
    assert.equal(r.data.events.length >= 1, true);

    r = await api('/api/admin/risk/policy', { method: 'PUT', body: { policy: { channelCooldownBaseMs: 180000, maxConcurrentPerChannel: 1, channelMinIntervalMs: 200 } } });
    assert.equal(r.res.status, 200);
    assert.equal(r.data.policy.channelCooldownBaseMs, 180000);
    assert.equal(r.data.policy.maxConcurrentPerChannel, 1);

    r = await api('/api/admin/risk/clear', { method: 'POST', body: { scope: 'profile' } });
    assert.equal(r.res.status, 200);
    assert.equal(r.data.cleared, 1);
    assert.equal(clearRiskBlocks({ file: store.paths.rateLimit, all: true }), 0);
    const page = await api('/admin');
    assert.match(page.text, /\/api\/admin\/ui\.js/);
    const ui = await api('/api/admin/ui.js');
    assert.equal(ui.res.status, 200);
    assert.match(ui.text, /风控中心/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
