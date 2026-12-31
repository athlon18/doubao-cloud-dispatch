// 账号池页面：编排账号面板/卡片组件，处理搜索筛选、批量操作、选择状态与账号动作。
import {
  $, $$, api, esc, toast, showToastError, state, loadTab,
  isManualCooldown,
} from '../core/shared.js';
import { quotaOverviewParts } from '../core/checkin.js';
import { confirmAction } from '../core/dialog.js';
import {
  renderRouteOverview, renderAccountSummary, renderBulkBar, renderAccountCard,
} from '../components/account-card.js';
import { renderAccountsPanel, renderAccountsEmptyState } from '../components/accounts/accounts-panel.js';
import { mountManualCookieForm } from '../components/accounts/manual-cookie-form.js';
import { Alert } from '../components/ui/index.js';
import { openQrDialog } from '../dialogs/qr.js';
import { openAccountEditDialog } from '../dialogs/account-edit.js';
import { openAccountUsageDialog, triggerCheckinNow } from '../dialogs/account-usage.js';

  async function fetchAccounts(force = false) {
    const data = await api('/accounts' + (force ? '?refresh=1' : ''));
    state.accounts = data.accounts || [];
    state.routing = data.routing || null;
    state.routeSummary = data.routeSummary || null;
    return data;
  }

  function accountMatchesFilter(a) {
    const q = state.accQuery.trim().toLowerCase();
    if (q) {
      const hay = [a.label, a.id, a.profile].map((x) => String(x || '').toLowerCase()).join(' ');
      if (!hay.includes(q)) return false;
    }
    if (state.accFilter === 'enabled') return !!a.enabled;
    if (state.accFilter === 'disabled') return !a.enabled;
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
  const filterDefs = [ ['all', '全部'], ['enabled', '启用'], ['disabled', '停用'], ['attention', '需关注'] ];
  c.innerHTML = `${data.legacyKeyConfigured && !state.accounts.length
    ? Alert({ tone: 'info', className: 'accounts-legacy-alert', text: '当前没有配置账号池条目，网关仍会兼容使用旧版 Cookie 文件；扫码添加账号后会自动切到账号池轮询与故障切换。' })
    : ''}${renderAccountsPanel({ query: state.accQuery, filter: state.accFilter, filterDefs })}<div id="accountsManualHost"></div>`;

  function filteredList() { return state.accounts.filter(accountMatchesFilter); }
  function paint(c) {
    const list = state.accounts;
    const enabled = list.filter((a) => a.enabled).length;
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

  function bindAccountEvents(c, repaint, updateSelectionUI) {
    const addBtn = $('#qrAddBtn', c); if (addBtn) addBtn.addEventListener('click', () => openQrDialog({}));
    const reload = $('#accReloadBtn', c); if (reload) reload.addEventListener('click', () => { state.accForceRefresh = true; loadTab('accounts'); });
    c.onclick = async (e) => {
      const bulkBtn = e.target.closest('button[data-bulk]');
      if (bulkBtn) {
        const action = bulkBtn.dataset.bulk;
        if (action === 'clear') { state.accSelected.clear(); updateSelectionUI(c); return; }
        const ids = [...state.accSelected]; if (!ids.length) return;
        if (action === 'delete') {
          const ok = await confirmAction({ title: '批量删除账号', message: '确认批量删除选中的 ' + ids.length + ' 个账号？此操作不可撤销。', confirmText: '批量删除', danger: true });
          if (!ok) return;
        }
        bulkBtn.disabled = true;
        try {
          await api('/accounts/batch', { method: 'POST', body: { action, ids } });
          toast(action === 'delete' ? '已删除 ' + ids.length + ' 个账号' : '已批量' + (action === 'enable' ? '启用' : '停用') + ' ' + ids.length + ' 个账号');
          state.accSelected.clear(); await loadTab('accounts');
        } catch (err) { showToastError(err); bulkBtn.disabled = false; }
        return;
      }
      const btn = e.target.closest('button[data-action]'); if (!btn) return;
      const id = btn.dataset.id, action = btn.dataset.action;
      if (action === 'qr-add') { openQrDialog({}); return; }
      if (action === 'qr-update') { openQrDialog({ accountId: id, label: btn.dataset.label || '', surface: btn.dataset.surface || '', profile: btn.dataset.profile || '' }); return; }
      if (action === 'clear-filters') { state.accQuery = ''; state.accFilter = 'all'; state.accSelected.clear(); repaint(c); const s = $('#accSearch', c); if (s) s.value = ''; return; }
      if (action === 'usage') { const acc = state.accounts.find((a) => a.id === id); if (acc) openAccountUsageDialog(acc); return; }
      if (action === 'checkin-now') { await triggerCheckinNow(id, btn); return; }
      if (action === 'refresh-account') {
        btn.disabled = true; const oldHtml = btn.innerHTML; btn.innerHTML = '<span class="spinner"></span>';
        try {
          await api('/accounts/' + encodeURIComponent(id) + '/refresh', { method: 'POST', body: {} });
          toast('已刷新该账号额度、签到与名称');
          await loadTab('accounts');
        } catch (err) { showToastError(err); btn.disabled = false; btn.innerHTML = oldHtml; }
        return;
      }
      if (action === 'edit') { const acc = state.accounts.find((a) => a.id === id); if (acc) openAccountEditDialog(acc); return; }
      if (action === 'move-up' || action === 'move-down') {
        const list = state.accounts.map((a) => a.id); const i = list.indexOf(id); const j = action === 'move-up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        btn.disabled = true;
        try { await api('/accounts/reorder', { method: 'POST', body: { ids: list } }); toast('账号顺序已更新'); await loadTab('accounts'); }
        catch (err) { showToastError(err); btn.disabled = false; }
      } else if (action === 'clear-cd') {
        const acc = state.accounts.find((a) => a.id === id);
        const manual = Boolean(acc?.cooldowns?.some(isManualCooldown));
        if (manual) {
          const ok = await confirmAction({ title: '确认已完成人机验证', message: '确认已在豆包官方客户端完成该账号的人机验证（滑块/语义验证）？清除后网关会重新放行该账号，且不会自动探测。', confirmText: '确认恢复', danger: true });
          if (!ok) return;
        }
        btn.disabled = true;
        try { await api('/accounts/' + encodeURIComponent(id) + '/clear-cooldowns', { method: 'POST' }); toast(manual ? '已恢复账号，网关将重新放行' : '已清除该账号冷却'); await loadTab('accounts'); }
        catch (err) { showToastError(err); btn.disabled = false; }
      } else if (action === 'toggle') {
        btn.disabled = true;
        try { await api('/accounts/' + encodeURIComponent(id), { method: 'PATCH', body: { enabled: btn.dataset.enabled === '1' } }); toast('已更新账号状态'); await loadTab('accounts'); }
        catch (err) { showToastError(err); btn.disabled = false; }
      } else if (action === 'primary') {
        btn.disabled = true;
        try { await api('/accounts/' + encodeURIComponent(id) + '/primary', { method: 'POST' }); toast('已设为主账号'); await loadTab('accounts'); }
        catch (err) { showToastError(err); btn.disabled = false; }
      } else if (action === 'test') {
        btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 测试中';
        try { const r = await api('/accounts/' + encodeURIComponent(id) + '/test', { method: 'POST' }); if (r.ok) toast('连通成功，读取到 ' + r.modelCount + ' 个模型'); else toast('账号不可用：' + (r.message || '未知错误'), true); }
        catch (err) { showToastError(err); }
        finally { btn.disabled = false; btn.textContent = '测试连通'; }
      } else if (action === 'delete') {
        const ok = await confirmAction({ title: '删除账号', message: '确认删除账号「' + (btn.dataset.label || id) + '」？此操作不可撤销。', confirmText: '删除账号', danger: true });
        if (!ok) return;
        btn.disabled = true;
        try { await api('/accounts/' + encodeURIComponent(id), { method: 'DELETE' }); toast('账号已删除'); await loadTab('accounts'); }
        catch (err) { showToastError(err); btn.disabled = false; }
      }
    };
  }

export { renderAccounts };
