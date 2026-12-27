import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createAccountPoolChat, createAccountStats } from '../src/gateway/account-pool.mjs';
import { estimateTokens } from '../src/gateway/token-estimate.mjs';
import { fetchAccountQuota, parseQuotaSummary, parseQuotaBalance, parseCheckinDetail, parseLandingCheckinCard, fetchDailyCheckin, claimDailyCheckin } from '../src/cloud/account-quota.mjs';
import { parseAccountProfile, fetchAccountProfile } from '../src/cloud/account-profile.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const logger = { log() {}, warn() {}, error() {} };
const COOKIE = 'sessionid=usage-secret-cookie; sid_guard=xyz';
const IDENTITY = {
  surface: 'mac-client', platform: 'macos', profile: 'mac', appId: '582478',
  deviceId: '2234567890123456', iid: '2234567890123457', webId: '2234567890123456789',
  teaUuid: '2234567890123456', webTabId: '550e8400-e29b-41d4-a716-446655440001',
  fp: 'verify_2234567890123456', channel: 'mac_official', pcVersion: '2.41.14',
  runtimeVersion: '3.50.6', chromiumVersion: '147.0.7727.149', versionCode: '20800',
};

function tempDir(prefix = 'dcd-usage-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('额度摘要解析：套餐、体验期、额度分组与使用百分比归一化', () => {
  const parsed = parseQuotaSummary({
    code: 0,
    data: {
      current_subscription: {
        sku_key: 'doubao_personal_std',
        status: 3,
        display: { product_name: '个人订阅', short_name: '标准套餐' },
        agreement_price_parts: { formatted: 'CN¥68.00' },
        end_time: 1798108983128,
        trial_info: { is_trialing: true, trial_price_parts: { formatted: 'CN¥1.00' }, trial_end_time: 1798108983128 },
      },
      member_info: { hasActiveSubscription: true },
      incentive_quota_section: {
        entitlement_count: 8,
        window_limit_groups: [{
          feature_group: 'doubao_activity_reward_quota',
          feature_group_name: '活动赠送额度',
          window_limits: [{ used_percent: 32, end_time: 1799508111511, less_than_one_percent: false }],
        }],
      },
      window_limit_section: {
        entitlement_count: 0,
        window_limit_groups: [{
          feature_group: 'monthly_quota',
          feature_group_name: '',
          window_limits: [{ used_percent: 0, end_time: 1798108983128 }],
        }],
      },
    },
  });
  assert.equal(parsed.hasActiveSubscription, true);
  assert.equal(parsed.subscription.shortName, '标准套餐');
  assert.equal(parsed.subscription.isTrialing, true);
  assert.equal(parsed.subscription.trialPrice, 'CN¥1.00');
  assert.equal(parsed.quotas.length, 2);
  assert.equal(parsed.quotas[0].name, '活动赠送额度');
  assert.equal(parsed.quotas[0].entitlementCount, 8);
  assert.equal(parsed.quotas[0].windows[0].usedPercent, 32);
  assert.equal(parsed.quotas[0].windows[0].remainingPercent, 68);
  assert.equal(parsed.quotas[1].name, '订阅额度');
});

