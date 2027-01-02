// 账号池页面骨架与工具栏组件（纯展示）：头部操作、搜索筛选、批量栏宿主与账号网格宿主。
import { esc, icon } from '../../core/shared.js';
import { Card } from '../ui/index.js';
import { renderBulkBar, renderRouteGuide } from './account-pool-summary.js';

export function renderAccountsToolbar({ query = '', filter = 'all', filterDefs = [] }) {
  return `<div class="toolbar">
    <div class="toolbar-left">
      <div class="search-box">${icon('search', 'sm')}<input id="accSearch" type="text" placeholder="搜索备注 / ID / profile" value="${esc(query)}" aria-label="搜索账号"></div>
      <div class="segmented" id="accFilterSeg" role="tablist" aria-label="账号筛选">
        ${filterDefs.map(([value, label]) => `<button type="button" class="seg-btn ${filter === value ? 'active' : ''}" data-filter="${value}" role="tab" aria-selected="${filter === value}">${esc(label)}</button>`).join('')}
      </div>
    </div>
    <label class="chip-check"><input type="checkbox" id="accSelectAll"> 全选当前结果</label>
  </div>`;
}

export function renderAccountsPanel({ query = '', filter = 'all', filterDefs = [], accounts = [] } = {}) {
  return Card({
    title: '豆包账号池',
    desc: '多账号池实时分流：备用账号按实时额度加权、主账号仅兜底；同账号可挂多条通道线路，冷却只作用于失败的「账号+通道线路」，自动切该账号其它通道或下个账号，不再整号/整池冷却；后台按调度自动签到、读取小豆活动；停用账号或全部线路停用的挂起账号只停止网关转发，签到与活动照常。动态策略与事件在「风控中心」。',
    className: 'accounts-panel',
    actions: `<button class="btn sm" type="button" id="accReloadBtn">${icon('refresh', 'sm')}刷新</button>
      <button class="btn primary sm" type="button" id="qrAddBtn">${icon('qr', 'sm')}扫码登录</button>`,
    body: `${renderRouteGuide(accounts)}<div class="route-overview" id="routeOverview"></div>
      <div class="acc-summary" id="accSummary"></div>
      ${renderAccountsToolbar({ query, filter, filterDefs })}
      <div id="accBulk">${renderBulkBar(0)}</div>
      <div class="account-grid" id="accountGrid"></div>`,
  });
}

export function renderAccountsEmptyState(kind = 'empty') {
  if (kind === 'filtered') {
    return `<div class="empty" style="border:1px dashed var(--line-strong);border-radius:14px;padding:36px 18px;grid-column:1/-1">没有匹配当前搜索或筛选的账号<br><button class="btn sm" type="button" data-action="clear-filters" style="margin-top:10px">清除筛选</button></div>`;
  }
  return `<div class="empty" style="border:1px dashed var(--line-strong);border-radius:14px;padding:42px 18px;grid-column:1/-1">
    <div style="font-size:14px;color:var(--text);font-weight:600;margin-bottom:6px">还没有豆包账号</div>
    <div style="margin-bottom:14px">点击「扫码登录」用豆包 App 登录，登录态会自动写入账号池</div>
    <button class="btn primary" type="button" data-action="qr-add">${icon('qr', 'sm')}扫码登录添加账号</button>
  </div>`;
}
