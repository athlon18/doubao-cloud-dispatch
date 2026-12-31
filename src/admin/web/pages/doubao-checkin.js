// 豆包签到页（编排层）：读取豆包提供方状态并绑定手动检查交互，视图渲染委托给纯组件。
import { api, state, loadTab, toast, showToastError } from '../core/shared.js';
import { renderDoubaoPage } from '../components/checkin/doubao-view.js';

async function renderDoubao(host, options = {}) {
  const base = '/checkin/doubao';
  const reload = options.reload || (() => loadTab('checkin', true));
  const isActive = options.isActive || (() => state.tab === 'checkin' && state.checkinProvider === 'doubao');
  const status = await api(`${base}/status`);
  host.innerHTML = renderDoubaoPage({ status });
  const pageEl = host.querySelector('[data-doubao-page]');
  const canAutoRefresh = () => isActive() && Boolean(pageEl && pageEl.isConnected);
  if (status?.running === true) {
    const timer = setTimeout(() => { if (canAutoRefresh()) reload(); }, 1500);
    timer?.unref?.();
  }
  host.onclick = async (e) => {
    const btn = e.target.closest('[data-doubao-action]');
    if (!btn || btn.disabled) return;
    if (btn.dataset.doubaoAction !== 'run') return;
    const accountId = btn.dataset.accountId || '';
    const oldHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 执行中';
    try {
      const res = await api(`${base}/run`, { method: 'POST', body: accountId ? { account_id: accountId } : {} });
      toast(res.message || (accountId ? '已检查该账号' : '已触发豆包签到'));
      await reload();
    } catch (err) {
      showToastError(err);
      btn.disabled = false;
      btn.innerHTML = oldHtml;
    }
  };
}

export { renderDoubao };
