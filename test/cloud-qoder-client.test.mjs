import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QODER_SITES, QODER_STATUS, defaultQoderConfig } from '../src/qoder/constants.mjs';
import { normalizeRealm } from '../src/qoder/store.mjs';
import {
  parseTokenResponseNow, tokenValid, isRewardCampaign, classifyClaim, formatQuota, findCampaigns,
  buildAuthComponents, QoderChecker,
} from '../src/qoder/client.mjs';
import { safeSnippet, maskCredential } from '../src/qoder/redact.mjs';
import { validateCron, cronMatches, zonedParts, pendingNamesAt, formatSummary } from '../src/qoder/schedule.mjs';
import { buildNotifyPayload } from '../src/qoder/notify.mjs';
import { QoderLoginManager } from '../src/qoder/device-login.mjs';
import { QoderScheduler } from '../src/qoder/scheduler.mjs';

function reply(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const buf = Buffer.from(text);
  return {
    status,
    headers: new Headers(headers),
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
  };
}

function tempDir(prefix = 'dcd-qoder-client-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Qoder 契约常量：站点、区域归一化、默认配置与 qoder-checkin 对齐', () => {
  assert.equal(QODER_SITES.cn.website, 'https://qoder.com.cn');
  assert.equal(QODER_SITES.cn.openapi, 'https://openapi.qoder.com.cn');
  assert.equal(QODER_SITES.cn.clientId, '1c5e33e1-364d-4ce6-b02c-acaa81274a5c');
  assert.equal(QODER_SITES.cn.redirectUri, 'qoder-work-cn://');
  assert.equal(QODER_SITES.cn.userAgent, 'QoderWork/1.1.75');
  assert.equal(QODER_SITES.intl.website, 'https://qoder.com');
  assert.equal(QODER_SITES.intl.openapi, 'https://openapi.qoder.sh');
  assert.equal(QODER_SITES.intl.clientId, 'e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb');
  assert.equal(QODER_SITES.intl.sendRedirectUri, false);
  assert.equal(QODER_SITES.intl.nonceDashed, false);
  assert.equal(normalizeRealm('GLOBAL'), 'intl');
  assert.equal(normalizeRealm(''), 'cn');
  const cfg = defaultQoderConfig();
  assert.equal(cfg.timezone, 'Asia/Shanghai');
  assert.equal(cfg.api_base, 'https://openapi.qoder.com.cn');
  assert.equal(cfg.client_type, '10');
  assert.equal(cfg.cosy_version, '0.6.1');
  assert.deepEqual(cfg.schedule, {
    cron: '0 10 * * *', jitter_seconds: 45, account_gap_seconds: 6, run_on_start: true, catch_up: true,
    retry_intervals: ['2m', '5m', '10m', '20m', '30m'], campaign_window_minutes: 60,
  });
  assert.equal(cfg.http.timeout_seconds, 20);
  assert.equal(cfg.http.user_agent, 'Qoder');
  assert.equal(cfg.notify.enabled, false);
  assert.equal(cfg.notify.kind, 'generic');
});

