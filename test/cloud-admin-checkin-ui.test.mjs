import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkinSource = fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'core', 'checkin.js'), 'utf8');
const usageDialogSource = fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'dialogs', 'account-usage.js'), 'utf8');
const usageSectionsSource = fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'components', 'accounts', 'usage-checkin-section.js'), 'utf8');
const frontendSource = [
  checkinSource, usageDialogSource, usageSectionsSource,
  fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'components', 'account-card.js'), 'utf8'),
  fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'components', 'accounts', 'quota-block.js'), 'utf8'),
  fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'components', 'accounts', 'account-pool-summary.js'), 'utf8'),
  fs.readFileSync(path.join(root, 'src', 'admin', 'web', 'components', 'version-center', 'version-monitor-panel.js'), 'utf8'),
].join('\n');

function extractFn(source, name, nextMarker) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start > -1, `${name} not found in frontend module`);
  const end = source.indexOf(nextMarker, start);
  assert.ok(end > start, `${name} end marker not found`);
  return source.slice(start, end);
}

const deriveCheckin = new Function('return ' + extractFn(checkinSource, 'deriveCheckin', 'function quotaOverviewParts').trim())();
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : '—');
const esc = (v) => String(v ?? '');
const autoInfoHtml = new Function('esc', 'fmtTime', 'return ' + extractFn(usageSectionsSource, 'autoInfoHtml', 'export function usageCheckinHtml').trim())(esc, fmtTime);

const overview = (patch = {}) => ({
  quotaOverview: {
    fetchedAt: '2026-12-23T01:00:00.000Z',
    checkin: { ok: true, checkedInToday: false, claimable: null, ...(patch.checkin || {}) },
    checkinAuto: patch.auto === undefined ? null : patch.auto,
    checkinPending: patch.pending === true,
    checkinPausedReason: patch.pausedReason || '',
    ...(patch.extra || {}),
  },
});

