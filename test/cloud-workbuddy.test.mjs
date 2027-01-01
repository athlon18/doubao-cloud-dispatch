import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorkBuddyService } from '../src/workbuddy/index.mjs';
import {
  WORKBUDDY_STATUS, productForRegion, normalizeRegion, regionInfo, WORKBUDDY_SCHEDULE,
} from '../src/workbuddy/constants.mjs';
import {
  WorkBuddyError, workbuddyHeaders, anonWorkbuddyHeaders, fetchWorkBuddyStatus,
  fetchWorkBuddyBalance, claimWorkBuddyCheckin, decorateWorkBuddyAuthUrl,
  requestWorkBuddyAuthState, pollWorkBuddyToken, fetchWorkBuddyLoginAccount,
  refreshWorkBuddyToken, fetchWorkBuddyAccounts,
} from '../src/workbuddy/client.mjs';
import {
  WorkBuddyRegistry, WorkBuddyStateStore, WorkBuddyLogSink, workbuddyPaths,
  loadWorkBuddyConfig, atomicWrite,
} from '../src/workbuddy/store.mjs';
import { WorkBuddyLoginManager } from '../src/workbuddy/login.mjs';
import { executeWorkBuddyAccount } from '../src/workbuddy/runner.mjs';
import { handleWorkBuddyAdmin } from '../src/checkin/providers/workbuddy-admin.mjs';
import { runWorkBuddyCli } from '../src/checkin/providers/workbuddy-cli.mjs';
import { createCheckinHub } from '../src/checkin/hub.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const silent = { log() {}, warn() {}, error() {} };

// Windows 不提供 POSIX mode 位（chmod 仅影响只读位），POSIX 平台严格断言 0600
function fileMode(file) {
  return process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777);
}