test('额度接口请求：使用 Mac 桌面客户端链路与 Agw-Js-Conv，同时读取额度总数，错误码优雅降级', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.includes('/quota_balance/detail/')) {
      return new Response(JSON.stringify({ code: 0, data: { total_remaining_amount: '3,183', summaries: [{ category: 1, title: '套餐', remaining_amount: '2,100' }, { category: 3, title: '赠送', remaining_amount: '1,083' }], groups: [{ category: 1, title: '套餐', items: [{ category: 1, display_name: '标准套餐', total_amount: '2,100', used_amount: '0', used_percent: 0 }] }] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, data: { member_info: { hasActiveSubscription: true }, current_subscription: { display: { short_name: '免费体验' } }, window_limit_section: { window_limit_groups: [{ feature_group: 'monthly_quota', window_limits: [{ used_percent: 0 }] }] } } }), { status: 200 });
  };
  const res = await fetchAccountQuota({ account: { cookieHeader: COOKIE, identity: IDENTITY }, fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.subscription.shortName, '免费体验');
  assert.equal(res.balance.totalRemaining, 3183);
  assert.equal(res.balance.summaries[1].remainingAmount, 1083);
  assert.equal(res.totals.remainingAmount, 3183);
  assert.equal(seen.length, 2);
  const summary = seen.find((x) => x.url.includes('/quota/summary/'));
  assert.ok(summary);
  assert.match(summary.url, /channel=mac/);
  assert.match(summary.url, /pc_version=2\.41\.14/);
  assert.match(summary.url, /channel=mac_official/);
  assert.match(summary.url, /aid=582478/);
  assert.equal(summary.init.method, 'POST');
  assert.equal(summary.init.headers['agw-js-conv'], 'str');
  assert.equal(summary.init.headers.cookie, COOKIE);
  assert.equal(summary.init.body, JSON.stringify({ product_line: '' }));
  assert.match(summary.init.headers['user-agent'], /Macintosh/);
  const balance = seen.find((x) => x.url.includes('/quota_balance/detail/'));
  assert.equal(balance.init.body, JSON.stringify({ product_line: 'membership' }));

  const bad = await fetchAccountQuota({ account: { cookieHeader: COOKIE, identity: IDENTITY }, fetchImpl: async () => new Response(JSON.stringify({ code: 710010202, msg: 'bad' }), { status: 200 }) });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /710010202/);
});

test('额度余额与签到解析：总数为套餐+赠送，签到奖励/连续天数/累计正确归一化', () => {
  const balance = parseQuotaBalance({ code: 0, data: {
    total_remaining_amount: '9,827',
    summaries: [{ category: 1, title: '套餐', remaining_amount: '9,342' }, { category: 3, title: '赠送', remaining_amount: '485' }],
    groups: [
      { category: 1, title: '套餐', items: [{ category: 1, display_name: '小豆体验套餐', total_amount: '7,200', used_amount: '0', used_percent: 0, end_time: 1798108983128 }] },
      { category: 3, title: '赠送', items: [{ category: 3, display_name: '每日签到赠送', total_amount: '200', used_amount: '117', used_percent: 58 }] },
    ],
  } });
  assert.equal(balance.totalRemaining, 9827);
  assert.equal(balance.totalAmount, 7400);
  assert.equal(balance.usedAmount, 117);
  assert.equal(balance.summaries[0].remainingAmount, 9342);
  assert.equal(balance.groups[0].items[0].remainingAmount, 7200);
  assert.equal(balance.groups[1].items[0].remainingAmount, 83);

  const st = parseCheckinDetail({ code: 0, data: { progress: { total_amount: 1600 }, tasks: [{ task_kind: 'daily_signin', daily_checkin: { checked_in_today: false, continuous_days: 1, last_checkin_date: '2026-12-20', reward: { reward_amount: 400, reward_type: 'quota_grant' }, total_days: 8 } }] } });
  assert.equal(st.ok, true);
  assert.equal(st.checkedInToday, false);
  assert.equal(st.continuousDays, 1);
  assert.equal(st.rewardAmount, 400);
  assert.equal(st.totalRewardAmount, 1600);
  assert.equal(st.lastCheckinDate, '2026-12-20');
  assert.equal(parseCheckinDetail({ code: 710012001 }).authInvalid, true);
  assert.equal(parseCheckinDetail({ code: 2, message: 'campaign not found' }).noTask, true);
  assert.equal(parseCheckinDetail({ code: 0, data: { tasks: [{ task_kind: 'chat_activity' }] } }).noTask, true);
});

