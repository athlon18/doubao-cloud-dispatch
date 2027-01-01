import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeCheckinProvider } from '../src/checkin/contract.mjs';
import { standardizeCheckinAccount, standardizeCheckinResult } from '../src/checkin/status-view.mjs';
import { BUILTIN_CHECKIN_PROVIDERS } from '../src/checkin/hub.mjs';
import {
  defineCheckinProvider, normalizeCheckinStatus, normalizeCheckinUi,
} from '../src/admin/web/components/checkin/provider-contract.js';
import { renderQoderPage } from '../src/admin/web/components/qoder/qoder-view.js';
import { renderWorkBuddyPage } from '../src/admin/web/components/workbuddy/workbuddy-view.js';
import { renderDoubaoPage } from '../src/admin/web/components/checkin/doubao-view.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const UI_KEYS = [
  'account_description', 'account_empty_text', 'account_label', 'brand', 'capabilities',
  'detail_sections', 'form_fields', 'icon', 'login_help', 'login_title', 'logs_description',
  'manual_title', 'regions', 'reward_unit', 'schema_version', 'status_meta',
];

function unifiedStatus(provider, brand, caps, uiOverrides = {}) {
  const ui = {
    schema_version: 1,
    brand,
    icon: provider,
    account_label: `${brand} 账号`,
    account_description: `${brand} 签到说明`,
    account_empty_text: `还没有 ${brand} 账号。`,
    login_title: `${brand} 登录`,
    login_help: `${brand} 登录帮助`,
    manual_title: `${brand} 手动添加`,
    logs_description: `${brand} 日志`,
    regions: [{ id: 'cn', name: '国内版' }],
    form_fields: ['name'],
    detail_sections: ['facts'],
    reward_unit: brand === 'Qoder' ? 'Credits' : '积分',
    status_meta: { PENDING: { label: '待签到', tone: 'warn' } },
    capabilities: caps,
    ...uiOverrides,
  };
  return {
    schema_version: 1, provider, title: `${brand} 签到`, short_title: brand, brand,
    description: `${brand} 签到说明`, icon: provider, capabilities: caps, ui,
    today: '2027-01-02', now: '2027-01-02 08:00:00', timezone: 'Asia/Shanghai', running: false,
    schedule: { timezone: 'Asia/Shanghai', reset_at: '00:00', run_at: '00:05', driver: 'hub', catch_up: true, jitter_seconds: 0, account_gap_seconds: 0, note: '' },
    stats: { total: 1, enabled: 1, disabled: 0, today_done: 0, pending: 1, needs_login: 0, failed: 0 },
    accounts: [{
      id: `${provider}-acc`, name: `${provider}-acc`, label: `${provider}-acc`, nickname: '',
      region: 'cn', region_name: '国内版', channel: '网页登录', source_name: '网页登录', credential: 'tok-12***cdef',
      enabled: true, disabled: false, today_done: false,
      status_code: 'PENDING', status_label: '待签到', status_tone: 'warn', status_message: '',
      last_attempt: '', next_attempt_at: '', last_reward: null, reward_unit: brand === 'Qoder' ? 'Credits' : '积分',
      quota_text: '', streak_days: null, balance: null, total_success: 0, consecutive_failures: 0,
      facts: [{ label: '昵称', value: brand }], activity: null, balance_detail: null, token: null,
      actions: ['run'], state: {},
    }],
    results: [],
    last_manual: null, last_scheduled: null,
  };
}

