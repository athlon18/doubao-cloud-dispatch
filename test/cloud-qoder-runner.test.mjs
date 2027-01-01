import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QODER_STATUS, defaultQoderConfig } from '../src/qoder/constants.mjs';
import {
  QoderRegistry, QoderStateStore, QoderLogSink, qoderPaths, loadQoderConfig,
  normalizeQoderConfig, accountMode, normalizeAccount, parseDurationSeconds,
} from '../src/qoder/store.mjs';
import { QoderRunner } from '../src/qoder/runner.mjs';
import { createQoderService } from '../src/qoder/index.mjs';
import { maskCredential } from '../src/qoder/redact.mjs';

function tempDir(prefix = 'dcd-qoder-runner-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function reply(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const buf = Buffer.from(text);
  return {
    status,
    headers: new Headers(headers),
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
  };
}

function campaign(overrides = {}) {
  return {
    campaignId: 'daily-1', campaignKey: 'daily-credits', actionType: 'CLAIM_BENEFIT', claimStatus: 'CLAIMABLE',
    benefit: { kind: 'CREDITS', amount: 100 }, title: '每日领取 100 Credits', startAt: Date.now(), ...overrides,
  };
}

function modeOf(file) {
  // Windows 不提供 POSIX mode 位（chmod 仅影响只读位），与仓库其他测试一致跳过数值断言
  if (process.platform === 'win32') return 0o600;
  return fs.statSync(file).mode & 0o777;
}

test('Qoder 配置与存储：默认值对齐、0600 落盘、账号 CRUD/视图脱敏与重命名', () => {
  const dir = tempDir();
  const cfgFile = path.join(dir, 'config.json');
  const cfgDefault = loadQoderConfig(cfgFile);
  assert.equal(cfgDefault.notify.kind, 'generic');
  assert.equal(cfgDefault.notify.enabled, false);
  fs.writeFileSync(cfgFile, JSON.stringify({ timezone: 'UTC', schedule: { cron: '5 9 * * *', retry_intervals: ['1m', '2m'] }, notify: { enabled: true, kind: 'wecom', webhook: 'https://example.invalid/hook' } }));
  const cfg = loadQoderConfig(cfgFile);
  assert.equal(cfg.timezone, 'UTC');
  assert.equal(cfg.schedule.cron, '5 9 * * *');
  assert.deepEqual(cfg.schedule.retry_intervals, ['1m', '2m']);
  assert.equal(cfg.schedule.jitter_seconds, 45, '未覆盖的字段保留默认');
  assert.equal(cfg.notify.enabled, true);
  assert.equal(cfg.notify.kind, 'wecom');
  assert.equal(loadQoderConfig(cfgFile).api_base, 'https://openapi.qoder.com.cn');
  assert.equal(normalizeQoderConfig({ notify: { enabled: true, webhook: '' } }).notify.enabled, false, '无 webhook 时通知自动停用');
  assert.equal(parseDurationSeconds('2m30s'), 150000);
  assert.equal(parseDurationSeconds('1h'), 3600000);
  assert.equal(parseDurationSeconds('bad'), 0);

  const paths = qoderPaths(dir);
  const registry = new QoderRegistry({ file: paths.accounts });
  registry.upsert({ name: 'pat-one', pat: 'pt-1234567890abcdef', realm: 'cn' });
  registry.upsert({ name: 'dev-one', token: 'dt-abcdef1234567890', refresh_token: 'drt-refresh123456', realm: 'global' });
  registry.upsert({ name: 'tok-one', token: 'jt-abcdef1234567890', realm: 'intl' });
  registry.upsert({ name: 'req-one', request: { headers: { Authorization: 'Bearer jt-requesttoken123456' }, base_url: 'https://openapi.qoder.com.cn' }, realm: 'cn' });
  assert.equal(modeOf(paths.accounts), 0o600);
  assert.equal(accountMode(normalizeAccount({ name: 'x', pat: 'pt-1' })), 'pat');
  assert.equal(accountMode(normalizeAccount({ name: 'x', token: 'dt-1' })), 'device');
  assert.equal(accountMode(normalizeAccount({ name: 'x', token: 'jt-1' })), 'token');
  assert.equal(accountMode(normalizeAccount({ name: 'x', request: { headers: {} } })), 'request');
  const views = registry.views();
  const byName = Object.fromEntries(views.map((v) => [v.name, v]));
  assert.equal(byName['pat-one'].mode, 'pat');
  assert.equal(byName['pat-one'].mode_name, 'PAT 令牌');
  assert.equal(byName['pat-one'].credential, 'pt-123***cdef');
  assert.equal(byName['dev-one'].mode, 'device');
  assert.equal(byName['dev-one'].mode_name, '网页登录');
  assert.equal(byName['dev-one'].realm, 'intl');
  assert.equal(byName['dev-one'].realm_name, '国际版');
  assert.equal(byName['tok-one'].mode, 'token');
  assert.equal(byName['req-one'].mode, 'request');
  assert.equal(byName['req-one'].credential, 'Bearer***3456');
  assert.equal(registry.find('PAT-ONE').name, 'pat-one', '账号查找大小写不敏感');
  assert.throws(() => registry.upsert({ name: 'empty' }), /请填写 PAT 或访问令牌/);
  registry.setDisabled('pat-one', true);
  assert.equal(registry.find('pat-one').disabled, true);
  registry.rename('pat-one', 'pat-renamed');
  assert.equal(registry.find('pat-one'), null);
  assert.equal(registry.find('pat-renamed').disabled, true);
  assert.throws(() => registry.rename('pat-renamed', 'dev-one'), /已存在/);
  registry.delete('tok-one');
  assert.deepEqual(registry.list().map((a) => a.name), ['pat-renamed', 'dev-one', 'req-one']);
  const reloaded = new QoderRegistry({ file: paths.accounts });
  assert.equal(reloaded.list().length, 3);
  assert.equal(reloaded.find('dev-one').token_kind, 'device');
});

