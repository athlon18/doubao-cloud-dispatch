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

test('WorkBuddy 前端组件化契约：通用签到视图/控制器 + 薄弹窗适配，平台页不复制取数与动作', () => {
  const model = read('src/admin/web/components/workbuddy/workbuddy-model.js');
  const view = read('src/admin/web/components/workbuddy/workbuddy-view.js');
  const dialogs = read('src/admin/web/components/workbuddy/workbuddy-dialogs.js');
  const page = read('src/admin/web/pages/workbuddy.js');
  const controller = read('src/admin/web/pages/checkin-provider-controller.js');
  const generic = read('src/admin/web/components/checkin/generic-checkin-view.js');
  const contract = read('src/admin/web/components/checkin/provider-contract.js');
  assert.doesNotMatch(model, /\bdocument\b|\bfetch\(|\bapi\(/);
  assert.doesNotMatch(view, /\bdocument\b|\bfetch\(|\bapi\(|\baddEventListener\b/);
  assert.doesNotMatch(dialogs, /\bfetch\(|\bapi\(/);
  assert.match(view, /renderCheckinProviderPage/);
  assert.match(view, /from '\.\.\/checkin\/generic-checkin-view\.js'/);
  assert.match(generic, /export function renderCheckinProviderPage/);
  assert.match(generic, /normalizeCheckinStatus/);
  assert.match(contract, /export function defineCheckinProvider/);
  assert.match(contract, /export function normalizeCheckinStatus/);
  assert.match(controller, /createCheckinProviderController/);
  assert.match(controller, /api\(`\$\{base\}\/status`\)/);
  assert.match(controller, /api\(`\$\{base\}\/logs`\)/);
  assert.match(controller, /api\(`\$\{base\}\/run`, \{ method: 'POST'/);
  assert.match(controller, /api\(`\$\{base\}\/accounts\/toggle`/);
  assert.match(controller, /api\(`\$\{base\}\/accounts\/rename`/);
  assert.match(controller, /api\(`\$\{base\}\/accounts\/delete`/);
  assert.match(controller, /promptAction\(/);
  assert.match(controller, /confirmAction\(/);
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
  assert.match(dialogs, /www\.workbuddy\.cn/);
  assert.match(dialogs, /WorkBuddy 国内版（www\.workbuddy\.cn）/);
  assert.match(page, /from '\.\.\/components\/workbuddy\/workbuddy-view\.js'/);
  assert.match(page, /from '\.\.\/components\/workbuddy\/workbuddy-dialogs\.js'/);
  assert.match(page, /createCheckinProviderController/);
  assert.match(page, /providerId: 'workbuddy'/);
  assert.match(page, /prefix: 'workbuddy'/);
  assert.match(page, /base: '\/checkin\/workbuddy'/);
  assert.match(page, /openAccountDialog: openWorkBuddyAccountDialog/);
  assert.match(page, /openLoginDialog: openWorkBuddyLoginDialog/);
  assert.ok(page.split('\n').length < 30, 'WorkBuddy 页面应保持薄适配，不复制取数与事件逻辑');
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
  assert.match(registry, /defineCheckinProvider/);
  assert.match(registry, /capabilities: FULL_ACCOUNT_CAPS/);
  assert.match(main, /import '\.\/styles\/checkin-provider\.css'/);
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
    'src/admin/web/components/checkin/provider-contract.js',
    'src/admin/web/components/checkin/generic-checkin-view.js',
    'src/admin/web/pages/checkin-provider-controller.js',
    'src/admin/web/styles/checkin-provider.css',
  ]) assert.equal(fs.existsSync(path.join(root, rel)), true, rel + ' 应存在');
});

test('WorkBuddy 冒烟脚本覆盖：admin-ui-smoke 包含 WorkBuddy 页签并检查渲染与弹窗', () => {
  const smoke = read('scripts/admin-ui-smoke.mjs');
  assert.match(smoke, /workbuddy/);
  assert.match(smoke, /data-checkin-provider="workbuddy"|data-workbuddy-page/);
});

test('通用签到视图：标准账号 facts / 活动详情 / 余额资源包完整展示且转义', async () => {
  const { normalizeCheckinStatus, defineCheckinProvider } = await import('../src/admin/web/components/checkin/provider-contract.js');
  const status = sampleStatus({
    title: 'WorkBuddy 签到',
    brand: 'WorkBuddy',
    capabilities: {
      accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
      dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
    },
    ui: {
      brand: 'WorkBuddy', account_label: 'WorkBuddy 账号',
      account_description: '腾讯 WorkBuddy 每日签到',
      account_empty_text: '还没有 WorkBuddy 账号。',
    },
    accounts: [{
      id: 'ms猫屋', name: 'ms猫屋', nickname: 'ms猫屋', region: 'cn', region_name: 'WorkBuddy 国内版',
      source_name: '网页授权', credential: 'tok-12***cdef', disabled: false, today_done: true,
      status_code: 'ALREADY_CLAIMED', status_label: '今日已签', status_tone: 'ok',
      status_message: '今日已签到 +100 积分', last_attempt: '2027-01-01 07:07:26',
      last_reward: 100, streak_days: 2, balance: 500, total_success: 1, consecutive_failures: 0,
      facts: [
        { label: '账号类型', value: '个人版' },
        { label: '手机号', value: '186****1989' },
        { label: '令牌', value: '有效至 2027-01-02 08:00:00' },
      ],
      activity: {
        activity_name: 'Buddy应用', theme_name: 'Buddy加油站', season: 10,
        start_time: '2026-09-30 00:00:00', end_time: '2027-12-31 23:59:59',
        today_credit: 100, daily_credit: 100, tomorrow_credit: 100,
        cumulative_days: 9, streak_days: 2, total_credits: 300, bonus_credit: 20,
        next_streak_day: 7, streak_bonus_days: 3, streak_bonus_credit: 30,
        week_checkin_days: 2, week_progress: [true, true, false, false, false, false, false],
        checkin_dates: ['2026-12-31', '2027-01-01'], claim_button_text: '立即领取',
      },
      balance_detail: {
        remaining: 500, total: 500, count: 1, totalDosage: 1526,
        packages: [{ name: 'Buddy AI个人体验版', remaining: 500, total: 500, cycle_end: '2027-02-01', status: 'active' }],
      },
      state: { last_status: 'ALREADY_CLAIMED', last_message: '今日已签到 +100 积分', last_reward: 100, total_success: 1 },
    }],
    results: [{ account: 'ms猫屋', region_name: 'WorkBuddy 国内版', status: 'ALREADY_CLAIMED', message: '今日已签到', credit: 100, balance: 500, refreshed: true }],
  });
  const html = renderWorkBuddyPage({ status, logs: 'ok' });
  assert.ok(html.includes('data-workbuddy-details-row="ms猫屋"'));
  assert.ok(html.includes('展开详情：活动：Buddy应用 · 余额 500/500'));
  assert.ok(html.includes('个人版'));
  assert.ok(html.includes('186****1989'));
  assert.ok(html.includes('有效至 2027-01-02 08:00:00'));
  assert.ok(html.includes('Buddy加油站'));
  assert.ok(html.includes('第 10 季'));
  assert.ok(html.includes('累计签到'));
  assert.ok(html.includes('9 天'));
  assert.ok(html.includes('下一连续节点'));
  assert.ok(html.includes('第 7 天'));
  assert.ok(html.includes('本周进度'));
  assert.equal((html.match(/checkin-week-dots/g) || []).length >= 1, true);
  assert.ok(html.includes('余额与资源包'));
  assert.ok(html.includes('Buddy AI个人体验版'));
  assert.ok(html.includes('500 / 500'));
  assert.ok(html.includes('累计消耗 1526'));
  assert.ok(html.includes('已自动续期令牌'));
  assert.ok(html.includes('+100 积分'));

  const normalized = normalizeCheckinStatus(status);
  assert.equal(normalized.summary.enabled, 1);
  assert.equal(normalized.summary.done, 1);
  assert.equal(normalized.capabilities.copy_logs, true);
  assert.throws(() => defineCheckinProvider({ id: 'x' }), /缺少 title/);
  assert.throws(() => defineCheckinProvider({ id: 'x', title: 'X', short_title: 'X', description: 'x', icon: 'x' }), /缺少 render/);
  const def = defineCheckinProvider({
    id: 'future', title: 'Future 签到', short_title: 'Future', description: 'x', icon: 'check',
    capabilities: { run: true }, render: () => '',
  });
  assert.equal(def.capabilities.run, true);
  assert.equal(def.capabilities.oauth_login, false);
});
