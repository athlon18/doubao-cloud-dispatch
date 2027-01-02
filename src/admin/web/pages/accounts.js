// 账号池页面：编排账号面板/卡片组件，处理搜索筛选、批量操作、选择状态与账号动作。
import { $, $$, api, esc, toast, state, loadTab } from '../core/shared.js';
import { quotaOverviewParts } from '../core/checkin.js';
import { renderAccountCard } from '../components/account-card.js';
import { renderRouteOverview, renderAccountSummary, renderBulkBar } from '../components/accounts/account-pool-summary.js';
import { renderAccountsPanel, renderAccountsEmptyState } from '../components/accounts/accounts-panel.js';
import { mountManualCookieForm } from '../components/accounts/manual-cookie-form.js';
import { Alert } from '../components/ui/index.js';
import { bindAccountEvents } from '../components/accounts/account-actions.js';

  async function fetchAccounts(force = false) {
    const data = await api('/accounts' + (force ? '?refresh=1' : ''));
    state.accounts = data.accounts || [];
    state.routing = data.routing || null;
    state.routeSummary = data.routeSummary || null;
    return data;
  }

  function trafficActive(a) {
    return a.enabled !== false && (a.routes || []).some((r) => r.enabled !== false);
  }

  function accountMatchesFilter(a) {
    const q = state.accQuery.trim().toLowerCase();
    if (q) {
      const hay = [a.label, a.id, a.profile].map((x) => String(x || '').toLowerCase()).join(' ');
      if (!hay.includes(q)) return false;
    }
    if (state.accFilter === 'enabled') return trafficActive(a);
    if (state.accFilter === 'disabled') return !trafficActive(a);
    if (state.accFilter === 'attention') {
      const c = quotaOverviewParts(a);
      const routeBlocked = (a.routes || []).some((r) => r.blocked);
      return !a.hasSession || Boolean(a.accountBlock) || routeBlocked || c.status === 'error' || c.authInvalid;
    }
    return true;
  }

async function renderAccounts(c) {
  const force = state.accForceRefresh === true; state.accForceRefresh = false;
  const data = await fetchAccounts(force);
  const ids = new Set(state.accounts.map((a) => a.id));
  state.accSelected = new Set([...state.accSelected].filter((id) => ids.has(id)));
  const filterDefs = [ ['all', '全部'], ['enabled', '承担流量'], ['disabled', '未接流量'], ['attention', '需关注'] ];
  c.innerHTML = `${data.legacyKeyConfigured && !state.accounts.length
    ? Alert({ tone: 'info', className: 'accounts-legacy-alert', text: '当前没有配置账号池条目，网关仍会兼容使用旧版 Cookie 文件；扫码添加账号后会自动切到账号池轮询与故障切换。' })
    : ''}${renderAccountsPanel({ query: state.accQuery, filter: state.accFilter, filterDefs, accounts: state.accounts })}<div id="accountsManualHost"></div>`;

  function filteredList() { return state.accounts.filter(accountMatchesFilter); }
  function paint(c) {
    const list = state.accounts;
    const enabled = list.filter(trafficActive).length;
    const sessionOk = list.filter((a) => a.hasSession).length;
    const cooling = list.filter((a) => a.accountBlock || (a.routes || []).some((r) => r.blocked)).length;
    const partsList = list.map((a) => ({ a, p: quotaOverviewParts(a) }));
    const quotaKnown = partsList.filter((x) => x.p.quotaOk);
    const quotaTotal = quotaKnown.reduce((sum, x) => sum + (Number(x.p.total) || 0), 0);
    const checkedCount = partsList.filter((x) => x.p.status === 'done').length;
    const claimableCount = partsList.filter((x) => x.p.status === 'claimable').length;
    const pendingCount = partsList.filter((x) => x.p.status === 'todo').length;
    const noneCount = partsList.filter((x) => x.p.status === 'none').length;
    const errorCount = partsList.filter((x) => x.p.status === 'error').length;
    const rs = state.routeSummary || {};
    const usableRoutes = Number(rs.usableRoutes ?? 0);
    const totalRoutes = Number(rs.totalRoutes ?? 0);
    const statEntries = list.map((a) => [a, Number(a.stats?.requests) || 0]).filter(([, n]) => n > 0);
    const totalRequests = statEntries.reduce((s, [, n]) => s + n, 0);
    const shareHtml = totalRequests === 0
      ? '暂无请求'
      : statEntries.sort((x, y) => y[1] - x[1]).map(([a, n]) => `${esc(a.label)} ${n} · ${((n / totalRequests) * 100).toFixed(1)}%`).join('，');
    $('#routeOverview', c).innerHTML = renderRouteOverview({ usableRoutes, totalRoutes, shareHtml });
    $('#accSummary', c).innerHTML = renderAccountSummary({ list, quotaKnown, quotaTotal, checkedCount, claimableCount, pendingCount, noneCount, errorCount, enabled, sessionOk, cooling });
    $$('#accFilterSeg .seg-btn', c).forEach((b) => { const on = b.dataset.filter === state.accFilter; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    const filtered = filteredList();
    const grid = $('#accountGrid', c);
    if (!list.length) {
      grid.innerHTML = renderAccountsEmptyState('empty');
    } else if (!filtered.length) {
      grid.innerHTML = renderAccountsEmptyState('filtered');
    } else {
      grid.innerHTML = filtered.map((a) => {
        const idx = list.findIndex((x) => x.id === a.id);
        return renderAccountCard(a, { index: idx, total: list.length, checked: state.accSelected.has(a.id) });
      }).join('');
    }
    $('#accBulk', c).innerHTML = renderBulkBar(state.accSelected.size);
    updateSelectAll(c);
  }
  function updateSelectAll(c) {
    const box = $('#accSelectAll', c); if (!box) return;
    const visible = filteredList(); const picked = visible.filter((a) => state.accSelected.has(a.id)).length;
    box.checked = visible.length > 0 && picked === visible.length;
    box.indeterminate = picked > 0 && picked < visible.length;
  }
  function updateSelectionUI(c) {
    $$('.account-card', c).forEach((card) => {
      const id = card.dataset.id, cb = $('[data-select-id]', card);
      const on = state.accSelected.has(id);
      card.classList.toggle('selected', on);
      if (cb) cb.checked = on;
    });
    $('#accBulk', c).innerHTML = renderBulkBar(state.accSelected.size);
    updateSelectAll(c);
  }
  paint(c);
  bindAccountEvents(c, paint, updateSelectionUI);
  mountManualCookieForm($('#accountsManualHost', c), {
    onSubmit: async (payload) => {
      await api('/accounts', { method: 'POST', body: payload });
      toast('账号已添加');
      await loadTab('accounts');
    },
  });

  const search = $('#accSearch', c);
  search.addEventListener('input', () => { state.accQuery = search.value; state.accSelected.clear(); paint(c); });
  $('#accFilterSeg', c).addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]'); if (!btn) return;
    state.accFilter = btn.dataset.filter; state.accSelected.clear(); paint(c);
  });
  $('#accSelectAll', c).addEventListener('change', (e) => {
    const visible = filteredList();
    if (e.target.checked) visible.forEach((a) => state.accSelected.add(a.id));
    else visible.forEach((a) => state.accSelected.delete(a.id));
    updateSelectionUI(c);
  });
  $('#accountGrid', c).addEventListener('change', (e) => {
    const cb = e.target.closest('[data-select-id]'); if (!cb) return;
    if (cb.checked) state.accSelected.add(cb.dataset.selectId); else state.accSelected.delete(cb.dataset.selectId);
    updateSelectionUI(c);
  });
}


export { renderAccounts };