test('Qoder 状态与日志：JSON 持久化 0600、脱敏截断与尾行', () => {
  const dir = tempDir();
  const stateFile = path.join(dir, 'state.json');
  const store = new QoderStateStore(stateFile);
  store.update('a', (st) => ({ ...st, last_status: QODER_STATUS.CLAIMED, total_success: 1 }));
  assert.equal(modeOf(stateFile), 0o600);
  const reloaded = new QoderStateStore(stateFile);
  assert.equal(reloaded.get('a').total_success, 1);
  reloaded.rename('a', 'b');
  assert.equal(reloaded.get('a'), null);
  assert.equal(reloaded.get('b').last_status, QODER_STATUS.CLAIMED);
  assert.equal(new QoderStateStore(stateFile).get('b').total_success, 1);

  const logFile = path.join(dir, 'checkin.log');
  const sink = new QoderLogSink({ file: logFile, logger: null, maxLines: 3 });
  sink.info('一 pt-secretpat123456');
  sink.warn('二 jt-secretjob123456');
  sink.error('三 Bearer jt-secretbearer123456');
  sink.info('四');
  assert.equal(sink.tail(10).split('\n').length, 3);
  assert.ok(!sink.tail(10).includes('secretpat'));
  assert.ok(!sink.tail(10).includes('secretjob'));
  assert.ok(!sink.tail(10).includes('secretbearer'));
  assert.equal(modeOf(logFile), 0o600);
  const loaded = new QoderLogSink({ file: logFile, logger: null });
  assert.ok(loaded.tail(10).includes('四'));
});