test('Qoder token 解析：嵌套 jt-/jrt-、过期时间与脱敏错误', () => {
  const now = 1_800_000_000_000;
  const tok = parseTokenResponseNow({ data: { accessToken: 'jt-abcdefghijklmnop', refreshToken: 'jrt-refresh-token-123', expiresIn: 3600 } }, now);
  assert.equal(tok.access, 'jt-abcdefghijklmnop');
  assert.equal(tok.refresh, 'jrt-refresh-token-123');
  assert.equal(tok.expiresAt, now + 3600 * 1000);
  const nested = parseTokenResponseNow({ result: { token: 'jt-zzzzzzzzzzzz', securityOAuthRefreshToken: 'jrt-yyyyyyyyyyyy', expiresAt: '2027-01-02T00:00:00Z' } }, now);
  assert.equal(nested.access, 'jt-zzzzzzzzzzzz');
  assert.equal(nested.refresh, 'jrt-yyyyyyyyyyyy');
  assert.ok(nested.expiresAt > now);
  const dev = parseTokenResponseNow({ device_token: 'dt-devicetoken123456', refresh_token: 'drt-devicerefresh1234', expires_in: 7200 }, now);
  assert.equal(dev.access, 'dt-devicetoken123456');
  assert.equal(dev.refresh, 'drt-devicerefresh1234');
  assert.equal(tokenValid(dev, now), true);
  assert.equal(tokenValid({ access: 'jt-x', expiresAt: now + 1000 }, now), false);
  assert.throws(() => parseTokenResponseNow({ message: 'bad token pt-verysecret12345' }, now), (err) => {
    assert.ok(!err.message.includes('verysecret12345'));
    assert.ok(err.message.includes('pt-***'));
    return true;
  });
  assert.ok(!safeSnippet('Authorization: Bearer jt-secret-token-12345 and pt-anothersecret').includes('secret-token'));
  assert.ok(!safeSnippet('{"refresh":"drt-secretrefresh99999"}').includes('secretrefresh99999'));
  assert.equal(maskCredential('pt-short'), 'pt***');
  assert.equal(maskCredential('pt-1234567890abcdef'), 'pt-123***cdef');
  assert.equal(maskCredential(''), '-');
});

test('Qoder 活动识别与领取分类：只领每日 Credits/QBot，排除误领活动', () => {
  const base = { campaignId: 'c1', actionType: 'CLAIM_BENEFIT', claimStatus: 'CLAIMABLE', benefit: { kind: 'CREDITS', amount: 100 }, startAt: 1_800_000_000_000, title: '每日领取 100 Credits' };
  assert.equal(isRewardCampaign(base), true);
  assert.equal(isRewardCampaign({ ...base, campaignKey: 'qbot-daily', title: 'QBot 专属每日奖励' }), true);
  assert.equal(isRewardCampaign({ ...base, title: 'Flova 每日创作奖励' }), false);
  assert.equal(isRewardCampaign({ ...base, title: '首购 100 Credits 礼包' }), false);
  assert.equal(isRewardCampaign({ ...base, title: '订阅翻倍活动' }), false);
  assert.equal(isRewardCampaign({ ...base, actionType: 'BUY_SUBSCRIPTION' }), false);
  assert.equal(isRewardCampaign({ ...base, benefit: { kind: 'TOKENS', amount: 100 } }), false);
  assert.equal(isRewardCampaign({ ...base, benefit: { kind: 'CREDITS', amount: 0 } }), false);
  const campaigns = findCampaigns({ data: { list: [{ campaigns: [base, { campaignId: 'c2', actionType: 'CLAIM_BENEFIT', claimStatus: 'CLAIMED', benefit: { kind: 'CREDITS', amount: 100 } }] }] } });
  assert.equal(campaigns.length, 2);
  assert.equal(campaigns[0].campaignId, 'c1');

  assert.equal(classifyClaim(409, '{}').status, QODER_STATUS.ALREADY_CLAIMED);
  const blocked = classifyClaim(200, { status: 'BLOCKED', failureCode: 'SAME_PERSON_ALREADY_CLAIMED' });
  assert.equal(blocked.status, QODER_STATUS.BLOCKED);
  assert.equal(blocked.credits, 0);
  const blocked2 = classifyClaim(400, { failureCode: 'SAME_PERSON_ALREADY_CLAIMED' });
  assert.equal(blocked2.status, QODER_STATUS.BLOCKED);
  const claimed = classifyClaim(200, { status: 'CLAIMED', grantId: 'g-1', amount: 100 });
  assert.equal(claimed.status, QODER_STATUS.CLAIMED);
  assert.equal(claimed.credits, 100);
  const already = classifyClaim(200, { replayed: true, status: 'ALREADY_CLAIMED' });
  assert.equal(already.status, QODER_STATUS.ALREADY_CLAIMED);
  assert.equal(classifyClaim(500, 'boom').status, QODER_STATUS.FAILED);
  assert.equal(classifyClaim(200, 'not-json').status, QODER_STATUS.CLAIMED);
  assert.equal(formatQuota({ data: { userQuota: { remaining: 80, total: 100 }, addOnQuota: { remaining: 49.5, total: 60 } } }), '套餐剩余 80/100 / 资源包剩余 49.5/60');
  assert.equal(formatQuota({}), '');
});

