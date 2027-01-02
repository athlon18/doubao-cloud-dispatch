// 账号池交互动作组件：批量操作、扫码/编辑/用量/签到/刷新/排序/清冷却/启停/设主/测试/删除事件委托。
import { $, api, toast, showToastError, state, loadTab, isManualCooldown } from '../../core/shared.js';
import { confirmAction } from '../../core/dialog.js';
import { openQrDialog } from '../../dialogs/qr.js';
import { openAccountEditDialog } from '../../dialogs/account-edit.js';
import { openAccountUsageDialog, triggerCheckinNow } from '../../dialogs/account-usage.js';
import { openAddRouteDialog } from '../../dialogs/account-route-add.js';

export function bindAccountEvents(c, repaint, updateSelectionUI) {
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
      if (action === 'add-route') { const acc = state.accounts.find((a) => a.id === id); if (acc) await openAddRouteDialog(acc); return; }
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
      } else if (action === 'toggle-route') {
        btn.disabled = true;
        try {
          await api('/accounts/' + encodeURIComponent(id), { method: 'PATCH', body: { routeEnabled: { profile: btn.dataset.profile, enabled: btn.dataset.enabled === '1' } } });
          toast(btn.dataset.enabled === '1' ? '已启用该线路，恢复参与网关派发' : '已停用该线路；全部线路停用即账号挂起，不接流量');
          await loadTab('accounts');
        } catch (err) { showToastError(err); btn.disabled = false; }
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