test('内置签到提供方统一 UI schema：Qoder / 豆包 / WorkBuddy 字段集合、icon、能力声明一致', () => {
  const defs = new Map(BUILTIN_CHECKIN_PROVIDERS.map((def) => {
    const normalized = normalizeCheckinProvider(def);
    return [normalized.id, normalized];
  }));
  assert.deepEqual([...defs.keys()].sort(), ['doubao', 'qoder', 'workbuddy']);
  const iconById = { qoder: 'qoder', doubao: 'doubao', workbuddy: 'workbuddy' };
  for (const [id, def] of defs) {
    assert.equal(def.ui.schema_version, 1);
    assert.deepEqual(Object.keys(def.ui).sort(), UI_KEYS);
    assert.equal(def.icon, iconById[id]);
    assert.equal(def.ui.icon, def.icon);
    assert.deepEqual(def.ui.capabilities, def.capabilities);
    assert.ok(def.ui.account_empty_text.includes('还没有'));
    assert.ok(def.ui.regions.length > 0);
    assert.ok(def.ui.detail_sections.includes('facts'));
    assert.ok(def.ui.reward_unit);
  }
  assert.equal(defs.get('qoder').ui.reward_unit, 'Credits');
  assert.equal(defs.get('doubao').ui.reward_unit, '积分');
  assert.equal(defs.get('workbuddy').ui.reward_unit, '积分');
  assert.equal(defs.get('qoder').schedule.reset_at, '10:00');
  assert.equal(defs.get('doubao').schedule.reset_at, '00:00');
  assert.equal(defs.get('workbuddy').schedule.reset_at, '00:00');
  assert.equal(defs.get('doubao').capabilities.oauth_login, false);
  assert.equal(defs.get('qoder').capabilities.oauth_login, true);
  assert.equal(defs.get('workbuddy').capabilities.oauth_login, true);
});

test('前端通用页面渲染结构统一：三种提供方只由 ui/capabilities 数据驱动差异', () => {
  const fullCaps = { accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true, dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true };
  const doubaoCaps = { ...fullCaps, manual_token: false, oauth_login: false, dry_run: false, toggle: false, rename: false, delete: false, copy_logs: false };
  const cases = [
    ['qoder', 'Qoder', fullCaps, renderQoderPage],
    ['workbuddy', 'WorkBuddy', fullCaps, renderWorkBuddyPage],
    ['doubao', '豆包', doubaoCaps, renderDoubaoPage],
  ];
  for (const [id, brand, caps, render] of cases) {
    const status = unifiedStatus(id, brand, caps);
    const html = render({ status, logs: 'log line' });
    assert.ok(html.includes(`data-checkin-provider-page="${id}"`), `${id} 通用页标记`);
    assert.ok(html.includes('checkin-provider-stats'), `${id} 统计卡容器`);
    assert.ok(html.includes('checkin-accounts-table'), `${id} 账号表`);
    assert.ok(html.includes('checkin-provider-bottom'), `${id} 结果/日志双栏`);
    assert.ok(html.includes('data-checkin-details'), `${id} 详情区`);
    const headerOrder = ['账号', '区域', '凭证', '今日状态', '最近结果', '积分 / 余额', '操作'];
    let cursor = 0;
    for (const label of headerOrder) {
      const idx = html.indexOf(label, cursor);
      assert.ok(idx >= 0, `${id} 缺少统一列 ${label}`);
      cursor = idx + label.length;
    }
    assert.ok(html.includes(`data-${id}-action="run-all"`));
    assert.ok(html.includes(`data-${id}-action="run" data-name="${id}-acc" data-run-id="${id}-acc"`));
    assert.equal(html.includes(`data-${id}-action="add"`), caps.manual_token === true, `${id} 添加按钮按能力显示`);
    assert.equal(html.includes(`data-${id}-action="login"`), caps.oauth_login === true, `${id} 登录按钮按能力显示`);
    assert.equal(html.includes(`data-${id}-action="toggle"`), caps.toggle === true, `${id} 停用按钮按能力显示`);
    assert.equal(html.includes(`data-${id}-action="copy-logs"`), caps.copy_logs === true, `${id} 复制日志按能力显示`);
  }
});

