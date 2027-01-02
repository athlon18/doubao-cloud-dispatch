import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeCheckinProvider, normalizeCheckinSchedule, DEFAULT_CHECKIN_SCHEDULE,
} from '../src/checkin/contract.mjs';
import {
  businessDayKey, localDayKey, isScheduleDue, backoffDelayMs, createHubScheduler,
} from '../src/checkin/scheduler.mjs';
import { doubaoCheckinProvider } from '../src/checkin/providers/doubao.mjs';
import { qoderCheckinProvider } from '../src/checkin/providers/qoder.mjs';

const CST = 'Asia/Shanghai';

function tempDir(prefix = 'dcd-checkin-schedule-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('签到调度元数据：Qoder 10:00 换日、豆包/WorkBuddy 00:00 换日，非法配置被拒绝', () => {
  const qoder = normalizeCheckinProvider(qoderCheckinProvider);
  const doubao = normalizeCheckinProvider(doubaoCheckinProvider);
  assert.equal(qoder.schedule.reset_at, '10:00');
  assert.equal(qoder.schedule.run_at, '10:00');
  assert.equal(qoder.schedule.driver, 'service');
  assert.equal(doubao.schedule.reset_at, '00:00');
  assert.equal(doubao.schedule.run_at, '00:05');
  assert.equal(doubao.schedule.driver, 'gateway');

  const workbuddy = normalizeCheckinSchedule({ reset_at: '00:00', run_at: '00:05', driver: 'hub', catch_up: true }, 'workbuddy');
  assert.equal(workbuddy.run_at, '00:05');
  assert.equal(workbuddy.driver, 'hub');
  assert.equal(workbuddy.catch_up, true);
  assert.equal(normalizeCheckinSchedule(undefined, 'x').timezone, DEFAULT_CHECKIN_SCHEDULE.timezone);

  assert.throws(() => normalizeCheckinSchedule({ reset_at: '10:00', run_at: '09:00' }, 'x'), /不能早于 reset_at/);
  assert.throws(() => normalizeCheckinSchedule({ run_at: '25:00' }, 'x'), /必须是 HH:MM/);
  assert.throws(() => normalizeCheckinSchedule({ driver: 'cron' }, 'x'), /driver 非法/);
  assert.throws(() => normalizeCheckinSchedule({ timezone: 'Mars/Olympus' }, 'x'), /timezone 非法/);
  assert.throws(() => normalizeCheckinSchedule({ jitter_seconds: -1 }, 'x'), /必须是非负数/);
});

test('业务日与到点判断：按北京时间与各平台换日时刻计算，不随宿主时区漂移', () => {
  const beforeQoderWindow = Date.parse('2027-01-01T01:30:00Z'); // 北京时间 09:30
  const qoderWindow = Date.parse('2027-01-01T02:00:00Z'); // 北京时间 10:00
  const doubaoWindow = Date.parse('2026-12-31T16:05:00Z'); // 北京时间 2027-01-01 00:05
  const doubaoBefore = Date.parse('2026-12-31T16:04:00Z'); // 北京时间 2027-01-01 00:04

  assert.equal(localDayKey(beforeQoderWindow, CST), '2027-01-01');
  assert.equal(businessDayKey(beforeQoderWindow, { timeZone: CST, resetAt: '10:00' }), '2026-12-31');
  assert.equal(businessDayKey(qoderWindow, { timeZone: CST, resetAt: '10:00' }), '2027-01-01');
  assert.equal(businessDayKey(doubaoWindow, { timeZone: CST, resetAt: '00:00' }), '2027-01-01');
  assert.equal(businessDayKey(doubaoBefore, { timeZone: CST, resetAt: '00:00' }), '2027-01-01');

  assert.equal(isScheduleDue(beforeQoderWindow, { timeZone: CST, runAt: '10:00', catchUp: true }), false);
  assert.equal(isScheduleDue(qoderWindow, { timeZone: CST, runAt: '10:00', catchUp: true }), true);
  assert.equal(isScheduleDue(doubaoBefore, { timeZone: CST, runAt: '00:05', catchUp: true }), false);
  assert.equal(isScheduleDue(doubaoWindow, { timeZone: CST, runAt: '00:05', catchUp: true }), true);
  assert.equal(isScheduleDue(Date.parse('2026-12-31T16:20:00Z'), { timeZone: CST, runAt: '00:05', catchUp: false }), true);
  assert.equal(isScheduleDue(Date.parse('2026-12-31T21:00:00Z'), { timeZone: CST, runAt: '00:05', catchUp: false }), false);

  assert.equal(backoffDelayMs(1), 60 * 1000);
  assert.equal(backoffDelayMs(2), 2 * 60 * 1000);
  assert.equal(backoffDelayMs(10, { maxMs: 60 * 60 * 1000 }), 60 * 60 * 1000);
});