test('签到判断：detail + landing 判断可签；默认纯 HTTP 脱机领取；驱动关闭时返回 driver_unavailable', async () => {
  const calls = [];
  let checked = false;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes('/landing/get')) {
      return new Response(JSON.stringify({ code: 0, data: { landing_cards: [{ card_code: 'daily_signin', buttons: [{ button_id: 'checkin', content: '立即签到' }] }] } }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 0, data: { progress: { total_amount: 1600 }, tasks: [{ task_kind: 'daily_signin', daily_checkin: { checked_in_today: checked, continuous_days: 1, reward: { reward_amount: 400 }, last_checkin_date: '2026-12-20' } }] } }), { status: 200 });
  };
  const st = await fetchDailyCheckin({ account: { cookieHeader: COOKIE, identity: IDENTITY }, fetchImpl });
  assert.equal(st.ok, true);
  assert.equal(st.checkedInToday, false);
  assert.equal(st.claimable, true);
  assert.equal(st.eligibility, 'claimable_desktop');
  assert.equal(st.buttonLabel, '立即签到');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.includes('/alice/ug/campaign/v3/detail/'));
  assert.ok(calls[1].url.includes('/alice/ug/campaign/landing/get'));
  assert.match(calls[0].url, /channel=mac/);
  assert.match(calls[0].url, /aid=1044603/);
  assert.match(calls[0].url, /real_aid=1044603/);
  assert.match(calls[0].url, /web_tab_id=/);
  assert.match(calls[0].url, /web_platform=desktop/);
  assert.equal(calls[0].init.body, JSON.stringify({ campaign_group_code: 'pc_incentive_task_mvp_v3' }));
  assert.equal(calls[1].init.body, JSON.stringify({ scene: 'pc_incentive_task_mvp_v3', target_card_group_id: '' }));

  // 纯 HTTP 脱机是首选：注入 offlineClaimImpl 验证领取与幂等。
  let offlineCalls = 0;
  const offlineClaimImpl = async () => {
    offlineCalls += 1;
    checked = true;
    return { ok: true, state: 'signed', rewardAmount: 400, checkedInToday: true, checkinDate: '2026-12-23', continuousDays: 1 };
  };
  const claimed = await claimDailyCheckin({ account: { cookieHeader: COOKIE, identity: IDENTITY }, fetchImpl, offlineClaimImpl });
  assert.equal(claimed.ok, true);
  assert.equal(claimed.state, 'signed');
  assert.equal(claimed.rewardAmount, 400);
  assert.equal(claimed.offline, true);
  assert.equal(offlineCalls, 1);
  // 今日已签：直接 already，不再调写腿
  const before = calls.length;
  const again = await claimDailyCheckin({ account: { cookieHeader: COOKIE, identity: IDENTITY }, fetchImpl, offlineClaimImpl });
  assert.equal(again.ok, true);
  assert.equal(again.state, 'already');
  assert.equal(offlineCalls, 1);
  assert.equal(calls.length, before + 1);

  // 显式关闭脱机驱动：返回 driver_unavailable，不调用写接口。
  checked = false;
  const beforeDefault = calls.length;
  const noDriver = await claimDailyCheckin({
    account: { cookieHeader: COOKIE, identity: IDENTITY }, fetchImpl,
    offlineClaimImpl: null,
  });
  assert.equal(noDriver.ok, false);
  assert.equal(noDriver.state, 'driver_unavailable');
  assert.ok(!calls.slice(beforeDefault).some((c) => c.url.includes('/landing/checkin')));

  // 710010702 是写接口拒绝，不是「无活动」
  const rejected = await claimDailyCheckin({
    account: { cookieHeader: COOKIE, identity: IDENTITY },
    fetchImpl: async (url) => new Response(JSON.stringify(String(url).includes('/landing/get') ? { code: 0, data: { landing_cards: [{ card_code: 'daily_signin', buttons: [{ button_id: 'checkin', content: '立即签到' }] }] } } : { code: 0, data: { tasks: [{ task_kind: 'daily_signin', daily_checkin: { checked_in_today: false } }] } }), { status: 200 }),
    offlineClaimImpl: async () => ({ ok: false, state: 'error', code: 710010702, claimRejected: true, error: '签到提交被上游拒绝（710010702）' }),
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.noTask, undefined);
  assert.equal(rejected.claimRejected, true);
  assert.equal(rejected.code, 710010702);
});

test('签到 landing 卡片判断：有卡片+按钮才算今日可领，空卡片=暂不可领', () => {
  const yes = parseLandingCheckinCard({ code: 0, data: { landing_cards: [{ card_code: 'daily_signin', buttons: [{ button_id: 'checkin', content: '立即签到' }] }] } });
  assert.deepEqual(yes, { ok: true, hasCard: true, claimable: true, buttonLabel: '立即签到' });
  const noBtn = parseLandingCheckinCard({ code: 0, data: { landing_cards: [{ card_code: 'daily_signin', buttons: [] }] } });
  assert.equal(noBtn.ok, true);
  assert.equal(noBtn.hasCard, true);
  assert.equal(noBtn.claimable, false);
  const none = parseLandingCheckinCard({ code: 0, data: { landing_cards: [] } });
  assert.equal(none.ok, true);
  assert.equal(none.hasCard, false);
  assert.equal(none.claimable, false);
  const bad = parseLandingCheckinCard({ code: 2, message: 'campaign not found' });
  assert.equal(bad.ok, false);
  assert.equal(bad.claimable, false);
});

