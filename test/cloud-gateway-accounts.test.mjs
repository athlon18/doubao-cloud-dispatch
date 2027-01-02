import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createAccountPoolChat, createAccountStats } from '../src/gateway/account-pool.mjs';
import {
  markProfileRateLimited, isProfileBlocked, clearCooldownEntry, clearProfileCooldowns,
} from '../src/cloud/failover.mjs';

const logger = { log() {}, error() {} };

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-pool-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: 'sessionid=aaa; x=1', primary: true });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=bbb; y=2' });
  return { store, a, b, dir };
}

test('账号池：主账号失败（未输出文本）自动切下个账号并记录统计', async () => {
  const { store, a, b } = makeStore();
  const calls = [];
  const baseChat = async (args) => {
    calls.push({ cookies: args.cookies, accountId: args.accountId });
    if (calls.length === 1) throw new Error('account A rate limited 710022002');
    return { text: 'ok', meta: { profile: 'desktop' } };
  };
  const stats = createAccountStats();
  const pooled = createAccountPoolChat({ baseChat, store, stats, logger });
  const res = await pooled({ text: 'hi', model: 'm1', onEvent: () => {} });
  assert.equal(res.text, 'ok');
  assert.equal(res.meta.accountId, b.id);
  assert.equal(res.meta.accountLabel, 'B');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].accountId, a.id);
  assert.equal(calls[0].cookies, 'sessionid=aaa; x=1');
  assert.equal(calls[1].accountId, b.id);
  assert.equal(calls[1].cookies, 'sessionid=bbb; y=2');
  const snap = stats.snapshot();
  assert.equal(snap[a.id].requests, 1);
  assert.equal(snap[a.id].failures, 1);
  assert.equal(snap[b.id].requests, 1);
  assert.equal(snap[b.id].successes, 1);
});

test('账号池：流式已输出文本后失败不切账号重试，避免重复/错位', async () => {
  const { store, a, b } = makeStore();
  let calls = 0;
  const baseChat = async (args) => {
    calls += 1;
    args.onEvent({ type: 'text', state: { text: 'partial' } });
    throw new Error('connection dropped after partial output');
  };
  const stats = createAccountStats();
  const pooled = createAccountPoolChat({ baseChat, store, stats, logger });
  const chunks = [];
  await assert.rejects(
    () => pooled({ text: 'hi', model: 'm1', onEvent: (ev) => chunks.push(ev) }),
    /connection dropped/,
  );
  assert.equal(calls, 1);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].state.text, 'partial');
  const snap = stats.snapshot();
  assert.equal(snap[a.id].failures, 1);
  assert.equal(snap[b.id], undefined);
});

test('账号池：显式指定账号只走该账号；未启用时拒绝而不是回退旧 Cookie', async () => {
  const { store, a, b } = makeStore();
  store.updateAccount(b.id, { enabled: false });
  const calls = [];
  const baseChat = async (args) => { calls.push(args); return { text: 'ok', meta: {} }; };
  const pooled = createAccountPoolChat({ baseChat, store, logger });
  const res = await pooled({ text: 'hi', model: 'm1', accountId: a.id });
  assert.equal(res.meta.accountId, a.id);
  assert.equal(calls.length, 1);
  await assert.rejects(() => pooled({ text: 'hi', model: 'm1', accountId: b.id }), /requested account is not available/);
  assert.equal(calls.length, 1);
});

test('账号池：全部启用账号失败时返回聚合错误且不泄漏 Cookie', async () => {
  const { store, a, b } = makeStore();
  const baseChat = async (args) => { throw new Error(`upstream failed cookie=sessionid=${args.accountId === a.id ? 'aaa' : 'bbb'}`); };
  const pooled = createAccountPoolChat({ baseChat, store, logger });
  await assert.rejects(
    () => pooled({ text: 'hi', model: 'm1' }),
    (err) => {
      assert.equal(err.code, 'ALL_ACCOUNTS_FAILED');
      assert.equal(err.accountErrors.length, 2);
      assert.ok(!String(err.message).includes('sessionid=aaa'));
      assert.ok(!String(err.message).includes('sessionid=bbb'));
      return true;
    },
  );
});

test('限流冷却台账：按 accountId 隔离读写与清理', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-cool-'));
  const file = path.join(dir, 'rate-limit.json');
  markProfileRateLimited('desktop', { kind: 'rate_limit', code: '710022004', reason: 'limited' }, { file, accountId: 'acc_a' });
  assert.ok(isProfileBlocked('desktop', { file, accountId: 'acc_a' }));
  assert.equal(isProfileBlocked('desktop', { file, accountId: 'acc_b' }), null);
  assert.equal(isProfileBlocked('desktop', { file }), null);
  assert.equal(clearCooldownEntry('acc_a:*', { file }), true);
  assert.equal(isProfileBlocked('desktop', { file, accountId: 'acc_a' }), null);
  markProfileRateLimited('mac', { kind: 'rate_limit', code: '429' }, { file, accountId: 'acc_b' });
  markProfileRateLimited('desktop', { kind: 'rate_limit', code: '429' }, { file });
  const res = clearProfileCooldowns({ target: 'all', file });
  assert.equal(res.cleared.length, 2);
  assert.equal(isProfileBlocked('mac', { file, accountId: 'acc_b' }), null);
  assert.equal(isProfileBlocked('desktop', { file }), null);
});

test('账号池：所有线路停用的挂起账号不参与派发，其他账号照常承担流量', async () => {
  const { store, a, b } = makeStore();
  store.updateAccount(a.id, { routes: [{ profile: 'mac', label: 'Mac 官方通道' }] });
  store.updateAccount(a.id, { routeEnabled: { profile: 'mac', enabled: false } });
  assert.equal(store.getEnabledAccounts().some((x) => x.id === a.id), false);
  const calls = [];
  const baseChat = async (args) => { calls.push(args); return { text: 'ok', meta: {} }; };
  const pooled = createAccountPoolChat({ baseChat, store, logger });
  const res = await pooled({ text: 'hi', model: 'm1' });
  assert.equal(res.meta.accountId, b.id);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].accountId, b.id);
  await assert.rejects(
    () => pooled({ text: 'hi', model: 'm1', accountId: a.id }),
    /requested account is not available/,
  );
  assert.equal(calls.length, 1);
});