test('Qoder 客户端：CN 空 body 无设备头，INTL 带 {} body 与五头 Cosy-Machine*', async () => {
  const calls = [];
  const makeFetch = (isIntl) => async (url, init) => {
    calls.push({ url, method: init.method, headers: new Headers(init.headers), body: init.body === undefined ? undefined : String(init.body) });
    if (url.includes('/sash/api/v1/me/campaigns')) {
      if (init.method === 'GET') return reply(200, { data: { campaigns: [{ campaignId: 'daily', actionType: 'CLAIM_BENEFIT', claimStatus: 'CLAIMABLE', benefit: { kind: 'CREDITS', amount: 100 }, title: '每日领取 100 Credits', startAt: Date.now() }] } });
      return reply(200, { status: 'CLAIMED', grantId: 'grant-1', amount: 100 });
    }
    if (url.includes('/api/v2/quota/usage')) return reply(200, { userQuota: { remaining: 100, total: 200 }, addOnQuota: { remaining: 5, total: 10 } });
    if (url.includes('/api/v1/jobToken/exchange')) return reply(200, { token: 'jt-cnexchangedtoken', refreshToken: 'jrt-cnexchangedrefresh', expiresIn: 3600 });
    throw new Error('unexpected url ' + url);
  };
  const cnCfg = defaultQoderConfig();
  const cn = buildAuthComponents({ cfg: cnCfg, acc: { name: 'cn1', realm: 'cn', pat: 'pt-cnpat123456' }, fetchImpl: makeFetch(false), now: () => 1_800_000_000_000 });
  const exch = await cn.resolver.exchange('pt-cnpat123456');
  const outCn = await cn.checker.run({ headers: cn.resolver.commonHeaders(exch.access) });
  assert.equal(outCn.status, QODER_STATUS.CLAIMED);
  assert.equal(outCn.credits, 100);
  assert.equal(outCn.quota, '套餐剩余 100/200 / 资源包剩余 5/10');
  const listCall = calls.find((c) => c.method === 'GET' && c.url.includes('/campaigns'));
  assert.ok(listCall.url.includes('forceRefresh=true'));
  assert.ok(listCall.url.includes('clientType=10'));
  assert.equal(listCall.headers.get('Cosy-ClientType'), '10');
  assert.equal(listCall.headers.get('Cosy-Version'), '0.6.1');
  assert.equal(listCall.headers.get('Cosy-MachineToken'), null);
  const claimCall = calls.find((c) => c.method === 'POST' && c.url.includes('/claim'));
  assert.equal(claimCall.body, '');
  assert.equal(claimCall.headers.get('Cosy-MachineToken'), null);

  calls.length = 0;
  const intlCfg = defaultQoderConfig();
  intlCfg.intl.machine = { machine_token: 'mt-1', machine_code: 'mc-1', machine_type: 'darwin', machine_id: 'mid-1', machine_os: 'macOS' };
  const intl = buildAuthComponents({ cfg: intlCfg, acc: { name: 'intl1', realm: 'intl', token: 'jt-intltoken123456', api_base: 'https://openapi.qoder.sh' }, fetchImpl: makeFetch(true), now: () => 1_800_000_000_000 });
  const outIntl = await intl.checker.run({ headers: intl.resolver.commonHeaders('jt-intltoken123456') });
  assert.equal(outIntl.status, QODER_STATUS.CLAIMED);
  const listIntl = calls.find((c) => c.method === 'GET' && c.url.includes('/campaigns'));
  assert.ok(listIntl.url.startsWith('https://openapi.qoder.sh/'));
  for (const [k, v] of [['Cosy-MachineToken', 'mt-1'], ['Cosy-MachineCode', 'mc-1'], ['Cosy-MachineType', 'darwin'], ['Cosy-MachineId', 'mid-1'], ['Cosy-MachineOS', 'macOS']]) {
    assert.equal(listIntl.headers.get(k), v);
  }
  assert.equal(listIntl.headers.get('User-Agent'), 'Qoder');
  const claimIntl = calls.find((c) => c.method === 'POST' && c.url.includes('/claim'));
  assert.equal(claimIntl.body, '{}');
  assert.equal(claimIntl.headers.get('Cosy-MachineToken'), 'mt-1');
});

