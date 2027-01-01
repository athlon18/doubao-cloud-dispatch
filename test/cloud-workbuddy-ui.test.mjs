import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WORKBUDDY_STATUS_META, workbuddyStatusMeta, workbuddySummary, workbuddyExpiresText,
} from '../src/admin/web/components/workbuddy/workbuddy-model.js';
import {
  renderWorkBuddyAccountRows, renderWorkBuddyResultRows, renderWorkBuddyPage,
} from '../src/admin/web/components/workbuddy/workbuddy-view.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function sampleStatus(overrides = {}) {
  return {
    provider: 'workbuddy', today: '2027-01-01', now: '2027-01-01 12:00:00', timezone: 'Asia/Shanghai',
    running: false,
    schedule: { reset_at: '00:00', run_at: '00:05', driver: 'hub', timezone: 'Asia/Shanghai', account_gap_seconds: 5 },
    stats: { total: 3, enabled: 2, today_done: 1, needs_login: 0, failed: 0 },
    last_manual: { at: '2027-01-01 12:00:01' }, last_scheduled: { at: '2027-01-01 00:05:12' },
    accounts: [
      {
        name: '主号', region: 'cn', region_name: 'WorkBuddy 国内版', source: 'manual', source_name: '手动令牌',
        credential: 'tok-12***cdef', nickname: '小明', user_id: 'u-1', disabled: false, today_done: true,
        state: {
          last_status: 'CLAIMED', last_message: '签到成功 +15 积分（连续 3 天）', last_attempt: '2027-01-01 12:00:01',
          last_reward: 15, streak_days: 3, last_balance: 120, total_success: 8, consecutive_failures: 0,
        },
      },
      {
        name: 'intl-<b>x</b>', region: 'intl', region_name: 'WorkBuddy 国际版', source: 'oauth', source_name: '网页授权',
        credential: 'tok-ab***mnop', nickname: '', user_id: '', disabled: false, today_done: false,
        state: { last_status: 'NEEDS_LOGIN', last_message: '登录已失效 <script>alert(1)</script>', last_attempt: '2027-01-01 00:05:10', total_success: 2, consecutive_failures: 1 },
      },
      {
        name: 'off-acc', region: 'cn', region_name: 'WorkBuddy 国内版', source: 'manual', source_name: '手动令牌',
        credential: 'tok-of***mnop', nickname: '', user_id: '', disabled: true, today_done: false,
        state: { last_status: 'FAILED', last_message: '失败', last_attempt: '2027-01-01 09:00:00', total_success: 1, consecutive_failures: 2 },
      },
    ],
    results: [
      { account: '主号', region: 'cn', region_name: 'WorkBuddy 国内版', status: 'CLAIMED', message: '签到成功', credit: 15, balance: 120, at: '2027-01-01 12:00:01' },
      { account: 'intl-<b>x</b>', region: 'intl', region_name: 'WorkBuddy 国际版', status: 'NEEDS_LOGIN', message: '登录已失效 <img onerror=1>', credit: 0, balance: null, at: '2027-01-01 12:00:12' },
    ],
    ...overrides,
  };
}

test('WorkBuddy 视图模型：状态映射、汇总指标与有效期格式化', () => {
  assert.equal(WORKBUDDY_STATUS_META.CLAIMED.label, '已领取');
  assert.equal(WORKBUDDY_STATUS_META.ALREADY_CLAIMED.label, '今日已签');
  assert.equal(WORKBUDDY_STATUS_META.NO_ACTIVITY.tone, 'warn');
  assert.equal(WORKBUDDY_STATUS_META.NEEDS_LOGIN.tone, 'danger');
  assert.equal(WORKBUDDY_STATUS_META.FAILED.tone, 'danger');
  assert.equal(WORKBUDDY_STATUS_META.DRY_RUN.label, '预演');
  assert.equal(workbuddyStatusMeta('WHATEVER').label, 'WHATEVER');
  assert.equal(workbuddyStatusMeta('').label, '未执行');
  const s = workbuddySummary(sampleStatus());
  assert.equal(s.total, 3);
  assert.equal(s.enabled, 2);
  assert.equal(s.disabled, 1);
  assert.equal(s.done, 1);
  assert.equal(s.needsLogin, 1);
  assert.equal(s.failed, 0, '停用账号的失败不纳入失败统计');
  assert.equal(s.pending, 1);
  assert.equal(s.lastAttempt, '2027-01-01 12:00:01');
  assert.equal(workbuddyExpiresText(''), '');
  assert.equal(workbuddyExpiresText('not-a-date'), 'not-a-date');
  assert.match(workbuddyExpiresText('2027-01-01T04:00:00Z'), /^2027-01-01 \d{2}:\d{2}:\d{2}$/);
});