test('通用 hub 调度器：不同提供方各自换日/到点，失败指数退避、每日封顶、状态落盘防重复', async () => {
  const dir = tempDir();
  const stateFile = path.join(dir, 'checkin-scheduler.json');
  let clock = Date.parse('2027-01-01T01:30:00Z'); // 北京时间 09:30
  let wbCalls = 0;
  let qoderCalls = 0;
  let wbOutcome = 'already';
  const hub = {
    entries: new Map([
      ['workbuddy', {
        id: 'workbuddy', schedule: { timezone: CST, reset_at: '00:00', run_at: '00:05', catch_up: true, driver: 'hub' },
        service: { async runScheduled() { wbCalls += 1; return { outcome: wbOutcome, message: 'ok' }; } },
      }],
      ['qoder', {
        id: 'qoder', schedule: { timezone: CST, reset_at: '10:00', run_at: '10:00', catch_up: true, driver: 'service' },
        service: { async runScheduled() { qoderCalls += 1; return { outcome: 'already' }; } },
      }],
    ]),
  };
  const scheduler = createHubScheduler({ hub, logger: { warn() {} }, stateFile, now: () => clock, maxAttempts: 3, maxBackoffMs: 10 * 60 * 1000 });
  await scheduler.tick('t1');
  assert.equal(wbCalls, 1);
  assert.equal(qoderCalls, 0);
  await scheduler.tick('t2');
  assert.equal(wbCalls, 1);

  // Windows 不提供 POSIX mode 位（chmod 仅影响只读位），POSIX 平台严格断言 0600
  assert.equal(process.platform === "win32" ? 0o600 : (fs.statSync(stateFile).mode & 0o777), 0o600);
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(persisted.providers.workbuddy.day, '2027-01-01');
  assert.equal(persisted.providers.workbuddy.done, true);
  assert.equal(persisted.providers.workbuddy.lastOutcome, 'already');

  const scheduler2 = createHubScheduler({ hub, logger: { warn() {} }, stateFile, now: () => clock, maxAttempts: 3, maxBackoffMs: 10 * 60 * 1000 });
  await scheduler2.tick('restart');
  assert.equal(wbCalls, 1);

  clock = Date.parse('2027-01-01T16:05:00Z'); // 北京时间 2027-01-02 00:05
  wbOutcome = 'failed';
  await scheduler2.tick('day2-a');
  assert.equal(wbCalls, 2);
  let snap = scheduler2.snapshot().providers.workbuddy;
  assert.equal(snap.attempts, 1);
  assert.equal(Date.parse(snap.nextAttemptAt) - clock, 60 * 1000);
  clock += 30 * 1000;
  await scheduler2.tick('day2-b');
  assert.equal(wbCalls, 2);
  clock += 30 * 1000;
  await scheduler2.tick('day2-c');
  assert.equal(wbCalls, 3);
  snap = scheduler2.snapshot().providers.workbuddy;
  assert.equal(snap.attempts, 2);
  assert.equal(Date.parse(snap.nextAttemptAt) - clock, 2 * 60 * 1000);
  clock += 2 * 60 * 1000;
  await scheduler2.tick('day2-d');
  assert.equal(wbCalls, 4);
  snap = scheduler2.snapshot().providers.workbuddy;
  assert.equal(snap.attempts, 3);
  assert.equal(snap.done, false);
  clock += 60 * 60 * 1000;
  await scheduler2.tick('day2-e');
  assert.equal(wbCalls, 4, '连续失败达到上限后当天不再请求');
});