test('Qoder 客户端：401 先 refresh 再重试一次，BLOCKED 活动不触发领取', async () => {
  const calls = [];
  let listCount = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, auth: new Headers(init.headers).get('Authorization') });
    if (url.includes('/campaigns') && init.method === 'GET') {
      listCount += 1;
      if (listCount === 1) return reply(401, { message: 'unauthorized token jt-oldsecret123456' });
      return reply(200, { data: { campaigns: [{ campaignId: 'daily', actionType: 'CLAIM_BENEFIT', claimStatus: 'CLAIMABLE', benefit: { kind: 'CREDITS', amount: 100 }, title: '每日领取 100 Credits', startAt: Date.now() }] } });
    }
    if (url.includes('/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g', amount: 100 });
    if (url.includes('/quota')) return reply(200, {});
    throw new Error('unexpected ' + url);
  };
  const cfg = defaultQoderConfig();
  const { resolver, checker } = buildAuthComponents({ cfg, acc: { name: 'r1', realm: 'cn', token: 'jt-oldsecret123456' }, fetchImpl, now: () => Date.now() });
  let refreshCalled = 0;
  const out = await checker.run({
    headers: resolver.commonHeaders('jt-oldsecret123456'),
    refresh: async () => { refreshCalled += 1; return resolver.commonHeaders('jt-refreshedtoken1234'); },
  });
  assert.equal(refreshCalled, 1);
  assert.equal(out.status, QODER_STATUS.CLAIMED);
  const listCalls = calls.filter((c) => c.url.includes('/campaigns') && c.method === 'GET');
  assert.equal(listCalls.length, 2);
  assert.equal(listCalls[1].auth, 'Bearer jt-refreshedtoken1234');

  // 活动列表里出现 BLOCKED 每日活动：直接 BLOCKED，不调用 claim
  const blockedCalls = [];
  const blockedFetch = async (url, init) => {
    blockedCalls.push(url);
    if (url.includes('/campaigns')) return reply(200, { data: { campaigns: [{ campaignId: 'daily', actionType: 'CLAIM_BENEFIT', claimStatus: 'BLOCKED', benefit: { kind: 'CREDITS', amount: 100 }, title: '每日领取 100 Credits' }] } });
    if (url.includes('/quota')) return reply(200, {});
    throw new Error('unexpected ' + url);
  };
  const c2 = new QoderChecker({ base: 'https://openapi.qoder.com.cn', fetchImpl: blockedFetch });
  const out2 = await c2.run({ headers: new Headers() });
  assert.equal(out2.status, QODER_STATUS.BLOCKED);
  assert.equal(blockedCalls.some((u) => u.includes('/claim')), false);
});