test('Qoder 服务：statusView/addAccount/登录站点/账号管理与凭据脱敏', () => {
  const dir = tempDir();
  const service = createQoderService({ configDir: dir, fetchImpl: async () => reply(500, {}), logger: null, now: () => Date.parse('2027-01-02T02:00:00Z') });
  const st = service.statusView();
  assert.equal(st.today, '2027-01-02');
  assert.equal(st.timezone, 'Asia/Shanghai');
  assert.equal(st.cron, '0 10 * * *');
  assert.equal(st.running, false);
  assert.deepEqual(st.accounts, []);
  assert.deepEqual(service.loginSites().map((x) => x.id), ['cn', 'intl']);
  assert.equal(service.statusView().api_base, 'https://openapi.qoder.com.cn');

  assert.equal(service.addAccount({ name: 'p1', pat: 'pt-1234567890abcdef', realm: 'cn' }).ok, true);
  assert.equal(service.addAccount({ name: 'd1', token: 'dt-abcdef1234567890', refresh_token: 'drt-refresh123456', realm: 'intl' }).ok, true);
  assert.throws(() => service.addAccount({ name: 'bad' }), /请填写 PAT 或访问令牌/);
  assert.equal(service.addRequestAccount({ name: 'r1', request: { headers: { Authorization: 'Bearer jt-reqtoken123456' } }, realm: 'cn' }).ok, true);
  const v = service.statusView();
  const byName = Object.fromEntries(v.accounts.map((a) => [a.name, a]));
  assert.equal(byName.p1.mode, 'pat');
  assert.equal(byName.p1.credential, 'pt-123***cdef');
  assert.equal(byName.d1.mode, 'device');
  assert.equal(byName.d1.mode_name, '网页登录');
  assert.equal(byName.d1.realm, 'intl');
  assert.equal(byName.display, undefined);
  assert.equal(byName.r1.mode, 'request');

  // 状态里存有明文令牌，statusView 必须脱敏
  service.stateStore.update('p1', () => ({ last_status: 'CLAIMED', token: { access: 'jt-abcdef1234567890', refresh: 'jrt-refresh1234567890', expires_at: 123 }, total_success: 2 }));
  const masked = service.statusView().accounts.find((a) => a.name === 'p1').state.token;
  assert.equal(masked.access, maskCredential('jt-abcdef1234567890'));
  assert.equal(masked.refresh, maskCredential('jrt-refresh1234567890'));
  assert.ok(!masked.access.includes('1234567890'));
  assert.ok(!JSON.stringify(service.statusView()).includes('jt-abcdef1234567890'));

  service.toggleAccount('p1', true);
  assert.equal(service.statusView().accounts.find((a) => a.name === 'p1').disabled, true);
  service.renameAccount('p1', 'p1-new');
  const renamed = service.statusView().accounts.find((a) => a.name === 'p1-new');
  assert.equal(renamed.state.token.access, maskCredential('jt-abcdef1234567890'));
  assert.equal(renamed.state.total_success, 2, '重命名迁移状态');
  service.deleteAccount('r1');
  assert.deepEqual(service.statusView().accounts.map((a) => a.name), ['p1-new', 'd1']);
  assert.equal(typeof service.logs(), 'string');
  service.close();
});

