// 账号卡片组件：负责单个账号卡片、账号池摘要与路由概览的纯渲染。
import { esc, fmtTime, fmtInt, fmtDuration, icon } from '../core/shared.js';
import { state } from '../core/state.js';
import { isManualCooldown, cooldownSummary } from '../core/release.js';
import { quotaOverviewParts } from '../core/checkin.js';

export function statLine(stats) {
  if (!stats) return '请求 0 · 成功 0 · 失败 0';
  return `请求 ${stats.requests} · 成功 ${stats.successes} · 失败 ${stats.failures}`
    + (stats.lastDurationMs != null ? ` · 上次 ${fmtDuration(stats.lastDurationMs)}` : '')
    + (stats.lastUsedAt ? ` · ${fmtTime(stats.lastUsedAt)}` : '');
}

export function routingForAccount(id) {
  return (state.routing?.accounts || []).find((x) => x.id === id) || null;
}

export function routingStrategyText() {
  const s = state.routing?.strategy || 'round_robin';
  if (s === 'balanced') return '备用按实时额度加权，主账号仅兜底';
  if (s === 'priority') return '按优先级顺位';
  return '轮询';
}

export function routeStatusBadge(route) {
  if (route && route.enabled === false) return { cls: '', text: '线路已停用' };
  if (route && route.blocked) {
    if (route.block?.requiresManualVerification === true) return { cls: 'danger', text: '人工验证挂起' };
    const code = route.block?.code ? ' · ' + route.block.code : '';
    return { cls: 'warn', text: '冷却中 · ' + fmtDuration(route.block?.remainingMs) + code };
  }
  return { cls: 'ok', text: '正常' };
}

export function renderRouteOverview({ usableRoutes = 0, totalRoutes = 0, shareHtml = '暂无请求' } = {}) {
  return `
    <div class="rov-item"><div class="k">路由策略</div><div class="v">${esc(routingStrategyText())}</div></div>
    <div class="rov-item"><div class="k">可用线路</div><div class="v">${usableRoutes} / ${totalRoutes}</div></div>
    <div class="rov-item"><div class="k">实际分流（本次进程）</div><div class="v">${shareHtml}</div></div>`;
}

export function renderAccountSummary({ list, quotaKnown, quotaTotal, checkedCount, claimableCount, pendingCount, noneCount, errorCount, enabled, sessionOk, cooling }) {
  return `
    <div class="acc-sum-item" title="所有账号最近一次持久化额度快照之和"><div><div class="k">可用额度合计</div><div class="v">${quotaKnown.length ? fmtInt(quotaTotal) : '—'}<small> 积分 · ${quotaKnown.length}/${list.length} 个账号</small></div></div><div class="stat-icon brand">${icon('chart', 'sm')}</div></div>
    <div class="acc-sum-item" title="按签到判断拆分：已签到 / 今日可签（待自动领取）/ 暂不可领 / 待检查 / 异常"><div><div class="k">签到状态</div><div class="v" style="font-size:13px">已签到 ${checkedCount} · 今日可签 ${claimableCount}（待自动领取） · 暂不可领 ${noneCount} · 待检查 ${pendingCount} · 异常 ${errorCount}</div></div><div class="stat-icon ok">${icon('check', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">全部账号</div><div class="v">${list.length}</div></div><div class="stat-icon brand">${icon('accounts', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">启用 / 停用</div><div class="v">${enabled}<small> / ${list.length - enabled}</small></div></div><div class="stat-icon ok">${icon('check', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">登录态正常</div><div class="v">${sessionOk}<small> / ${list.length}</small></div></div><div class="stat-icon warn">${icon('qr', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">冷却 / 验证挂起</div><div class="v">${cooling}</div></div><div class="stat-icon danger">${icon('clock', 'sm')}</div></div>`;
}

export function renderBulkBar(count) {
  if (!count) return '';
  return `<div class="bulk-bar"><span>已选 <b>${count}</b> 个账号</span><div class="row">
    <button class="btn sm" type="button" data-bulk="enable">批量启用</button>
    <button class="btn sm" type="button" data-bulk="disable">批量停用</button>
    <button class="btn sm danger" type="button" data-bulk="delete">${icon('trash', 'sm')}批量删除</button>
    <button class="btn sm ghost" type="button" data-bulk="clear">取消选择</button>
  </div></div>`;
}

function renderRoutes(a) {
  return (a.routes || []).map((r) => {
    const b = routeStatusBadge(r);
    const offline = r.offlineConfigured || /iOS 离线/i.test(r.label || '');
    const offlineBadge = offline
      ? (r.offlineConfigured ? ' <span class="badge">脱机包</span>' : ' <span class="badge warn">未配置脱机包</span>')
      : '';
    return `<div class="route-row">
      <span class="route-name">${esc(r.label || r.profile)}${offlineBadge}</span>
      <span class="route-channel mono">${esc(r.channel || r.surface || '')}</span>
      <span class="badge ${b.cls}">${esc(b.text)}</span>
    </div>`;
  }).join('');
}