test('前端提供方页面与视图都是薄适配层：不复制表格、取数或动作绑定', () => {
  for (const [page, view] of [
    ['src/admin/web/pages/qoder.js', 'src/admin/web/components/qoder/qoder-view.js'],
    ['src/admin/web/pages/doubao-checkin.js', 'src/admin/web/components/checkin/doubao-view.js'],
    ['src/admin/web/pages/workbuddy.js', 'src/admin/web/components/workbuddy/workbuddy-view.js'],
  ]) {
    const pageSrc = read(page);
    const viewSrc = read(view);
    assert.match(pageSrc, /createCheckinProviderController/);
    assert.doesNotMatch(pageSrc, /fetch\(|\bapi\(/);
    assert.match(viewSrc, /renderCheckinProviderPage/);
    assert.match(viewSrc, /renderProviderAccountRows/);
    assert.match(viewSrc, /renderProviderResultRows/);
    assert.doesNotMatch(viewSrc, /<table|<thead|<tbody/);
    assert.doesNotMatch(viewSrc, /\bdocument\b|\bfetch\(|\bapi\(/);
  }
  const checkinPage = read('src/admin/web/pages/checkin.js');
  assert.match(checkinPage, /ui: meta\.ui \|\| view\.ui/);
  assert.match(checkinPage, /capabilities: meta\.capabilities \|\| view\.capabilities/);
  assert.match(checkinPage, /schedule: meta\.schedule \|\| view\.schedule/);
});

test('前端 UI 契约与后端保持同 schema：严格校验字段并透传到归一化状态', () => {
  const caps = { run: true };
  const valid = {
    schema_version: 1, brand: 'X', icon: 'x',
    account_label: 'X 账号', account_description: '说明', account_empty_text: '还没有 X 账号。',
    login_title: '登录', login_help: '帮助', manual_title: '手动添加', logs_description: '日志',
    regions: [{ id: 'cn', name: '国内' }], form_fields: ['name'], detail_sections: ['facts'],
    reward_unit: '积分', status_meta: { PENDING: { label: '待签到', tone: 'warn' } }, capabilities: caps,
  };
  assert.equal(normalizeCheckinUi(valid).brand, 'X');
  assert.throws(() => normalizeCheckinUi({ ...valid, schema_version: 2 }), /schema_version 必须是 1/);
  assert.throws(() => normalizeCheckinUi({ ...valid, brand: '' }), /缺少 brand/);
  assert.throws(() => normalizeCheckinUi({ ...valid, regions: [] }), /缺少 regions/);
  assert.throws(() => normalizeCheckinUi({ ...valid, detail_sections: ['hack'] }), /未知详情区块/);
  assert.throws(() => defineCheckinProvider({
    id: 'x', title: 'X', short_title: 'X', description: 'x', icon: 'x', capabilities: caps,
    ui: { ...valid, reward_unit: '' }, render() {},
  }), /缺少 reward_unit/);
  const status = unifiedStatus('qoder', 'Qoder', { ...caps, oauth_login: true });
  const normalized = normalizeCheckinStatus(status);
  assert.equal(normalized.ui.schema_version, 1);
  assert.equal(normalized.ui.reward_unit, 'Credits');
  assert.equal(normalized.icon, 'qoder');
  assert.deepEqual(normalized.ui.detail_sections, ['facts']);
});

test('标准状态视图统一时区：ISO UTC 时间按调度时区转换为本地时间字符串', () => {
  const result = standardizeCheckinResult({ account: 'a', status: 'signed', at: '2026-12-31T16:00:52.703Z' }, { timezone: 'Asia/Shanghai' });
  assert.equal(result.at, '2027-01-01 00:00:52');
  const account = standardizeCheckinAccount({
    id: 'x', name: 'x', region: 'cn', region_name: '国内版', channel: '网页登录', credential: 'tok***1234',
    status_code: 'signed', state: {}, last_attempt: '2026-12-31T16:00:52.703Z', next_attempt_at: '2026-12-31T16:05:00.000Z',
  }, { ui: { reward_unit: '积分' }, schedule: { timezone: 'Asia/Shanghai' } });
  assert.equal(account.last_attempt, '2027-01-01 00:00:52');
  assert.equal(account.next_attempt_at, '2027-01-01 00:05:00');
  // 已是本地时间字符串的保持原样
  const local = standardizeCheckinResult({ account: 'b', status: 'signed', at: '2027-01-02 10:00:05' }, { timezone: 'Asia/Shanghai' });
  assert.equal(local.at, '2027-01-02 10:00:05');
});