test('后台自动签到 UI：状态推导覆盖可签/已签/无活动/暂不可领/失败重试/提交被拒/上限/脱机未启用', () => {
  const claimable = deriveCheckin(overview({ checkin: { claimable: true } }));
  assert.equal(claimable.status, 'claimable');
  assert.equal(claimable.pillText, '今日可签 · 待自动领取');

  const done = deriveCheckin(overview({ checkin: { checkedInToday: true, continuousDays: 3, rewardAmount: 200 }, auto: { state: 'already', ok: true, rewardAmount: 200, at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T16:05:00.000Z' } }));
  assert.equal(done.status, 'done');
  assert.equal(done.pillText, '今日已签到 · 连续3天');
  assert.equal(done.rewardAmount, 200);

  const noTask = deriveCheckin(overview({ checkin: { ok: false, noTask: true, error: '该账号当前没有「每日签到」活动' } }));
  assert.equal(noTask.status, 'none');
  assert.equal(noTask.pillText, '无签到活动');

  const unavailable = deriveCheckin(overview({ checkin: { claimable: false }, auto: { state: 'unavailable', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T16:05:00.000Z' } }));
  assert.equal(unavailable.status, 'none');
  assert.equal(unavailable.pillText, '今日暂不可领');

  const failed = deriveCheckin(overview({ checkin: { claimable: true }, pending: true, auto: { state: 'failed', error: '脱机签到异常: timeout', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T01:05:00.000Z' } }));
  assert.equal(failed.status, 'error');
  assert.equal(failed.pillText, '签到失败 · 待重试');
  assert.ok(failed.pillTitle.includes('下次重试'));

  const rejected = deriveCheckin(overview({ checkin: { claimable: true }, auto: { state: 'claim_rejected', error: '签到提交被上游拒绝（710010702）', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T16:05:00.000Z' } }));
  assert.equal(rejected.status, 'error');
  assert.equal(rejected.pillText, '签到提交被拒');
  assert.equal(rejected.error, '签到提交被上游拒绝（710010702）');

  const capped = deriveCheckin(overview({ checkin: { claimable: true }, auto: { state: 'claim_capped', error: '今日签到提交已达 2 次上限，明天自动重试', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T16:05:00.000Z' } }));
  assert.equal(capped.status, 'todo');
  assert.equal(capped.pillText, '今日提交已达上限');

  const noDriver = deriveCheckin(overview({ checkin: { claimable: true }, auto: { state: 'driver_unavailable', error: '脱机签到驱动未启用', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T16:05:00.000Z' } }));
  assert.equal(noDriver.status, 'error');
  assert.equal(noDriver.pillText, '脱机签到未启用');

  const paused = deriveCheckin(overview({ checkin: { claimable: true }, pending: true, pausedReason: 'account_cooling', auto: { state: 'paused', reason: 'account_cooling', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T01:02:00.000Z' } }));
  assert.equal(paused.status, 'todo');
  assert.ok(paused.pillText.includes('账号冷却中'));

  const authInvalid = deriveCheckin(overview({ checkin: { ok: false, authInvalid: true, error: '登录态失效' } }));
  assert.equal(authInvalid.status, 'error');
  assert.equal(authInvalid.pillText, '登录态失效');

  const readFailed = deriveCheckin(overview({ checkin: { ok: false, error: 'overview timeout' } }));
  assert.equal(readFailed.status, 'error');
  assert.equal(readFailed.pillText, '签到状态读取失败');
  assert.equal(readFailed.pillTitle, 'overview timeout');
});

test('后台自动签到 UI：失败状态在积分·Token 弹窗里展示失败原因与下次重试时间', () => {
  const failed = deriveCheckin(overview({ checkin: { claimable: true }, pending: true, auto: { state: 'failed', error: '脱机签到异常: timeout', at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T01:05:00.000Z' } }));
  const out = autoInfoHtml(failed);
  assert.ok(out.includes('失败原因'));
  assert.ok(out.includes('脱机签到异常: timeout'));
  assert.ok(out.includes('下次重试'));
  assert.ok(out.includes('最近检查'));
  const done = deriveCheckin(overview({ checkin: { checkedInToday: true }, auto: { state: 'already', ok: true, at: '2026-12-23T01:00:00.000Z', nextAttemptAt: '2026-12-23T16:05:00.000Z' } }));
  const doneHtml = autoInfoHtml(done);
  assert.ok(doneHtml.includes('下次自动检查'));
  assert.ok(!doneHtml.includes('下次重试'));
});

test('后台自动签到 UI：账号卡片与弹窗都接入手动触发/刷新入口', () => {
  assert.ok(frontendSource.includes('data-action="checkin-now"'));
  assert.ok(frontendSource.includes('async function triggerCheckinNow(id, btn)'));
  assert.ok(frontendSource.includes("api('/accounts/' + encodeURIComponent(id) + '/checkin'"));
  assert.ok(frontendSource.includes("$('#accountUsageBody').addEventListener('click'"));
  assert.ok(frontendSource.includes('立即签到') && frontendSource.includes('重试签到') && frontendSource.includes('立即检查'));
  assert.ok(frontendSource.includes('data-action="refresh-account"'));
  assert.ok(frontendSource.includes("loadAccountUsage(state.accountId, { refresh: true })") || frontendSource.includes("loadAccountUsage(usageDialogState.accountId, { refresh: true })"));
});

test('后台自动签到 UI：停用账号仍显示检查/签到按钮，并标注后台继续自动签到', async () => {
  const { renderAccountCard } = await import('../src/admin/web/components/account-card.js');
  const baseAccount = {
    id: 'acc_off', label: '停用账号', enabled: false, primary: false, priority: 1,
    hasSession: true, surface: 'mac-client', profile: 'mac', routes: [], stats: null, usage: null,
    quotaOverview: null,
  };
  const unknownHtml = renderAccountCard(baseAccount, { index: 0, total: 1, checked: false });
  assert.ok(unknownHtml.includes('data-action="checkin-now"'));
  assert.ok(unknownHtml.includes('检查签到'));
  assert.ok(unknownHtml.includes('停用仅停止网关路由与请求，后台仍会自动签到'));
  const claimableHtml = renderAccountCard({
    ...baseAccount,
    quotaOverview: { quotaOk: true, totalRemaining: 100, summaries: [], checkin: { ok: true, checkedInToday: false, claimable: true } },
  }, { index: 0, total: 1, checked: false });
  assert.ok(claimableHtml.includes('data-action="checkin-now"'));
  assert.ok(claimableHtml.includes('立即签到'));
  const doneHtml = renderAccountCard({
    ...baseAccount,
    quotaOverview: { quotaOk: true, totalRemaining: 100, summaries: [], checkin: { ok: true, checkedInToday: true } },
  }, { index: 0, total: 1, checked: false });
  assert.ok(!doneHtml.includes('data-action="checkin-now"'));
});