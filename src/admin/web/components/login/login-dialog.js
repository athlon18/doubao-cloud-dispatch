// 登录弹窗组件：扫码会话轮询/约 50 秒自动刷新、登录端选择、扫码/手机号模式切换与目标账号上下文。
import { $, api, toast, loadTab } from '../../core/shared.js';
import { renderLoginSurfaceView, renderLoginModeView, renderQrStepsView, resetQrStageView, renderQrStartingView, renderQrErrorView, renderQrStatusView } from './login-dialog-view.js';

export function createLoginDialog({ dialog: qrDialog, smsLogin, onManualCookie }) {
  // ---- QR login dialog ----
  const QR_AUTO_REFRESH_MS = 50000;
  const qrState = { id: '', targetId: '', targetLabel: '', label: '', surface: 'mac-client', timer: null, refreshTimer: null, active: false, payload: null };
  function getLoginSurface() { return $('#qrSurface')?.value || 'mac-client'; }
  function setLoginSurface(surface) {
    const next = surface === 'windows-client' ? 'windows-client' : 'mac-client';
    renderLoginSurfaceView(qrDialog, next);
    qrState.surface = next; smsLogin.setSurface(next);
  }
  let loginMode = 'qr';
  function setLoginMode(mode) {
    loginMode = mode === 'sms' ? 'sms' : 'qr';
    renderLoginModeView(qrDialog, loginMode);
    if (!$('#qrStage').classList.contains('hidden') || !$('#smsStage').classList.contains('hidden')) return;
    const target = qrState.targetId || smsLogin.getTargetId();
    $('#qrTitle').textContent = (target ? '更新登录态 · ' + (qrState.targetLabel || smsLogin.getTargetLabel()) : '')
      || (loginMode === 'qr' ? '扫码登录豆包账号' : '手机号登录豆包账号');
  }
  function stopQrPolling() { if (qrState.timer) { clearTimeout(qrState.timer); qrState.timer = null; } }
  function stopQrAutoRefresh() { if (qrState.refreshTimer) { clearTimeout(qrState.refreshTimer); qrState.refreshTimer = null; } }
  function qrReset() {
    stopQrPolling(); stopQrAutoRefresh();
    qrState.id = ''; qrState.active = false; qrState.payload = null;
    resetQrStageView();
  }
  async function cancelActiveQr() {
    const id = qrState.id; const active = qrState.active; stopQrPolling(); stopQrAutoRefresh(); qrState.id = ''; qrState.active = false; qrState.payload = null;
    if (id && active) { try { await api('/accounts/qr/' + encodeURIComponent(id), { method: 'DELETE' }); } catch {} }
  }
  function openSmsSetup({ accountId = '', label = '', surface = '' } = {}) {
    cancelActiveQr(); qrReset(); smsLogin.resetStage();
    setLoginSurface(surface || getLoginSurface());
    qrState.targetId = accountId; qrState.targetLabel = label; qrState.label = label;
    smsLogin.setTarget(accountId, label);
    $('#qrStage').classList.add('hidden'); $('#smsStage').classList.add('hidden');
    $('#qrSetup').classList.remove('hidden');
    $('#qrLabel').value = label || '';
    setLoginMode('sms');
    $('#qrTitle').textContent = accountId ? '手机号登录更新账号 · ' + label : '手机号登录豆包账号';
    $('#smsMobile').focus();
  }
  function qrApply(view) {
    qrState.id = view.id || qrState.id;
    const status = renderQrStatusView(qrDialog, view);
    if (status === 'waiting_scan') {
      // 上游二维码有效期约 63 秒；自动在约 50 秒时换新码，避免用户扫到过期二维码。
      $('#qrStatusText').textContent = (view.message || '请使用豆包 App 扫码登录') + ' · 约 50 秒后自动刷新';
      scheduleQrAutoRefresh();
    } else if (status === 'scanned' || status === 'confirmed' || status === 'expired' || status === 'error') {
      // 已扫码进入手机确认阶段时不换码，避免打断确认。
      stopQrAutoRefresh();
    }
    if (status === 'confirmed') {
      stopQrPolling(); stopQrAutoRefresh(); qrState.active = false; qrState.id = '';
      const label = view.account?.label || qrState.targetLabel || '账号';
      setTimeout(async () => { if (qrDialog.open) qrDialog.close(); toast('登录成功，已保存账号「' + label + '」'); await loadTab('accounts'); }, 700);
    } else if (status === 'waiting_scan' || status === 'scanned') {
      scheduleQrPoll();
    }
  }
  function scheduleQrAutoRefresh() {
    if (qrState.refreshTimer) return;
    const id = qrState.id; if (!id || !qrState.payload) return;
    qrState.refreshTimer = setTimeout(async () => {
      qrState.refreshTimer = null;
      if (!qrDialog.open || qrState.id !== id || !qrState.active) return;
      // 定时器触发时再确认一次状态；只有仍处于等待扫码态才自动换码。
      try {
        const view = await api('/accounts/qr/' + encodeURIComponent(id));
        if (!qrDialog.open || qrState.id !== id || !qrState.active) return;
        if (view.status === 'waiting_scan') {
          const payload = { ...(qrState.payload || {}), surface: qrState.payload?.surface || qrState.surface || getLoginSurface() };
          await startQrSession(payload, { autoRefresh: true });
        } else {
          qrApply(view);
        }
      } catch { /* 轮询本身会重试；这里不打断用户 */ }
    }, QR_AUTO_REFRESH_MS);
  }
  function scheduleQrPoll(delay = 2000) {
    stopQrPolling();
    const id = qrState.id; if (!id) return;
    qrState.timer = setTimeout(async () => {
      qrState.timer = null;
      if (!qrDialog.open || qrState.id !== id) return;
      try { const view = await api('/accounts/qr/' + encodeURIComponent(id)); if (qrState.id !== id) return; qrApply(view); }
      catch {
        if (qrState.id !== id) return;
        $('#qrStatusText').textContent = '网络异常，重试中…';
        scheduleQrPoll(2500);
      }
    }, delay);
  }
  async function startQrSession(payload, { autoRefresh = false } = {}) {
    stopQrPolling(); stopQrAutoRefresh();
    smsLogin.cancelActive();
    payload = { ...payload, surface: payload.surface || qrState.surface || getLoginSurface() };
    qrState.surface = payload.surface;
    qrState.payload = { ...payload };
    if (qrState.id && qrState.active) { const old = qrState.id; qrState.id = ''; api('/accounts/qr/' + encodeURIComponent(old), { method: 'DELETE' }).catch(() => {}); }
    qrState.active = true;
    renderQrStartingView(autoRefresh);
    renderQrStepsView(qrDialog, 'scan');
    try {
      const view = await api('/accounts/qr', { method: 'POST', body: payload });
      qrApply(view);
    } catch (err) {
      qrState.active = false; stopQrAutoRefresh();
      renderQrErrorView(err);
    }
  }
  function openQrDialog({ accountId = '', label = '', surface = '', profile = '' } = {}) {
    cancelActiveQr(); smsLogin.resetStage();
    const inferred = surface || (profile === 'desktop' ? 'windows-client' : 'mac-client');
    setLoginSurface(inferred);
    qrState.targetId = accountId; qrState.targetLabel = label; qrState.label = label;
    smsLogin.setTarget(accountId, label);
    $('#smsMobile').value = '';
    $('#qrTitle').textContent = accountId ? '扫码更新登录态 · ' + label : '扫码登录豆包账号';
    $('#qrSetup').classList.add('hidden'); $('#smsStage').classList.add('hidden'); $('#qrStage').classList.remove('hidden');
    $('#qrManualBtn').textContent = accountId ? '改用 Cookie 手动更新' : '改用 Cookie 手动导入';
    if (!qrDialog.open) qrDialog.showModal();
    if (accountId) {
      startQrSession({ accountId, label, enabled: true, surface: getLoginSurface() });
    } else {
      qrReset();
      $('#qrStage').classList.add('hidden'); $('#qrSetup').classList.remove('hidden');
      setLoginMode('qr');
      $('#qrTitle').textContent = '扫码登录豆包账号';
      $('#qrLabel').value = '';
      $('#qrLabel').focus();
    }
  }
  $('#qrStartBtn').addEventListener('click', () => {
    const label = $('#qrLabel').value.trim(); qrState.label = label;
    $('#qrLabel').value = label;
    startQrSession({ label, enabled: true, surface: getLoginSurface() });
  });
  $('#qrSurfaceSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-surface]'); if (!btn) return;
    setLoginSurface(btn.dataset.surface);
  });
  $('#loginModeSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode]'); if (!btn) return;
    setLoginMode(btn.dataset.mode);
    $('#qrTitle').textContent = (qrState.targetId || smsLogin.getTargetId())
      ? (loginMode === 'qr' ? '扫码更新登录态 · ' : '手机号登录更新账号 · ') + (qrState.targetLabel || smsLogin.getTargetLabel())
      : (loginMode === 'qr' ? '扫码登录豆包账号' : '手机号登录豆包账号');
    if (loginMode === 'sms') $('#smsMobile').focus(); else $('#qrLabel').focus();
  });
  smsLogin.bindEvents();
  $('#qrUseSmsBtn').addEventListener('click', () => {
    const targetId = qrState.targetId || '';
    const targetLabel = qrState.targetLabel || qrState.label || $('#qrLabel').value.trim();
    openSmsSetup({ accountId: targetId, label: targetLabel, surface: getLoginSurface() });
  });
  $('#qrRefreshBtn').addEventListener('click', () => {
    if (qrState.targetId) startQrSession({ accountId: qrState.targetId, label: qrState.targetLabel, enabled: true, surface: qrState.surface || getLoginSurface() });
    else startQrSession({ label: qrState.label || $('#qrLabel').value.trim(), enabled: true, surface: qrState.surface || getLoginSurface() });
  });
  $('#qrRegenerateBtn').addEventListener('click', () => {
    if (qrState.targetId) startQrSession({ accountId: qrState.targetId, label: qrState.targetLabel, enabled: true, surface: qrState.surface || getLoginSurface() });
    else startQrSession({ label: qrState.label || $('#qrLabel').value.trim(), enabled: true, surface: qrState.surface || getLoginSurface() });
  });
  function closeQrDialog() {
    cancelActiveQr(); smsLogin.cancelActive(); qrReset();
    if (qrDialog.open) qrDialog.close();
  }
  $('#qrCloseBtn').addEventListener('click', closeQrDialog);
  $('#qrCancelBtn').addEventListener('click', closeQrDialog);
  qrDialog.addEventListener('cancel', closeQrDialog);
  $('#qrManualBtn').addEventListener('click', () => {
    const targetId = qrState.targetId, targetLabel = qrState.targetLabel;
    closeQrDialog();
    if (targetId) onManualCookie?.(targetId, targetLabel);
    else {
      const details = $('#accountForm')?.closest('details');
      if (details) { details.open = true; details.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#accLabel')?.focus(); }
    }
  });

  return { openQrDialog, stopQrPolling, setLoginSurface, getLoginSurface, setLoginMode };
}