test('Qoder 执行器：状态机、失败累计与中性状态、禁用跳过、状态文件 0600', async () => {
  const dir = tempDir();
  const cfg = defaultQoderConfig();
  cfg.schedule.account_gap_seconds = 0;
  const paths = qoderPaths(dir);
  const registry = new QoderRegistry({ file: paths.accounts });
  registry.upsert({ name: 'a', pat: 'pt-aaaaaaaaaaaaaaaa', realm: 'cn' });
  registry.upsert({ name: 'b', pat: 'pt-bbbbbbbbbbbbbbbb', realm: 'cn' });
  registry.upsert({ name: 'c', pat: 'pt-cccccccccccccccc', realm: 'cn' });
  registry.upsert({ name: 'd', pat: 'pt-dddddddddddddddd', realm: 'cn' });
  registry.upsert({ name: 'off', pat: 'pt-eeeeeeeeeeeeeeee', realm: 'cn' });
  registry.setDisabled('off', true);
  const stateStore = new QoderStateStore(paths.state);
  const logs = new QoderLogSink({ file: paths.log, logger: null });
  stateStore.update('b', () => ({ consecutive_failures: 3 }));
  stateStore.update('d', () => ({ consecutive_failures: 2 }));
  const calls = [];
  const fetchImpl = async (url, init) => {
    const auth = new Headers(init.headers).get('Authorization') || '';
    calls.push({ url, auth });
    if (url.includes('/jobToken/exchange')) {
      const pat = JSON.parse(String(init.body)).personal_token;
      return reply(200, { token: `jt-${pat.slice(3, 11)}token123456`, refreshToken: 'jrt-x', expiresIn: 3600 });
    }
    if (url.includes('/campaigns?') && init.method === 'GET') {
      if (auth.includes('aaaaaaaa')) return reply(200, { data: { campaigns: [campaign({ campaignId: 'fail-first' })] } });
      if (auth.includes('bbbbbbbb')) return reply(200, { data: { campaigns: [campaign({ claimStatus: 'BLOCKED' })] } });
      if (auth.includes('cccccccc')) return reply(200, { data: { campaigns: [] } });
      if (auth.includes('dddddddd')) return reply(200, { data: { campaigns: [campaign({ campaignId: 'old', claimStatus: 'CLAIMED', startAt: Date.parse('2027-01-01T00:00:00Z'), endAt: Date.parse('2027-01-03T00:00:00Z') })] } });
    }
    if (url.includes('/fail-first/claim')) return reply(500, { message: 'boom token jt-SECRETSECRET' });
    if (url.includes('/api/v2/quota/usage')) return reply(200, { userQuota: { remaining: 80, total: 100 } });
    throw new Error('unexpected ' + init.method + ' ' + url);
  };
  const runner = new QoderRunner({ cfg, registry, stateStore, logger: logs, fetchImpl, now: () => Date.parse('2027-01-02T02:00:00+00:00'), sleepImpl: async () => {} });
  const first = await runner.runAll();
  assert.deepEqual(first.map((r) => [r.account, r.status]), [
    ['a', 'FAILED'], ['b', 'BLOCKED'], ['c', 'NO_CAMPAIGN'], ['d', 'ALREADY_CLAIMED'],
  ]);
  assert.equal(modeOf(paths.state), 0o600);
  assert.equal(stateStore.get('a').consecutive_failures, 1);
  assert.equal(stateStore.get('a').last_status, 'FAILED');
  assert.ok(!stateStore.get('a').last_message.includes('SECRETSECRET'), '日志/状态消息脱敏');
  assert.equal(stateStore.get('b').consecutive_failures, 0, 'BLOCKED 清连续失败');
  assert.equal(stateStore.get('b').last_status, 'BLOCKED');
  assert.equal(stateStore.get('c').consecutive_failures, undefined, 'NO_CAMPAIGN 中性不累计失败');
  assert.equal(stateStore.get('d').consecutive_failures, 0, 'ALREADY_CLAIMED 清连续失败');
  assert.equal(stateStore.get('d').total_success, undefined);
  assert.equal(calls.some((c) => c.url.includes('/off/')), false);
  assert.equal(calls.some((c) => c.url.includes('/blocked/claim') || c.auth.includes('bbbbbbbb') && c.url.includes('/claim')), false, 'BLOCKED 不调用 claim');

  // 第二轮：a 领取成功 → CLAIMED 记成功与活动 key；b 连续 BLOCKED 保持 0
  const fetchImpl2 = async (url, init) => {
    if (url.includes('/jobToken/exchange')) return reply(200, { token: 'jt-aaaaaaaa-token', refreshToken: '', expiresIn: 3600 });
    if (url.includes('/campaigns?') && init.method === 'GET') return reply(200, { data: { campaigns: [campaign({ campaignId: 'ok-2', campaignKey: 'daily-ok' })] } });
    if (url.includes('/ok-2/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g-1', amount: 100 });
    if (url.includes('/api/v2/quota/usage')) return reply(200, { userQuota: { remaining: 80, total: 100 } });
    throw new Error('unexpected ' + init.method + ' ' + url);
  };
  const runner2 = new QoderRunner({ cfg, registry, stateStore, logger: logs, fetchImpl: fetchImpl2, now: () => Date.parse('2027-01-02T02:00:00+00:00'), sleepImpl: async () => {} });
  const second = await runner2.runAll({ filter: 'a' });
  assert.equal(second.length, 1);
  assert.equal(second[0].status, QODER_STATUS.CLAIMED);
  assert.equal(second[0].credits, 100);
  assert.equal(second[0].quota, '套餐剩余 80/100');
  const stA = stateStore.get('a');
  assert.equal(stA.last_success_date, '2027-01-02');
  assert.equal(stA.last_campaign_key, 'daily-ok');
  assert.equal(stA.total_success, 1);
  assert.equal(stA.consecutive_failures, 0);
  assert.ok(stA.last_claim_at);

  // dry-run：不调用 claim、不计失败、不写成功日期
  const dryCalls = [];
  const dryFetch = async (url, init) => {
    dryCalls.push(url);
    if (url.includes('/jobToken/exchange')) return reply(200, { token: 'jt-cccccccc-token', refreshToken: '', expiresIn: 3600 });
    if (url.includes('/campaigns?') && init.method === 'GET') return reply(200, { data: { campaigns: [campaign()] } });
    if (url.includes('/api/v2/quota/usage')) return reply(200, {});
    throw new Error('unexpected ' + init.method + ' ' + url);
  };
  const runner3 = new QoderRunner({ cfg, registry, stateStore, logger: logs, fetchImpl: dryFetch, now: () => Date.parse('2027-01-02T02:00:00+00:00'), sleepImpl: async () => {} });
  const dry = await runner3.runAll({ filter: 'c', dryRun: true });
  assert.equal(dry[0].status, QODER_STATUS.DRY_RUN);
  assert.equal(dryCalls.some((u) => u.includes('/claim')), false);
  assert.equal(stateStore.get('c').consecutive_failures, undefined);
  assert.equal(stateStore.get('c').last_success_date, undefined);

  // 并发保护
  const slowRunner = new QoderRunner({
    cfg, registry, stateStore, logger: logs, sleepImpl: async () => {}, now: () => Date.parse('2027-01-02T02:00:00+00:00'),
    fetchImpl: async (url, init) => {
      if (url.includes('/jobToken/exchange')) return reply(200, { token: 'jt-slowtoken', expiresIn: 3600 });
      if (url.includes('/campaigns?') && init.method === 'GET') { await new Promise((r) => setTimeout(r, 20)); return reply(200, { data: { campaigns: [] } }); }
      if (url.includes('/api/v2/quota/usage')) return reply(200, {});
      throw new Error('unexpected ' + url);
    },
  });
  const pending1 = slowRunner.runAll({ filter: 'c' });
  const overlap = await slowRunner.runAll({ filter: 'c' });
  assert.equal(overlap[0].status, QODER_STATUS.FAILED);
  assert.match(overlap[0].message, /上一轮/);
  await pending1;
});