test('Token 估算与账号账本：按账号隔离累计、0600 落盘、删除账号同步清理', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('你好'), 2);
  assert.ok(estimateTokens('hello world') >= 2);
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: 'A', cookie: COOKIE, primary: true });
  const b = store.addAccount({ label: 'B', cookie: 'sessionid=other-cookie' });
  store.recordAccountUsage(a.id, { at: '2026-12-21T01:00:00.000Z', model: 'model-a', promptTokens: 100, completionTokens: 50, durationMs: 120 });
  store.recordAccountUsage(a.id, { at: '2026-12-21T02:00:00.000Z', model: 'model-a', promptTokens: 60, completionTokens: 40, durationMs: 90 });
  store.recordAccountUsage(b.id, { at: '2026-12-21T03:00:00.000Z', model: 'model-b', promptTokens: 10, completionTokens: 5, durationMs: 30 });
  const usageA = store.getAccountUsage(a.id);
  assert.equal(usageA.totals.requests, 2);
  assert.equal(usageA.totals.promptTokens, 160);
  assert.equal(usageA.totals.completionTokens, 90);
  assert.equal(usageA.totals.totalTokens, 250);
  assert.equal(usageA.recent.length, 2);
  assert.equal(usageA.daily[0].date, '2026-12-21');
  assert.equal(usageA.daily[0].requests, 2);
  assert.equal(store.getAccountUsageSummary(a.id).totals.totalTokens, 250);
  assert.equal(store.getAccountUsageSummary(a.id).recent, undefined);
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(path.join(dir, 'usage.json')).mode & 0o777), 0o600);
  assert.equal(store.getAccountUsage(b.id).totals.totalTokens, 15);
  store.removeAccount(a.id);
  assert.equal(store.getAccountUsage(a.id).totals.requests, 0);
  assert.equal(store.getAccountUsage(b.id).totals.requests, 1);
});

test('账号池成功请求后写入 Token 账本并返回估算 meta', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = store.addAccount({ label: '主号', cookie: COOKIE, primary: true });
  const stats = createAccountStats();
  const pooled = createAccountPoolChat({
    store,
    stats,
    logger,
    baseChat: async (args) => ({ text: '你好，这是回复', meta: { profile: 'mac', accountId: args.accountId } }),
  });
  const res = await pooled({ text: '请回复一句中文。', model: 'model-a', cfg: {} });
  assert.equal(res.meta.accountId, acc.id);
  assert.equal(res.meta.tokenUsage.estimated, true);
  assert.ok(res.meta.tokenUsage.promptTokens > 0);
  assert.ok(res.meta.tokenUsage.completionTokens > 0);
  const usage = store.getAccountUsage(acc.id);
  assert.equal(usage.totals.requests, 1);
  assert.equal(usage.totals.totalTokens, res.meta.tokenUsage.totalTokens);
  assert.equal(usage.totals.lastModel, 'model-a');
  assert.ok(res.meta.tokenUsage.promptChars > 0);
  assert.ok(res.meta.tokenUsage.completionChars > 0);
  assert.equal(usage.totals.promptChars, res.meta.tokenUsage.promptChars);
  assert.equal(usage.totals.completionChars, res.meta.tokenUsage.completionChars);
  assert.equal(stats.snapshot()[acc.id].successes, 1);
});

