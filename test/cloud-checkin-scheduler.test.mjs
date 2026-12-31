import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuotaOverviewCache } from '../src/admin/http.mjs';
import { chinaDateKey, sameChinaDate, nextChinaDayStartMs } from '../src/cloud/checkin-time.mjs';
import { createCheckinScheduler, checkinSchedulerConfig } from '../src/gateway/checkin-scheduler.mjs';

const quietLogger = { info() {}, warn() {}, error() {} };
const BASE = Date.parse('2026-12-23T04:00:00+08:00'); // 北京时间 2026-12-23 04:00
const MIN = 60 * 1000;

function makeCache(overrides = {}) {
  const calls = { checkin: 0, claim: 0, quota: 0, profile: 0 };
  const snapshots = {};
  let checkedIn = false;
  let cooling = false;
  let checkinResult = null;
  let claimResult = null;
  let quotaResult = null;
  const cache = createQuotaOverviewCache({
    now: () => BASE,
    isAccountCooling: () => cooling,
    getAccountQuota: async () => {
      calls.quota += 1;
      return quotaResult || {
        ok: true,
        balance: { totalRemaining: checkedIn ? 3383 : 3183, summaries: [{ category: 1, title: '赠送', remainingAmount: checkedIn ? 1283 : 1083 }] },
        subscription: { productName: '个人订阅' },
      };
    },
    getAccountCheckin: async () => {
      calls.checkin += 1;
      if (checkinResult) return typeof checkinResult === 'function' ? checkinResult() : checkinResult;
      return { ok: true, checkedInToday: checkedIn, continuousDays: checkedIn ? 1 : 0, rewardAmount: 200 };
    },
    runAccountCheckin: async () => {
      calls.claim += 1;
      if (claimResult) return typeof claimResult === 'function' ? claimResult() : claimResult;
      checkedIn = true;
      return { ok: true, state: 'signed', rewardAmount: 200 };
    },
    onOverview: (id, entry) => { snapshots[id] = JSON.parse(JSON.stringify(entry)); },
    ...overrides,
  });
  return {
    cache, calls, snapshots,
    setCooling: (v) => { cooling = v; },
    setCheckedIn: (v) => { checkedIn = v; },
    setCheckinResult: (v) => { checkinResult = v; },
    setClaimResult: (v) => { claimResult = v; },
    setQuotaResult: (v) => { quotaResult = v; },
  };
}

test('签到时间：按北京时间换日，次日 00:05 才重新检查', () => {
  // UTC 12-22 16:30 = 北京 12-23 00:30
  const ts = Date.parse('2026-12-22T16:30:00Z');
  assert.equal(chinaDateKey(ts), '2026-12-23');
  assert.equal(sameChinaDate(ts, Date.parse('2026-12-23T03:00:00+08:00')), true);
  assert.equal(sameChinaDate(ts, Date.parse('2026-12-23T16:30:00Z')), false);
  assert.equal(new Date(nextChinaDayStartMs(ts)).toISOString(), '2026-12-23T16:05:00.000Z');
});

test('只读签到：可签时自动判断一次，当天后续 tick 不再打上游', async () => {
  const h = makeCache();
  const account = { id: 'acc_a', enabled: true };
  const first = await h.cache.syncCheckin(account, { nowMs: BASE });
  assert.equal(first.ok, true);
  assert.equal(first.state, 'signed');
  assert.equal(first.pending, false);
  assert.equal(h.calls.checkin, 2); // 查状态 + 领取后复查
  assert.equal(h.calls.claim, 1);
  assert.equal(h.calls.quota, 1);
  const v = h.cache.peek('acc_a');
  assert.equal(v.checkin.checkedInToday, true);
  assert.equal(v.checkinPending, false);
  assert.equal(v.totalRemaining, 3383);
  assert.equal(v.checkinAuto.state, 'signed');
  assert.equal(Date.parse(v.checkinNextAttemptAt), nextChinaDayStartMs(BASE));

  const second = await h.cache.syncCheckin(account, { nowMs: BASE + 10 * MIN });
  assert.equal(second.skipped, true);
  assert.equal(second.state, 'done_today');
  assert.equal(h.calls.checkin, 2);
  assert.equal(h.calls.claim, 1);
  assert.equal(h.calls.quota, 1);
});

test('自动签到：已签到账号只记状态，绝不重复领取', async () => {
  const h = makeCache();
  h.setCheckedIn(true);
  const out = await h.cache.syncCheckin({ id: 'acc_done', enabled: true }, { nowMs: BASE });
  assert.equal(out.ok, true);
  assert.equal(out.state, 'already');
  assert.equal(out.pending, false);
  assert.equal(h.calls.claim, 0);
  assert.equal(h.calls.checkin, 1);
  const v = h.cache.peek('acc_done');
  assert.equal(v.checkin.checkedInToday, true);
  assert.equal(v.checkinPending, false);
});

