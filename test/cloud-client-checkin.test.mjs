// 客户端签到 runner 驱动测试：配置解析、结果映射、claimDailyCheckin 自动选 runner（而非纯 HTTP 脱机）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  readClientRunnerConfig, resolveClientRunnerProfile, hasClientRunnerForAccount, claimCheckinViaClientRunner,
} from '../src/cloud/client-checkin.mjs';
import { claimDailyCheckin } from '../src/cloud/account-quota.mjs';

const COOKIE = 'sessionid=test-session; ttwid=test-ttwid';
const IDENTITY = { deviceId: '4838890345113034', fp: 'verify_test_fp', webId: '7721432047852881471', webTabId: '6d5d1e77-0f10-4c3c-8f5a-2be5a3fd42c9', pcVersion: '2.41.16', channel: 'mac_official', runtimeVersion: '3.51.0', userAgent: 'Mozilla/5.0 Chrome/147.0.0.0 SamanthaDoubao/2.41.16' };

function tmpEnv(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-client-checkin-'));
  const env = { ...process.env, DCD_CONFIG_DIR: dir, ...extra };
  return { dir, env };
}

function writeRunnerConfig(dir, cfg) {
  fs.writeFileSync(path.join(dir, 'checkin-runner.json'), JSON.stringify(cfg));
}

test('runner 配置解析：url/token/profiles 映射与 env 覆盖', () => {
  const { dir, env } = tmpEnv();
  writeRunnerConfig(dir, {
    url: 'http://192.168.0.85:18991/',
    token: 'tok-123',
    profiles: { acc_f51968445c: 'Profile 3', acc_162: 'Profile 5' },
  });
  const cfg = readClientRunnerConfig(env);
  assert.equal(cfg.url, 'http://192.168.0.85:18991');
  assert.equal(cfg.token, 'tok-123');
  assert.equal(resolveClientRunnerProfile({ id: 'acc_f51968445c' }, env), 'Profile 3');
  assert.equal(resolveClientRunnerProfile({ nickname: '😏😏😏' }, env), '');
  assert.equal(hasClientRunnerForAccount({ id: 'acc_f51968445c' }, env), true);
  assert.equal(hasClientRunnerForAccount({ id: 'acc_unmapped' }, env), false);
  // env 覆盖 url/token
  const cfg2 = readClientRunnerConfig({ ...env, DCD_CHECKIN_RUNNER_URL: 'http://10.0.0.2:18991', DCD_CHECKIN_RUNNER_TOKEN: 'envtok' });
  assert.equal(cfg2.url, 'http://10.0.0.2:18991');
  assert.equal(cfg2.token, 'envtok');
  // 没配置文件 → 空壳，不抛错
  const empty = readClientRunnerConfig(tmpEnv().env);
  assert.equal(empty.url, '');
  assert.equal(hasClientRunnerForAccount({ id: 'acc_f51968445c' }, tmpEnv().env), false);
});

test('claimCheckinViaClientRunner：带 token POST /checkin 并按 state 映射', async () => {
  const { dir, env } = tmpEnv();
  writeRunnerConfig(dir, { url: 'http://runner.local:18991', token: 'tok-abc', profiles: { acc_f51968445c: 'Profile 3' } });
  const seen = [];
  const mkFetch = (payload, status = 200) => async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(payload), { status });
  };
  const account = { id: 'acc_f51968445c' };

  const signed = await claimCheckinViaClientRunner({ account, env, fetchImpl: mkFetch({ ok: true, state: 'signed', rewardAmount: 200, checkinDate: '2026-12-23', continuousDays: 1 }) });
  assert.equal(signed.ok, true);
  assert.equal(signed.state, 'signed');
  assert.equal(signed.rewardAmount, 200);
  assert.equal(seen[0].url, 'http://runner.local:18991/checkin');
  assert.equal(seen[0].init.method, 'POST');
  assert.equal(seen[0].init.headers['x-runner-token'], 'tok-abc');
  assert.deepEqual(JSON.parse(seen[0].init.body), { profile: 'Profile 3', accountId: 'acc_f51968445c' });

  const already = await claimCheckinViaClientRunner({ account, env, fetchImpl: mkFetch({ ok: true, state: 'already' }) });
  assert.equal(already.ok, true);
  assert.equal(already.state, 'already');

  const auth = await claimCheckinViaClientRunner({ account, env, fetchImpl: mkFetch({ ok: false, state: 'auth_invalid', error: '登录态失效' }) });
  assert.equal(auth.ok, false);
  assert.equal(auth.authInvalid, true);

  const noTask = await claimCheckinViaClientRunner({ account, env, fetchImpl: mkFetch({ ok: false, state: 'no_activity', error: '没有活动' }) });
  assert.equal(noTask.ok, false);
  assert.equal(noTask.noTask, true);

  const unknown = await claimCheckinViaClientRunner({ account, env, fetchImpl: mkFetch({ ok: false, state: 'unknown', error: '签到结果未能确认' }) });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.state, 'unknown');

  const httpErr = await claimCheckinViaClientRunner({ account, env, fetchImpl: mkFetch({ error: 'boom' }, 500) });
  assert.equal(httpErr.ok, false);
  assert.equal(httpErr.state, 'failed');

  const down = await claimCheckinViaClientRunner({ account, env, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.ok, false);
  assert.equal(down.state, 'failed');
  assert.match(down.error, /不可达/);

  // 没映射到 Profile 的账号 → driver_unavailable，不发起请求
  let called = false;
  const unmapped = await claimCheckinViaClientRunner({ account: { id: 'acc_unmapped' }, env, fetchImpl: async () => { called = true; return new Response('{}'); } });
  assert.equal(unmapped.ok, false);
  assert.equal(unmapped.state, 'driver_unavailable');
  assert.equal(called, false);
});

