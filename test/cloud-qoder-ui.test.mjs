import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  QODER_STATUS_META, qoderStatusMeta, qoderSummary, qoderExpiresText,
} from '../src/admin/web/components/qoder/qoder-model.js';
import {
  renderQoderAccountRows, renderQoderResultRows, renderQoderPage,
} from '../src/admin/web/components/qoder/qoder-view.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function sampleStatus(overrides = {}) {
  const caps = {
    accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
    dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
  };
  const ui = {
    schema_version: 1, brand: 'Qoder', icon: 'qoder', account_label: 'Qoder 账号',
    account_description: '每日 Credits / QBot 活动自动领取；支持 PAT、短期令牌与网页登录。',
    account_empty_text: '还没有 Qoder 账号。', login_title: '登录', login_help: '登录帮助',
    manual_title: '手动添加', logs_description: '日志', reward_unit: 'Credits',
    regions: [{ id: 'cn', name: '国内版' }, { id: 'intl', name: '国际版' }],
    form_fields: ['name', 'region'], detail_sections: ['facts', 'token'], status_meta: {}, capabilities: caps,
  };
  return {
    schema_version: 1, provider: 'qoder', title: 'Qoder 签到', short_title: 'Qoder', brand: 'Qoder',
    description: '每日 Credits / QBot 活动自动领取与多账号令牌管理', icon: 'qoder',
    capabilities: caps, ui,
    today: '2027-01-02', now: '2027-01-02 10:05:00', timezone: 'Asia/Shanghai', running: false,
    schedule: {
      timezone: 'Asia/Shanghai', reset_at: '10:00', run_at: '10:10', driver: 'service',
      catch_up: true, jitter_seconds: 30, account_gap_seconds: 5, note: '每日 10:00 换日', cron: '0 10 * * *',
    },
    stats: { total: 3, enabled: 2, disabled: 1, today_done: 1, pending: 1, needs_login: 0, failed: 0 },
    accounts: [
      {
        id: 'pat-main', name: 'pat-main', label: 'pat-main', nickname: '主账号',
        region: 'cn', region_name: '国内版', channel: 'PAT 令牌', source_name: 'PAT 令牌',
        credential: 'pt-123***cdef', uid: 'u-1', disabled: false, enabled: true, today_done: true,
        status_code: 'CLAIMED', status_label: '已领取', status_tone: 'ok', status_message: '领取成功',
        last_attempt: '2027-01-02 10:00:05', next_attempt_at: '', last_reward: 100, reward_unit: 'Credits',
        quota_text: '套餐剩余 90/100', streak_days: null, balance: null,
        total_success: 12, consecutive_failures: 0,
        facts: [{ label: '套餐剩余', value: '套餐剩余 90/100' }],
        activity: null, balance_detail: null, token: null, actions: ['run', 'toggle', 'rename', 'delete'],
        state: { last_status: 'CLAIMED', last_message: '领取成功', last_attempt: '2027-01-02 10:00:05', total_success: 12, consecutive_failures: 0 },
      },
      {
        id: 'dev-<b>x</b>', name: 'dev-<b>x</b>', label: 'dev-<b>x</b>', nickname: '',
        region: 'intl', region_name: '国际版', channel: '网页登录', source_name: '网页登录',
        credential: 'dt-abc***mnop', uid: '', disabled: false, enabled: true, today_done: false,
        status_code: 'BLOCKED', status_label: '同设备已领', status_tone: 'warn', status_message: '同设备已领 <script>alert(1)</script>',
        last_attempt: '2027-01-02 10:00:12', next_attempt_at: '', last_reward: null, reward_unit: 'Credits',
        quota_text: '', streak_days: null, balance: null, total_success: 0, consecutive_failures: 0,
        facts: [], activity: null, balance_detail: null, token: null, actions: ['run', 'toggle', 'rename', 'delete'],
        state: { last_status: 'BLOCKED', last_message: '同设备已领 <script>alert(1)</script>', last_attempt: '2027-01-02 10:00:12' },
      },
      {
        id: 'off-acc', name: 'off-acc', label: 'off-acc', nickname: '',
        region: 'cn', region_name: '国内版', channel: '短期令牌', source_name: '短期令牌',
        credential: 'jt-abc***mnop', uid: '', disabled: true, enabled: false, today_done: false,
        status_code: 'FAILED', status_label: '失败', status_tone: 'danger', status_message: '失败',
        last_attempt: '2027-01-02 09:00:00', next_attempt_at: '', last_reward: null, reward_unit: 'Credits',
        quota_text: '', streak_days: null, balance: null, total_success: 1, consecutive_failures: 3,
        facts: [], activity: null, balance_detail: null, token: null, actions: ['run', 'toggle', 'rename', 'delete'],
        state: { last_status: 'FAILED', last_message: '失败', last_attempt: '2027-01-02 09:00:00', total_success: 1, consecutive_failures: 3 },
      },
    ],
    results: [
      { account: 'pat-main', status_code: 'CLAIMED', status_label: '已领取', status_tone: 'ok', message: '领取成功', reward: 100, reward_unit: 'Credits', credit: 100, balance: null, at: '2027-01-02 10:00:05', refreshed: false },
      { account: 'dev-<b>x</b>', status_code: 'BLOCKED', status_label: '同设备已领', status_tone: 'warn', message: '同设备已领 <img onerror=1>', reward: 0, reward_unit: 'Credits', credit: 0, balance: null, at: '2027-01-02 10:00:12', refreshed: false },
    ],
    last_manual: null, last_scheduled: null,
    ...overrides,
  };
}

