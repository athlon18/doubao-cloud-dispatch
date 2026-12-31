// Qoder 签到页（编排层）：读取状态/日志/登录站点，组合纯视图组件与弹窗组件并绑定交互。
import { api, state, loadTab, toast, showToastError } from '../core/shared.js';
import { confirmAction, promptAction } from '../core/dialog.js';
import { renderQoderPage } from '../components/qoder/qoder-view.js';
import { openQoderAccountDialog, openQoderLoginDialog } from '../components/qoder/qoder-dialogs.js';

async function renderQoder(host, options = {}) {
  const base = '/checkin/qoder';
  const reload = options.reload || (() => loadTab('checkin', true));
  const isActive = options.isActive || (() => state.tab === 'checkin' && state.checkinProvider === 'qoder');
  const [status, logData, sites] = await Promise.all([
    api(`${base}/status`),
    api(`${base}/logs`),
    api(`${base}/login/sites`),
  ]);
  const logs = typeof logData?.logs === 'string' ? logData.logs : (Array.isArray(logData?.logs) ? logData.logs.join('\n') : '');
  host.innerHTML = renderQoderPage({ status, logs });
  const pageEl = host.querySelector('[data-qoder-page]');
  const canAutoRefresh = () => isActive() && Boolean(pageEl && pageEl.isConnected);

  // 同步触发后仍在执行时，停留在本页每 1.5 秒刷新一次；离开页面后自动停止，不抢导航。
  if (status?.running === true) {
    const timer = setTimeout(() => { if (canAutoRefresh()) reload(); }, 1500);
    timer?.unref?.();
  }

  host.onclick = async (e) => {
    const btn = e.target.closest('[data-qoder-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.qoderAction;
    const name = btn.dataset.name || '';
    if (action === 'run-all' || action === 'run') {
      const oldHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> 提交中';
      try {
        const body = action === 'run-all' ? {} : { account: name };
        const res = await api(`${base}/run`, { method: 'POST', body });
        toast(res.message || '已触发签到');
        await reload();
      } catch (err) {
        showToastError(err);
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
      return;
    }
    if (action === 'add') {
      openQoderAccountDialog({
        onSave: (payload) => api(`${base}/accounts`, { method: 'POST', body: payload }),
        onDone: async (res) => {
          toast(res?.message || '账号已保存');
          try { await reload(); } catch (err) { showToastError(err); }
        },
      });
      return;
    }
    if (action === 'login') {
      openQoderLoginDialog({
        sites,
        onStart: ({ realm, name: accountName }) => api(`${base}/login/start`, { method: 'POST', body: { realm, name: accountName } }),
        onPoll: (stateId) => api(`${base}/login/status?state=` + encodeURIComponent(stateId)),
        onCancel: (stateId) => api(`${base}/login/cancel`, { method: 'POST', body: { state: stateId } }),
        onDone: async (snapshot) => {
          const label = snapshot?.account_name || snapshot?.nickname || '账号';
          toast(`登录成功：${label}`);
          try { await reload(); } catch (err) { showToastError(err); }
        },
      });
      return;
    }
    if (action === 'toggle') {
      const disabled = btn.dataset.disabled === '1';
      btn.disabled = true;
      try {
        await api(`${base}/accounts/toggle`, { method: 'POST', body: { name, disabled } });
        toast(disabled ? `已停用：${name}` : `已启用：${name}`);
        await reload();
      } catch (err) { showToastError(err); btn.disabled = false; }
      return;
    }
    if (action === 'rename') {
      const newName = await promptAction({ title: '重命名 Qoder 账号', label: '账号名称', value: name, placeholder: '输入新的账号名称', confirmText: '重命名', maxLength: 80 });
      if (newName == null) return;
      const trimmed = String(newName).trim();
      if (!trimmed || trimmed === name) return;
      btn.disabled = true;
      try {
        await api(`${base}/accounts/rename`, { method: 'POST', body: { name, new_name: trimmed } });
        toast('已重命名');
        await reload();
      } catch (err) { showToastError(err); btn.disabled = false; }
      return;
    }
    if (action === 'delete') {
      const ok = await confirmAction({
        title: '删除 Qoder 账号',
        message: `确认删除账号「${name}」？本地保存的凭证和状态会被移除，不影响 Qoder 账号本身。`,
        confirmText: '删除', danger: true,
      });
      if (!ok) return;
      btn.disabled = true;
      try {
        await api(`${base}/accounts/delete`, { method: 'POST', body: { name } });
        toast('账号已删除');
        await reload();
      } catch (err) { showToastError(err); btn.disabled = false; }
      return;
    }
    if (action === 'copy-logs') {
      try {
        await navigator.clipboard.writeText(logs);
        toast('日志已复制到剪贴板');
      } catch { showToastError(new Error('复制失败，请手动选择日志文本复制')); }
    }
  };
}

export { renderQoder };
