import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseLegacyYaml, planLegacyQoderImport, importLegacyQoderData, verifyLegacyQoderImport,
} from '../src/qoder/legacy-import.mjs';

function mkTemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Windows 不提供 POSIX mode 位（chmod 仅影响只读位），POSIX 平台严格断言
function assertMode(p, expected, msg = '') {
  if (process.platform === 'win32') return;
  assert.equal(fs.statSync(p).mode & 0o777, expected, msg);
}

function writeLegacyFixture(root, { orphan = true } = {}) {
  fs.mkdirSync(path.join(root, 'data', 'profiles', '当前登录-acc-a-20261209-115657'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'profiles', 'acc-b-20261212-143334'), { recursive: true });
  fs.writeFileSync(path.join(root, 'accounts.yaml'), [
    '# 旧版账号配置',
    '- name: acc-a',
    '  token: "dt-oldtokenaaaaaaaaaaaa1111"',
    '  refresh_token: "drt-oldrefreshaaaaaaaaaaaa1111"',
    '  realm: cn',
    '  token_kind: "device"',
    '  uid: 01a1d3be-8119-7840-9459-7fe833f4d269',
    '  nickname: nick-a',
    '  source: oauth',
    '  api_base: https://openapi.qoder.com.cn',
    '- name: "19106842722"',
    '  token: dt-oldtokenbbbbbbbbbbbb2222',
    '  refresh_token: drt-oldrefreshbbbbbbbbbbbb2222',
    '  realm: cn',
    '  token_kind: "device"',
    '  nickname: nick-b',
    '  source: oauth',
    '  api_base: https://openapi.qoder.com.cn',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'config.yaml'), [
    '# 全局设置',
    'timezone: Asia/Shanghai',
    'api_base: https://openapi.qoder.com.cn',
    'client_type: "10"        # Cosy-ClientType',
    'cosy_version: "0.6.1"',
    'schedule:',
    '  cron: "0 10 * * *"     # 每天 10:00',
    '  jitter_seconds: 45',
    '  account_gap_seconds: 6',
    '  run_on_start: true',
    '  catch_up: true',
    '  retry_intervals: ["2m", "5m", "10m", "20m", "30m"]',
    'http:',
    '  timeout_seconds: 20',
    '  user_agent: Qoder',
    'notify:',
    '  enabled: false',
    '  kind: wecom',
    '  webhook: ""',
    '  on_skip: false',
    'panel:',
    '  enabled: true',
    '  listen: 127.0.0.1:18880',
    '  password: "panel-secret-should-not-migrate"',
    '',
  ].join('\n'));
  const state = {
    accounts: {
      'acc-a': {
        token: { access: 'dt-freshtokenaaaaaaaaaaaa1111', refresh: 'drt-freshrefreshaaaaaaaa1111', expires_at: 1799000000 },
        last_success_date: '2026-12-02', last_campaign_key: 'k1', last_claim_at: '2026-12-02T10:00:00+08:00',
        last_attempt: '2026-12-31T23:18:10+08:00', last_status: 'NO_CAMPAIGN', last_message: '无活动',
        last_quota: '0', consecutive_failures: 0, total_success: 3,
      },
      '19106842722': {
        token: { access: 'dt-freshtokenbbbbbbbbbbbb2222', refresh: 'drt-freshrefreshbbbbbbbb2222', expires_at: 1799100000 },
        last_status: 'NO_CAMPAIGN', last_attempt: '2026-12-31T23:18:16+08:00', consecutive_failures: 1, total_success: 0,
      },
      ...(orphan ? { 'orphan-x': { token: { access: 'dt-orphantokenxxxxxxxxxxxx9999', refresh: 'drt-orphanxxxxxxxxxxxx9999', expires_at: 1799200000 }, last_status: 'CLAIMED' } } : {}),
    },
  };
  fs.writeFileSync(path.join(root, 'data', 'state.json'), JSON.stringify(state));
  const logLines = [];
  for (let i = 1; i <= 300; i += 1) {
    logLines.push(i === 299 ? 'time=2026-12-31T23:18:10.154+08:00 level=INFO token=dt-logsecret1234567890 msg=ok' : `time=2026-12-31T00:00:00+08:00 level=INFO line-${i} msg=ok`);
  }
  fs.writeFileSync(path.join(root, 'data', 'checkin.log'), logLines.join('\n') + '\n');
  const profiles = [
    ['当前登录-acc-a-20261209-115657', { id: '当前登录-acc-a-20261209-115657', account: 'acc-a', note: 'main', saved_at: '2026-12-09 11:56:57', files: ['Cookies'] }],
    ['acc-b-20261212-143334', { id: 'acc-b-20261212-143334', account: '19106842722', note: '', saved_at: '2026-12-12 14:33:34', files: ['Cookies'] }],
  ];
  for (const [dirName, manifest] of profiles) {
    const dir = path.join(root, 'data', 'profiles', dirName);
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    fs.mkdirSync(path.join(dir, 'Cookies'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Cookies', 'auth.v1.dat'), 'FAKE-LOGIN-STATE-DO-NOT-LEAK');
    fs.writeFileSync(path.join(dir, '._manifest.json'), 'appledouble');
  }
  return root;
}

test('旧版 YAML 子集解析：列表对象、嵌套映射、引号、行内数组与注释', () => {
  const doc = parseLegacyYaml([
    '# comment',
    '- name: "19106842722"',
    '  token: dt-abc # inline comment',
    '  enabled: true',
    '  nested:',
    '    cron: "0 10 * * *"',
    '    retry: ["2m", "5m"]',
    '    count: 3',
    '- name: plain',
    '  empty: ""',
  ].join('\n'));
  assert.deepEqual(doc, [
    { name: '19106842722', token: 'dt-abc', enabled: true, nested: { cron: '0 10 * * *', retry: ['2m', '5m'], count: 3 } },
    { name: 'plain', empty: '' },
  ]);
});

test('旧版数据迁移：令牌以 state 新鲜值为准、孤儿状态丢弃、配置去 panel、日志脱敏截断、档案归档', () => {
  const src = writeLegacyFixture(mkTemp('dcd-legacy-src-'));
  const configDir = mkTemp('dcd-legacy-dst-');

  const dry = importLegacyQoderData({ legacyRoot: src, configDir, dryRun: true });
  assert.equal(fs.existsSync(path.join(configDir, 'qoder')), false, 'dryRun 不应写目标目录');
  assert.equal(dry.summary.accounts.total, 2);
  assert.equal(dry.summary.accounts.overwrittenTokens, 2);

  const result = importLegacyQoderData({ legacyRoot: src, configDir, now: () => Date.parse('2027-01-01T00:00:00Z') });
  const dir = path.join(configDir, 'qoder');
  const accounts = JSON.parse(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8'));
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));

  assert.equal(accounts.length, 2);
  assert.equal(accounts[0].name, 'acc-a');
  assert.equal(accounts[0].token, 'dt-freshtokenaaaaaaaaaaaa1111');
  assert.equal(accounts[0].refresh_token, 'drt-freshrefreshaaaaaaaa1111');
  assert.equal(accounts[0].token_kind, 'device');
  assert.equal(accounts[0].realm, 'cn');
  assert.equal(accounts[1].name, '19106842722');
  assert.equal(accounts[1].token, 'dt-freshtokenbbbbbbbbbbbb2222');

  assert.deepEqual(Object.keys(state.accounts).sort(), ['19106842722', 'acc-a']);
  assert.equal(state.accounts['acc-a'].token.expires_at, 1799000000);
  assert.equal(state.accounts['acc-a'].last_success_date, '2026-12-02');
  assert.deepEqual(result.summary.accounts.droppedStateAccounts, ['orphan-x']);

  assert.equal('panel' in config, false);
  assert.equal(config.timezone, 'Asia/Shanghai');
  assert.equal(config.client_type, '10');
  assert.equal(config.cosy_version, '0.6.1');
  assert.equal(config.schedule.cron, '0 10 * * *');
  assert.equal(config.schedule.jitter_seconds, 45);
  assert.equal(config.schedule.account_gap_seconds, 6);
  assert.deepEqual(config.schedule.retry_intervals, ['2m', '5m', '10m', '20m', '30m']);
  assert.equal(config.http.timeout_seconds, 20);
  assert.equal(config.notify.enabled, false, '空 webhook 时必须关闭通知');

  for (const rel of ['config.json', 'accounts.json', 'state.json', 'checkin.log']) {
    assertMode(path.join(dir, rel), 0o600, rel + ' 应为 0600');
  }
  const logText = fs.readFileSync(path.join(dir, 'checkin.log'), 'utf8');
  const logLines = logText.trim().split('\n');
  assert.equal(logLines.length, 240);
  assert.ok(logText.includes('line-61'));
  assert.ok(!logText.includes('line-60\n'));
  assert.ok(logText.includes('dt-***'));
  assert.ok(!logText.includes('dt-logsecret1234567890'));

  const profilesDir = path.join(dir, 'profiles');
  assertMode(profilesDir, 0o700);
  assert.deepEqual(fs.readdirSync(profilesDir).sort(), ['acc-b-20261212-143334', '当前登录-acc-a-20261209-115657'].sort());
  const cookieFile = path.join(profilesDir, 'acc-b-20261212-143334', 'Cookies', 'auth.v1.dat');
  assertMode(cookieFile, 0o600);
  assert.equal(fs.existsSync(path.join(profilesDir, 'acc-b-20261212-143334', '._manifest.json')), false);
  assertMode(path.join(profilesDir, 'acc-b-20261212-143334'), 0o700);

  const summaryText = JSON.stringify(result.summary);
  for (const secret of ['dt-freshtokenaaaaaaaaaaaa1111', 'drt-freshrefreshaaaaaaaa1111', 'dt-oldtokenaaaaaaaaaaaa1111', 'dt-logsecret1234567890', 'dt-orphantokenxxxxxxxxxxxx9999', 'FAKE-LOGIN-STATE']) {
    assert.equal(summaryText.includes(secret), false, '摘要不得包含凭据');
  }
  assert.equal(result.summary.backupDir, '');
  const verified = verifyLegacyQoderImport({ configDir });
  assert.equal(verified.accounts, 2);
  assert.equal(verified.accountsWithState, 2);
  assert.equal(verified.stateEntries, 2);
  assert.equal(verified.profiles, 2);
  assert.equal(verified.logLines, 240);
  assert.equal(verified.config.notifyEnabled, false);

  // 第二次导入必须备份旧目标（含档案）
  const second = importLegacyQoderData({ legacyRoot: src, configDir, now: () => Date.parse('2027-01-02T00:00:00Z') });
  assert.ok(second.summary.backupDir);
  assert.equal(fs.existsSync(path.join(second.summary.backupDir, 'accounts.json')), true);
  assert.equal(fs.existsSync(path.join(second.summary.backupDir, 'profiles', 'acc-b-20261212-143334', 'manifest.json')), true);
  assertMode(second.summary.backupDir, 0o700);
});

test('旧版数据迁移：缺失 accounts.yaml 或空列表报错且不创建目标', () => {
  const empty = mkTemp('dcd-legacy-empty-');
  const configDir = mkTemp('dcd-legacy-dst2-');
  fs.writeFileSync(path.join(empty, 'accounts.yaml'), '# only comments\n');
  assert.throws(() => planLegacyQoderImport({ legacyRoot: empty }), /为空或格式无法解析/);
  assert.throws(() => importLegacyQoderData({ legacyRoot: mkTemp('dcd-legacy-missing-'), configDir }), /未找到旧版账号文件/);
  assert.equal(fs.existsSync(path.join(configDir, 'qoder')), false);
});
