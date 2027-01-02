// 账号卡片组件：组合路由列表、额度区块与操作按钮，渲染单个账号卡片。
import { esc, fmtTime, fmtInt, icon } from '../core/shared.js';
import { state } from '../core/state.js';
import { isManualCooldown, cooldownSummary } from '../core/release.js';
import { statLine, routingForAccount, routeStatusBadge } from './accounts/account-pool-summary.js';
import { renderQuotaBlock } from './accounts/quota-block.js';

function renderRoutes(a) {
  const routes = a.routes || [];
  return routes.map((r, idx) => {
    const b = routeStatusBadge(r);
    const offline = r.offlineConfigured || /(iOS|Android) (离线|移动端)通道/i.test(r.label || '');
    const offlineBadge = offline
      ? (r.offlineConfigured ? ' <span class="badge">离线会话</span>' : ' <span class="badge warn">未配置离线会话</span>')
      : '';
    const on = r.enabled !== false;
    const toggleLabel = on ? '停用线路' : '启用线路';
    const title = on
      ? '停用后该账号网关派发不再尝试这条线路；全部线路都停用则账号挂起、不接流量，签到与活动照常'
      : '重新启用该线路，恢复参与网关派发';
    return `<div class="route-row${on ? '' : ' is-disabled'}">
      <span class="route-order" title="线路尝试顺序：从上到下">${idx + 1}</span>
      <span class="route-name">${esc(r.label || r.profile)}${offlineBadge}</span>
      <span class="route-channel mono">${esc(r.channel || r.surface || '')}</span>
      <span class="badge ${b.cls}">${esc(b.text)}</span>
      <button class="btn sm route-toggle" type="button" data-action="toggle-route" data-id="${esc(a.id)}" data-profile="${esc(r.profile)}" data-enabled="${on ? '0' : '1'}" title="${esc(title)}">${toggleLabel}</button>
    </div>`;
  }).join('');
}


export function renderAccountCard(a, { index, total, checked }) {
  const cooldownHtml = a.cooldowns && a.cooldowns.length
    ? '<br><span class="badge ' + (a.cooldowns.some(isManualCooldown) ? 'danger' : 'warn') + '">' + a.cooldowns.map((x) => esc(cooldownSummary(x))).join(' / ') + '</span>'
    : '';
  const rt = routingForAccount(a.id);
  const activeRoutes = (a.routes || []).filter((r) => r.enabled !== false).length;
  const parked = a.enabled && activeRoutes === 0;
  const trafficActive = a.enabled && activeRoutes > 0;
  let roleBadge;
  if (!trafficActive) roleBadge = '<span class="badge" title="账号留在池里，不接网关流量；签到、活动、额度照常">仅后台</span>';
  else if (a.primary) roleBadge = '<span class="badge brand" title="有备用账号时主账号不进日常池，只在备用账号全部失败/冷却后兜底">主账号 · 兜底</span>';
  else if (state.routing?.strategy === 'balanced' && rt && rt.share != null) roleBadge = `<span class="badge brand" title="按实时额度占比、闲置时长、临期额度加成加权抽签，权重来自本地额度快照">备用 · 加权 ${rt.share}%</span>`;
  else roleBadge = '<span class="badge brand">备用</span>';
  const statusBadge = !a.enabled
    ? '<span class="badge" title="停用仅停止网关转发，签到、活动、额度照常">已停用</span>'
    : (parked
      ? '<span class="badge warn" title="所有线路均已停用：账号留在池里，不参与网关流量；签到、活动、额度照常">已挂起 · 不接流量</span>'
      : '<span class="badge ok" title="参与网关路由与请求">已启用</span>');
  const quota = renderQuotaBlock(a);
  return `
    <div class="account-card ${checked ? 'selected' : ''}" data-id="${esc(a.id)}">
      <div class="acc-head">
        <label class="select-check" title="选择账号"><input type="checkbox" data-select-id="${esc(a.id)}" ${checked ? 'checked' : ''} aria-label="选择账号 ${esc(a.label)}"></label>
        <div class="avatar">${esc(String(a.nickname || a.label || '豆').slice(0, 1).toUpperCase())}</div>
        <div class="acc-head-main">
          <div class="acc-title"><span class="rank-chip">#${index + 1}</span><span class="acc-name" title="${esc(a.nickname || a.label)}">${esc(a.label)}</span>${a.nickname && a.nickname !== a.label ? `<span class="acc-nick" title="豆包账号昵称">${esc(a.nickname)}</span>` : ''}${roleBadge}${statusBadge}${a.identity ? `<span class="badge ok" title="独立设备身份 ${esc(a.identity.deviceIdMasked || '')}">${esc(a.identity.label || a.surface)}</span>` : `<span class="badge warn" title="旧账号未绑定独立设备身份，建议点击扫码续期重新绑定">身份未绑定</span>`}</div>
          <div class="acc-sub" title="账号 ID：${esc(a.id)}">优先级 ${esc(a.priority)} · 更新 ${esc(fmtTime(a.updatedAt))} · <span class="mono">${esc(a.id)}</span></div>
        </div>
        <button class="acc-refresh-btn" type="button" data-action="refresh-account" data-id="${esc(a.id)}" title="刷新该账号额度、签到与名称" aria-label="刷新账号 ${esc(a.label)}">${icon('refresh', 'sm')}</button>
      </div>
      <div class="acc-meta">
        <div><div class="k">登录态</div><div class="v"><span class="badge ${a.hasSession ? 'ok' : 'warn'}" style="padding:1px 6px">${a.hasSession ? '有效 sessionid' : '缺少 sessionid'}</span></div></div>
        <div><div class="k">登录端身份</div><div class="v">${a.identity ? `${esc(a.identity.label || a.surface)} · <span class="mono">${esc(a.identity.deviceIdMasked || a.identity.fpMasked)}</span>` : '未绑定独立身份'}</div></div>
        <div><div class="k">最近使用</div><div class="v">${a.stats?.lastUsedAt ? esc(fmtTime(a.stats.lastUsedAt)) : '尚未调用'}</div></div>
      </div>
      <div class="route-list" title="从上到下依次尝试；单条线路失败/冷却会自动切下一条及下一个账号">${renderRoutes(a)}</div>
      <div class="route-add-row"><button class="btn sm soft route-add-btn" type="button" data-action="add-route" data-id="${esc(a.id)}">+ 添加线路</button><span class="muted small">可用当前登录态一键生成 iOS / Android 移动端线路，或添加已绑定端的官方通道</span></div>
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