function tempDir(prefix = 'dcd-workbuddy-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function makeFetch(handlers) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const pathname = new URL(url).pathname;
    calls.push({ url, pathname, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    const handler = handlers[pathname];
    if (!handler) throw new Error(`unexpected fetch path: ${pathname}`);
    const out = await handler({ url, pathname, init, calls });
    if (out instanceof Error) throw out;
    return out;
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

async function waitFor(fn, timeoutMs = 2000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

const FIXED_NOW = Date.parse('2027-01-01T04:00:00.000Z'); // 北京时间 2027-01-01 12:00:00

test('WorkBuddy 协议客户端：WorkBuddy 品牌画像、国内/国际版头隔离、完整活动/余额/领取映射', async () => {
  const cn = productForRegion('cn');
  const intl = productForRegion('intl');
  assert.equal(cn.endpoint, 'https://www.workbuddy.cn');
  assert.equal(cn.apiDomain, 'www.workbuddy.cn');
  assert.equal(cn.platform, 'workbuddy');
  assert.equal(cn.authId, 'workbuddy-desktop');
  assert.equal(cn.productCode, 'workbuddy');
  assert.equal(cn.appVersion, '5.14.2');
  assert.equal(cn.cliVersion, '2.191.1');
  assert.equal(cn.userAgent, 'WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1');
  assert.equal(intl.endpoint, 'https://www.workbuddy.ai');
  assert.equal(intl.platform, 'workbuddy-ai');
  assert.equal(intl.authId, 'workbuddy-desktop-ai');
  assert.equal(intl.productCode, 'workbuddy');
  assert.equal(intl.userAgent, 'WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1');
  assert.equal(normalizeRegion('global'), 'intl');
  assert.equal(regionInfo('unknown').id, 'cn');

  const h = workbuddyHeaders({ access_token: 'tok-abc', user_id: 'u-1', enterprise_id: 'e-1' }, cn);
  assert.equal(h.Authorization, 'Bearer tok-abc');
  assert.equal(h.Accept, 'application/json');
  assert.equal(h['Content-Type'], 'application/json');
  assert.equal(h['X-Domain'], 'www.workbuddy.cn');
  assert.equal(h['X-Product'], 'SaaS');
  assert.equal(h['X-Product-Code'], 'workbuddy');
  assert.equal(h['X-IDE-Type'], 'WorkBuddy');
  assert.equal(h['X-IDE-Name'], 'WorkBuddy');
  assert.equal(h['X-IDE-Version'], '5.14.2');
  assert.equal(h['X-Private-Data'], 'true');
  assert.equal(h['X-User-Id'], 'u-1');
  assert.equal(h['X-Enterprise-Id'], 'e-1');
  assert.equal(h['X-Tenant-Id'], 'e-1');
  assert.equal(h['User-Agent'], 'WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1');
  const hDomain = workbuddyHeaders({ access_token: 'tok-xyz', domain: 'team.workbuddy.cn' }, intl);
  assert.equal(hDomain['X-Domain'], 'team.workbuddy.cn');
  assert.equal(hDomain['X-Product-Code'], 'workbuddy');
  assert.equal(hDomain['X-User-Id'], undefined);
  assert.equal(hDomain['X-Enterprise-Id'], undefined);
  const ah = anonWorkbuddyHeaders(cn);
  assert.equal(ah['X-No-Authorization'], 'true');
  assert.equal(ah['X-No-User-Id'], 'true');
  assert.equal(ah['X-No-Enterprise-Id'], 'true');
  assert.equal(ah['X-No-Department-Info'], 'true');
  assert.equal(ah['X-IDE-Type'], 'WorkBuddy');

  const cred = { access_token: 'tok-abc' };
  const statusFetch = makeFetch({
    '/v2/billing/meter/checkin-activity-status': () => jsonResponse({
      code: 0,
      data: {
        active: true, today_checked_in: true, streak_days: 4, cumulative_days: 12,
        daily_credit: 10, today_credit: 15, total_credits: 66, activity_name: 'Buddy应用',
        theme_name: 'Buddy加油站', season: 10, start_time: '2026-09-30 00:00:00',
        end_time: '2027-12-31 23:59:59', bonus_credit: 2, tomorrow_credit: 100,
        is_streak_day: true, next_streak_day: 7, streak_bonus_days: 3,
        streak_bonus_credit: 30, week_checkin_days: 2, week_progress: [true, true, false, false, false, false, false],
        checkin_dates: ['2026-12-31', '2027-01-01'], claim_button_text: '立即领取',
        action_button: { show: true, text: '体验Buddy应用', action: 'workbuddy://home?openBuddySwitcher=true' },
      },
    }),
  });
  const status = await fetchWorkBuddyStatus(cn, cred, { fetchImpl: statusFetch });
  assert.equal(status.active, true);
  assert.equal(status.todayCheckedIn, true);
  assert.equal(status.streakDays, 4);
  assert.equal(status.cumulativeDays, 12);
  assert.equal(status.dailyCredit, 10);
  assert.equal(status.todayCredit, 15);
  assert.equal(status.totalCredits, 66);
  assert.equal(status.activityName, 'Buddy应用');
  assert.equal(status.activityTheme, 'Buddy加油站');
  assert.equal(status.season, 10);
  assert.equal(status.startTime, '2026-09-30 00:00:00');
  assert.equal(status.endTime, '2027-12-31 23:59:59');
  assert.equal(status.tomorrowCredit, 100);
  assert.equal(status.nextStreakDay, 7);
  assert.equal(status.streakBonusCredit, 30);
  assert.equal(status.weekCheckinDays, 2);
  assert.deepEqual(status.weekProgress, [true, true, false, false, false, false, false]);
  assert.deepEqual(status.checkinDates, ['2026-12-31', '2027-01-01']);
  assert.equal(status.actionButton.action, 'workbuddy://home?openBuddySwitcher=true');
  assert.equal(statusFetch.calls[0].url, 'https://www.workbuddy.cn/v2/billing/meter/checkin-activity-status');
  assert.equal(statusFetch.calls[0].method, 'POST');
  assert.equal(statusFetch.calls[0].body, '{}');
  assert.equal(statusFetch.calls[0].headers.Authorization, 'Bearer tok-abc');

  const inactiveStatus = await fetchWorkBuddyStatus(cn, cred, {
    fetchImpl: makeFetch({
      '/v2/billing/meter/checkin-activity-status': () => jsonResponse({ code: 1003, msg: '活动已结束' }),
    }),
  });
  assert.equal(inactiveStatus.active, false);
  assert.equal(inactiveStatus.inactive, true);
  assert.match(inactiveStatus.message, /活动已结束/);

  const balFetch = makeFetch({
    '/v2/billing/meter/get-user-resource': () => jsonResponse({
      code: 0,
      data: { Response: { Data: { TotalDosage: 1526, Accounts: [
        { PackageName: 'Buddy AI个人体验版', CycleCapacityRemain: 500, CycleCapacitySize: 500, CycleCapacityUsed: 0, CycleStartTime: '2027-01-01', CycleEndTime: '2027-02-01', Status: 'active' },
        { PackageName: '活动赠送', CapacityRemain: '20', CapacitySize: 100, CapacityUsed: 80 },
      ] } } },
    }),
  });
  const bal = await fetchWorkBuddyBalance(cn, cred, { fetchImpl: balFetch });
  assert.equal(bal.remaining, 520);
  assert.equal(bal.total, 600);
  assert.equal(bal.count, 2);
  assert.equal(bal.totalDosage, 1526);
  assert.equal(bal.packages[0].name, 'Buddy AI个人体验版');
  assert.equal(bal.packages[1].remaining, 20);
  const balLegacy = await fetchWorkBuddyBalance(intl, cred, {
    fetchImpl: makeFetch({ '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [{ CycleCapacityRemain: 100 }, { cycleCapacityRemain: 20 }] } }) }),
  });
  assert.equal(balLegacy.remaining, 120);
  assert.equal(balLegacy.count, 2);
  // 资源包超过 12 个时也必须全部返回，不能出现 count 与可见明细数量不一致。
  const manyAccounts = Array.from({ length: 19 }, (_, i) => ({
    PackageName: `资源包-${i + 1}`, CycleCapacityRemain: 10, CycleCapacitySize: 20, CycleCapacityUsed: 10,
  }));
  const balMany = await fetchWorkBuddyBalance(cn, cred, {
    fetchImpl: makeFetch({ '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { Response: { Data: { TotalDosage: 190, Accounts: manyAccounts } } } }) }),
  });
  assert.equal(balMany.count, 19);
  assert.equal(balMany.packages.length, 19);
  assert.equal(balMany.packages[18].name, '资源包-19');

  const signed = await claimWorkBuddyCheckin(cn, cred, {
    fetchImpl: makeFetch({
      '/v2/billing/meter/daily-checkin': () => jsonResponse({ code: 0, data: { credit: 12, streak_days: 5 } }),
    }),
  });
  assert.equal(signed.state, 'signed');
  assert.equal(signed.credit, 12);
  assert.equal(signed.streakDays, 5);
  for (const code of [10001, 1001]) {
    const already = await claimWorkBuddyCheckin(cn, cred, {
      fetchImpl: makeFetch({ '/v2/billing/meter/daily-checkin': () => jsonResponse({ code, msg: '今天已签到' }) }),
    });
    assert.equal(already.state, 'already');
  }
  for (const code of [1002, 1003]) {
    const inactive = await claimWorkBuddyCheckin(cn, cred, {
      fetchImpl: makeFetch({ '/v2/billing/meter/daily-checkin': () => jsonResponse({ code, msg: '无资格' }) }),
    });
    assert.equal(inactive.state, 'inactive');
  }
  await assert.rejects(
    () => claimWorkBuddyCheckin(cn, cred, {
      fetchImpl: makeFetch({ '/v2/billing/meter/daily-checkin': () => jsonResponse({ code: 5000, msg: '服务异常' }) }),
    }),
    (err) => err instanceof WorkBuddyError && err.code === 'WORKBUDDY_API' && err.apiCode === 5000 && /服务异常/.test(err.message),
  );
  await assert.rejects(
    () => fetchWorkBuddyStatus(cn, cred, { fetchImpl: async () => jsonResponse('forbidden', { status: 403 }) }),
    (err) => err.code === 'WORKBUDDY_AUTH',
  );
  await assert.rejects(
    () => fetchWorkBuddyStatus(cn, cred, { fetchImpl: async () => jsonResponse('<html>bad headers</html>') }),
    (err) => err.code === 'WORKBUDDY_BAD_RESPONSE',
  );
  await assert.rejects(
    () => fetchWorkBuddyStatus(cn, cred, { fetchImpl: async () => { throw new Error('ECONNRESET'); } }),
    (err) => err.code === 'WORKBUDDY_NETWORK',
  );

  // 令牌续期：X-Refresh-Token / X-Auth-Refresh-Source: plugin / X-Domain，完整解析有效期。
  const refreshFetch = makeFetch({
    '/v2/plugin/auth/token/refresh': () => jsonResponse({
      code: 0,
      data: {
        accessToken: 'at-new', refreshToken: 'rt-new', expiresIn: 3600, refreshExpiresIn: 86400,
        domain: 'www.workbuddy.cn', tokenType: 'Bearer',
      },
    }),
  });
  const refreshed = await refreshWorkBuddyToken(cn, { refresh_token: 'rt-old', domain: 'www.workbuddy.cn', enterprise_id: 'e-1' }, {
    fetchImpl: refreshFetch, nowMs: FIXED_NOW,
  });
  assert.equal(refreshed.accessToken, 'at-new');
  assert.equal(refreshed.refreshToken, 'rt-new');
  assert.equal(refreshed.expiresAt, new Date(FIXED_NOW + 3600 * 1000).toISOString());
  assert.equal(refreshed.refreshExpiresAt, new Date(FIXED_NOW + 86400 * 1000).toISOString());
  assert.equal(refreshFetch.calls[0].headers['X-Refresh-Token'], 'rt-old');
  assert.equal(refreshFetch.calls[0].headers['X-Auth-Refresh-Source'], 'plugin');
  assert.equal(refreshFetch.calls[0].headers['X-Domain'], 'www.workbuddy.cn');
  assert.equal(refreshFetch.calls[0].headers['X-Enterprise-Id'], 'e-1');
  assert.equal(refreshFetch.calls[0].headers['X-IDE-Type'], 'WorkBuddy');
  await assert.rejects(
    () => refreshWorkBuddyToken(cn, { refresh_token: 'rt-old' }, { fetchImpl: async () => jsonResponse('expired', { status: 401 }) }),
    (err) => err.code === 'WORKBUDDY_AUTH',
  );
});

test('WorkBuddy 存储与脱敏：数据落 data/workbuddy、文件 0600、凭证与日志脱敏', () => {
  const dir = tempDir();
  const paths = workbuddyPaths(dir);
  assert.equal(paths.accounts, path.join(dir, 'workbuddy', 'accounts.json'));
  assert.equal(paths.state, path.join(dir, 'workbuddy', 'state.json'));
  assert.equal(paths.log, path.join(dir, 'workbuddy', 'checkin.log'));

  const registry = new WorkBuddyRegistry({ file: paths.accounts, logger: silent });
  registry.upsert({
    name: '主号', region: 'cn', access_token: 'tok-1234567890abcdef',
    refresh_token: 'ref-abcdef1234567890', user_id: 'u-1', nickname: '小明', source: 'manual',
  });
  assert.equal(fileMode(paths.accounts), 0o600);
  const views = registry.views();
  assert.equal(views.length, 1);
  assert.equal(views[0].credential, 'tok-12***cdef');
  assert.equal(views[0].region_name, 'WorkBuddy 国内版');
  assert.equal(views[0].source_name, '手动令牌');
  assert.ok(!JSON.stringify(views).includes('tok-1234567890abcdef'));
  assert.ok(!JSON.stringify(views).includes('ref-abcdef1234567890'));

  registry.setDisabled('主号', true);
  assert.equal(registry.find('主号').disabled, true);
  registry.rename('主号', '主号2');
  assert.ok(registry.find('主号2'));
  assert.equal(registry.find('主号'), null);
  assert.throws(() => registry.rename('主号2', ''), /新名称不能为空/);
  registry.upsert({ name: '副号', region: 'intl', access_token: 'tok-intl-1234567890' });
  const granted = registry.grant({
    name: '副号', region: 'intl', access_token: 'tok-oauth-abcdefghijk', refresh_token: 'ref-oauth-abcdefghijk',
    user_id: 'uid-9', enterprise_id: 'ent-9', nickname: '小美',
  });
  assert.equal(granted, '副号');
  assert.equal(registry.find('副号').access_token, 'tok-oauth-abcdefghijk');
  assert.equal(registry.find('副号').source, 'oauth');
  const auto = registry.grant({
    name: '', region: 'cn', access_token: 'tok-new-abcdefghijk', user_id: 'uid-10', nickname: '小红',
  });
  assert.ok(auto);
  assert.equal(registry.find(auto).nickname, '小红');
  const dupName = registry.grant({ name: '主号2', region: 'intl', access_token: 'tok-other-1234567890', user_id: 'uid-x' });
  assert.notEqual(dupName, '主号2');
  assert.match(dupName, /^主号2-/);
  assert.throws(() => registry.delete('不存在'), /不存在/);
  registry.delete('副号');
  assert.equal(registry.find('副号'), null);

  const stateStore = new WorkBuddyStateStore(paths.state, silent);
  stateStore.update('主号2', () => ({ last_status: 'CLAIMED', last_success_date: '2027-01-01', total_success: 1 }));
  assert.equal(fileMode(paths.state), 0o600);
  stateStore.rename('主号2', '主号3');
  assert.equal(stateStore.get('主号2'), null);
  assert.equal(stateStore.get('主号3').total_success, 1);
  stateStore.delete('主号3');
  assert.equal(stateStore.get('主号3'), null);

  const logSink = new WorkBuddyLogSink({ file: paths.log, logger: silent });
  logSink.info('Authorization: Bearer tok-secret-1234567890 access_token=tok-secret-1234567890');
  const logText = fs.readFileSync(paths.log, 'utf8');
  assert.ok(!logText.includes('tok-secret-1234567890'));
  assert.match(logText, /\*\*\*/);
  assert.equal(fileMode(paths.log), 0o600);
  assert.match(logSink.tail(), /Authorization/);

  const cfgFile = paths.config;
  atomicWrite(cfgFile, `${JSON.stringify({ timezone: 'Asia/Shanghai', timeout_seconds: 12, account_gap_seconds: 1 })}\n`, 0o600);
  const cfg = loadWorkBuddyConfig(cfgFile);
  assert.equal(cfg.timeout_seconds, 12);
  assert.equal(cfg.account_gap_seconds, 1);
  assert.equal(loadWorkBuddyConfig(path.join(dir, 'missing.json')).timeout_seconds, 30);
  assert.equal(WORKBUDDY_SCHEDULE.reset_at, '00:00');
  assert.equal(WORKBUDDY_SCHEDULE.run_at, '00:05');
  assert.equal(WORKBUDDY_SCHEDULE.driver, 'hub');
});

test('WorkBuddy 授权登录客户端：state 申请、URL 装饰、token/账号轮询与错误映射', async () => {
  const product = productForRegion('cn');
  const authFetch = makeFetch({
    '/v2/plugin/auth/state': () => jsonResponse({ code: 0, data: { state: 'up-1', authUrl: 'https://auth.example/login?x=1' } }),
  });
  const st = await requestWorkBuddyAuthState(product, { fetchImpl: authFetch });
  assert.equal(st.state, 'up-1');
  assert.equal(st.authUrl, 'https://auth.example/login?x=1');
  assert.equal(authFetch.calls[0].method, 'POST');
  assert.match(authFetch.calls[0].url, /\?platform=workbuddy$/);
  assert.equal(authFetch.calls[0].headers['X-No-Authorization'], 'true');
  const decorated = decorateWorkBuddyAuthUrl(st.authUrl, product);
  assert.match(decorated, /version=5\.14\.2/);
  assert.match(decorated, /loginSessionId=[0-9a-f-]+/);

  const tokenFetch = makeFetch({
    '/v2/plugin/auth/token': () => jsonResponse({ code: 0, data: { accessToken: 'at-1', refreshToken: 'rt-1', domain: 'copilot.tencent.com' } }),
  });
  const tokenRes = await pollWorkBuddyToken(product, 'up-1', { fetchImpl: tokenFetch });
  assert.equal(tokenRes.status, 'ready');
  assert.equal(tokenRes.token.accessToken, 'at-1');
  assert.equal(tokenRes.token.refreshToken, 'rt-1');
  assert.equal(tokenRes.token.domain, 'copilot.tencent.com');
  assert.equal(tokenRes.token.expiresAt, '');
  assert.equal(tokenFetch.calls[0].headers['X-No-Authorization'], 'true');
  const pendingToken = await pollWorkBuddyToken(product, 'up-1', {
    fetchImpl: makeFetch({ '/v2/plugin/auth/token': () => jsonResponse({ code: 11217, msg: 'waiting' }) }),
  });
  assert.equal(pendingToken.status, 'pending');
  await assert.rejects(
    () => pollWorkBuddyToken(product, 'up-1', {
      fetchImpl: makeFetch({ '/v2/plugin/auth/token': () => jsonResponse({ code: 9999, msg: 'bad state' }) }),
    }),
    (err) => err.code === 'WORKBUDDY_LOGIN_TOKEN',
  );

  const accFetch = makeFetch({
    '/v2/plugin/login/account': () => jsonResponse({ code: 0, data: { userId: 'u-1', enterpriseId: 'ent-1', nickname: '小明' } }),
  });
  const accRes = await fetchWorkBuddyLoginAccount(product, 'up-1', tokenRes.token, { fetchImpl: accFetch });
  assert.equal(accRes.status, 'ready');
  assert.deepEqual(accRes.account, {
    userId: 'u-1', enterpriseId: 'ent-1', enterpriseName: '', nickname: '小明', accountType: '',
    phoneNumber: '', avatarUrl: '', uin: '', lastLogin: false,
  });
  assert.equal(accFetch.calls[0].headers.Authorization, 'Bearer at-1');
  assert.equal(accFetch.calls[0].headers['X-Domain'], 'copilot.tencent.com');
  assert.equal(accFetch.calls[0].headers['X-IDE-Type'], 'WorkBuddy');
  const accPending = await fetchWorkBuddyLoginAccount(product, 'up-1', tokenRes.token, {
    fetchImpl: makeFetch({ '/v2/plugin/login/account': () => jsonResponse({ code: 12151, msg: 'pending' }) }),
  });
  assert.equal(accPending.status, 'pending');
});

test('WorkBuddy 登录管理器：后台轮询 token → 账号信息 → 回调入库，支持过期/取消/错误', async () => {
  let tokenCalls = 0;
  let accountCalls = 0;
  const fetchImpl = makeFetch({
    '/v2/plugin/auth/state': () => jsonResponse({ code: 0, data: { state: 'up-9', auth_url: 'https://auth.example/login?state=up-9' } }),
    '/v2/plugin/auth/token': () => {
      tokenCalls += 1;
      if (tokenCalls === 1) return jsonResponse({ code: 11217 });
      return jsonResponse({ code: 0, data: { accessToken: 'at-login-secret', refreshToken: 'rt-login-secret', domain: 'copilot.tencent.com' } });
    },
    '/v2/plugin/login/account': () => {
      accountCalls += 1;
      if (accountCalls === 1) return jsonResponse({ code: 12151 });
      return jsonResponse({ code: 0, data: { userId: 'uid-1', enterpriseId: 'ent-1', nickname: '小明' } });
    },
  });
  const granted = [];
  const manager = new WorkBuddyLoginManager({
    fetchImpl, logger: silent, pollIntervalMs: 5,
    onGranted: (auth) => { granted.push(auth); return '已保存账号'; },
  });
  const started = await manager.startResponse('cn', '备注名');
  assert.match(started.auth_url, /version=5\.14\.2/);
  assert.match(started.auth_url, /loginSessionId=/);
  assert.match(started.qrcode, /^data:image\/png;base64,/);
  const png = await manager.qrBuffer(started.state);
  assert.ok(Buffer.isBuffer(png));
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
  await waitFor(() => manager.status(started.state).status === 'ok', 2000, 'login ok');
  const snap = manager.status(started.state);
  assert.equal(snap.account_name, '已保存账号');
  assert.equal(snap.nickname, '小明');
  assert.ok(!JSON.stringify(snap).includes('at-login-secret'));
  assert.ok(!JSON.stringify(snap).includes('rt-login-secret'));
  assert.deepEqual(granted[0], {
    name: '备注名', region: 'cn', access_token: 'at-login-secret', refresh_token: 'rt-login-secret',
    access_expires_at: '', refresh_expires_at: '', domain: 'copilot.tencent.com', token_type: '',
    user_id: 'uid-1', enterprise_id: 'ent-1', enterprise_name: '', nickname: '小明',
    account_type: '', phone_masked: '', avatar_url: '', uin: '', last_login: false, source: 'oauth',
  });
  assert.equal(tokenCalls, 2);
  assert.equal(accountCalls, 2);
  assert.equal(manager.cancel(started.state), true);
  assert.equal(manager.status(started.state).status, 'unknown');
  manager.stopAll();

  const expiredManager = new WorkBuddyLoginManager({
    fetchImpl: makeFetch({
      '/v2/plugin/auth/state': () => jsonResponse({ code: 0, data: { state: 'up-x', authUrl: 'https://auth.example/login' } }),
      '/v2/plugin/auth/token': () => jsonResponse({ code: 11217 }),
    }),
    logger: silent, pollIntervalMs: 10, timeoutMs: 40, onGranted: () => 'x',
  });
  const exp = await expiredManager.start('cn', '');
  await waitFor(() => expiredManager.status(exp.id).status === 'expired', 1000, 'login expired');
  expiredManager.stopAll();

  const errorManager = new WorkBuddyLoginManager({
    fetchImpl: makeFetch({
      '/v2/plugin/auth/state': () => jsonResponse({ code: 0, data: { state: 'up-y', authUrl: 'https://auth.example/login' } }),
      '/v2/plugin/auth/token': () => jsonResponse({ code: 4444, msg: 'upstream error' }),
    }),
    logger: silent, pollIntervalMs: 5, onGranted: () => 'x',
  });
  const errSess = await errorManager.start('cn', '');
  await waitFor(() => errorManager.status(errSess.id).status === 'error', 1000, 'login error');
  assert.match(errorManager.status(errSess.id).message, /upstream error/);
  errorManager.stopAll();

  await assert.rejects(
    () => new WorkBuddyLoginManager({
      fetchImpl: async () => jsonResponse('boom', { status: 500 }), logger: silent,
    }).start('cn', ''),
    (err) => err.code === 'WORKBUDDY_LOGIN_STATE',
  );
});

test('WorkBuddy 单账号执行器：状态查询 → 领取 → 幂等复查，状态落盘与错误分类', async () => {
  const dir = tempDir();
  const stateStore = new WorkBuddyStateStore(workbuddyPaths(dir).state, silent);
  const account = { name: '主号', region: 'cn', access_token: 'tok-abcdef1234567890', user_id: 'u-1' };

  let statusCalls = 0;
  const paths = [];
  const fetchImpl = makeFetch({
    '/v2/billing/meter/get-user-resource': () => {
      paths.push('balance');
      return jsonResponse({ code: 0, data: { packages: [{ CycleCapacityRemain: 100 }, { cycleCapacityRemain: 20 }] } });
    },
    '/v2/billing/meter/checkin-activity-status': () => {
      paths.push('status');
      statusCalls += 1;
      return jsonResponse({
        code: 0,
        data: {
          active: true, today_checked_in: statusCalls >= 2, streak_days: statusCalls >= 2 ? 3 : 2,
          daily_credit: 10, today_credit: statusCalls >= 2 ? 15 : 0, total_credits: 50,
        },
      });
    },
    '/v2/billing/meter/daily-checkin': () => {
      paths.push('claim');
      return jsonResponse({ code: 0, data: { credit: 15, streak_days: 3 }, msg: 'ok' });
    },
  });
  const res = await executeWorkBuddyAccount({
    account, stateStore, log: silent, fetchImpl, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai', timeoutMs: 1000,
  });
  assert.equal(res.status, WORKBUDDY_STATUS.CLAIMED);
  assert.equal(res.credit, 15);
  assert.equal(res.streak_days, 3);
  assert.equal(res.balance, 120);
  assert.equal(res.today_checked_in, true);
  assert.deepEqual(paths, ['balance', 'status', 'claim', 'status']);
  let st = stateStore.get('主号');
  assert.equal(st.last_success_date, '2027-01-01');
  assert.equal(st.last_status, 'CLAIMED');
  assert.equal(st.last_reward, 15);
  assert.equal(st.total_success, 1);
  assert.equal(st.consecutive_failures, 0);
  assert.equal(st.last_balance, 120);

  const again = await executeWorkBuddyAccount({
    account, stateStore, log: silent, fetchImpl, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai', timeoutMs: 1000,
  });
  assert.equal(again.status, WORKBUDDY_STATUS.ALREADY_CLAIMED);
  assert.equal(again.today_checked_in, true);
  st = stateStore.get('主号');
  assert.equal(st.total_success, 1);

  const noActivity = await executeWorkBuddyAccount({
    account, stateStore, log: silent, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai',
    fetchImpl: makeFetch({
      '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [] } }),
      '/v2/billing/meter/checkin-activity-status': () => jsonResponse({ code: 0, data: { active: false } }),
    }),
  });
  assert.equal(noActivity.status, WORKBUDDY_STATUS.NO_ACTIVITY);
  assert.equal(stateStore.get('主号').last_status, 'NO_ACTIVITY');
  assert.equal(stateStore.get('主号').consecutive_failures, 0);

  const alreadyByClaim = await executeWorkBuddyAccount({
    account, stateStore, log: silent, nowMs: FIXED_NOW + 86400000, timezone: 'Asia/Shanghai',
    fetchImpl: makeFetch({
      '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [] } }),
      '/v2/billing/meter/checkin-activity-status': () => jsonResponse({ code: 0, data: { active: true, today_checked_in: false, daily_credit: 10 } }),
      '/v2/billing/meter/daily-checkin': () => jsonResponse({ code: 10001, msg: '今天已签到' }),
    }),
  });
  assert.equal(alreadyByClaim.status, WORKBUDDY_STATUS.ALREADY_CLAIMED);
  assert.equal(stateStore.get('主号').last_success_date, '2027-01-02');

  const authFail = await executeWorkBuddyAccount({
    account, stateStore, log: silent, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai',
    fetchImpl: async () => jsonResponse('unauthorized', { status: 401 }),
  });
  assert.equal(authFail.status, WORKBUDDY_STATUS.NEEDS_LOGIN);
  assert.equal(stateStore.get('主号').last_status, 'NEEDS_LOGIN');
  assert.ok(stateStore.get('主号').consecutive_failures >= 1);

  const verifyFailStore = new WorkBuddyStateStore(workbuddyPaths(tempDir()).state, silent);
  let vStatus = 0;
  const verifyFail = await executeWorkBuddyAccount({
    account, stateStore: verifyFailStore, log: silent, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai',
    fetchImpl: makeFetch({
      '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [] } }),
      '/v2/billing/meter/checkin-activity-status': () => {
        vStatus += 1;
        return jsonResponse({ code: 0, data: { active: true, today_checked_in: false, daily_credit: 10 } });
      },
      '/v2/billing/meter/daily-checkin': () => jsonResponse({ code: 0, data: { credit: 10 } }),
    }),
  });
  assert.equal(verifyFail.status, WORKBUDDY_STATUS.FAILED);
  assert.match(verifyFail.message, /复查/);
  assert.equal(verifyFailStore.get('主号').last_success_date || '', '');
  assert.equal(vStatus, 2);

  const dryStore = new WorkBuddyStateStore(workbuddyPaths(tempDir()).state, silent);
  const dryRun = await executeWorkBuddyAccount({
    account, stateStore: dryStore, log: silent, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai', dryRun: true,
    fetchImpl: makeFetch({
      '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [] } }),
      '/v2/billing/meter/checkin-activity-status': () => jsonResponse({ code: 0, data: { active: true, today_checked_in: false, daily_credit: 10 } }),
    }),
  });
  assert.equal(dryRun.status, WORKBUDDY_STATUS.DRY_RUN);
  assert.equal(dryStore.get('主号'), null);
});

test('WorkBuddy 服务：账号管理、手动/调度执行聚合结果、登录会话与日志', async () => {
  const dir = tempDir();
  let mode = 'claimed';
  let slowGate = null;
  let claimed = false;
  const fetchImpl = makeFetch({
    '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [{ CycleCapacityRemain: 88 }] } }),
    '/v2/billing/meter/checkin-activity-status': () => {
      if (slowGate) {
        return slowGate.then(() => jsonResponse({ code: 0, data: { active: true, today_checked_in: false, daily_credit: 10 } }));
      }
      if (mode === 'needs_login') return jsonResponse('expired', { status: 401 });
      if (mode === 'failed') return jsonResponse({ code: 9999, msg: '服务异常' });
      if (mode === 'inactive') return jsonResponse({ code: 0, data: { active: false } });
      if (mode === 'already') return jsonResponse({ code: 0, data: { active: true, today_checked_in: true, streak_days: 2, today_credit: 8 } });
      return jsonResponse({ code: 0, data: { active: true, today_checked_in: claimed, streak_days: 2, daily_credit: 10 } });
    },
    '/v2/billing/meter/daily-checkin': () => {
      claimed = true;
      return jsonResponse({ code: 0, data: { credit: 10, streak_days: 2 } });
    },
    '/v2/plugin/auth/state': () => jsonResponse({ code: 0, data: { state: 'svc-up-1', authUrl: 'https://auth.example/login?x=1' } }),
    '/v2/plugin/auth/token': () => jsonResponse({ code: 0, data: { accessToken: 'at-service-login', refreshToken: 'rt-service-login', domain: 'copilot.tencent.com' } }),
    '/v2/plugin/login/account': () => jsonResponse({ code: 0, data: { userId: 'uid-svc', enterpriseId: 'ent-svc', nickname: '服务号' } }),
  });
  const service = createWorkBuddyService({
    configDir: dir, fetchImpl, logger: silent, now: () => FIXED_NOW, pollIntervalMs: 5, sleepImpl: async () => {},
  });
  try {
    const empty = service.statusView();
    assert.equal(empty.provider, 'workbuddy');
    assert.equal(empty.schedule.reset_at, '00:00');
    assert.equal(empty.schedule.run_at, '00:05');
    assert.equal(empty.schedule.driver, 'hub');
    assert.deepEqual(empty.accounts, []);
    assert.equal(empty.stats.total, 0);
    assert.throws(() => service.addAccount({ name: '', access_token: 'x' }), /请填写账号名称/);
    assert.throws(() => service.addAccount({ name: 'n', access_token: '' }), /访问令牌/);

    const added = service.addAccount({ name: '主号', region: 'cn', access_token: 'tok-main-1234567890' });
    assert.equal(added.name, '主号');
    service.addAccount({ name: '国际号', region: 'intl', access_token: 'tok-intl-1234567890' });
    service.toggleAccount('国际号', true);
    let view = service.statusView();
    assert.equal(view.accounts.length, 2);
    assert.equal(view.stats.enabled, 1);
    assert.equal(view.stats.total, 2);
    assert.equal(view.accounts.find((a) => a.name === '主号').credential, 'tok-ma***7890');

    const run = await service.runNow({ wait: true });
    assert.equal(run.ok, true);
    assert.equal(run.results.length, 1);
    assert.equal(run.results[0].account, '主号');
    assert.equal(run.results[0].status, WORKBUDDY_STATUS.CLAIMED);
    assert.equal(run.results[0].credit, 10);
    view = service.statusView();
    assert.equal(view.stats.today_done, 1);
    assert.equal(view.running, false);
    assert.equal(view.last_manual.trigger, 'manual');
    assert.equal(view.results.length, 1);
    assert.equal(view.accounts.find((a) => a.name === '主号').today_done, true);
    assert.ok(service.logs().length > 0);
    await assert.rejects(() => service.runNow({ account: '不存在', wait: true }), /不存在/);

    claimed = false;
    const dry = await service.runNow({ account: '主号', dryRun: true, wait: true });
    assert.equal(dry.results[0].status, WORKBUDDY_STATUS.DRY_RUN);

    // 并发保护：执行中再次触发返回 running 提示，状态视图 running=true
    let resolveGate;
    slowGate = new Promise((resolve) => { resolveGate = resolve; });
    const first = await service.runNow({ account: '主号', wait: false });
    assert.equal(first.running, true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(service.statusView().running, true);
    const second = await service.runNow({ account: '主号', wait: true });
    assert.equal(second.running, true);
    assert.match(second.message, /已有签到任务/);
    const scheduledBusy = await service.runScheduled({ nowMs: FIXED_NOW });
    assert.equal(scheduledBusy.outcome, 'busy');
    resolveGate();
    slowGate = null;
    await waitFor(() => service.statusView().running === false, 2000, 'manual task finished');

    // runScheduled 聚合：claimed / already_claimed / no_activity / needs_login / failed
    service.toggleAccount('主号', false);
    service.toggleAccount('国际号', true); // 只启用主号
    mode = 'claimed';
    claimed = false;
    const s1 = await service.runScheduled({ dayKey: '2027-01-01', nowMs: FIXED_NOW });
    assert.equal(s1.outcome, 'claimed');
    assert.equal(service.statusView().last_scheduled.trigger, 'scheduled');
    mode = 'already';
    const s2 = await service.runScheduled({ dayKey: '2027-01-01', nowMs: FIXED_NOW });
    assert.equal(s2.outcome, 'already_claimed');
    mode = 'inactive';
    const s3 = await service.runScheduled({ dayKey: '2027-01-01', nowMs: FIXED_NOW });
    assert.equal(s3.outcome, 'no_activity');
    mode = 'needs_login';
    const s4 = await service.runScheduled({ dayKey: '2027-01-01', nowMs: FIXED_NOW });
    assert.equal(s4.outcome, 'needs_login');
    mode = 'failed';
    const s5 = await service.runScheduled({ dayKey: '2027-01-01', nowMs: FIXED_NOW });
    assert.equal(s5.outcome, 'failed');
    // 混合结果：一个失败 + 一个成功 → failed
    mode = 'claimed';
    let mixedCall = 0;
    const mixedService = createWorkBuddyService({
      configDir: tempDir(), logger: silent, now: () => FIXED_NOW, sleepImpl: async () => {},
      fetchImpl: makeFetch({
        '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [] } }),
        '/v2/billing/meter/checkin-activity-status': () => {
          mixedCall += 1;
          if (mixedCall === 1) return jsonResponse('auth', { status: 401 });
          return jsonResponse({ code: 0, data: { active: true, today_checked_in: false, daily_credit: 10 } });
        },
        '/v2/billing/meter/daily-checkin': () => jsonResponse({ code: 0, data: { credit: 10 } }),
      }),
    });
    mixedService.addAccount({ name: 'bad', region: 'cn', access_token: 'tok-bad-1234567890' });
    mixedService.addAccount({ name: 'good', region: 'cn', access_token: 'tok-good-1234567890' });
    const mixed = await mixedService.runScheduled({ nowMs: FIXED_NOW });
    assert.equal(mixed.outcome, 'failed');
    mixedService.close();
    const emptySched = createWorkBuddyService({ configDir: tempDir(), logger: silent, now: () => FIXED_NOW, sleepImpl: async () => {} });
    assert.equal((await emptySched.runScheduled({ nowMs: FIXED_NOW })).outcome, 'needs_login');
    emptySched.close();

    // 登录会话：开始 → 轮询成功 → 入库；取消；站点列表；日志
    assert.equal(service.loginSites().length, 2);
    const started = await service.loginStart({ region: 'intl', name: '网页号' });
    assert.equal(started.state.startsWith('wb-'), true);
    assert.equal(started.region, 'intl');
    await waitFor(() => service.loginStatus(started.state).status === 'ok', 2000, 'service login ok');
    assert.ok(service.statusView().accounts.some((a) => a.name === '网页号' && a.source === 'oauth'));
    const st = service.loginStatus(started.state);
    assert.equal(st.account_name, '网页号');
    assert.equal(st.nickname, '服务号');
    assert.ok(!JSON.stringify(st).includes('at-service-login'));
    const s2start = await service.loginStart({ region: 'cn', name: '' });
    assert.equal(service.loginCancel(s2start.state).ok, true);
    assert.equal(service.loginStatus(s2start.state).status, 'unknown');
    const qrStarted = await service.loginStart({ region: 'cn', name: 'QR号' });
    const png = await service.loginQr(qrStarted.state);
    assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
    service.loginCancel(qrStarted.state);

    // 改名/删除同步状态与结果
    service.renameAccount('主号', '主号改名');
    assert.ok(service.statusView().accounts.some((a) => a.name === '主号改名'));
    service.deleteAccount('主号改名');
    assert.ok(!service.statusView().accounts.some((a) => a.name === '主号改名'));
  } finally {
    service.close();
  }
});

test('WorkBuddy 管理接口与通用 hub 路由：鉴权后全路由可用，令牌只写不读', async () => {
  const dir = tempDir();
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir } });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const fetchImpl = makeFetch({
    '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { packages: [] } }),
    '/v2/billing/meter/checkin-activity-status': () => jsonResponse({ code: 0, data: { active: true, today_checked_in: true, streak_days: 1, today_credit: 5 } }),
    '/v2/plugin/auth/state': () => jsonResponse({ code: 0, data: { state: 'http-up-1', authUrl: 'https://auth.example/login?x=1' } }),
    '/v2/plugin/auth/token': () => jsonResponse({ code: 11217 }),
  });
  const hub = createCheckinHub({ configDir: dir, logger: silent, fetchImpl, pollIntervalMs: 5 });
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' },
    logger: silent, adminStore: store, chat: async () => ({ text: 'ok', meta: {} }), checkinHub: hub,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const loginRes = await fetch(`${base}/api/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = String(loginRes.headers.get('set-cookie') || '').split(';')[0];
  const getJson = async (pathname, init = {}) => {
    const res = await fetch(base + pathname, {
      ...init,
      headers: { ...(init.headers || {}), cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    const providers = await getJson('/api/admin/checkin');
    assert.equal(providers.status, 200);
    assert.deepEqual(providers.body.providers.map((p) => p.id), ['qoder', 'doubao', 'workbuddy']);
    const wbMeta = providers.body.providers.find((p) => p.id === 'workbuddy');
    assert.equal(wbMeta.schedule.reset_at, '00:00');
    assert.equal(wbMeta.schedule.run_at, '00:05');
    assert.equal(wbMeta.schedule.driver, 'hub');

    const status = await getJson('/api/admin/checkin/workbuddy/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.provider, 'workbuddy');
    assert.equal(status.body.schedule.run_at, '00:05');
    assert.deepEqual(status.body.accounts, []);

    const added = await getJson('/api/admin/checkin/workbuddy/accounts', {
      method: 'POST', body: JSON.stringify({ name: '主号', region: 'cn', access_token: 'tok-http-1234567890' }),
    });
    assert.equal(added.status, 200);
    assert.equal(added.body.name, '主号');
    const accounts = await getJson('/api/admin/checkin/workbuddy/accounts');
    assert.equal(accounts.status, 200);
    assert.equal(accounts.body.length, 1);
    assert.equal(accounts.body[0].credential, 'tok-ht***7890');
    assert.ok(!JSON.stringify(accounts.body).includes('tok-http-1234567890'));

    const renamed = await getJson('/api/admin/checkin/workbuddy/accounts/rename', {
      method: 'POST', body: JSON.stringify({ name: '主号', new_name: '主号2' }),
    });
    assert.equal(renamed.status, 200);
    const toggled = await getJson('/api/admin/checkin/workbuddy/accounts/toggle', {
      method: 'POST', body: JSON.stringify({ name: '主号2', disabled: true }),
    });
    assert.equal(toggled.status, 200);
    const runDisabled = await getJson('/api/admin/checkin/workbuddy/run', {
      method: 'POST', body: JSON.stringify({ account: '主号2', wait: true }),
    });
    assert.equal(runDisabled.status, 200);
    assert.equal(runDisabled.body.results[0].status, 'ALREADY_CLAIMED');
    const results = await getJson('/api/admin/checkin/workbuddy/results');
    assert.equal(results.status, 200);
    assert.equal(results.body.results.length, 1);
    const logs = await getJson('/api/admin/checkin/workbuddy/logs');
    assert.equal(logs.status, 200);
    assert.equal(typeof logs.body.logs, 'string');

    const sites = await getJson('/api/admin/checkin/workbuddy/login/sites');
    assert.equal(sites.status, 200);
    assert.deepEqual(sites.body.map((s) => s.id), ['cn', 'intl']);
    const started = await getJson('/api/admin/checkin/workbuddy/login/start', {
      method: 'POST', body: JSON.stringify({ region: 'cn', name: '登录号' }),
    });
    assert.equal(started.status, 200);
    assert.match(started.body.qrcode, /^data:image\/png;base64,/);
    const loginStatus = await getJson(`/api/admin/checkin/workbuddy/login/status?state=${encodeURIComponent(started.body.state)}`);
    assert.equal(loginStatus.status, 200);
    assert.equal(loginStatus.body.status, 'pending');
    const qrRes = await fetch(`${base}/api/admin/checkin/workbuddy/login/qr?state=${encodeURIComponent(started.body.state)}`, { headers: { cookie } });
    assert.equal(qrRes.status, 200);
    assert.equal(qrRes.headers.get('content-type'), 'image/png');
    const qrBytes = Buffer.from(await qrRes.arrayBuffer());
    assert.equal(qrBytes.subarray(1, 4).toString('ascii'), 'PNG');
    const cancel = await getJson('/api/admin/checkin/workbuddy/login/cancel', {
      method: 'POST', body: JSON.stringify({ state: started.body.state }),
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.ok, true);

    const deleted = await getJson('/api/admin/checkin/workbuddy/accounts/delete', {
      method: 'POST', body: JSON.stringify({ name: '主号2' }),
    });
    assert.equal(deleted.status, 200);
    const afterDelete = await getJson('/api/admin/checkin/workbuddy/status');
    assert.equal(afterDelete.body.accounts.length, 0);

    const unauth = await fetch(`${base}/api/admin/checkin/workbuddy/status`);
    assert.equal(unauth.status, 401);
    const missing = await getJson('/api/admin/checkin/workbuddy/nope');
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    hub.close();
  }
});

test('WorkBuddy 管理路由直连与 CLI：未知路由/错误方法/参数校验与命令映射', async () => {
  const service = {
    statusView: () => ({ provider: 'workbuddy', today: '2027-01-01', timezone: 'Asia/Shanghai', schedule: { reset_at: '00:00', run_at: '00:05', driver: 'hub' }, running: false, now: '2027-01-01 12:00:00', accounts: [] }),
    results: () => [{ account: 'a' }],
    logs: () => 'log-line',
    runNow: async (args) => ({ ok: true, args }),
    addAccount: (args) => ({ ok: true, name: args.name, args }),
    deleteAccount: () => ({ ok: true }),
    toggleAccount: () => ({ ok: true }),
    renameAccount: () => ({ ok: true }),
    loginSites: () => [],
    loginStart: async () => ({ state: 's1' }),
    loginStatus: () => ({ status: 'pending' }),
    loginCancel: () => ({ ok: true }),
    loginQr: async () => Buffer.from('png'),
  };
  const calls = [];
  const sendJson = (res, status, body) => { calls.push({ status, body }); return body; };
  const res = { writeHead() {}, end() {} };
  const req = (method) => ({ method });
  const readBody = async () => ({ account: 'a', wait: true, name: 'n', region: 'intl' });
  await handleWorkBuddyAdmin({ workbuddy: service, req: req('GET'), res, sub: '/status', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().body.provider, 'workbuddy');
  await handleWorkBuddyAdmin({ workbuddy: service, req: req('GET'), res, sub: '/results', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().body.results.length, 1);
  await handleWorkBuddyAdmin({ workbuddy: service, req: req('POST'), res, sub: '/run', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().body.args.account, 'a');
  await handleWorkBuddyAdmin({ workbuddy: service, req: req('POST'), res, sub: '/accounts', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().body.args.region, 'intl');
  await handleWorkBuddyAdmin({ workbuddy: service, req: req('GET'), res, sub: '/run', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().status, 405);
  await handleWorkBuddyAdmin({ workbuddy: null, req: req('GET'), res, sub: '/status', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().status, 503);
  await handleWorkBuddyAdmin({ workbuddy: service, req: req('GET'), res, sub: '/missing', url: new URL('http://x/'), readBody, sendJson });
  assert.equal(calls.pop().status, 404);
  const throwingService = { ...service, statusView: () => { const e = new Error('boom'); e.statusCode = 418; throw e; } };
  await handleWorkBuddyAdmin({ workbuddy: throwingService, req: req('GET'), res, sub: '/status', url: new URL('http://x/'), readBody, sendJson });
  const errCall = calls.pop();
  assert.equal(errCall.status, 418);
  assert.equal(errCall.body.message, 'boom');

  const captured = [];
  const stub = {
    ...service,
    addAccount: (args) => { captured.push(['add', args]); return { ok: true, name: args.name, message: 'saved' }; },
    deleteAccount: (name) => captured.push(['delete', name]),
    toggleAccount: (name, disabled) => captured.push(['toggle', name, disabled]),
    renameAccount: (name, newName) => captured.push(['rename', name, newName]),
    runNow: async (args) => { captured.push(['run', args]); return { ok: true, results: [{ account: 'a', region: 'cn', status: 'CLAIMED', credit: 10, message: 'ok', balance: 5 }] }; },
    loginStart: async (args) => { captured.push(['login', args]); return { state: 's', auth_url: 'https://auth.example' }; },
    close() {},
  };
  const out = [];
  const stdout = (line) => out.push(line);
  const ArgError = class extends Error {};
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'status', flags: {}, positional: [], stdout, ArgError }), 0);
  assert.match(out.join('\n'), /WorkBuddy 签到/);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'add', flags: { name: 'a', token: 'tok-1234567890', region: 'intl' }, positional: [], stdout, ArgError }), 0);
  assert.equal(captured.pop()[1].access_token, 'tok-1234567890');
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'disable', flags: {}, positional: ['workbuddy', 'disable', 'a'], stdout, ArgError }), 0);
  assert.deepEqual(captured.pop(), ['toggle', 'a', true]);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'enable', flags: {}, positional: ['workbuddy', 'enable', 'a'], stdout, ArgError }), 0);
  assert.deepEqual(captured.pop(), ['toggle', 'a', false]);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'rename', flags: {}, positional: ['workbuddy', 'rename', 'a', 'b'], stdout, ArgError }), 0);
  assert.deepEqual(captured.pop(), ['rename', 'a', 'b']);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'delete', flags: {}, positional: ['workbuddy', 'delete', 'a'], stdout, ArgError }), 0);
  assert.deepEqual(captured.pop(), ['delete', 'a']);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'run', flags: { account: 'a', 'dry-run': true }, positional: [], stdout, ArgError }), 0);
  const runArgs = captured.pop()[1];
  assert.equal(runArgs.account, 'a');
  assert.equal(runArgs.dryRun, true);
  assert.equal(runArgs.wait, true);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'logs', flags: {}, positional: [], stdout, ArgError }), 0);
  assert.equal(await runWorkBuddyCli({ service: stub, action: 'login', flags: { region: 'intl', 'no-wait': true }, positional: [], stdout, ArgError }), 0);
  assert.match(out.join('\n'), /授权链接/);
  await assert.rejects(() => runWorkBuddyCli({ service: stub, action: 'bogus', flags: {}, positional: [], stdout, ArgError }), /unknown workbuddy action/);
  await assert.rejects(() => runWorkBuddyCli({ service: stub, action: 'remove', flags: {}, positional: [], stdout, ArgError }), /requires <name>/);
});

test('WorkBuddy 令牌自动续期：临期主动续期、401 单次重试、续期回写账号池与执行结果标记', async () => {
  const dir = tempDir();
  const stateStore = new WorkBuddyStateStore(workbuddyPaths(dir).state, silent);
  const account = {
    name: '续期号', region: 'cn', access_token: 'at-old', refresh_token: 'rt-old',
    access_expires_at: new Date(FIXED_NOW + 60 * 1000).toISOString(),
    refresh_expires_at: new Date(FIXED_NOW + 86400 * 1000).toISOString(),
    domain: 'www.workbuddy.cn', user_id: 'u-1',
  };
  const order = [];
  const updated = [];
  const fetchImpl = makeFetch({
    '/v2/plugin/auth/token/refresh': () => {
      order.push('refresh');
      return jsonResponse({
        code: 0,
        data: { accessToken: 'at-new', refreshToken: 'rt-new', expiresIn: 3600, domain: 'www.workbuddy.cn' },
      });
    },
    '/v2/billing/meter/get-user-resource': () => {
      order.push('balance');
      return jsonResponse({ code: 0, data: { Response: { Data: { Accounts: [{ PackageName: '体验包', CycleCapacityRemain: 500, CycleCapacitySize: 500 }] } } } });
    },
    '/v2/billing/meter/checkin-activity-status': () => {
      order.push('status');
      return jsonResponse({
        code: 0,
        data: {
          active: true, today_checked_in: true, streak_days: 2, cumulative_days: 9,
          daily_credit: 100, today_credit: 100, total_credits: 300, activity_name: 'Buddy应用',
          theme_name: 'Buddy加油站', season: 10, tomorrow_credit: 100, week_checkin_days: 2,
          week_progress: [true, true, false, false, false, false, false],
        },
      });
    },
  });
  const res = await executeWorkBuddyAccount({
    account, stateStore, log: silent, fetchImpl, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai', timeoutMs: 1000,
    onCredentialUpdated: (acc) => updated.push({ ...acc }),
  });
  assert.equal(res.status, WORKBUDDY_STATUS.ALREADY_CLAIMED);
  assert.equal(res.refreshed, true);
  assert.equal(res.balance, 500);
  assert.equal(res.balance_detail.total, 500);
  assert.equal(res.activity.activity_name, 'Buddy应用');
  assert.equal(res.activity.week_progress.length, 7);
  assert.deepEqual(order.slice(0, 3), ['refresh', 'balance', 'status']);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].access_token, 'at-new');
  assert.equal(updated[0].refresh_token, 'rt-new');
  const st = stateStore.get('续期号');
  assert.equal(st.last_activity.theme_name, 'Buddy加油站');
  assert.equal(st.last_balance_detail.remaining, 500);
  assert.equal(st.last_balance_detail.packages[0].name, '体验包');

  // 无过期时间但返回 401：执行查询触发一次续期并重试成功
  let authCalls = 0;
  const retryOrder = [];
  const retryUpdated = [];
  const retryFetch = makeFetch({
    '/v2/plugin/auth/token/refresh': () => {
      retryOrder.push('refresh');
      return jsonResponse({ code: 0, data: { accessToken: 'at-retry', refreshToken: 'rt-retry', expiresIn: 3600 } });
    },
    '/v2/billing/meter/get-user-resource': () => jsonResponse({ code: 0, data: { Accounts: [] } }),
    '/v2/billing/meter/checkin-activity-status': () => {
      authCalls += 1;
      retryOrder.push(`status${authCalls}`);
      if (authCalls === 1) return jsonResponse('unauthorized', { status: 401 });
      return jsonResponse({ code: 0, data: { active: true, today_checked_in: true, today_credit: 100 } });
    },
  });
  const retryRes = await executeWorkBuddyAccount({
    account: { ...account, access_expires_at: '' },
    stateStore: new WorkBuddyStateStore(workbuddyPaths(tempDir()).state, silent),
    log: silent, fetchImpl: retryFetch, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai', timeoutMs: 1000,
    onCredentialUpdated: (acc) => retryUpdated.push({ ...acc }),
  });
  assert.equal(retryRes.status, WORKBUDDY_STATUS.ALREADY_CLAIMED);
  assert.equal(retryRes.refreshed, true);
  assert.deepEqual(retryOrder.slice(0, 3), ['status1', 'refresh', 'status2']);
  assert.equal(retryUpdated[0].access_token, 'at-retry');

  // 刷新令牌已过期：不调用接口，直接要求重新登录
  let called = false;
  const expiredRes = await executeWorkBuddyAccount({
    account: {
      ...account,
      access_expires_at: new Date(FIXED_NOW + 30 * 1000).toISOString(),
      refresh_expires_at: new Date(FIXED_NOW - 1000).toISOString(),
    },
    stateStore: new WorkBuddyStateStore(workbuddyPaths(tempDir()).state, silent),
    log: silent, nowMs: FIXED_NOW, timezone: 'Asia/Shanghai',
    fetchImpl: async () => { called = true; return jsonResponse({ code: 0, data: {} }); },
  });
  assert.equal(called, false);
  assert.equal(expiredRes.status, WORKBUDDY_STATUS.NEEDS_LOGIN);
});

test('WorkBuddy 登录账号补全：/v2/plugin/accounts 回填企业、账号类型、手机号、头像与最后登录', async () => {
  const product = productForRegion('cn');
  const fetchImpl = makeFetch({
    '/v2/plugin/login/account': () => jsonResponse({ code: 0, data: { userId: 'u-9', nickname: '猫屋' } }),
    '/v2/plugin/accounts': () => jsonResponse({
      code: 0,
      data: {
        accounts: [{
          userId: 'u-9', nickname: '猫屋', avatarUrl: 'https://img.example/a.png', uin: '10001',
          type: 'personal', lastLogin: true, phoneNumber: '186****1989', enterpriseName: '个人工作区',
        }],
      },
    }),
  });
  const res = await fetchWorkBuddyLoginAccount(product, 'state-1', { accessToken: 'at-1', domain: '' }, { fetchImpl });
  assert.equal(res.status, 'ready');
  assert.equal(res.account.userId, 'u-9');
  assert.equal(res.account.accountType, 'personal');
  assert.equal(res.account.phoneNumber, '186****1989');
  assert.equal(res.account.avatarUrl, 'https://img.example/a.png');
  assert.equal(res.account.enterpriseName, '个人工作区');
  assert.equal(res.account.uin, '10001');
  assert.equal(res.account.lastLogin, true);
  const accountsCall = fetchImpl.calls.find((c) => c.url.endsWith('/v2/plugin/accounts'));
  assert.equal(accountsCall.headers['X-IDE-Type'], 'WorkBuddy');
  assert.equal(accountsCall.headers['X-Domain'], 'www.workbuddy.cn');
  assert.equal(accountsCall.headers.Authorization, 'Bearer at-1');
});

test('WorkBuddy 标准状态视图：完整活动/余额/令牌/账号事实字段、ui 能力描述与登录站点品牌', async () => {
  const dir = tempDir();
  const service = createWorkBuddyService({ configDir: dir, logger: silent, now: () => FIXED_NOW, sleepImpl: async () => {} });
  try {
    service.addAccount({
      name: 'ms猫屋', region: 'cn', access_token: 'tok-abcdef1234567890', refresh_token: 'rt-abcdef1234567890',
      access_expires_at: new Date(FIXED_NOW + 3600 * 1000).toISOString(),
      refresh_expires_at: new Date(FIXED_NOW + 86400 * 1000).toISOString(),
      domain: 'www.workbuddy.cn', token_type: 'Bearer', user_id: 'u-real', enterprise_name: '个人工作区',
      account_type: 'personal', phone_masked: '186****1989', avatar_url: 'https://img.example/a.png',
    });
    const view = service.statusView();
    assert.equal(view.provider, 'workbuddy');
    assert.equal(view.brand, 'WorkBuddy');
    assert.equal(view.client.app_version, '5.14.2');
    assert.equal(view.client.cli_version, '2.191.1');
    assert.equal(view.ui.brand, 'WorkBuddy');
    assert.equal(view.ui.account_label, 'WorkBuddy 账号');
    assert.equal(view.ui.capabilities.oauth_login, true);
    assert.equal(view.capabilities.manual_token, true);
    assert.equal(view.capabilities.oauth_login, true);
    assert.deepEqual(view.ui.regions.map((r) => r.name), [
      'WorkBuddy 国内版（www.workbuddy.cn）', 'WorkBuddy 国际版（www.workbuddy.ai）',
    ]);
    assert.deepEqual(view.ui.regions.map((r) => r.platform), ['workbuddy', 'workbuddy-ai']);
    const acc = view.accounts[0];
    assert.equal(acc.id, 'ms猫屋');
    assert.equal(acc.status_label, '待签到');
    assert.equal(acc.disabled, false);
    assert.equal(acc.today_done, false);
    assert.equal(acc.account_type_name, '个人版');
    assert.equal(acc.enterprise_name, '个人工作区');
    assert.equal(acc.phone_masked, '186****1989');
    assert.equal(acc.token.domain, 'www.workbuddy.cn');
    assert.equal(acc.token.refreshable, true);
    assert.equal(acc.token.token_expired, false);
    assert.ok(Array.isArray(acc.facts));
    const factLabels = acc.facts.map((f) => f.label);
    for (const label of ['账号类型', 'UID', '企业', '手机号', '域名', '令牌', '刷新令牌']) {
      assert.ok(factLabels.includes(label), `应包含账号事实：${label}`);
    }
    assert.equal(acc.actions.includes('run'), true);
  } finally {
    service.close();
  }
});