test('WorkBuddy 页面视图：统计卡、账号表、最近结果、日志与转义（无 XSS）', () => {
  const html = renderWorkBuddyPage({
    status: sampleStatus({ running: true }),
    logs: '2027-01-01 INFO 签到完成\n第二行 <script>x</script>',
  });
  assert.ok(html.includes('data-workbuddy-page'));
  assert.ok(html.includes('正在执行 WorkBuddy 签到'));
  assert.ok(html.includes('WorkBuddy 账号'));
  assert.ok(html.includes('今日已完成'));
  assert.ok(html.includes('调度计划'));
  assert.ok(html.includes('00:05'));
  assert.ok(html.includes('00:00 换日'));
  assert.ok(html.includes('通用调度器'));
  assert.ok(html.includes('Asia/Shanghai'));
  assert.ok(html.includes('立即签到'));
  assert.ok(html.includes('网页登录添加'));
  assert.ok(html.includes('手动添加令牌'));
  assert.ok(html.includes('data-workbuddy-account="主号"'));
  assert.ok(html.includes('data-workbuddy-action="run" data-name="主号"'));
  assert.ok(html.includes('data-workbuddy-action="login" data-region="intl" data-name="intl-&lt;b&gt;x&lt;/b&gt;"'));
  assert.ok(html.includes('data-workbuddy-action="toggle" data-name="主号" data-disabled="1"'));
  assert.ok(html.includes('data-workbuddy-action="rename" data-name="主号"'));
  assert.ok(html.includes('data-workbuddy-action="delete" data-name="主号"'));
  assert.ok(html.includes('已停用'));
  assert.ok(html.includes('WorkBuddy 国内版'));
  assert.ok(html.includes('WorkBuddy 国际版'));
  assert.ok(html.includes('网页授权'));
  assert.ok(html.includes('手动令牌'));
  assert.ok(html.includes('tok-12***cdef'));
  assert.ok(html.includes('今日已完成'));
  assert.ok(html.includes('需重新登录'));
  assert.ok(html.includes('+15 积分'));
  assert.ok(html.includes('累计 8 次'));
  assert.ok(html.includes('连败 2'));
  assert.ok(html.includes('复制日志'));
  // XSS 转义
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!html.includes('<img onerror=1>'));
  assert.ok(html.includes('&lt;img onerror=1&gt;'));
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(html.includes('data-workbuddy-logs'));
  assert.ok(html.includes('签到成功'));
});

test('WorkBuddy 页面视图：空态与日志兼容字符串/数组/空值', () => {
  const empty = renderWorkBuddyPage({
    status: {
      today: '2027-01-01', timezone: 'Asia/Shanghai',
      schedule: { reset_at: '00:00', run_at: '00:05', driver: 'hub' },
      accounts: [], results: [],
    },
    logs: '',
  });
  assert.ok(empty.includes('还没有 WorkBuddy 账号'));
  assert.ok(empty.includes('暂无执行记录'));
  assert.ok(empty.includes('暂无运行日志'));
  const fromArray = renderWorkBuddyPage({ status: sampleStatus(), logs: ['第一行', '第二行'] });
  assert.ok(fromArray.includes('第一行\n第二行'));
  const fromString = renderWorkBuddyPage({ status: sampleStatus(), logs: '字符串日志' });
  assert.ok(fromString.includes('字符串日志'));
  assert.equal(renderWorkBuddyAccountRows([]).length, 0);
  assert.equal(renderWorkBuddyResultRows([]).length, 0);
});