test('Qoder 执行器：PAT 401 重新兑换重试一次，扫码设备令牌轮换立即回写 accounts.json 与 state.json', async () => {
  const dir = tempDir();
  const cfg = defaultQoderConfig();
  cfg.schedule.account_gap_seconds = 0;
  const paths = qoderPaths(dir);
  const registry = new QoderRegistry({ file: paths.accounts });
  registry.upsert({ name: 'pat', pat: 'pt-patpatpatpatpatpat', realm: 'cn' });
  registry.upsert({ name: 'dev', token: 'dt-olddevicetoken123456', refresh_token: 'drt-olddevicerefresh123', realm: 'cn' });
  const stateStore = new QoderStateStore(paths.state);
  const logs = new QoderLogSink({ file: paths.log, logger: null });
  let patExchanges = 0;
  let patLists = 0;
  const refreshBodies = [];
  const fetchImpl = async (url, init) => {
    const auth = new Headers(init.headers).get('Authorization') || '';
    if (url.includes('/jobToken/exchange')) {
      patExchanges += 1;
      return reply(200, { token: `jt-patjobtoken${patExchanges}xxxx`, refreshToken: 'jrt-patrefresh', expiresIn: 3600 });
    }
    if (url.includes('/deviceToken/refresh')) {
      refreshBodies.push(JSON.parse(String(init.body)));
      assert.equal(new Headers(init.headers).get('User-Agent'), 'QoderWork/1.1.75');
      return reply(200, { device_token: 'dt-newdevicetoken654321', refresh_token: 'drt-newdevicerefresh654', expires_in: 7200 });
    }
    if (url.includes('/campaigns?') && init.method === 'GET') {
      if (auth.includes('patjobtoken1')) { patLists += 1; return reply(401, { message: 'expired' }); }
      if (auth.includes('patjobtoken2')) { patLists += 1; return reply(200, { data: { campaigns: [campaign()] } }); }
      if (auth.includes('dt-olddevicetoken')) throw new Error('should refresh expired device token before calling campaigns');
      if (auth.includes('dt-newdevicetoken')) return reply(200, { data: { campaigns: [campaign()] } });
      throw new Error('unexpected auth ' + auth);
    }
    if (url.includes('/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g', amount: 100 });
    if (url.includes('/api/v2/quota/usage')) return reply(200, {});
    throw new Error('unexpected ' + init.method + ' ' + url);
  };
  // 没有缓存时 device 走 refresh 分支（因为 cached 为空），先把 dev 的 state 清空；PAT 先获得 job token。
  const runner = new QoderRunner({ cfg, registry, stateStore, logger: logs, fetchImpl, now: () => Date.parse('2027-01-02T02:00:00Z'), sleepImpl: async () => {} });
  const patResults = await runner.runAll({ filter: 'pat' });
  assert.equal(patResults[0].status, QODER_STATUS.CLAIMED);
  assert.equal(patExchanges, 2, '401 后重新兑换 PAT 再试一次');
  assert.equal(patLists, 2);
  const devResults = await runner.runAll({ filter: 'dev' });
  assert.equal(devResults[0].status, QODER_STATUS.CLAIMED);
  assert.deepEqual(refreshBodies[0], { refresh_token: 'drt-olddevicerefresh123' });
  const devAcc = new QoderRegistry({ file: paths.accounts }).find('dev');
  assert.equal(devAcc.token, 'dt-newdevicetoken654321');
  assert.equal(devAcc.refresh_token, 'drt-newdevicerefresh654');
  assert.equal(devAcc.token_kind, 'device');
  const devState = new QoderStateStore(paths.state).get('dev');
  assert.equal(devState.token.access, 'dt-newdevicetoken654321');
  assert.equal(devState.token.refresh, 'drt-newdevicerefresh654');
  assert.equal(devState.last_status, 'CLAIMED');
  const logText = logs.tail(50);
  assert.ok(!logText.includes('olddevicetoken'));
  assert.ok(!logText.includes('newdevicetoken654321'));
  assert.ok(!logText.includes('patpatpatpatpatpat'));
});

