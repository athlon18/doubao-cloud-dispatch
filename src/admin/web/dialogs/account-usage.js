// 账号用量弹窗：负责读取接口、打开/关闭弹窗与签到动作；展示区块在 components/accounts/usage-sections.js。
import { $, api, esc, toast, showToastError, fmtInt, state, loadTab } from '../core/shared.js';
import { renderAccountUsageHtml } from '../components/accounts/usage-sections.js';

const accountUsageDialog = $('#accountUsageDialog');
const usageDialogState = { accountId: '', data: null };

  function renderAccountUsage(data) {
    const body = $('#accountUsageBody'); if (!body) return;
    body.innerHTML = renderAccountUsageHtml(data);
  }

  async function loadAccountUsage(id, { refresh = false } = {}) {
    const body = $('#accountUsageBody'); if (!body) return;
    body.innerHTML = '<div class="usage-loading"><span class="spinner"></span> ' + (refresh ? '正在刷新额度与签到状态…' : '正在读取本地缓存与 Token 统计…') + '</div>';
    const btn = $('#accountUsageRefreshBtn'); if (btn) btn.disabled = true;
    try {
      const data = await api('/accounts/' + encodeURIComponent(id) + '/usage' + (refresh ? '?refresh=1' : ''));
      if (usageDialogState.accountId !== id) return;
      usageDialogState.data = data;
      renderAccountUsage(data);
    } catch (err) {
      body.innerHTML = `<div class="alert danger">读取失败：${esc(String(err?.message || err))}</div>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // 手动触发一次签到状态读取 + 可签时脱机领取：账号卡片与「立即签到/重试签到」按钮共用。
  async function triggerCheckinNow(id, btn) {
    if (!id) return null;
    const oldHtml = btn ? btn.innerHTML : '';
    const oldDisabled = btn ? btn.disabled : false;
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 处理中'; }
    try {
      const r = await api('/accounts/' + encodeURIComponent(id) + '/checkin', { method: 'POST', body: {} });
      const st = r?.state || r?.result?.state || '';
      const errText = r?.error || r?.result?.error || '';
      const reward = r?.rewardAmount ?? r?.auto?.rewardAmount ?? r?.result?.rewardAmount;
      if (r?.ok === true) {
        toast((st === 'already' ? '今日已签到' : '签到成功') + (reward != null ? '（+' + fmtInt(reward) + ' 额度）' : ''));
      } else if (st === 'unavailable') {
        toast('今日暂不可领，已更新签到状态');
      } else if (st === 'no_activity') {
        toast('该账号当前没有签到活动');
      } else if (st === 'claim_capped') {
        toast('今日签到提交已达 2 次上限，明天自动重试', true);
      } else if (st === 'paused' && r?.reason === 'account_cooling') {
        toast('账号冷却中，稍后自动重试', true);
      } else if (st === 'auth_invalid') {
        toast('登录态已失效：' + (errText || '请重新扫码续期'), true);
      } else if (st === 'inflight') {
        toast('签到处理中，请稍候', true);
      } else {
        toast('签到未成功：' + (errText || st || '未知错误'), true);
      }
      if (usageDialogState.accountId === id) {
        await loadAccountUsage(id);
      }
      if (state.tab === 'accounts') {
        try { await loadTab('accounts'); } catch { /* 列表局部刷新失败不影响手动签到结果 */ }
      }
      return r;
    } catch (err) {
      showToastError(err);
      return null;
    } finally {
      if (btn && document.body.contains(btn)) { btn.disabled = oldDisabled; btn.innerHTML = oldHtml; }
    }
  }

  function openAccountUsageDialog(account) {
    usageDialogState.accountId = account.id;
    usageDialogState.data = null;
    $('#accountUsageTitle').textContent = '账号用量 · ' + account.label + (account.nickname && account.nickname !== account.label ? '（' + account.nickname + '）' : '');
    $('#accountUsageFoot').textContent = 'Token 为网关按文本长度估算；签到由后台通过纯 HTTP 脱机签名自动完成（不启动浏览器、不依赖客户端），定时调度不会重复请求已出结论账号；「立即签到/立即检查」会马上触发一次';
    if (!accountUsageDialog.open) accountUsageDialog.showModal();
    loadAccountUsage(account.id);
  }
  $('#accountUsageCloseBtn').addEventListener('click', () => accountUsageDialog.close());
  $('#accountUsageDoneBtn').addEventListener('click', () => accountUsageDialog.close());
  $('#accountUsageRefreshBtn').addEventListener('click', () => { if (usageDialogState.accountId) loadAccountUsage(usageDialogState.accountId, { refresh: true }); });
  $('#accountUsageBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action="checkin-now"]'); if (!btn) return;
    await triggerCheckinNow(btn.dataset.id || usageDialogState.accountId, btn);
  });
  accountUsageDialog.addEventListener('close', () => { usageDialogState.accountId = ''; usageDialogState.data = null; });


export { openAccountUsageDialog, triggerCheckinNow };
