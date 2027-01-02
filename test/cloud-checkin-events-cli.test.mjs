// 活动中心通用 CLI 与导出测试：覆盖列表/筛选/JSON/动作确认与通用 CSV 导出契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runEventsCli, filterEventsData, formatEventsText } from '../src/checkin/events/cli.mjs';
import { runAdminCli } from '../src/admin/cli.mjs';
import { buildEventsCsv, exportFileName, filterEventAccountGroups, eventAccountSearchText } from '../src/admin/web/components/events/export.js';

function sampleData() {
  return {
    schema_version: 1,
    updated_at: '2027-01-01T12:00:00.000Z',
    from_cache: false,
    providers: [
      { id: 'qoder', name: 'Qoder', event_count: 1, account_count: 1 },
      { id: 'workbuddy', name: 'WorkBuddy', event_count: 1, account_count: 1 },
    ],
    events: [
      {
        schema_version: 1, id: 'qoder-referral', provider: 'qoder', provider_name: 'Qoder',
        title: '邀请好友计划', subtitle: '专属邀请码', description: '', status: 'active', status_label: '进行中',
        metrics: [{ label: '活动类型', value: '邀请返利' }], reward_text: '双方按规则获得奖励', window_text: '长期',
        link: { url: 'https://qoder.com.cn/referral', label: '活动页' },
        accounts: [{
          id: 'q1', name: 'alice@example.com', label: '主号', meta: '', status: 'available', status_label: '可邀请',
          code: 'QD-001', code_expires_at: '长期有效', link: null, disabled: false,
          metrics: [{ label: '累计邀请', value: '2 人' }, { label: '累计奖励', value: '40 积分' }], note: '', actions: [],
        }],
      },
      {
        schema_version: 1, id: 'workbuddy-invite', provider: 'workbuddy', provider_name: 'WorkBuddy',
        title: '邀请好友', subtitle: '', description: '', status: 'active', status_label: '进行中',
        metrics: [], reward_text: '', window_text: '',
        accounts: [{
          id: 'w1', name: 'wb-main', label: '', meta: '', status: 'available', status_label: '可邀请',
          code: 'WB-777', code_expires_at: '2027-02-01T00:00:00.000Z', link: null, disabled: false,
          metrics: [{ label: '有效邀请', value: '1 人' }], note: '已达上限', actions: [],
        }],
      },
      {
        schema_version: 1, id: 'xiaodou-invite', provider: 'doubao', provider_name: '豆包',
        title: '小豆邀请', subtitle: '', description: '', status: 'active', status_label: '进行中',
        metrics: [], reward_text: '', window_text: '',
        accounts: [{
          id: 'd1', name: '豆包一号', label: '', meta: '', status: 'no_code', status_label: '待生成',
          code: '', code_expires_at: '', link: null, disabled: false, metrics: [], note: '', actions: [],
        }],
      },
    ],
  };
}

test('活动中心 CLI：筛选、JSON 与文本输出统一走活动契约', async () => {
  const data = sampleData();
  const calls = [];
  const hub = {
    events: async (opts) => { calls.push(opts); return data; },
    eventAction: async () => ({ ok: true }),
  };
  const out = [];
  const code = await runEventsCli({ hub, flags: {}, positional: [], stdout: (line) => out.push(line) });
  assert.equal(code, 0);
  assert.deepEqual(calls[0], { refresh: false });
  const text = out.join('\n');
  assert.match(text, /活动中心：3 个活动 · 3 个账号/);
  assert.match(text, /\[Qoder\] 邀请好友计划 \(qoder-referral\)/);
  assert.match(text, /码=QD-001/);
  assert.match(text, /累计奖励=40 积分/);
  assert.match(text, /码=待生成\/无/);

  const jsonOut = [];
  const jsonCode = await runEventsCli({ hub, flags: { provider: 'qoder', json: true }, positional: ['list'], stdout: (line) => jsonOut.push(line) });
  assert.equal(jsonCode, 0);
  const parsed = JSON.parse(jsonOut.join('\n'));
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].provider, 'qoder');
  assert.equal(parsed.providers.length, 1);

  const refreshOut = [];
  await runEventsCli({ hub, flags: { refresh: true }, positional: ['refresh'], stdout: (line) => refreshOut.push(line) });
  assert.equal(calls.at(-1).refresh, true);

  assert.throws(() => filterEventsData(data, { provider: 'nope' }), /unknown event provider/);
  assert.throws(() => filterEventsData(data, { eventId: 'nope' }), /unknown event/);
  assert.match(formatEventsText(filterEventsData(data, { provider: 'doubao' })), /\[豆包\] 小豆邀请/);
});