test('管理后台：/accounts 带 Token 摘要，/accounts/:id/usage 返回额度与 Token 详情且不泄漏 Cookie', async () => {
  const dir = tempDir('dcd-usage-http-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const acc = store.addAccount({ label: '账号 3', cookie: COOKIE, primary: true });
  store.recordAccountUsage(acc.id, { model: 'model-a', promptTokens: 12, completionTokens: 8, durationMs: 100 });
  let quotaCookie = '';
  let quotaCalls = 0;
  const quotaMock = async ({ account }) => {
    quotaCalls += 1;
    quotaCookie = account.cookieHeader;
    return {
      ok: true,
      hasActiveSubscription: true,
      subscription: { shortName: '标准套餐', productName: '个人订阅', isTrialing: true, trialPrice: 'CN¥1.00' },
      balance: { totalRemaining: 3183, summaries: [{ category: 1, title: '套餐', remainingAmount: 2100 }, { category: 3, title: '赠送', remainingAmount: 1083 }] },
      quotas: [{ name: '活动赠送额度', entitlementCount: 8, usageExhausted: false, windows: [{ usedPercent: 32, endTime: '2027-01-07T00:00:00.000Z', lessThanOnePercent: false }] }],
      fetchedAt: new Date().toISOString(),
    };
  };
  let checkinCalled = 0;
  let claimCalled = 0;
  let profileCalls = 0;
  const profileMock = async ({ account }) => {
    assert.equal(account.cookieHeader, COOKIE);
    profileCalls += 1;
    return { ok: true, nickname: '测试昵称' };
  };
  const checkinMock = async ({ account }) => {
    assert.equal(account.cookieHeader, COOKIE);
    checkinCalled += 1;
    return { ok: true, checkedInToday: claimCalled > 0, continuousDays: 1, rewardAmount: 400, totalRewardAmount: 1600, lastCheckinDate: '2026-12-20' };
  };
  const claimMock = async ({ account }) => {
    assert.equal(account.cookieHeader, COOKIE);
    claimCalled += 1;
    return { ok: true, state: 'signed', rewardAmount: 400, checkedInToday: true };
  };
  const catalog = { async getCatalog() { return { models: [{ id: 'model-a', name: 'Model A' }] }; } };
  const { server } = createGatewayServer({ cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, catalogClient: catalog, adminStore: store, getAccountQuota: quotaMock, getAccountCheckin: checkinMock, runAccountCheckin: claimMock, getAccountProfile: profileMock });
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
    assert.equal((await api('/api/admin/accounts', { auth: false })).res.status, 401);
    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken }, auth: false });
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];
    // 列表只读本地缓存，不自动请求上游
    const list0 = await api('/api/admin/accounts');
    assert.equal(list0.res.status, 200);
    assert.equal(list0.data.accounts[0].usage.totals.totalTokens, 20);
    assert.equal(list0.data.accounts[0].quotaOverview, null);
    assert.equal(quotaCalls, 0);
    assert.equal(profileCalls, 0);
    assert.equal(checkinCalled, 0);
    assert.ok(!list0.text.includes('usage-secret-cookie'));
    // 显式 refresh=1 才读取上游
    const refreshed = await api('/api/admin/accounts?refresh=1');
    assert.equal(refreshed.res.status, 200);
    assert.equal(refreshed.data.accounts[0].quotaOverview.quotaOk, true);
    assert.equal(refreshed.data.accounts[0].quotaOverview.totalRemaining, 3183);
    assert.equal(refreshed.data.accounts[0].quotaOverview.summaries[1].remainingAmount, 1083);
    assert.equal(refreshed.data.accounts[0].quotaOverview.checkin.checkedInToday, true);
    assert.equal(refreshed.data.accounts[0].quotaOverview.checkinPending, false);
    assert.equal(refreshed.data.accounts[0].quotaOverview.checkinAuto.attempted, true);
    assert.equal(claimCalled, 1);
    assert.equal(refreshed.data.accounts[0].autoCheckin, false);
    assert.equal(refreshed.data.accounts[0].nickname, '测试昵称');
    assert.equal(refreshed.data.accounts[0].label, '测试昵称');
    assert.equal(quotaCalls, 2);
    assert.equal(profileCalls, 1);
    assert.equal(checkinCalled, 2);
    assert.ok(!refreshed.text.includes('usage-secret-cookie'));
    // 普通列表读取走后端缓存，不请求上游
    const cached = await api('/api/admin/accounts');
    assert.equal(cached.data.accounts[0].quotaOverview.totalRemaining, 3183);
    assert.equal(quotaCalls, 2);
    assert.equal(profileCalls, 1);
    // 用量页默认只读缓存，不触发上游
    const detailCached = await api(`/api/admin/accounts/${acc.id}/usage`);
    assert.equal(detailCached.res.status, 200);
    assert.equal(detailCached.data.quota.ok, true);
    assert.equal(detailCached.data.quota.subscription.shortName, '标准套餐');
    assert.equal(detailCached.data.quota.quotas[0].windows[0].usedPercent, 32);
    assert.equal(detailCached.data.checkin.ok, true);
    assert.equal(detailCached.data.checkin.checkedInToday, true);
    assert.equal(detailCached.data.checkin.rewardAmount, 400);
    assert.equal(detailCached.data.usage.totals.totalTokens, 20);
    assert.equal(quotaCookie, COOKIE);
    assert.equal(quotaCalls, 2);
    assert.equal(checkinCalled, 2);
    assert.equal(profileCalls, 1);
    assert.ok(!detailCached.text.includes('usage-secret-cookie'));
    // 显式刷新后读取上游（已签到，不再重复领取）
    const refreshedAgain = await api('/api/admin/accounts?refresh=1');
    assert.equal(refreshedAgain.data.accounts[0].quotaOverview.totalRemaining, 3183);
    assert.equal(quotaCalls, 3);
    assert.equal(profileCalls, 2);
    assert.equal(checkinCalled, 3);
    assert.equal(claimCalled, 1);
    // 单账号强制刷新：额度、签到、昵称都重新读取
    const oneRefresh = await api(`/api/admin/accounts/${acc.id}/refresh`, { method: 'POST', body: {} });
    assert.equal(oneRefresh.res.status, 200);
    assert.equal(oneRefresh.data.ok, true);
    assert.equal(oneRefresh.data.account.label, '测试昵称');
    assert.equal(oneRefresh.data.quotaOverview.totalRemaining, 3183);
    assert.equal(quotaCalls, 4);
    assert.equal(checkinCalled, 4);
    assert.equal(profileCalls, 3);
    assert.ok(!oneRefresh.text.includes('usage-secret-cookie'));
    assert.equal((await api('/api/admin/accounts/not-found/usage')).res.status, 404);
    // 手动触发：先只读判断今日可签，再走纯 HTTP 脱机签到并落盘 signed；响应含 state/auto/checkin 供页面立即刷新
    claimCalled = 0;
    const claim = await api(`/api/admin/accounts/${acc.id}/checkin`, { method: 'POST', body: {} });
    assert.equal(claim.res.status, 200);
    assert.equal(claim.data.ok, true);
    assert.equal(claim.data.state, 'signed');
    assert.equal(claim.data.result.state, 'signed');
    assert.equal(claim.data.auto.state, 'signed');
    assert.equal(claim.data.checkin.checkedInToday, true);
    assert.equal(claimCalled, 1);
    assert.ok(!claim.text.includes('usage-secret-cookie'));
    // 同一天手动重试受 2 次提交上限保护：不重复打上游领取接口
    claimCalled = 0;
    const capped = await api(`/api/admin/accounts/${acc.id}/checkin`, { method: 'POST', body: {} });
    assert.equal(capped.res.status, 200);
    assert.equal(capped.data.ok, false);
    assert.equal(capped.data.state, 'claim_capped');
    assert.equal(capped.data.auto.state, 'claim_capped');
    assert.equal(claimCalled, 0);
    assert.equal((await api('/api/admin/accounts/not-found/checkin', { method: 'POST', body: {} })).res.status, 404);
  } finally {
    server.close();
  }
});