test('WorkBuddy 前端组件化契约：纯视图/控制器/弹窗分层，不跨层直接取数', () => {
  const model = read('src/admin/web/components/workbuddy/workbuddy-model.js');
  const view = read('src/admin/web/components/workbuddy/workbuddy-view.js');
  const dialogs = read('src/admin/web/components/workbuddy/workbuddy-dialogs.js');
  const page = read('src/admin/web/pages/workbuddy.js');
  assert.doesNotMatch(model, /\bdocument\b|\bfetch\(|\bapi\(/);
  assert.doesNotMatch(view, /\bdocument\b|\bfetch\(|\bapi\(|\baddEventListener\b/);
  assert.doesNotMatch(dialogs, /\bfetch\(|\bapi\(/);
  assert.match(dialogs, /export function openWorkBuddyAccountDialog/);
  assert.match(dialogs, /export function openWorkBuddyLoginDialog/);
  assert.match(dialogs, /role="alert"/);
  assert.match(dialogs, /setAttribute\('aria-modal', 'true'\)/);
  assert.match(dialogs, /setAttribute\('aria-labelledby', 'workbuddyAccountDialogTitle'\)/);
  assert.match(dialogs, /setAttribute\('aria-labelledby', 'workbuddyLoginDialogTitle'\)/);
  assert.match(dialogs, /data-login-badge/);
  assert.match(dialogs, /data-login-msg[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(dialogs, /setTimeout\(/);
  assert.match(dialogs, /initialRegion/);
  assert.match(dialogs, /initialName/);
  assert.match(page, /from '\.\.\/components\/workbuddy\/workbuddy-view\.js'/);
  assert.match(page, /from '\.\.\/components\/workbuddy\/workbuddy-dialogs\.js'/);
  assert.match(page, /const base = '\/checkin\/workbuddy'/);
  assert.match(page, /\$\{base\}\/status/);
  assert.match(page, /\$\{base\}\/logs/);
  assert.match(page, /\$\{base\}\/login\/sites/);
  assert.match(page, /\$\{base\}\/login\/start/);
  assert.match(page, /openWorkBuddyAccountDialog\(/);
  assert.match(page, /openWorkBuddyLoginDialog\(/);
  assert.match(page, /\$\{base\}\/run`, \{ method: 'POST'/);
  assert.match(page, /\$\{base\}\/accounts\/toggle`/);
  assert.match(page, /\$\{base\}\/accounts\/rename`/);
  assert.match(page, /\$\{base\}\/accounts\/delete`/);
  assert.match(page, /promptAction\(/);
  assert.match(page, /confirmAction\(/);
  assert.match(page, /state\.tab === 'checkin' && state\.checkinProvider === 'workbuddy'/);
});

test('WorkBuddy 前端接线：注册表/图标/样式/构建入口完整且不改核心页面', () => {
  const main = read('src/admin/web/main.js');
  const icons = read('src/admin/web/core/icons.js');
  const css = read('src/admin/web/styles/workbuddy.css');
  const registry = read('src/admin/web/components/checkin/provider-registry.js');
  const checkinPage = read('src/admin/web/pages/checkin.js');
  const tabs = read('src/admin/web/components/checkin/checkin-tabs.js');
  assert.match(main, /import '\.\/styles\/workbuddy\.css'/);
  assert.match(icons, /workbuddy:/);
  assert.match(css, /\.workbuddy-accounts-table/);
  assert.match(css, /\.workbuddy-log/);
  assert.match(css, /@media \(max-width:\s*760px\)/);
  assert.match(css, /\[data-theme="dark"\]/);
  assert.match(registry, /id: 'workbuddy'/);
  assert.match(registry, /title: 'WorkBuddy 签到'/);
  assert.match(registry, /render: renderWorkBuddy/);
  assert.match(registry, /icon: 'workbuddy'/);
  assert.match(registry, /id: 'qoder'/);
  assert.match(registry, /id: 'doubao'/);
  assert.match(checkinPage, /renderCheckinTabs\(/);
  assert.match(checkinPage, /active\.render\(body/);
  assert.match(tabs, /data-checkin-provider/);
  for (const rel of [
    'src/admin/web/components/workbuddy/workbuddy-model.js',
    'src/admin/web/components/workbuddy/workbuddy-view.js',
    'src/admin/web/components/workbuddy/workbuddy-dialogs.js',
    'src/admin/web/pages/workbuddy.js',
    'src/admin/web/styles/workbuddy.css',
    'src/admin/web/pages/checkin.js',
    'src/admin/web/components/checkin/provider-registry.js',
    'src/admin/web/components/checkin/checkin-tabs.js',
  ]) assert.equal(fs.existsSync(path.join(root, rel)), true, rel + ' 应存在');
});

test('WorkBuddy 冒烟脚本覆盖：admin-ui-smoke 包含 WorkBuddy 页签并检查渲染与弹窗', () => {
  const smoke = read('scripts/admin-ui-smoke.mjs');
  assert.match(smoke, /workbuddy/);
  assert.match(smoke, /data-checkin-provider="workbuddy"|data-workbuddy-page/);
});
