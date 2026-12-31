// 扫码/手机号登录与手动 Cookie 更新弹窗。
import { $, $$, api, toast, showToastError, loadTab } from '../core/shared.js';
import { clearQrCanvas, renderQrCanvas } from '../components/login/qr-canvas.js';
import { createSmsLogin } from '../components/login/sms-login.js';

  // ---- QR login dialog ----
  const QR_AUTO_REFRESH_MS = 50000;
  const qrState = { id: '', targetId: '', targetLabel: '', label: '', surface: 'mac-client', timer: null, refreshTimer: null, active: false, payload: null };
  function getLoginSurface() { return $('#qrSurface')?.value || 'mac-client'; }
  function setLoginSurface(surface) {
    const next = surface === 'windows-client' ? 'windows-client' : 'mac-client';
    const input = $('#qrSurface'); if (input) input.value = next;
    $$('#qrSurfaceSeg .seg-btn', qrDialog).forEach((b) => {
      const on = b.dataset.surface === next;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    qrState.surface = next; smsLogin.setSurface(next);
  }
  let loginMode = 'qr';
  const qrDialog = $('#qrDialog');
  const smsLogin = createSmsLogin({ dialog: qrDialog, onModeChange: (mode) => setLoginMode(mode) });
  function qrSetSteps(step) {
    const order = ['scan', 'confirm', 'done'];
    $$('.qr-step', qrDialog).forEach((el) => {
      if (!el.dataset.step) return;
      const idx = order.indexOf(el.dataset.step), cur = order.indexOf(step);
      el.classList.toggle('active', idx === cur);
    });
  }
  function setLoginMode(mode) {
    loginMode = mode === 'sms' ? 'sms' : 'qr';
    $$('#loginModeSeg .seg-btn', qrDialog).forEach((b) => {
      const on = b.dataset.mode === loginMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#qrSetupQr').classList.toggle('hidden', loginMode !== 'qr');
    $('#smsSetup').classList.toggle('hidden', loginMode !== 'sms');
    $('#qrSetupHint').textContent = loginMode === 'qr'
      ? '使用豆包 App 扫一扫完成登录，按所选登录端生成独立身份并自动写入账号池；服务端保存登录态，浏览器不会接触 Cookie 明文。'
      : '输入中国大陆手机号，接收短信验证码完成登录；按所选登录端生成独立身份并写入账号池，Cookie 只留存在服务端。';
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
    const img = $('#qrImage'); img.removeAttribute('src');
    clearQrCanvas();
    $('#qrMask').classList.add('hidden'); $('#qrLoading').classList.add('hidden');
    $('#qrRegenerateBtn').style.display = 'none';
    $('#qrStartBtn').disabled = false; $('#qrStartBtn').textContent = '生成登录二维码';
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
    const badge = $('#qrStatusBadge'), text = $('#qrStatusText'), mask = $('#qrMask'), loading = $('#qrLoading'), img = $('#qrImage');
    loading.classList.add('hidden');
    if (view.qrImage && img.getAttribute('src') !== view.qrImage) {
      img.onload = () => { try { renderQrCanvas(img); } catch {} };
      img.src = view.qrImage;
      if (img.complete && img.naturalWidth) { try { renderQrCanvas(img); } catch {} }
    }
    const status = view.status || 'waiting_scan';
    badge.className = 'status-pill ' + ({ waiting_scan: 'waiting', scanned: 'scanned', confirmed: 'ok', expired: 'expired', error: 'danger' }[status] || 'waiting');
    badge.textContent = { waiting_scan: '等待扫码', scanned: '已扫码', confirmed: '登录成功', expired: '二维码已过期', error: '生成失败' }[status] || '等待扫码';
    text.textContent = view.message || '请使用豆包 App 扫码登录';
    mask.classList.toggle('hidden', !(status === 'expired' || status === 'error' || status === 'confirmed'));
    if (status === 'expired' || status === 'error') $('#qrMaskText').textContent = view.message || '二维码已过期';
    if (status === 'confirmed') $('#qrMaskText').textContent = '登录成功';
    $('#qrRegenerateBtn').style.display = (status === 'expired' || status === 'error') ? 'inline' : 'none';
    if (status === 'waiting_scan') qrSetSteps('scan');
    else if (status === 'scanned') qrSetSteps('confirm');
    else if (status === 'confirmed') qrSetSteps('done');
    if (status === 'waiting_scan') {
      // 上游二维码有效期约 63 秒；自动在约 50 秒时换新码，避免用户扫到过期二维码。
      text.textContent = (view.message || '请使用豆包 App 扫码登录') + ' · 约 50 秒后自动刷新';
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
    $('#qrSetup').classList.add('hidden'); $('#smsStage').classList.add('hidden'); $('#qrStage').classList.remove('hidden');
    $('#qrMask').classList.add('hidden'); $('#qrLoading').classList.remove('hidden'); $('#qrRegenerateBtn').style.display = 'none';
    $('#qrStatusBadge').className = 'status-pill waiting'; $('#qrStatusBadge').textContent = autoRefresh ? '刷新中' : '生成中';
    $('#qrStatusText').textContent = autoRefresh ? '二维码即将过期，正在自动刷新…' : '正在获取二维码…';
    if (!autoRefresh) { $('#qrImage').removeAttribute('src'); clearQrCanvas(); }
    qrSetSteps('scan');
    try {
      const view = await api('/accounts/qr', { method: 'POST', body: payload });
      qrApply(view);
    } catch (err) {
      qrState.active = false; stopQrAutoRefresh();
      $('#qrLoading').classList.add('hidden'); $('#qrMask').classList.remove('hidden'); $('#qrMaskText').textContent = '生成二维码失败';
      $('#qrStatusBadge').className = 'status-pill danger'; $('#qrStatusBadge').textContent = '生成失败'; $('#qrStatusText').textContent = String(err?.message || err);
      $('#qrRegenerateBtn').style.display = 'inline';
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
    if (targetId) openCookieDialog(targetId, targetLabel);
    else {
      const details = $('#accountForm')?.closest('details');
      if (details) { details.open = true; details.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#accLabel')?.focus(); }
    }
  });

  // ---- manual cookie dialog (advanced) ----
  const cookieDialog = $('#cookieDialog');
  function openCookieDialog(id, label) {
    $('#cookieUpdateInput').value = ''; $('#cookieForm').dataset.id = id;
    $('#cookieDialogTitle').textContent = '更新登录态 · ' + (label || id);
    if (!cookieDialog.open) cookieDialog.showModal();
  }
  $('#cookieCloseBtn').addEventListener('click', () => cookieDialog.close());
  $('#cookieCancelBtn').addEventListener('click', () => cookieDialog.close());
  $('#cookieForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const id = e.currentTarget.dataset.id; const cookie = $('#cookieUpdateInput').value.trim(); if (!cookie) return;
    const btn = $('#cookieSaveBtn'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 保存中';
    try { await api('/accounts/' + encodeURIComponent(id), { method: 'PATCH', body: { cookie } }); cookieDialog.close(); toast('登录态已更新'); await loadTab('accounts'); }
    catch (err) { showToastError(err); }
    finally { btn.disabled = false; btn.textContent = '保存登录态'; }
  });


export { openQrDialog, stopQrPolling };