test('账号存储：自动签到已禁用，autoCheckin 永远保持 false', () => {
  const dir = tempDir('dcd-auto-checkin-store-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a1 = store.addAccount({ label: '默认号', cookie: COOKIE, primary: true });
  assert.equal(a1.autoCheckin, false);
  const a2 = store.addAccount({ label: '手动号', cookie: COOKIE, autoCheckin: false });
  assert.equal(a2.autoCheckin, false);
  const updated = store.updateAccount(a1.id, { autoCheckin: true });
  assert.equal(updated.autoCheckin, false);
  const reloaded = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  assert.equal(reloaded.getAccount(a1.id).autoCheckin, false);
  assert.equal(reloaded.getAccount(a2.id).autoCheckin, false);
  reloaded.updateAccount(a1.id, { autoCheckin: true });
  assert.equal(reloaded.getAccount(a1.id).autoCheckin, false);
});

test('账号昵称：解析 screen_name 忽略敏感字段，自动默认名回填昵称且保留自定义名', async () => {
  const parsed = parseAccountProfile({ data: { screen_name: '  用户104706  ', avatar_url: 'https://img/a.png', mobile: '13800000000', email: 'a@b.c' } });
  assert.deepEqual(parsed, { ok: true, nickname: '用户104706', avatarUrl: 'https://img/a.png' });
  assert.equal(parseAccountProfile({ data: { mobile: '13800000000' } }).ok, false);
  let seenBody = '';
  const fetched = await fetchAccountProfile({
    account: { cookieHeader: COOKIE, identity: IDENTITY },
    fetchImpl: async (url, init) => {
      assert.ok(url.includes('/passport/account/info?aid=582478'));
      assert.ok(url.includes('pc_version=2.41.14'));
      assert.equal(init.method, 'POST');
      seenBody = init.body;
      return { ok: true, json: async () => ({ data: { screen_name: '新昵称', email: 'secret@example.com' } }) };
    },
  });
  assert.equal(seenBody, '{}');
  assert.deepEqual(fetched, { ok: true, nickname: '新昵称', avatarUrl: '' });

  const dir = tempDir('dcd-profile-store-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const auto = store.addAccount({ label: '账号 2', cookie: COOKIE });
  const custom = store.addAccount({ label: '主账号', cookie: COOKIE });
  const renamed = store.applyAccountProfile(auto.id, { nickname: '助手' });
  assert.equal(renamed.label, '助手');
  assert.equal(renamed.nickname, '助手');
  const kept = store.applyAccountProfile(custom.id, { nickname: '用户104706' });
  assert.equal(kept.label, '主账号');
  assert.equal(kept.nickname, '用户104706');
  const cleared = store.updateAccount(custom.id, { label: '' });
  assert.equal(cleared.label, '用户104706');
});

test('网关配置：timeoutSec 允许 0 表示不超时且为默认值，拒绝负数', () => {
  const dir = tempDir('dcd-timeout-config-');
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  assert.equal(store.getGatewayConfig().timeoutSec, 0);
  assert.equal(store.saveGatewayConfig({ timeoutSec: 0 }).timeoutSec, 0);
  assert.equal(store.saveGatewayConfig({ timeoutSec: 90 }).timeoutSec, 90);
  assert.throws(() => store.saveGatewayConfig({ timeoutSec: -1 }), /timeoutSec/);
});

test('额度快照差值观测：保存第二次成功快照记录 previousTotalRemaining 与 deltaFromPrevious', () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = store.addAccount({ label: '额度号', cookie: COOKIE });
  const first = store.saveAccountQuotaSnapshot(acc.id, { ok: true, totalRemaining: 5000, fetchedAt: '2026-12-21T01:00:00.000Z' });
  assert.equal(first.deltaFromPrevious, undefined);
  const second = store.saveAccountQuotaSnapshot(acc.id, { ok: true, totalRemaining: 4880, fetchedAt: '2026-12-21T02:00:00.000Z' });
  assert.equal(second.previousTotalRemaining, 5000);
  assert.equal(second.deltaFromPrevious, -120);
  const stored = store.getAccountQuotaSnapshot(acc.id);
  assert.equal(stored.previousTotalRemaining, 5000);
  assert.equal(stored.deltaFromPrevious, -120);
  assert.equal(store.saveAccountQuotaSnapshot(acc.id, { ok: false, totalRemaining: null }), null);
  assert.equal(store.getAccountQuotaSnapshot(acc.id).totalRemaining, 4880);
});


test('管理后台页面快照：网关重启后从 account-overview.json 恢复额度与签到，且不触发上游请求', async () => {
  const dir = tempDir('dcd-overview-persist-');
  const accSeed = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = accSeed.addAccount({ label: '持久化号', cookie: COOKIE, primary: true });
  const adminToken = accSeed.setAdminToken('persist-admin-token-123456');
  let upstreamCalls = 0;
  const quotaMock = async () => { upstreamCalls += 1; return { ok: true, subscription: { productName: '个人订阅', shortName: '标准套餐' }, balance: { totalRemaining: 4321, summaries: [{ category: 1, title: '套餐', remainingAmount: 4321 }] }, fetchedAt: new Date().toISOString() }; };
  const checkinMock = async () => { upstreamCalls += 1; return { ok: true, checkedInToday: true, continuousDays: 3, rewardAmount: 400 }; };
  async function startServer() {
    const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
    const catalog = { async getCatalog() { return { models: [{ id: 'model-a', name: 'Model A' }] }; } };
    const { server } = createGatewayServer({ cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, catalogClient: catalog, adminStore: store, getAccountQuota: quotaMock, getAccountCheckin: checkinMock, getAccountProfile: async () => ({ ok: true, nickname: '持久化号' }) });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    let cookie = '';
    async function api(p, { method = 'GET', body } = {}) {
      const headers = {};
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (cookie) headers.cookie = cookie;
      const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      let data = null; try { data = JSON.parse(text); } catch { data = text; }
      return { res, data, text };
    }
    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken } });
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];
    return { server, api };
  }
  const first = await startServer();
  try {
    const refreshed = await first.api('/api/admin/accounts?refresh=1');
    assert.equal(refreshed.data.accounts[0].quotaOverview.totalRemaining, 4321);
    assert.equal(refreshed.data.accounts[0].quotaOverview.checkin.checkedInToday, true);
    assert.equal(upstreamCalls, 2);
  } finally { first.server.close(); }
  const overviewFile = path.join(dir, 'account-overview.json');
  assert.equal(fs.existsSync(overviewFile), true);
  assert.equal(JSON.parse(fs.readFileSync(overviewFile, 'utf8')).accounts[acc.id].value.totalRemaining, 4321);

  const second = await startServer();
  try {
    const list = await second.api('/api/admin/accounts');
    assert.equal(list.res.status, 200);
    const ov = list.data.accounts[0].quotaOverview;
    assert.ok(ov);
    assert.equal(ov.totalRemaining, 4321);
    assert.equal(ov.quotaOk, true);
    assert.equal(ov.checkin.checkedInToday, true);
    assert.equal(ov.fetchedAt, JSON.parse(fs.readFileSync(overviewFile, 'utf8')).accounts[acc.id].value.fetchedAt);
    assert.equal(upstreamCalls, 2, '重启后仅读持久化快照，不应再次请求上游');
    const detail = await second.api(`/api/admin/accounts/${acc.id}/usage`);
    assert.equal(detail.data.quota.ok, true);
    assert.equal(detail.data.quota.balance.totalRemaining, 4321);
    assert.equal(upstreamCalls, 2);
  } finally { second.server.close(); }
});

