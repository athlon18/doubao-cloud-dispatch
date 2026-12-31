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
  return {
    today: '2027-01-02', now: '2027-01-02 10:05:00', timezone: 'Asia/Shanghai', cron: '0 10 * * *',
    api_base: 'https://openapi.qoder.com.cn', running: false,
    accounts: [
      {
        name: 'pat-main', nickname: '主账号', realm: 'cn', realm_name: '国内版', mode: 'pat', mode_name: 'PAT 令牌',
        source: 'pat', credential: 'pt-123***cdef', uid: 'u-1', disabled: false, today_done: true,
        state: { last_status: 'CLAIMED', last_message: '领取成功', last_attempt: '2027-01-02 10:00:05', last_quota: '套餐剩余 90/100', total_success: 12, consecutive_failures: 0 },
      },
      {
        name: 'dev-<b>x</b>', nickname: '', realm: 'intl', realm_name: '国际版', mode: 'device', mode_name: '网页登录',
        source: 'oauth', credential: 'dt-abc***mnop', uid: '', disabled: false, today_done: false,
        state: { last_status: 'BLOCKED', last_message: '同设备已领 <script>alert(1)</script>', last_attempt: '2027-01-02 10:00:12', consecutive_failures: 0 },
      },
      {
        name: 'off-acc', nickname: '', realm: 'cn', realm_name: '国内版', mode: 'token', mode_name: '短期令牌',
        source: 'manual', credential: 'jt-abc***mnop', uid: '', disabled: true, today_done: false,
        state: { last_status: 'FAILED', last_message: '失败', last_attempt: '2027-01-02 09:00:00', consecutive_failures: 3, total_success: 1 },
      },
    ],
    results: [
      { account: 'pat-main', status: 'CLAIMED', message: '领取成功', credits: 100, quota: '套餐剩余 90/100', at: '2027-01-02 10:00:05' },
      { account: 'dev-<b>x</b>', status: 'BLOCKED', message: '同设备已领 <img onerror=1>', credits: 0, quota: '', at: '2027-01-02 10:00:12' },
    ],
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

test('Qoder 页面视图：统计卡、账号表、最近结果、日志与转义（无 XSS）', () => {
  const html = renderQoderPage({ status: sampleStatus({ running: true }), logs: '2027-01-02 INFO 签到完成\n第二行 <script>x</script>' });
  assert.ok(html.includes('data-qoder-page'));
  assert.ok(html.includes('正在执行签到'), 'running 时显示执行中提示');
  assert.ok(html.includes('Qoder 账号'));
  assert.ok(html.includes('今日已完成'));
  assert.ok(html.includes('调度计划'));
  assert.ok(html.includes('0 10 * * *'));
  assert.ok(html.includes('Asia/Shanghai'));
  assert.ok(html.includes('https://openapi.qoder.com.cn'));
  assert.ok(html.includes('立即签到'));
  assert.ok(html.includes('扫码添加账号'));
  assert.ok(html.includes('添加 PAT'));
  // 账号行与操作按钮
  assert.ok(html.includes('data-qoder-account="pat-main"'));
  assert.ok(html.includes('data-qoder-action="run" data-name="pat-main"'));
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

test('Qoder 前端组件化契约：纯视图/控制器/弹窗分层，不跨层直接取数', () => {
  const model = read('src/admin/web/components/qoder/qoder-model.js');
  const view = read('src/admin/web/components/qoder/qoder-view.js');
  const dialogs = read('src/admin/web/components/qoder/qoder-dialogs.js');
  const page = read('src/admin/web/pages/qoder.js');
  assert.doesNotMatch(model, /\bdocument\b|\bfetch\(|\bapi\(/);
  assert.doesNotMatch(view, /\bdocument\b|\bfetch\(|\bapi\(|\baddEventListener\b/);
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
  assert.match(page, /const base = '\/checkin\/qoder'/);
  assert.match(page, /\$\{base\}\/status/);
  assert.match(page, /\$\{base\}\/logs/);
  assert.match(page, /\$\{base\}\/login\/sites/);
  assert.match(page, /openQoderAccountDialog\(/);
  assert.match(page, /openQoderLoginDialog\(/);
  assert.match(page, /\$\{base\}\/run`, \{ method: 'POST'/);
  assert.match(page, /\$\{base\}\/accounts\/toggle`/);
  assert.match(page, /\$\{base\}\/accounts\/rename`/);
  assert.match(page, /\$\{base\}\/accounts\/delete`/);
  assert.match(page, /promptAction\(/);
  assert.match(page, /confirmAction\(/);
  assert.match(page, /state\.tab === 'checkin' && state\.checkinProvider === 'qoder'/);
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
