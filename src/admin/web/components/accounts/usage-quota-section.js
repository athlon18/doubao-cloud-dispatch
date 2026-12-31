// 账号用量弹窗积分/额度区块（纯渲染）：套餐、额度 hero、余额分组与额度卡片，并附带签到区块。
import { esc, fmtInt, fmtTime } from '../../core/shared.js';
import { usageCheckinHtml } from './usage-checkin-section.js';

function quotaBarClass(pct) {
  const p = Number(pct) || 0;
  if (p >= 90) return 'danger';
  if (p >= 70) return 'warn';
  return '';
}

export function usageQuotaHtml(quota, checkin, account, overview) {
  if (!quota || !quota.ok) {
    return `<div class="usage-section">
      <div class="usage-section-head"><div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div></div>
      <div class="alert warn">暂时无法读取上游额度：${esc(quota?.error || '未知错误')}。可点「刷新」重试；若持续失败请检查账号登录态是否有效。</div>
    </div>` + usageCheckinHtml(checkin, account, overview);
  }
  const sub = quota.subscription || {};
  const balance = quota.balance || null;
  const totals = quota.totals || {};
  const statusBadge = quota.hasActiveSubscription ? '<span class="badge ok">生效中</span>' : '<span class="badge">未订阅</span>';
  const trialBadge = sub.isTrialing ? '<span class="badge warn">体验期</span>' : '';
  const planTitle = esc(sub.shortName || sub.productName || '未识别套餐');
  const planMeta = [
    sub.productName && sub.productName !== sub.shortName ? esc(sub.productName) : '',
    sub.price ? '套餐价 ' + esc(sub.price) : '',
    sub.trialPrice ? '体验价 ' + esc(sub.trialPrice) : '',
  ].filter(Boolean).join(' · ');
  const period = sub.isTrialing && sub.trialEndTime
    ? '体验结束 ' + fmtTime(sub.trialEndTime)
    : (sub.endTime ? '到期 ' + fmtTime(sub.endTime) : '—');
  const totalRemaining = balance && balance.totalRemaining != null ? balance.totalRemaining : totals.remainingAmount;
  const heroHtml = totalRemaining != null ? `<div class="quota-hero">
    <div><div class="k">可用额度</div><div class="v">${fmtInt(totalRemaining)}<small>积分</small></div>${balance && balance.totalAmount != null ? `<div class="muted small" style="margin-top:3px">总计 ${fmtInt(balance.totalAmount)} · 已用 ${fmtInt(balance.usedAmount)}</div>` : ''}</div>
    <div class="quota-pills">${(balance?.summaries || []).map((sm) => `<span class="quota-pill">${esc(sm.title)}<b>${fmtInt(sm.remainingAmount)}</b></span>`).join('')}</div>
  </div>` : '';
  const balanceItemsHtml = balance && Array.isArray(balance.groups) && balance.groups.length ? `<div class="quota-balance-list">${balance.groups.map((g) => g.items.map((it) => {
    const amt = it.remainingAmount != null ? `剩余 ${fmtInt(it.remainingAmount)}` : '—';
    const detail = (it.usedAmount != null && it.totalAmount != null) ? `已用 ${fmtInt(it.usedAmount)} / ${fmtInt(it.totalAmount)}` : '';
    const end = it.endTime ? ' · 到期 ' + fmtTime(it.endTime) : '';
    return `<div class="quota-item"><div class="nm"><b>${esc(it.name)}</b><span>${esc(g.title + end)}</span></div><div class="amt">${amt}${detail ? `<small>${detail}</small>` : ''}</div></div>`;
  }).join('')).join('')}</div>` : '';
  const quotaCards = (quota.quotas || []).map((q) => {
    const wins = Array.isArray(q.windows) ? q.windows : [];
    if (!wins.length) return '';
    return wins.map((w) => {
      const pct = Math.max(0, Math.min(100, Number(w.usedPercent) || 0));
      const cls = quotaBarClass(pct);
      const meta = [
        q.entitlementCount ? '共 ' + q.entitlementCount + ' 项权益' : '',
        w.endTime ? '到期/重置 ' + fmtTime(w.endTime) : '',
        q.usageExhausted || pct >= 100 ? '额度已用尽' : '',
      ].filter(Boolean).join(' · ');
      const amountLine = (w.remainingAmount != null && w.totalAmount != null)
        ? `剩余 ${fmtInt(w.remainingAmount)} / 总计 ${fmtInt(w.totalAmount)}`
        : `剩余约 ${Math.max(0, 100 - pct)}%`;
      return `<div class="quota-card">
        <div class="quota-top">
          <div><div class="quota-name">${esc(q.name)}</div><div class="quota-meta">${esc(meta || '—')}</div></div>
          <div class="quota-pct">已用 ${pct}%</div>
        </div>
        <div class="quota-bar ${cls}"><i style="width:${pct}%"></i></div>
        <div class="quota-meta"><span>${amountLine}</span><span>${balance ? '按上游额度明细计' : '上游摘要未返回具体积分数值'}</span></div>
      </div>`;
    }).join('');
  }).join('');
  return `<div class="usage-section">
    <div class="usage-section-head">
      <div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div>
      <div class="row" style="gap:6px">${statusBadge}${trialBadge}</div>
    </div>
    ${heroHtml}
    <div class="quota-plan"><div><b>${planTitle}</b>${planMeta ? '<span>' + planMeta + '</span>' : ''}</div><span class="muted small">${esc(period)}</span></div>
    ${balanceItemsHtml}
    ${quotaCards || '<div class="empty" style="padding:14px">上游暂无额度分组数据</div>'}
  </div>` + usageCheckinHtml(checkin, account, overview);
}
