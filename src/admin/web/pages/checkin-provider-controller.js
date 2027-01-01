// 通用签到提供方页面控制器：拉取标准状态/日志/登录站点、渲染通用视图，并统一绑定运行、增删改、登录与复制日志动作。
// 平台页面只提供 renderPage 与账号/登录弹窗适配器，不再复制一套事件处理与接口路径。
import { api, state, loadTab, toast, showToastError } from '../core/shared.js';
import { confirmAction, promptAction } from '../core/dialog.js';

export function createCheckinProviderController({
  providerId, prefix, base, renderPage, openAccountDialog, openLoginDialog,
}) {
  return async function renderProviderPage(host, options = {}) {
    const reload = options.reload || (() => loadTab('checkin', true));
    const isActive = options.isActive || (() => state.tab === 'checkin' && state.checkinProvider === providerId);
    const needsLogin = options.providerMeta?.capabilities?.oauth_login !== false;
    const requests = [api(`${base}/status`), api(`${base}/logs`)];
    if (needsLogin) requests.push(api(`${base}/login/sites`).catch(() => []));
    const [status, logData, sites] = await Promise.all(requests);
    const logs = typeof logData?.logs === 'string' ? logData.logs : (Array.isArray(logData?.logs) ? logData.logs.join('\n') : '');
    host.innerHTML = renderPage({ status, logs });
    const pageEl = host.querySelector(`[data-${prefix}-page]`);
    const canAutoRefresh = () => isActive() && Boolean(pageEl && pageEl.isConnected);
    if (status?.running === true) {
      const timer = setTimeout(() => { if (canAutoRefresh()) reload(); }, 1500);
      timer?.unref?.();
    }
    const actionAttr = `data-${prefix}-action`;
    host.onclick = async (e) => {
      const btn = e.target.closest(`[${actionAttr}]`);
      if (!btn || btn.disabled) return;
      const action = btn.getAttribute(actionAttr);
      const name = btn.getAttribute('data-name') || '';
      const runId = btn.getAttribute('data-run-id') || name;
      if (action === 'run-all' || action === 'run') {
        const oldHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner"></span> 提交中';
        try {
          const body = action === 'run-all' ? {} : { account: runId };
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
      if (action === 'add' && openAccountDialog) {
        openAccountDialog({
          onSave: (payload) => api(`${base}/accounts`, { method: 'POST', body: payload }),
          onDone: async (res) => {
            toast(res?.message || '账号已保存');
            try { await reload(); } catch (err) { showToastError(err); }
          },
        });
        return;
      }
      if (action === 'login' && openLoginDialog) {
        openLoginDialog({
          sites,
          initialRegion: btn.getAttribute('data-region') || 'cn',
          initialName: btn.getAttribute('data-name') || '',
          onStart: ({ region, name: accountName }) => api(`${base}/login/start`, { method: 'POST', body: { region, name: accountName } }),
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
        const disabled = btn.getAttribute('data-disabled') === '1';
        btn.disabled = true;
        try {
          await api(`${base}/accounts/toggle`, { method: 'POST', body: { name, disabled } });
          toast(disabled ? `已停用：${name}` : `已启用：${name}`);
          await reload();
        } catch (err) { showToastError(err); btn.disabled = false; }
        return;
      }
      if (action === 'rename') {
        const newName = await promptAction({ title: '重命名账号', label: '账号名称', value: name, placeholder: '输入新的账号名称', confirmText: '重命名', maxLength: 80 });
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
          title: '删除账号',
          message: `确认删除账号「${name}」？本地保存的令牌和状态会被移除，不影响平台账号本身。`,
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
  };
}