test('Qoder 调度工具：cron、时区、补签重试窗口与摘要', () => {
  assert.equal(validateCron('0 10 * * *').ok, true);
  assert.equal(validateCron('bad cron').ok, false);
  assert.equal(validateCron('*/10 10-23 * * 1-5').ok, true);
  const at1000 = Date.parse('2027-01-02T10:00:00+08:00');
  const p = zonedParts(at1000, 'Asia/Shanghai');
  assert.equal(p.hour, 10);
  assert.equal(p.minute, 0);
  assert.equal(cronMatches('0 10 * * *', p), true);
  assert.equal(cronMatches('0 11 * * *', p), false);
  const at1017 = zonedParts(Date.parse('2027-01-02T10:17:00+08:00'), 'Asia/Shanghai');
  assert.equal(cronMatches('17 10-23 * * *', at1017), true);
  const results = [
    { account: 'a', status: 'FAILED' },
    { account: 'b', status: 'NO_CAMPAIGN' },
    { account: 'c', status: 'BLOCKED' },
    { account: 'd', status: 'ALREADY_CLAIMED' },
  ];
  assert.deepEqual(pendingNamesAt(results, { nowMs: at1000, timezone: 'Asia/Shanghai', campaignWindowMinutes: 60 }), ['a', 'b']);
  assert.deepEqual(pendingNamesAt(results, { nowMs: Date.parse('2027-01-02T10:59:00+08:00'), timezone: 'Asia/Shanghai', campaignWindowMinutes: 60 }), ['a', 'b']);
  assert.deepEqual(pendingNamesAt(results, { nowMs: Date.parse('2027-01-02T11:00:00+08:00'), timezone: 'Asia/Shanghai', campaignWindowMinutes: 60 }), ['a']);
  const summary = formatSummary('每日签到', '2027-01-02', [
    { account: 'a', status: 'CLAIMED', message: '领取成功', credits: 100, quota: '套餐剩余 100/200' },
    { account: 'b', status: 'SKIPPED', message: '跳过' },
    { account: 'c', status: 'NO_CAMPAIGN', message: '待放出' },
  ], false);
  assert.ok(summary.title.includes('每日签到'));
  assert.ok(summary.content.includes('[成功] a'));
  assert.ok(!summary.content.includes('b'));
  assert.equal(buildNotifyPayload('wecom', 't', 'c').msgtype, 'text');
  assert.equal(buildNotifyPayload('feishu', 't', 'c').msg_type, 'text');
  assert.deepEqual(buildNotifyPayload('generic', 't', 'c'), { title: 't', content: 'c', text: 't\nc' });
  assert.deepEqual(buildNotifyPayload('feishu', 't', 'c'), { msg_type: 'text', content: { text: 't\nc' } });
});