test('Qoder 视图模型：状态映射、汇总与有效期格式化', () => {
  assert.equal(QODER_STATUS_META.CLAIMED.label, '已领取');
  assert.equal(QODER_STATUS_META.ALREADY_CLAIMED.tone, 'ok');
  assert.equal(qoderStatusMeta('SKIPPED').label, '已跳过');
  assert.equal(qoderStatusMeta('NO_CAMPAIGN').label, '待放出');
  assert.equal(qoderStatusMeta('BLOCKED').tone, 'warn');
  assert.equal(qoderStatusMeta('FAILED').tone, 'danger');
  assert.equal(qoderStatusMeta('DRY_RUN').label, '预演');
  assert.equal(qoderStatusMeta('WHATEVER').label, 'WHATEVER');
  assert.equal(qoderStatusMeta('').label, '未执行');
  const s = qoderSummary(sampleStatus());
  assert.equal(s.total, 3);
  assert.equal(s.enabled, 2);
  assert.equal(s.disabled, 1);
  assert.equal(s.done, 1);
  assert.equal(s.pending, 1);
  assert.equal(s.failed, 0, '停用账号的失败不纳入失败统计');
  assert.equal(s.lastAttempt, '2027-01-02 10:00:12');
  assert.equal(qoderExpiresText(''), '');
  assert.equal(qoderExpiresText('not-a-date'), 'not-a-date');
  assert.match(qoderExpiresText('2027-01-02T02:00:00Z'), /^2027-01-02 \d{2}:\d{2}:\d{2}$/);
});

test('Qoder 页面视图：复用通用签到页（统计卡、账号表、结果、日志与转义）', () => {
  const html = renderQoderPage({ status: sampleStatus({ running: true }), logs: '2027-01-02 INFO 签到完成\n第二行 <script>x</script>' });
  assert.ok(html.includes('data-qoder-page'));
  assert.ok(html.includes('data-checkin-provider-page="qoder"'));
  assert.ok(html.includes('正在执行 Qoder 签到'), 'running 时显示执行中提示');
  assert.ok(html.includes('Qoder 账号'));
  assert.ok(html.includes('今日已完成'));
  assert.ok(html.includes('调度计划'));
  assert.ok(html.includes('0 10 * * *'));
  assert.ok(html.includes('Asia/Shanghai'));
  assert.ok(html.includes('每日 10:00 换日'));
  assert.ok(html.includes('立即签到'));
  assert.ok(html.includes('网页登录添加'));
  assert.ok(html.includes('手动添加令牌'));
  // 账号行与操作按钮由通用视图统一生成
  assert.ok(html.includes('data-qoder-account="pat-main"'));
  assert.ok(html.includes('data-qoder-action="run" data-name="pat-main" data-run-id="pat-main"'));
  assert.ok(html.includes('data-qoder-action="toggle" data-name="pat-main" data-disabled="1"'));
  assert.ok(html.includes('data-qoder-action="rename" data-name="pat-main"'));
  assert.ok(html.includes('data-qoder-action="delete" data-name="pat-main"'));
  assert.ok(html.includes('已停用'));
  assert.ok(html.includes('网页登录'));
  assert.ok(html.includes('国内版'));
  assert.ok(html.includes('国际版'));
  assert.ok(html.includes('今日已完成'));
  assert.ok(html.includes('待签到'));
  assert.ok(html.includes('套餐剩余 90/100'));
  assert.ok(html.includes('累计 12 次'));
  assert.ok(html.includes('连败 3'));
  assert.ok(html.includes('复制日志'));
  assert.ok(html.includes('data-checkin-details="pat-main"'));
  // 转义：账号名、消息、日志中的 HTML 标签不得原样输出
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<img onerror=1>'));
  assert.ok(html.includes('&lt;img onerror=1&gt;'));
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
  // 最近结果 + 日志
  assert.ok(html.includes('+100 Credits'));
  assert.ok(html.includes('data-qoder-logs'));
  assert.ok(html.includes('暂无运行日志') === false);
});

