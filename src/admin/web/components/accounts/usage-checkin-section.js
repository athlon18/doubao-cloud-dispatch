// 账号用量弹窗每日签到区块（纯渲染）：签到判断、奖励/连续/累计 KPI、自动检查信息与立即签到按钮。
import { esc, fmtInt, fmtTime } from '../../core/shared.js';
import { deriveCheckin } from '../../core/checkin.js';

export function autoInfoHtml(auto) {
  const rows = [];
  if (auto.at) rows.push([auto.status === 'done' ? '完成时间' : '最近检查', fmtTime(auto.at)]);
  if (auto.reasonLabel && auto.status === 'todo') rows.push(['暂停原因', auto.reasonLabel]);
  if (auto.error && auto.status === 'error') rows.push(['失败原因', auto.error]);
  if (auto.nextAttemptAt && ['done', 'none', 'todo', 'error', 'unknown'].includes(auto.status)) {
    rows.push([(auto.status === 'done' || auto.status === 'none' || auto.noTask) ? '下次自动检查' : '下次重试', fmtTime(auto.nextAttemptAt)]);
  }
  if (!rows.length) return '';
  return `<dl class="kv" style="margin-top:12px">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}

export function usageCheckinHtml(checkin, account, overview) {
  const auto = deriveCheckin({ quotaOverview: overview || null });
  const ck = checkin || auto.ck;
  if (!ck && !overview) return '';
  if (ck && !ck.ok) {
    if (ck.noTask === true) {
      return `<div class="usage-section checkin-card">
        <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><span class="badge">无签到活动</span></div>
        <div class="muted small">该账号当前没有「每日签到」活动，无需操作。</div>
      </div>`;
    }
    return `<div class="usage-section checkin-card">
      <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><div class="row" style="gap:6px"><span class="badge ${auto.status === 'error' ? 'danger' : 'warn'}">${esc(auto.pillText)}</span></div></div>
      <div class="alert warn">${esc(auto.error || ck.error || '暂时无法读取签到状态')}</div>
      ${autoInfoHtml(auto)}
    </div>`;
  }
  const done = ck?.checkedInToday === true || auto.status === 'done';
  const rewardAmount = auto.rewardAmount ?? ck?.rewardAmount ?? null;
  const continuousDays = ck?.continuousDays ?? null;
  const totalRewardAmount = ck?.totalRewardAmount ?? null;
  const claimable = auto.status === 'claimable';
  const unavailable = auto.status === 'none';
  const autoState = auto.auto?.state || '';
  const isError = auto.status === 'error';
  const badgeCls = done ? 'ok' : (claimable ? 'brand' : (isError ? 'danger' : 'warn'));
  const badgeText = done ? '今日已签到' : (claimable ? '今日可签 · 待自动领取' : (auto.noTask ? '无签到活动' : (unavailable ? '今日暂不可领' : auto.pillText)));
  const accId = account?.id || '';
  let actionHtml = '';
  if (done) {
    actionHtml = '<button class="btn sm" type="button" disabled>今日已签到</button>';
  } else if (auto.authInvalid || autoState === 'auth_invalid') {
    actionHtml = '<span class="muted small">请先扫码续期恢复登录态</span>';
  } else if (claimable) {
    actionHtml = `<button class="btn sm primary" type="button" data-action="checkin-now" data-id="${esc(accId)}">立即签到</button>`;
  } else if (autoState === 'claim_rejected' || autoState === 'failed') {
    actionHtml = `<button class="btn sm" type="button" data-action="checkin-now" data-id="${esc(accId)}">重试签到</button>`;
  } else if (unavailable) {
    actionHtml = `<button class="btn sm" type="button" data-action="checkin-now" data-id="${esc(accId)}">立即检查</button>`;
  } else {
    actionHtml = `<button class="btn sm" type="button" data-action="checkin-now" data-id="${esc(accId)}">立即检查</button>`;
  }
  return `<div class="usage-section checkin-card">
    <div class="usage-section-head">
      <div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div>
      <div class="row" style="gap:6px"><span class="badge ${badgeCls}">${esc(badgeText)}</span></div>
    </div>
    <div class="usage-kpis">
      <div class="usage-kpi"><div class="k">签到判断</div><div class="v" style="font-size:13.5px">${esc(auto.pillText)}</div></div>
      <div class="usage-kpi"><div class="k">本次奖励</div><div class="v">${fmtInt(rewardAmount)}<small> 额度</small></div></div>
      <div class="usage-kpi"><div class="k">连续签到</div><div class="v">${fmtInt(continuousDays)}<small> 天</small></div></div>
      <div class="usage-kpi"><div class="k">累计签到奖励</div><div class="v">${fmtInt(totalRewardAmount)}</div></div>
    </div>
    ${autoInfoHtml(auto)}
    ${claimable ? '<div class="alert" style="margin-top:12px">这个账号今天可签，后台会自动用纯 HTTP 脱机签名完成签到；也可以点下方「立即签到」马上触发一次。</div>' : ''}
    ${isError && auto.error ? `<div class="alert warn" style="margin-top:12px">${esc(auto.error)}</div>` : ''}
    <div class="checkin-actions">
      <span class="muted small">${ck?.lastCheckinDate ? '上次签到：' + esc(ck.lastCheckinDate) : '暂无签到记录'}</span>
      ${actionHtml}
    </div>
  </div>`;
}