test('Qoder 执行器：浏览器抓包模板 401 续期后回写 Authorization，不把 token 写入 state', async () => {
  const dir = tempDir();
  const cfg = defaultQoderConfig();
  cfg.schedule.account_gap_seconds = 0;
  const paths = qoderPaths(dir);
  const registry = new QoderRegistry({ file: paths.accounts });
  registry.upsert({
    name: 'req', realm: 'cn', refresh_token: 'jrt-requestrefresh1234',
    request: { base_url: 'https://openapi.qoder.com.cn', headers: { Authorization: 'Bearer jt-oldrequesttoken', 'X-Trace': '1' }, cookies: 'a=b' },
  });
  const stateStore = new QoderStateStore(paths.state);
  const logs = new QoderLogSink({ file: paths.log, logger: null });
  let refreshedOnce = false;
  const refreshCalls = [];
  const fetchImpl = async (url, init) => {
    const headers = new Headers(init.headers);
    if (url.includes('/jobToken/refresh')) {
      refreshCalls.push(JSON.parse(String(init.body)));
      refreshedOnce = true;
      return reply(200, { token: 'jt-newrequesttoken999', refreshToken: 'jrt-newrequestrefresh99', expiresIn: 3600 });
    }
    if (url.includes('/campaigns?') && init.method === 'GET') {
      if (!refreshedOnce) return reply(401, { message: 'expired' });
      assert.equal(headers.get('Authorization'), 'Bearer jt-newrequesttoken999');
      assert.equal(headers.get('X-Trace'), '1');
      assert.equal(headers.get('Cookie'), 'a=b');
      return reply(200, { data: { campaigns: [campaign()] } });
    }
    if (url.includes('/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g', amount: 100 });
    if (url.includes('/api/v2/quota/usage')) return reply(200, {});
    throw new Error('unexpected ' + init.method + ' ' + url);
  };
  const runner = new QoderRunner({ cfg, registry, stateStore, logger: logs, fetchImpl, now: () => Date.parse('2027-01-02T02:00:00Z'), sleepImpl: async () => {} });
  const results = await runner.runAll();
  assert.equal(results[0].status, QODER_STATUS.CLAIMED);
  assert.equal(results[0].mode, 'request');
  assert.ok(refreshCalls.some((b) => b.refreshToken === 'jrt-requestrefresh1234' || b.refresh_token === 'jrt-requestrefresh1234'));
  const saved = new QoderRegistry({ file: paths.accounts }).find('req');
  assert.equal(saved.request.headers.Authorization, 'Bearer jt-newrequesttoken999');
  assert.equal(saved.refresh_token, 'jrt-newrequestrefresh99');
  assert.equal(saved.request.headers['X-Trace'], '1');
  assert.equal(saved.request.cookies, 'a=b');
  const st = new QoderStateStore(paths.state).get('req');
  assert.equal(st.token, undefined, '抓包模式不把 refresh 结果写入 state.token');
  assert.equal(st.last_status, 'CLAIMED');
});