test('签到刷新：账号整体冷却时延后查询，冷却恢复后重查', async () => {
  const h = makeCache();
  const account = { id: 'acc_cool', enabled: true };
  h.setCooling(true);
  const paused = await h.cache.syncCheckin(account, { nowMs: BASE });
  assert.equal(paused.ok, false);
  assert.equal(paused.deferred, true);
  assert.equal(paused.state, 'paused');
  assert.equal(paused.reason, 'account_cooling');
  assert.equal(paused.pending, true);
  assert.equal(h.calls.checkin, 0);
  assert.equal(h.calls.claim, 0);
  const v1 = h.cache.peek('acc_cool');
  assert.equal(v1.checkinPending, true);
  assert.equal(v1.checkinPausedReason, 'account_cooling');
  assert.equal(v1.checkinAuto.state, 'paused');
  const retryAt = Date.parse(v1.checkinAuto.nextAttemptAt);
  assert.equal(retryAt, BASE + 2 * MIN);

  // 还在退避窗口内：不请求上游
  const early = await h.cache.syncCheckin(account, { nowMs: BASE + 30 * 1000 });
  assert.equal(early.skipped, true);
  assert.equal(early.state, 'paused');
  assert.equal(h.calls.checkin, 0);

  // 冷却恢复，退避到期：自动补领
  h.setCooling(false);
  const recovered = await h.cache.syncCheckin(account, { nowMs: retryAt + 1000 });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.state, 'signed');
  assert.equal(recovered.pending, false);
  assert.equal(h.calls.claim, 1);
  const v2 = h.cache.peek('acc_cool');
  assert.equal(v2.checkin.checkedInToday, true);
  assert.equal(v2.checkinPending, false);
  assert.equal(v2.checkinPausedReason, '');
});

test('自动签到：无签到活动/登录失效记结论并退避，不重复请求', async () => {
  const noTask = makeCache();
  noTask.setCheckinResult({ ok: false, noTask: true, error: '该账号当前没有「每日签到」活动' });
  const out = await noTask.cache.syncCheckin({ id: 'acc_none', enabled: true }, { nowMs: BASE });
  assert.equal(out.ok, false);
  assert.equal(out.state, 'no_activity');
  assert.equal(out.pending, false);
  assert.equal(noTask.calls.claim, 0);
  const v = noTask.cache.peek('acc_none');
  assert.equal(v.checkin.noTask, true);
  assert.equal(v.checkinPending, false);
  const next = await noTask.cache.syncCheckin({ id: 'acc_none', enabled: true }, { nowMs: BASE + 60 * MIN });
  assert.equal(next.skipped, true);
  assert.equal(noTask.calls.checkin, 1);

  const auth = makeCache();
  auth.setCheckinResult({ ok: false, authInvalid: true, error: '豆包登录态已失效（Cookie 过期）' });
  const authOut = await auth.cache.syncCheckin({ id: 'acc_auth', enabled: true }, { nowMs: BASE });
  assert.equal(authOut.state, 'auth_invalid');
  assert.equal(authOut.pending, false);
  const authNext = await auth.cache.syncCheckin({ id: 'acc_auth', enabled: true }, { nowMs: BASE + 60 * MIN });
  assert.equal(authNext.skipped, true);
  assert.equal(auth.calls.checkin, 1);
});

test('自动签到：领取失败进入重试退避，到期后自动重试成功', async () => {
  const h = makeCache();
  const account = { id: 'acc_fail', enabled: true };
  h.setClaimResult({ ok: false, error: 'checkin upstream HTTP 502' });
  let clock = BASE;
  h.cache.set('acc_fail', { quota: { ok: true, balance: { totalRemaining: 1000, summaries: [] } }, checkin: { ok: true, checkedInToday: false } });
  const failed = await h.cache.syncCheckin(account, { nowMs: clock });
  assert.equal(failed.ok, false);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.pending, true);
  assert.equal(h.calls.claim, 1);
  const nextAt = Date.parse(h.cache.peek('acc_fail').checkinAuto.nextAttemptAt);
  assert.equal(nextAt, BASE + 5 * MIN);

  const early = await h.cache.syncCheckin(account, { nowMs: BASE + MIN });
  assert.equal(early.skipped, true);
  assert.equal(h.calls.claim, 1);

  h.setClaimResult({ ok: true, state: 'signed', rewardAmount: 200 });
  const retried = await h.cache.syncCheckin(account, { nowMs: nextAt + 1000 });
  assert.equal(retried.ok, true);
  assert.equal(retried.state, 'signed');
  assert.equal(h.calls.claim, 2);
  assert.equal(h.cache.peek('acc_fail').checkinPending, false);
});

