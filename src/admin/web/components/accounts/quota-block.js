// 账号卡片额度区块组件（纯渲染）：可用额度、套餐分项、签到状态与手动签到/检查按钮。
import { esc, fmtTime, fmtInt } from '../../core/shared.js';
import { quotaOverviewParts } from '../../core/checkin.js';

export function renderQuotaBlock(a) {
  const qp = quotaOverviewParts(a);
  const subHtml = [
    qp.planName ? `<span class="quota-plan-pill">${esc(qp.planName)}</span>` : '',
    ...qp.summaries.map((sm) => `<span class="quota-sub-item">${esc(sm.title)} <b>${fmtInt(sm.remainingAmount)}</b></span>`),
  ].join('');
  const detailParts = [];
  const isSettled = qp.status === 'done' || qp.status === 'none' || qp.status === 'claimable';
  if (qp.status === 'claimable') detailParts.push('后台将自动脱机签到');
  if (qp.status === 'none' && qp.claimable === false) detailParts.push('今日无「立即签到」按钮');
  if (qp.status === 'done') {
    if (qp.rewardAmount != null) detailParts.push('本次奖励 +' + fmtInt(qp.rewardAmount));
    if (qp.continuousDays != null) detailParts.push('连续 ' + qp.continuousDays + ' 天');
    if (qp.totalRewardAmount != null) detailParts.push('累计 ' + fmtInt(qp.totalRewardAmount));
  }
  if (qp.at) detailParts.push((qp.status === 'done' ? '完成 ' : '检查 ') + fmtTime(qp.at));
  if (qp.reasonLabel && qp.status !== 'claimable' && qp.status !== 'none') detailParts.push('原因：' + qp.reasonLabel);
  if (qp.error && qp.status === 'error') detailParts.push('失败原因：' + qp.error);
  if (qp.nextAttemptAt && !isSettled && qp.status !== 'claimable') detailParts.push('下次重试 ' + fmtTime(qp.nextAttemptAt));
  const checkinFailed = qp.auto?.state === 'failed' || qp.auto?.state === 'claim_rejected';
  // 停用账号不参与路由，但后台仍会自动签到；状态未决时在卡片上保留手动检查/签到按钮。
  const showCheckinButton = qp.status === 'claimable' || checkinFailed
    || (a.enabled === false && qp.status !== 'done' && qp.status !== 'none');
  const checkinButtonLabel = qp.status === 'claimable' ? '立即签到' : (checkinFailed ? '重试签到' : '检查签到');
  const detailHtml = detailParts.length ? `<div class="checkin-detail">${esc(detailParts.join(' · '))}</div>` : '';
  return {
    html: `<div class="acc-quota ${qp.quotaOk ? '' : 'is-empty'}" title="${esc(qp.o?.quotaError || '')}">
      <div class="acc-quota-main">
        <div class="acc-quota-label"><span class="dot"></span>可用额度</div>
        <div class="acc-quota-value">${qp.quotaOk ? fmtInt(qp.total) + '<small>积分</small>' : '暂不可用'}</div>
        <div class="acc-quota-sub">${subHtml || (qp.quotaOk ? '<span>暂无套餐分项</span>' : `<span>${esc(qp.o ? (qp.o.quotaError || '额度读取失败') : '尚未刷新 · 点右上角刷新')}</span>`)}</div>
      </div>
      <div class="acc-quota-side">
        <span class="checkin-pill ${qp.status}" title="${esc(qp.pillTitle)}">${esc(qp.pillText)}</span>
        ${showCheckinButton
          ? `<button class="btn sm ${qp.status === 'claimable' ? 'primary' : ''}" type="button" data-action="checkin-now" data-id="${esc(a.id)}">${checkinButtonLabel}</button>`
          : ''}
      </div>
    </div>
    ${detailHtml}
    ${qp.o?.fetchedAt ? `<div class="acc-quota-fetch">快照时间 ${esc(fmtTime(qp.o.fetchedAt))}</div>` : ''}`,
  };
}
