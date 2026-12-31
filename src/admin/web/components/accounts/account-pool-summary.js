// 账号池摘要与路由概览组件（纯渲染）：汇总指标、路由策略、线路状态徽标、批量操作栏。
import { esc, fmtTime, fmtInt, fmtDuration, icon } from '../../core/shared.js';
import { state } from '../../core/state.js';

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