test('签到自动领取：landing 显示今日可签时后台自动调用领取驱动，同一天后续 tick 不再重复', async () => {
  const h = makeCache();
  h.setCheckinResult({ ok: true, checkedInToday: false, claimable: true, cardPresent: true, buttonLabel: '立即签到', eligibility: 'claimable_desktop', continuousDays: 8, rewardAmount: 200 });
  const account = { id: 'acc_client', enabled: true };
  const out = await h.cache.syncCheckin(account, { nowMs: BASE });
  assert.equal(out.ok, true);
  assert.equal(out.state, 'signed');
  assert.equal(out.pending, false);
  assert.equal(h.calls.claim, 1);
  assert.equal(h.calls.checkin, 2); // 状态 + 领取后复查
  const v = h.cache.peek('acc_client');
  assert.equal(v.checkinAuto.state, 'signed');
  assert.equal(v.checkinAuto.attempted, true);
  assert.equal(v.checkinPending, false);
  assert.equal(Date.parse(v.checkinAuto.nextAttemptAt), nextChinaDayStartMs(BASE));
  // 同一天再 tick 直接跳过，不再打上游
  const again = await h.cache.syncCheckin(account, { nowMs: BASE + 10 * 60 * 1000 });
  assert.equal(again.skipped, true);
  assert.equal(h.calls.checkin, 2);
  assert.equal(h.calls.claim, 1);
});

test('签到只读判断：今日无「立即签到」按钮记为暂不可领，不重试不写请求', async () => {
  const h = makeCache();
  h.setCheckinResult({ ok: true, checkedInToday: false, claimable: false, cardPresent: false, eligibility: 'unavailable' });
  const account = { id: 'acc_none2', enabled: true };
  const out = await h.cache.syncCheckin(account, { nowMs: BASE });
  assert.equal(out.state, 'unavailable');
  assert.equal(out.pending, false);
  assert.equal(h.calls.claim, 0);
  const v = h.cache.peek('acc_none2');
  assert.equal(v.checkinAuto.state, 'unavailable');
  assert.equal(v.checkinPending, false);
});

test('后台调度器：启动延迟 + 周期 tick，启用与停用账号都参与签到，异常不拖垮其他账号', async () => {
  const timers = [];
  let intervalCb = null;
  const fakeTimers = {
    setTimeout: (fn, ms) => { timers.push({ kind: 'timeout', fn, ms }); return { unref() {} }; },
    clearTimeout() {},
    setInterval: (fn, ms) => { intervalCb = fn; timers.push({ kind: 'interval', fn, ms }); return { unref() {} }; },
    clearInterval() {},
  };
  const seen = [];
  const scheduler = createCheckinScheduler({
    listAccounts: () => [
      { id: 'a', enabled: true },
      { id: 'off', enabled: false },
      { id: 'b', enabled: true },
    ],
    syncCheckin: async (account) => {
      seen.push(account.id);
      if (account.id === 'b') throw new Error('boom');
      return { ok: true, state: 'already', pending: false, skipped: true };
    },
    logger: quietLogger,
    initialDelayMs: 5000,
    tickMs: 60000,
    jitterMs: 0,
    accountGapMs: 0,
    timers: fakeTimers,
  });
  scheduler.start();
  assert.equal(timers.length, 2);
  assert.equal(timers[0].kind, 'timeout');
  assert.equal(timers[0].ms, 5000);
  assert.equal(timers[1].kind, 'interval');
  assert.equal(timers[1].ms, 60000);
  await timers[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, ['a', 'off', 'b']);
  const out = await scheduler.runCycle({ trigger: 'manual' });
  assert.equal(out.results.length, 3);
  assert.equal(out.results[1].accountId, 'off');
  assert.equal(out.results[1].state, 'already');
  assert.equal(out.results[2].state, 'failed');
  assert.equal(out.results[2].pending, true);
  scheduler.stop();
  assert.equal(scheduler.started, false);
  intervalCb = null;
});

test('调度配置：默认开启，支持 DCD_CHECKIN_SCHEDULER=0 关闭和自定义间隔', () => {
  assert.equal(checkinSchedulerConfig({}, {}).enabled, true);
  assert.equal(checkinSchedulerConfig({}, { DCD_CHECKIN_SCHEDULER: '0' }).enabled, false);
  assert.equal(checkinSchedulerConfig({ checkinSchedulerEnabled: false }, {}).enabled, false);
  assert.equal(checkinSchedulerConfig({}, { DCD_CHECKIN_TICK_MS: '30000', DCD_CHECKIN_INITIAL_DELAY_MS: '1000' }).tickMs, 30000);
  assert.equal(checkinSchedulerConfig({ checkinScheduler: { tickMs: 15000, enabled: false } }, {}).tickMs, 15000);
});