test('豆包签到提供方适配器：汇总账号池签到快照/脱敏，手动触发复用既有调度且不重复调度', async () => {
  const accounts = [
    { id: 'acc_1', label: '豆包A', nickname: '甲', enabled: true, primary: true, profile: 'mac', surface: 'mac', cookieHeader: 'sessionid=secret' },
    { id: 'acc_2', label: '豆包B', nickname: '', enabled: true, primary: false, profile: 'win', surface: 'win' },
    { id: 'acc_3', label: '豆包C', nickname: '', enabled: false, primary: false, profile: '', surface: '' },
  ];
  const snapshots = {
    acc_1: { value: { checkinAuto: { state: 'already', at: '2027-01-01T00:05:00.000Z', nextAttemptAt: '2027-01-01T16:05:00.000Z' }, checkin: { checkedInToday: true, rewardAmount: 200, continuousDays: 3 } } },
    acc_2: { value: { checkinAuto: { state: 'failed', error: 'upstream temporarily unavailable', at: '2027-01-01T00:05:00.000Z', nextAttemptAt: '2027-01-01T00:10:00.000Z' }, checkinPending: true, checkinPausedReason: 'upstream temporarily unavailable', checkin: { checkedInToday: false } } },
  };
  let cycleCalls = 0;
  let syncCalls = 0;
  const runtime = {
    store: {
      listAccounts: () => accounts.map((a) => ({ ...a, cookieHeader: undefined })),
      getAllAccountOverviewSnapshots: () => snapshots,
      resolveAccountRef: (ref) => accounts.find((a) => a.id === ref || a.label === ref) || null,
      getAccount: (id) => accounts.find((a) => a.id === id) || null,
    },
    checkinScheduler: {
      started: true,
      running: false,
      runCycle: async ({ trigger }) => {
        cycleCalls += 1;
        assert.equal(trigger, 'manual');
        return { results: [
          { accountId: 'acc_1', ok: true, state: 'already', nextAttemptAt: '2027-01-01T16:05:00.000Z' },
          { accountId: 'acc_2', ok: false, state: 'failed', error: 'boom', nextAttemptAt: '2027-01-01T00:10:00.000Z' },
        ] };
      },
    },
    quotaOverview: {
      syncCheckin: async (account) => {
        syncCalls += 1;
        return { ok: true, state: 'already', nextAttemptAt: '2027-01-01T16:05:00.000Z', accountId: account.id };
      },
    },
  };
  const service = doubaoCheckinProvider.createService({ configDir: '', logger: { warn() {} }, store: runtime.store, now: () => Date.parse('2027-01-01T01:00:00Z') });
  const view0 = service.statusView();
  assert.equal(view0.provider, 'doubao');
  assert.equal(view0.today, '2027-01-01');
  assert.equal(view0.schedule.reset_at, '00:00');
  assert.equal(view0.schedule.run_at, '00:05');
  assert.equal(view0.schedule.driver, 'gateway');
  assert.equal(view0.scheduler.available, false);
  assert.equal(view0.stats.total, 3);
  assert.equal(view0.stats.enabled, 3);
  assert.equal(view0.stats.signed, 1);
  assert.equal(view0.stats.failed, 1);
  assert.equal(view0.stats.pending, 2);
  assert.equal(view0.accounts[0].label, '豆包A');
  assert.equal(view0.accounts[0].today_done, true);
  assert.equal(view0.accounts[0].reward_amount, 200);
  assert.equal(view0.accounts[0].continuous_days, 3);
  assert.equal(view0.accounts[1].status_code, 'failed');
  assert.equal(view0.accounts[1].state.status, 'failed');
  assert.equal(view0.accounts[1].failed, true);
  assert.equal(view0.accounts[2].enabled, true);
  assert.equal(view0.accounts[2].gateway_enabled, false);
  assert.equal(view0.accounts[2].gateway_disabled, true);
  assert.equal(view0.accounts[2].status_code, 'pending');
  assert.ok(view0.accounts[2].facts.some((f) => f.label === '网关通道' && /停用/.test(f.value)));
  for (const a of view0.accounts) {
    const keys = Object.keys(a);
    assert.ok(!keys.some((k) => /cookie|secret/i.test(k)), `不应暴露凭据原值：${keys.join(',')}`);
    assert.equal(a.token, null);
    assert.ok(!JSON.stringify(a).includes('sessionid=secret'));
  }

  // bind 后状态可用；runNow 走既有 checkinScheduler.runCycle，不新建调度器
  service.bind(runtime);
  assert.equal(service.statusView().scheduler.available, true);
  const triggered = await service.runNow({ wait: false });
  assert.equal(triggered.running, true);
  const manual = await service.runNow({ wait: true });
  assert.equal(manual.count, 2);
  assert.equal(cycleCalls, 2);
  assert.equal(manual.results[0].ok, true);
  assert.equal(manual.results[1].error, 'boom');
  assert.equal(service.statusView().last_manual.count, 2);

  const single = await service.runNow({ accountId: '豆包A' });
  assert.equal(single.ok, true);
  assert.equal(single.account_id, 'acc_1');
  assert.equal(syncCalls, 1);

  await assert.rejects(() => service.runNow({ accountId: '不存在' }), /未找到豆包账号/);
  const standalone = doubaoCheckinProvider.createService({ configDir: '' });
  await assert.rejects(() => standalone.runNow({}), /豆包签到执行需在网关进程内触发/);
});

test('豆包签到提供方适配器：全部线路停用的挂起账号标记网关挂起但签到照常', () => {
  const accounts = [{
    id: 'acc_parked', label: '挂起号', enabled: true, primary: false, profile: 'mac', surface: 'mac',
    routes: [{ profile: 'mac', enabled: false }, { profile: 'android', enabled: false }],
  }];
  const service = doubaoCheckinProvider.createService({
    configDir: '', logger: { warn() {} },
    store: { listAccounts: () => accounts, getAllAccountOverviewSnapshots: () => ({}) },
    now: () => Date.parse('2027-01-01T01:00:00Z'),
  });
  const view = service.statusView();
  const account = view.accounts[0];
  assert.equal(account.enabled, true);
  assert.equal(account.gateway_enabled, false);
  assert.equal(account.gateway_disabled, true);
  assert.equal(account.gateway_parked, true);
  assert.equal(account.status_code, 'pending');
  assert.ok(account.facts.some((f) => f.label === '网关通道' && /挂起/.test(f.value) && /签到照常/.test(f.value)));
});