test('Qoder 设备登录：PKCE 授权链接、CN/INTL 差异、轮询与成功回调', async () => {
  const dir = tempDir();
  const manager = new QoderLoginManager({ cfg: defaultQoderConfig(), fetchImpl: async () => reply(500, {}), dataDir: dir, logger: null, homeDir: dir, pollIntervalMs: 60_000, now: () => Date.parse('2027-01-02T02:00:00Z') });
  const cn = await manager.startResponse('cn', '测试账号');
  assert.equal(cn.realm, 'cn');
  assert.match(cn.qrcode, /^data:image\/png;base64,/);
  assert.ok(cn.auth_url.startsWith('https://qoder.com.cn/device/selectAccounts?'));
  const cnUrl = new URL(cn.auth_url);
  assert.equal(cnUrl.searchParams.get('client_id'), QODER_SITES.cn.clientId);
  assert.equal(cnUrl.searchParams.get('redirect_uri'), 'qoder-work-cn://');
  assert.equal(cnUrl.searchParams.get('challenge_method'), 'S256');
  assert.equal(cnUrl.searchParams.get('challenge').length, 43);
  assert.match(cnUrl.searchParams.get('nonce'), /-[0-9a-f]{4}-/);
  assert.ok(cnUrl.searchParams.get('machine_id'));
  const machineFile = path.join(dir, 'machine_id_cn');
  assert.equal(fs.existsSync(machineFile), true);
  if (process.platform !== 'win32') assert.equal(fs.statSync(machineFile).mode & 0o777, 0o600);
  assert.match(manager.status(cn.state).status, /^pending$/);
  assert.equal(manager.status('no-such').status, 'unknown');
  manager.cancel(cn.state);

  const intl = await manager.startResponse('intl', '');
  const intlUrl = new URL(intl.auth_url);
  assert.ok(intl.auth_url.startsWith('https://qoder.com/device/selectAccounts?'));
  assert.equal(intlUrl.searchParams.get('redirect_uri'), null);
  assert.equal(intlUrl.searchParams.get('client_id'), QODER_SITES.intl.clientId);
  assert.equal(/[-]/.test(intlUrl.searchParams.get('nonce')), false);
  manager.cancel(intl.state);

  // 手动驱动 pollOnce：404/400 NotFound 视为 pending，nonce 不匹配拒绝，匹配则取 token + userinfo
  const home = tempDir('qoder-home-');
  const sess = await manager.start('cn', '自定义名');
  manager.cancel(sess.id).valueOf(); // 仅清理定时器；下面直接复用已构造的 session 对象
  let replyPlan = [reply(404, {}), reply(400, { errorCode: 'NotFound' }), reply(200, { nonce: 'wrong', token: 'dt-x' }), reply(200, { token: 'dt-devicetoken123456', refresh_token: 'drt-devicerefresh123456', expires_in: 7200, nonce: sess.nonce, code_challenge: sess.challenge }), reply(200, { id: 'uid-1', name: '昵称一号' })];
  const pollFetch = async (url) => {
    if (url.includes('/deviceToken/poll')) return replyPlan.shift() || reply(500, {});
    if (url.includes('/api/v1/userinfo')) return replyPlan.shift() || reply(200, {});
    throw new Error('unexpected ' + url);
  };
  sess.cancelled = false;
  sess.timer = null;
  const m2 = new QoderLoginManager({ cfg: defaultQoderConfig(), fetchImpl: pollFetch, dataDir: home, logger: null, homeDir: home, now: () => 1_800_000_000_000 });
  assert.equal((await m2.pollOnce(sess)).status, 'pending');
  assert.equal((await m2.pollOnce(sess)).status, 'pending');
  assert.equal((await m2.pollOnce(sess)).status, 'error');
  const requestOrder = [];
  const m3 = new QoderLoginManager({
    cfg: defaultQoderConfig(), fetchImpl: async (url, init) => {
      requestOrder.push({ url, ua: new Headers(init.headers).get('User-Agent') });
      return pollFetch(url, init);
    }, dataDir: home, logger: null, homeDir: home, now: () => 1_800_000_000_000,
  });
  const ok = await m3.pollOnce(sess);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.account.name, '自定义名');
  assert.equal(ok.account.uid, 'uid-1');
  assert.equal(ok.account.nickname, '昵称一号');
  assert.equal(ok.account.token, 'dt-devicetoken123456');
  assert.equal(ok.account.refresh_token, 'drt-devicerefresh123456');
  assert.equal(ok.account.realm, 'cn');
  assert.equal(requestOrder[0].ua, 'QoderWork');
  await m2.qrBuffer(sess.id).catch(() => {}); // 已取消会话不可再取二维码
  const live = await m3.start('cn', '');
  assert.ok((await m3.qrBuffer(live.id)).length > 100);
  m3.stopAll();
  manager.stopAll();
});

test('Qoder 调度器：10:00 主任务只触发一次、11:17 兜底 quiet，且防重入', () => {
  const scheduled = [];
  let busy = false;
  const runner = {
    get isRunning() { return busy; },
    scheduledRunning: false,
    isRunning() { return busy; },
    scheduled(reason, quiet) { scheduled.push({ reason, quiet }); return Promise.resolve([]); },
  };
  const cfg = defaultQoderConfig();
  let nowMs = Date.parse('2027-01-02T10:00:05+08:00');
  const timers = { setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout: () => ({ unref() {} }), clearTimeout() {} };
  const sch = new QoderScheduler({ cfg, runner, logger: null, now: () => nowMs, timers });
  sch.tick();
  sch.tick();
  assert.deepEqual(scheduled, [{ reason: '每日签到', quiet: false }]);
  nowMs = Date.parse('2027-01-02T10:17:05+08:00');
  sch.tick();
  assert.equal(scheduled.at(-1).reason, '兜底补签');
  assert.equal(scheduled.at(-1).quiet, true);
  const count = scheduled.length;
  busy = true;
  nowMs = Date.parse('2027-01-02T11:17:05+08:00');
  sch.tick();
  assert.equal(scheduled.length, count, '正在执行时不重复触发');
  sch.stop();
});