test('Qoder 执行器：定时任务重试链、账号间隔与失败通知', async () => {
  const dir = tempDir();
  const cfg = defaultQoderConfig();
  cfg.schedule.jitter_seconds = 0;
  cfg.schedule.account_gap_seconds = 1;
  cfg.schedule.retry_intervals = ['2m', '5m'];
  const paths = qoderPaths(dir);
  const registry = new QoderRegistry({ file: paths.accounts });
  registry.upsert({ name: 'flaky', pat: 'pt-flakyflakyflakyflaky', realm: 'cn' });
  registry.upsert({ name: 'steady', pat: 'pt-steadysteadysteady', realm: 'cn' });
  const stateStore = new QoderStateStore(paths.state);
  const logs = new QoderLogSink({ file: paths.log, logger: null });
  let flakyAttempts = 0;
  const notificationPosts = [];
  const fetchImpl = async (url, init) => {
    if (url === 'https://notify.invalid/hook') { notificationPosts.push(JSON.parse(String(init.body))); return reply(200, {}); }
    const auth = new Headers(init.headers).get('Authorization') || '';
    if (url.includes('/jobToken/exchange')) {
      const pat = JSON.parse(String(init.body)).personal_token;
      return reply(200, { token: pat.includes('flaky') ? 'jt-flakytoken' : 'jt-steadytoken', expiresIn: 3600 });
    }
    if (url.includes('/campaigns?') && init.method === 'GET') {
      if (auth.includes('flaky')) {
        flakyAttempts += 1;
        if (flakyAttempts === 1) return reply(500, { message: 'temporary' });
        if (flakyAttempts === 2) return reply(200, { data: { campaigns: [] } });
        return reply(200, { data: { campaigns: [campaign({ campaignId: 'flaky-ok' })] } });
      }
      return reply(200, { data: { campaigns: [campaign()] } });
    }
    if (url.includes('/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g', amount: 100 });
    if (url.includes('/api/v2/quota/usage')) return reply(200, {});
    throw new Error('unexpected ' + init.method + ' ' + url);
  };
  cfg.notify = { enabled: true, kind: 'generic', webhook: 'https://notify.invalid/hook', on_skip: true };
  const sleeps = [];
  const runner = new QoderRunner({ cfg, registry, stateStore, logger: logs, fetchImpl, now: () => Date.parse('2027-01-02T02:00:00Z'), sleepImpl: async (ms) => { sleeps.push(ms); } });
  const results = await runner.scheduled('每日签到', false);
  // 首轮 flaky 500、steady 成功；第 1 次重试 flaky NO_CAMPAIGN（窗口内仍待重试）；第 2 次重试 flaky 领取成功
  assert.deepEqual(results.map((r) => r.account), ['flaky', 'steady']);
  assert.equal(flakyAttempts, 3);
  assert.deepEqual(sleeps.slice(0, 2), [1000, 120000]);
  assert.ok(sleeps.includes(1000), '账号间隔 1s');
  assert.ok(sleeps.includes(120000) && sleeps.includes(300000));
  const flakyState = stateStore.get('flaky');
  assert.equal(flakyState.last_status, QODER_STATUS.CLAIMED);
  assert.equal(flakyState.total_success, 1);
  assert.equal(notificationPosts.length, 1);
  assert.equal(notificationPosts[0].title.includes('每日签到'), true);
  assert.ok(notificationPosts[0].content.includes('flaky'));

  // 兜底 quiet 轮：所有账号已成功再次幂等 ALREADY_CLAIMED/CLAIMED 时 pending 为空，不重复通知
  const runnerQuiet = new QoderRunner({
    cfg, registry, stateStore, logger: logs, sleepImpl: async () => {},
    now: () => Date.parse('2027-01-02T02:10:00Z'),
    fetchImpl: async (url, init) => {
      const auth = new Headers(init.headers).get('Authorization') || '';
      if (url.includes('/jobToken/exchange')) return reply(200, { token: auth ? 'jt-x' : 'jt-x', expiresIn: 3600 });
      if (url.includes('/campaigns?') && init.method === 'GET') return reply(200, { data: { campaigns: [campaign({ campaignId: 'again' })] } });
      if (url.includes('/claim')) return reply(200, { status: 'ALREADY_CLAIMED' });
      if (url.includes('/api/v2/quota/usage')) return reply(200, {});
      throw new Error('unexpected ' + url);
    },
  });
  const before = notificationPosts.length;
  // 201/202 幂等：直接构造无 pending 场景
  const none = await runnerQuiet.scheduled('兜底补签', true);
  assert.equal(none.length, 2);
  assert.equal(notificationPosts.length, before, 'quiet 且无 pending 不发通知');
});