test('claimDailyCheckin：账号配了 runner → 走客户端 runner 提交，不再打纯 HTTP landing/checkin', async () => {
  const { dir, env } = tmpEnv();
  writeRunnerConfig(dir, { url: 'http://runner.local:18991', token: 'tok-abc', profiles: { acc_f51968445c: 'Profile 3' } });
  const calls = [];
  let checked = false;
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/landing/get')) {
      return new Response(JSON.stringify({ code: 0, data: { landing_cards: [{ card_code: 'daily_signin', buttons: [{ button_id: 'checkin', content: '立即签到' }] }] } }), { status: 200 });
    }
    if (String(url).includes('/checkin') && !String(url).includes('/landing/')) {
      checked = true;
      return new Response(JSON.stringify({ ok: true, state: 'signed', rewardAmount: 200, checkinDate: '2026-12-23', continuousDays: 1 }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, data: { progress: { total_amount: 1600 }, tasks: [{ task_kind: 'daily_signin', daily_checkin: { checked_in_today: checked, continuous_days: 1, reward: { reward_amount: 200 }, last_checkin_date: '2026-12-22' } }] } }), { status: 200 });
  };
  const account = { id: 'acc_f51968445c', cookieHeader: COOKIE, identity: IDENTITY };
  let pureHttpClaimCalls = 0;
  const res = await claimDailyCheckin({
    account, env, fetchImpl,
    offlineClaimImpl: async () => { pureHttpClaimCalls += 1; return { ok: false, claimRejected: true, code: 710010702 }; },
  });
  assert.equal(res.ok, true);
  assert.equal(res.state, 'signed');
  assert.equal(pureHttpClaimCalls, 0);
  assert.ok(calls.some((c) => c.url === 'http://runner.local:18991/checkin'));
  assert.ok(!calls.some((c) => c.url.includes('/landing/checkin')));
  assert.equal(checked, true);

  // 已签到：直接 already，不再调 runner
  calls.length = 0;
  const again = await claimDailyCheckin({ account, env, fetchImpl });
  assert.equal(again.ok, true);
  assert.equal(again.state, 'already');
  assert.ok(!calls.some((c) => c.url.includes('18991')));
});

test('claimDailyCheckin：runner 返回 auth_invalid 时透传 authInvalid（不落成「无活动」）', async () => {
  const { dir, env } = tmpEnv();
  writeRunnerConfig(dir, { url: 'http://runner.local:18991', profiles: { acc_f51968445c: 'Profile 3' } });
  const fetchImpl = async (url) => {
    if (String(url).includes('/landing/get')) {
      return new Response(JSON.stringify({ code: 0, data: { landing_cards: [{ card_code: 'daily_signin', buttons: [{ button_id: 'checkin', content: '立即签到' }] }] } }), { status: 200 });
    }
    if (String(url).includes('runner.local')) {
      return new Response(JSON.stringify({ ok: false, state: 'auth_invalid', error: '客户端登录态失效' }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, data: { tasks: [{ task_kind: 'daily_signin', daily_checkin: { checked_in_today: false } }] } }), { status: 200 });
  };
  const res = await claimDailyCheckin({ account: { id: 'acc_f51968445c', cookieHeader: COOKIE, identity: IDENTITY }, env, fetchImpl });
  assert.equal(res.ok, false);
  assert.equal(res.authInvalid, true);
  assert.equal(res.noTask, undefined);
});