test('管理后台页面快照：只有旧 quota.json 时也能回填账户页额度摘要，签到标记为未刷新', async () => {
  const dir = tempDir('dcd-overview-legacy-');
  const seed = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const acc = seed.addAccount({ label: '旧快照号', cookie: COOKIE, primary: true });
  const adminToken = seed.setAdminToken('legacy-admin-token-123456');
  seed.saveAccountQuotaSnapshot(acc.id, { ok: true, totalRemaining: 987, expiringAt: '2027-01-17T09:16:24.366Z', fetchedAt: '2026-12-21T05:41:07.419Z' });
  assert.equal(fs.existsSync(path.join(dir, 'account-overview.json')), false);
  let calls = 0;
  const failIfCalled = async () => { calls += 1; throw new Error('should not call upstream'); };
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const catalog = { async getCatalog() { return { models: [{ id: 'model-a', name: 'Model A' }] }; } };
  const { server } = createGatewayServer({ cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, catalogClient: catalog, adminStore: store, getAccountQuota: failIfCalled, getAccountCheckin: failIfCalled, getAccountProfile: async () => ({ ok: true }) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }) });
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const res = await fetch(base + '/api/admin/accounts', { headers: { cookie } });
    const data = await res.json();
    const ov = data.accounts[0].quotaOverview;
    assert.ok(ov);
    assert.equal(ov.quotaOk, true);
    assert.equal(ov.totalRemaining, 987);
    assert.equal(ov.checkin, null);
    assert.equal(ov.fetchedAt, '2026-12-21T05:41:07.419Z');
    assert.equal(calls, 0);
  } finally { server.close(); }
});