function renderQuotaBlock(a) {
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

export function renderAccountCard(a, { index, total, checked }) {
  const cooldownHtml = a.cooldowns && a.cooldowns.length
    ? '<br><span class="badge ' + (a.cooldowns.some(isManualCooldown) ? 'danger' : 'warn') + '">' + a.cooldowns.map((x) => esc(cooldownSummary(x))).join(' / ') + '</span>'
    : '';
  const rt = routingForAccount(a.id);
  let roleBadge;
  if (a.primary) roleBadge = '<span class="badge brand" title="有备用账号时主账号不进日常池，只在备用账号全部失败/冷却后兜底">主账号 · 兜底</span>';
  else if (state.routing?.strategy === 'balanced' && rt && rt.share != null) roleBadge = `<span class="badge brand" title="按实时额度占比、闲置时长、临期额度加成加权抽签，权重来自本地额度快照">备用 · 加权 ${rt.share}%</span>`;
  else roleBadge = '<span class="badge brand">备用</span>';
  const quota = renderQuotaBlock(a);
  return `
    <div class="account-card ${checked ? 'selected' : ''}" data-id="${esc(a.id)}">
      <div class="acc-head">
        <label class="select-check" title="选择账号"><input type="checkbox" data-select-id="${esc(a.id)}" ${checked ? 'checked' : ''} aria-label="选择账号 ${esc(a.label)}"></label>
        <div class="avatar">${esc(String(a.nickname || a.label || '豆').slice(0, 1).toUpperCase())}</div>
        <div class="acc-head-main">
          <div class="acc-title"><span class="rank-chip">#${index + 1}</span><span class="acc-name" title="${esc(a.nickname || a.label)}">${esc(a.label)}</span>${a.nickname && a.nickname !== a.label ? `<span class="acc-nick" title="豆包账号昵称">${esc(a.nickname)}</span>` : ''}${roleBadge}<span class="badge ${a.enabled ? 'ok' : ''}" title="${a.enabled ? '参与网关路由与请求' : '停用仅停止网关路由与请求，后台仍会自动签到'}">${a.enabled ? '已启用' : '已停用'}</span>${a.identity ? `<span class="badge ok" title="独立设备身份 ${esc(a.identity.deviceIdMasked || '')}">${esc(a.identity.label || a.surface)}</span>` : `<span class="badge warn" title="旧账号未绑定独立设备身份，建议点击扫码续期重新绑定">身份未绑定</span>`}</div>
          <div class="acc-sub" title="账号 ID：${esc(a.id)}">优先级 ${esc(a.priority)} · 更新 ${esc(fmtTime(a.updatedAt))} · <span class="mono">${esc(a.id)}</span></div>
        </div>
        <button class="acc-refresh-btn" type="button" data-action="refresh-account" data-id="${esc(a.id)}" title="刷新该账号额度、签到与名称" aria-label="刷新账号 ${esc(a.label)}">${icon('refresh', 'sm')}</button>
      </div>
      <div class="acc-meta">
        <div><div class="k">登录态</div><div class="v"><span class="badge ${a.hasSession ? 'ok' : 'warn'}" style="padding:1px 6px">${a.hasSession ? '有效 sessionid' : '缺少 sessionid'}</span></div></div>
        <div><div class="k">登录端身份</div><div class="v">${a.identity ? `${esc(a.identity.label || a.surface)} · <span class="mono">${esc(a.identity.deviceIdMasked || a.identity.fpMasked)}</span>` : '未绑定独立身份'}</div></div>
        <div><div class="k">最近使用</div><div class="v">${a.stats?.lastUsedAt ? esc(fmtTime(a.stats.lastUsedAt)) : '尚未调用'}</div></div>
      </div>
      <div class="route-list">${renderRoutes(a)}</div>
      ${quota.html}
      <div class="acc-note">${esc(statLine(a.stats))}${a.stats?.lastError ? ' · 最近错误：' + esc(a.stats.lastError) : ''}${cooldownHtml}</div>
      <div class="acc-usage-brief"><span>Token 消耗（估算）</span><b>${fmtInt(a.usage?.totals?.totalTokens || 0)}</b><small>${fmtInt(a.usage?.totals?.requests || 0)} 次成功请求</small></div>
      <div class="acc-actions">
        <button class="btn sm icon-only" type="button" data-action="move-up" data-id="${esc(a.id)}" title="上移" aria-label="上移" ${index === 0 ? 'disabled' : ''}>${icon('up', 'sm')}</button>
        <button class="btn sm icon-only" type="button" data-action="move-down" data-id="${esc(a.id)}" title="下移" aria-label="下移" ${index === total - 1 ? 'disabled' : ''}>${icon('down', 'sm')}</button>
        <button class="btn sm soft" type="button" data-action="usage" data-id="${esc(a.id)}">${icon('chart', 'sm')}积分 · Token</button>
        <button class="btn sm soft" type="button" data-action="edit" data-id="${esc(a.id)}">${icon('edit', 'sm')}编辑</button>
        <button class="btn sm soft" type="button" data-action="qr-update" data-id="${esc(a.id)}" data-label="${esc(a.label)}" data-surface="${esc(a.surface || '')}" data-profile="${esc(a.profile || '')}">${icon('qr', 'sm')}扫码续期</button>
        <button class="btn sm" type="button" data-action="test" data-id="${esc(a.id)}">测试连通</button>
        ${a.cooldowns && a.cooldowns.length ? `<button class="btn sm soft" type="button" data-action="clear-cd" data-id="${esc(a.id)}">${a.cooldowns.some(isManualCooldown) ? '已验证 · 恢复账号' : '清除冷却'}</button>` : ''}
        <span class="spacer"></span>
        ${a.primary ? '' : `<button class="btn sm" type="button" data-action="primary" data-id="${esc(a.id)}">设为主账号</button>`}
        <button class="btn sm" type="button" data-action="toggle" data-id="${esc(a.id)}" data-enabled="${a.enabled ? '0' : '1'}">${a.enabled ? '停用' : '启用'}</button>
        <button class="btn sm icon-only danger" type="button" data-action="delete" data-id="${esc(a.id)}" data-label="${esc(a.label)}" title="删除账号" aria-label="删除账号">${icon('trash', 'sm')}</button>
      </div>
    </div>`;
}