test('Qoder 页面视图：空态与日志兼容字符串/数组/空值', () => {
  const empty = renderQoderPage({ status: { today: '2027-01-02', timezone: 'Asia/Shanghai', cron: '0 10 * * *', accounts: [], results: [] }, logs: '' });
  assert.ok(empty.includes('还没有 Qoder 账号'));
  assert.ok(empty.includes('暂无执行记录'));
  assert.ok(empty.includes('暂无运行日志'));
  assert.ok(!empty.includes('立即签到"'));
  const fromArray = renderQoderPage({ status: sampleStatus(), logs: ['第一行', '第二行'] });
  assert.ok(fromArray.includes('第一行\n第二行'));
  const fromString = renderQoderPage({ status: sampleStatus(), logs: '字符串日志' });
  assert.ok(fromString.includes('字符串日志'));
  assert.ok(renderQoderAccountRows([]).length === 0);
  assert.ok(renderQoderResultRows([]).length === 0);
});

test('Qoder 前端组件化契约：薄适配层复用通用控制器与通用视图，弹窗保持纯视图', () => {
  const model = read('src/admin/web/components/qoder/qoder-model.js');
  const view = read('src/admin/web/components/qoder/qoder-view.js');
  const dialogs = read('src/admin/web/components/qoder/qoder-dialogs.js');
  const page = read('src/admin/web/pages/qoder.js');
  const controller = read('src/admin/web/pages/checkin-provider-controller.js');
  assert.doesNotMatch(model, /\bdocument\b|\bfetch\(|\bapi\(/);
  assert.doesNotMatch(view, /\bdocument\b|\bfetch\(|\bapi\(|\baddEventListener\b/);
  assert.doesNotMatch(view, /<table|<thead|<tbody/);
  assert.match(view, /renderCheckinProviderPage/);
  assert.match(view, /renderProviderAccountRows/);
  assert.match(view, /renderProviderResultRows/);
  assert.doesNotMatch(dialogs, /\bfetch\(|\bapi\(/);
  assert.match(dialogs, /export function openQoderAccountDialog/);
  assert.match(dialogs, /export function openQoderLoginDialog/);
  assert.match(dialogs, /role="alert"/);
  assert.match(dialogs, /setAttribute\('aria-modal', 'true'\)/);
  assert.match(dialogs, /setAttribute\('aria-labelledby', 'qoderAccountDialogTitle'\)/);
  assert.match(dialogs, /setAttribute\('aria-labelledby', 'qoderLoginDialogTitle'\)/);
  assert.match(dialogs, /data-login-badge/);
  assert.match(dialogs, /data-login-msg[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(dialogs, /setTimeout\(/);
  assert.match(page, /from '\.\.\/components\/qoder\/qoder-view\.js'/);
  assert.match(page, /from '\.\.\/components\/qoder\/qoder-dialogs\.js'/);
  assert.match(page, /createCheckinProviderController/);
  assert.match(page, /providerId: 'qoder'/);
  assert.match(page, /prefix: 'qoder'/);
  assert.match(page, /base: '\/checkin\/qoder'/);
  assert.match(page, /renderPage: renderQoderPage/);
  assert.match(page, /openAccountDialog: openQoderAccountDialog/);
  assert.match(page, /openLoginDialog: openQoderLoginDialog/);
  assert.doesNotMatch(page, /fetch\(/);
  // 通用控制器统一负责取数与动作，页面不再复制事件处理
  assert.match(controller, /\$\{base\}\/status/);
  assert.match(controller, /\$\{base\}\/logs/);
  assert.match(controller, /\$\{base\}\/login\/sites/);
  assert.match(controller, /\$\{base\}\/run`, \{ method: 'POST'/);
  assert.match(controller, /\$\{base\}\/accounts\/toggle`/);
  assert.match(controller, /\$\{base\}\/accounts\/rename`/);
  assert.match(controller, /\$\{base\}\/accounts\/delete`/);
  assert.match(controller, /promptAction\(/);
  assert.match(controller, /confirmAction\(/);
});

test('Qoder 前端接线：导航/标题/图标/样式/构建入口完整', () => {
  const main = read('src/admin/web/main.js');
  const state = read('src/admin/web/core/state.js');
  const icons = read('src/admin/web/core/icons.js');
  const css = read('src/admin/web/styles/qoder.css');
  assert.match(main, /renderCheckin/);
  assert.match(main, /next === 'checkin'/);
  assert.match(main, /import '\.\/styles\/qoder\.css'/);
  assert.match(main, /import '\.\/styles\/checkin\.css'/);
  assert.match(state, /checkin:\s*\['自动签到'/);
  assert.match(state, /\['checkin',\s*'自动签到',\s*'checkin'\]/);
  assert.match(icons, /qoder:/);
  assert.match(icons, /checkin:/);
  assert.match(css, /\.qoder-accounts-table/);
  assert.match(css, /\.qoder-log/);
  assert.match(css, /@media \(max-width:\s*760px\)/);
  assert.match(css, /prefers-color-scheme: dark|\[data-theme="dark"\]|\.dark /);
  // 页面文件/组件文件应作为独立模块存在
  for (const rel of [
    'src/admin/web/components/qoder/qoder-model.js',
    'src/admin/web/components/qoder/qoder-view.js',
    'src/admin/web/components/qoder/qoder-dialogs.js',
    'src/admin/web/pages/qoder.js',
    'src/admin/web/styles/qoder.css',
    'src/admin/web/pages/checkin.js',
    'src/admin/web/components/checkin/provider-registry.js',
    'src/admin/web/components/checkin/checkin-tabs.js',
    'src/admin/web/styles/checkin.css',
    'src/admin/web/components/checkin/doubao-view.js',
    'src/admin/web/pages/doubao-checkin.js',
    'src/admin/web/styles/doubao.css',
  ]) assert.equal(fs.existsSync(path.join(root, rel)), true, rel + ' 应存在');
  const registry = read('src/admin/web/components/checkin/provider-registry.js');
  const checkinPage = read('src/admin/web/pages/checkin.js');
  const tabs = read('src/admin/web/components/checkin/checkin-tabs.js');
  assert.match(registry, /CHECKIN_PROVIDER_VIEWS/);
  assert.match(registry, /id: 'qoder'/);
  assert.match(registry, /render: renderQoder/);
  assert.match(registry, /id: 'doubao'/);
  assert.match(registry, /render: renderDoubao/);
  assert.match(main, /import '\.\/styles\/doubao\.css'/);
  assert.match(checkinPage, /renderCheckinTabs\(/);
  assert.match(checkinPage, /active\.render\(body/);
  assert.match(checkinPage, /CHECKIN_PROVIDER_VIEWS/);
  assert.match(tabs, /data-checkin-provider/);
  assert.match(tabs, /role="tab"/);
});

test('Qoder 冒烟脚本覆盖：admin-ui-smoke 包含 Qoder 页签并检查页面渲染', () => {
  const smoke = read('scripts/admin-ui-smoke.mjs');
  assert.match(smoke, /\['checkin',\s*'自动签到'\]/);
  assert.match(smoke, /data-checkin-provider/);
  assert.match(smoke, /data-qoder-page|qoder-page/);
  assert.match(smoke, /data-doubao-page/);
  assert.match(smoke, /doubao/);
});