test('活动中心 CLI：动作必须 --yes，并原样分发到 hub.eventAction', async () => {
  const seen = [];
  class ArgError extends Error {}
  const hub = {
    events: async () => sampleData(),
    eventAction: async (payload) => { seen.push(payload); return { ok: true, message: '邀请码已生成' }; },
  };
  await assert.rejects(
    () => runEventsCli({ hub, flags: {}, positional: ['action', 'doubao', 'xiaodou-invite', 'generate', '--account', 'd1'], ArgError, stdout: () => {} }),
    /--yes/,
  );
  assert.equal(seen.length, 0);

  const out = [];
  const code = await runEventsCli({
    hub,
    flags: { yes: true, account: 'a1' },
    positional: ['action', 'doubao', 'xiaodou-invite', 'generate'],
    ArgError,
    stdout: (line) => out.push(line),
  });
  assert.equal(code, 0);
  assert.deepEqual(seen, [{ provider: 'doubao', event_id: 'xiaodou-invite', action_id: 'generate', account_id: 'a1' }]);
  assert.match(out.join('\n'), /邀请码已生成/);

  const withInput = await runEventsCli({
    hub,
    flags: { yes: true, account: 'd1', input: 'AB12CD' },
    positional: ['action', 'doubao', 'xiaodou-invite', 'redeem'],
    ArgError,
    stdout: () => {},
  });
  assert.equal(withInput, 0);
  assert.deepEqual(seen.at(-1), { provider: 'doubao', event_id: 'xiaodou-invite', action_id: 'redeem', account_id: 'd1', input: 'AB12CD' });

  await assert.rejects(
    () => runEventsCli({ hub, flags: {}, positional: ['action', 'doubao'], ArgError, stdout: () => {} }),
    /requires <provider> <event-id> <action-id>/,
  );
});

test('活动中心 CLI：dcd checkin events 通过管理 CLI 接入', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-events-cli-'));
  try {
    const out = [];
    const code = await runAdminCli(['checkin', 'events', '--json'], {
      env: { ...process.env, DCD_CONFIG_DIR: dir },
      stdout: (line) => out.push(String(line)),
      stderr: () => {},
    });
    assert.equal(code, 0);
    const parsed = JSON.parse(out.join('\n'));
    assert.equal(parsed.schema_version, 1);
    assert.equal(parsed.events.length, 3);
    assert.deepEqual(parsed.events.map((event) => event.provider).sort(), ['doubao', 'qoder', 'workbuddy']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('活动中心导出：通用筛选与 CSV 转义', () => {
  const data = sampleData();
  const groups = filterEventAccountGroups(data.events, { query: 'qd-001' });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].event.id, 'qoder-referral');
  assert.equal(groups[0].accounts[0].id, 'q1');
  assert.match(eventAccountSearchText(data.events[0], data.events[0].accounts[0]), /40 积分/);
  assert.equal(filterEventAccountGroups(data.events, { provider: 'workbuddy', query: '不存在' }).length, 0);
  assert.equal(filterEventAccountGroups(data.events, { provider: 'workbuddy' }).length, 1);

  const csv = buildEventsCsv(data.events, { provider: 'workbuddy' });
  assert.ok(csv.startsWith('\uFEFF平台,活动,账号,标签,邀请码,有效期,状态,活动进度,备注,是否停用\r\n'));
  assert.match(csv, /WorkBuddy,邀请好友,wb-main,,WB-777,2027-02-01T00:00:00\.000Z,可邀请,有效邀请=1 人,已达上限,否/);

  // 含逗号/引号/换行的备注必须标准 CSV 转义。
  const tricky = [{ ...data.events[0], accounts: [{ ...data.events[0].accounts[0], note: '含,逗号 "引号"\n换行' }] }];
  const escaped = buildEventsCsv(tricky);
  assert.match(escaped, /"含,逗号 ""引号""\n换行"/);
  assert.match(exportFileName(new Date('2027-01-02T03:04:00Z')), /^dcd-events-\d{8}-\d{4}\.csv$/);
});
