// 扫码/手机号登录与手动 Cookie 更新弹窗。
import { $, $$, api, toast, showToastError, loadTab } from '../core/shared.js';

  // ---- QR login dialog ----
  const QR_AUTO_REFRESH_MS = 50000;
  const qrState = { id: '', targetId: '', targetLabel: '', label: '', surface: 'mac-client', timer: null, refreshTimer: null, active: false, payload: null };
  const smsState = { id: '', targetId: '', targetLabel: '', label: '', surface: 'mac-client', active: false, cooldownTimer: null, cooldownUntil: 0 };
  function getLoginSurface() { return $('#qrSurface')?.value || 'mac-client'; }
  function setLoginSurface(surface) {
    const next = surface === 'windows-client' ? 'windows-client' : 'mac-client';
    const input = $('#qrSurface'); if (input) input.value = next;
    $$('#qrSurfaceSeg .seg-btn', qrDialog).forEach((b) => {
      const on = b.dataset.surface === next;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    qrState.surface = next; smsState.surface = next;
  }
  let loginMode = 'qr';
  const qrDialog = $('#qrDialog');
  function qrSetSteps(step) {
    const order = ['scan', 'confirm', 'done'];
    $$('.qr-step', qrDialog).forEach((el) => {
      if (!el.dataset.step) return;
      const idx = order.indexOf(el.dataset.step), cur = order.indexOf(step);
      el.classList.toggle('active', idx === cur);
    });
  }
  function smsSetSteps(step) {
    const order = ['send', 'verify', 'done'];
    $$('[data-sms-step]', qrDialog).forEach((el) => {
      const idx = order.indexOf(el.dataset.smsStep), cur = order.indexOf(step);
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
    const target = qrState.targetId || smsState.targetId;
    $('#qrTitle').textContent = (target ? '更新登录态 · ' + (qrState.targetLabel || smsState.targetLabel) : '')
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
  function clearQrCanvas() {
    const canvas = $('#qrCanvas'); if (canvas) { const ctx = canvas.getContext('2d'); ctx && ctx.clearRect(0, 0, canvas.width, canvas.height); canvas.classList.add('hidden'); }
    const logo = $('#qrLogo'); if (logo) logo.classList.add('hidden');
  }
  function renderQrCanvas(img) {
    const canvas = $('#qrCanvas'), logo = $('#qrLogo');
    if (!canvas || !img || !img.naturalWidth) return;
    const sw = img.naturalWidth, sh = img.naturalHeight;
    const tmp = document.createElement('canvas'); tmp.width = sw; tmp.height = sh;
    const tctx = tmp.getContext('2d', { willReadFrequently: true }); tctx.drawImage(img, 0, 0);
    let data;
    try { data = tctx.getImageData(0, 0, sw, sh).data; } catch { return; }
    const darkAt = (x, y) => { const i = (y * sw + x) * 4; return data[i] + data[i + 1] + data[i + 2] < 384; };
    let minX = sw, minY = sh, maxX = -1, maxY = -1;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (darkAt(x, y)) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    if (maxX < 0) return;
    let run = 0; while (minX + run <= maxX && darkAt(minX + run, minY)) run++;
    const moduleEst = run / 7;
    const bboxW = maxX - minX + 1, bboxH = maxY - minY + 1;
    const N = Math.round(bboxW / moduleEst);
    if (N < 21 || N > 177 || Math.abs(N - bboxW / moduleEst) > 1.5) return;
    const cellX = bboxW / N, cellY = bboxH / N;
    const mat = Array.from({ length: N }, () => new Uint8Array(N));
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const x = Math.min(sw - 1, Math.max(0, Math.floor(minX + (c + 0.5) * cellX)));
      const y = Math.min(sh - 1, Math.max(0, Math.floor(minY + (r + 0.5) * cellY)));
      mat[r][c] = darkAt(x, y) ? 1 : 0;
    }
    const pad = 3, total = N + pad * 2, size = 720;
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
    const cell = size / total, ox = pad * cell, oy = pad * cell;
    const inFinder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= N - 7) || (r >= N - 7 && c < 7);
    const logoR = Math.max(2, Math.floor(N * 0.11));
    const logoC = Math.floor((N - 1) / 2);
    const inLogo = (r, c) => Math.abs(r - logoC) <= logoR && Math.abs(c - logoC) <= logoR;
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (!mat[r][c] || inFinder(r, c) || inLogo(r, c)) continue;
      const x = ox + c * cell, y = oy + r * cell, padDot = cell * 0.07, w = cell - padDot * 2;
      ctx.beginPath(); ctx.roundRect(x + padDot, y + padDot, w, w, w * 0.44); ctx.fill();
    }
    const drawFinder = (r0, c0) => {
      const x = ox + c0 * cell, y = oy + r0 * cell, s = 7 * cell;
      ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.roundRect(x, y, s, s, cell * 2.1); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(x + cell, y + cell, s - 2 * cell, s - 2 * cell, cell * 1.4); ctx.fill();
      ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.roundRect(x + 2 * cell, y + 2 * cell, s - 4 * cell, s - 4 * cell, cell * 0.75); ctx.fill();
    };
    drawFinder(0, 0); drawFinder(0, N - 7); drawFinder(N - 7, 0);
    canvas.classList.remove('hidden');
    logo.classList.remove('hidden');
  }
  async function cancelActiveQr() {
    const id = qrState.id; const active = qrState.active; stopQrPolling(); stopQrAutoRefresh(); qrState.id = ''; qrState.active = false; qrState.payload = null;
    if (id && active) { try { await api('/accounts/qr/' + encodeURIComponent(id), { method: 'DELETE' }); } catch {} }
  }
  function stopSmsCooldown() {
    if (smsState.cooldownTimer) { clearInterval(smsState.cooldownTimer); smsState.cooldownTimer = null; }
    const btn = $('#smsResendBtn'); if (btn) { btn.disabled = false; btn.textContent = '重新发送验证码'; }
  }
  function tickSmsCooldown() {
    const btn = $('#smsResendBtn'); if (!btn) return;
    const left = Math.ceil((smsState.cooldownUntil - Date.now()) / 1000);
    if (left > 0) { btn.disabled = true; btn.textContent = '重新发送验证码（' + left + 's）'; }
    else { stopSmsCooldown(); }
  }
  function startSmsCooldown(seconds = 60) {
    if (smsState.cooldownTimer) { clearInterval(smsState.cooldownTimer); smsState.cooldownTimer = null; }
    smsState.cooldownUntil = Date.now() + seconds * 1000;
    tickSmsCooldown();
    if (smsState.cooldownUntil > Date.now()) smsState.cooldownTimer = setInterval(tickSmsCooldown, 1000);
  }
  function cancelActiveSms() {
    stopSmsCooldown();
    const id = smsState.id; const active = smsState.active;
    smsState.id = ''; smsState.active = false; smsState.cooldownUntil = 0;
    if (id && active) { try { api('/accounts/sms/' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {}); } catch {} }
  }
  function resetSmsStage() {
    cancelActiveSms();
    $('#smsStage').classList.add('hidden');
    $('#smsCode').value = ''; $('#smsCode').disabled = false;
    $('#smsVerifyBtn').disabled = false; $('#smsVerifyBtn').textContent = '验证并登录';
    $('#smsResendBtn').disabled = false; $('#smsResendBtn').textContent = '重新发送验证码';
  }
  function smsApply(view) {
    smsState.id = view.id || smsState.id;
    const status = view.status || 'code_sent';
    const text = $('#smsStatusText');
    text.textContent = view.message || '验证码已发送';
    if (status === 'confirmed') {
      stopSmsCooldown(); smsState.active = false; smsState.id = ''; smsSetSteps('done');
      $('#smsVerifyBtn').disabled = true; $('#smsVerifyBtn').textContent = '登录成功';
      const label = view.account?.label || smsState.targetLabel || $('#qrLabel').value.trim() || '账号';
      setTimeout(async () => { if (qrDialog.open) qrDialog.close(); toast('登录成功，已保存账号「' + label + '」'); await loadTab('accounts'); }, 700);
      return;
    }
    if (status === 'code_sent') {
      smsState.active = true; smsSetSteps('verify');
      $('#smsCode').disabled = false; $('#smsCode').focus();
      $('#smsVerifyBtn').disabled = false; $('#smsVerifyBtn').textContent = '验证并登录';
      if (smsState.cooldownTimer || Date.now() < smsState.cooldownUntil) tickSmsCooldown();
      return;
    }
    stopSmsCooldown(); smsState.active = false; smsState.id = '';
    smsSetSteps('send');
    $('#smsVerifyBtn').disabled = true; $('#smsVerifyBtn').textContent = '验证并登录';
    $('#smsResendBtn').disabled = false; $('#smsResendBtn').textContent = '重新发送验证码';
    toast(view.message || '验证码登录失败，请重新发送', true);
  }
  async function startSmsSession(payload) {
    cancelActiveSms();
    payload = { ...payload, surface: payload.surface || smsState.surface || getLoginSurface() };
    smsState.surface = payload.surface;
    smsState.active = true; smsState.id = '';
    smsState.label = payload.label || ''; smsState.targetId = payload.accountId || ''; smsState.targetLabel = payload.label || ''; smsState.mobileRaw = payload.mobile || '';
    $('#qrSetup').classList.add('hidden'); $('#qrStage').classList.add('hidden'); $('#smsStage').classList.remove('hidden');
    $('#qrTitle').textContent = payload.accountId ? '手机号登录更新账号 · ' + (payload.label || '') : '手机号登录豆包账号';
    $('#smsStatusText').textContent = '正在发送验证码…'; $('#smsCode').value = ''; $('#smsCode').disabled = true;
    $('#smsVerifyBtn').disabled = true; $('#smsVerifyBtn').textContent = '验证并登录';
    $('#smsResendBtn').disabled = true; $('#smsResendBtn').textContent = '重新发送验证码';
    smsSetSteps('send');
    try {
      const view = await api('/accounts/sms', { method: 'POST', body: payload });
      smsApply(view);
      if (view.status === 'code_sent') startSmsCooldown(60);
    } catch (err) {
      smsState.active = false; smsState.id = '';
      $('#smsStage').classList.add('hidden'); $('#qrSetup').classList.remove('hidden'); setLoginMode('sms');
      toast(String(err?.message || err), true);
    }
  }
  async function verifySmsSession() {
    const id = smsState.id;
    if (!id) { toast('请先发送验证码', true); return; }
    const code = $('#smsCode').value.replace(/\s+/g, '');
    if (!/^\d{4,8}$/.test(code)) { toast('请输入正确的短信验证码', true); $('#smsCode').focus(); return; }
    const btn = $('#smsVerifyBtn'); btn.disabled = true; btn.textContent = '验证中…';
    try {
      const view = await api('/accounts/sms/' + encodeURIComponent(id) + '/verify', { method: 'POST', body: { code } });
      smsApply(view);
    } catch (err) {
      toast(String(err?.message || err), true);
      btn.disabled = false; btn.textContent = '验证并登录';
      $('#smsCode').focus(); $('#smsCode').select();
    }
  }
  function openSmsSetup({ accountId = '', label = '', surface = '' } = {}) {
    cancelActiveQr(); qrReset(); resetSmsStage();
    setLoginSurface(surface || getLoginSurface());
    qrState.targetId = accountId; qrState.targetLabel = label; qrState.label = label;
    smsState.targetId = accountId; smsState.targetLabel = label; smsState.label = label;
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
      catch (err) {
        if (qrState.id !== id) return;
        $('#qrStatusText').textContent = '网络异常，重试中…';
        scheduleQrPoll(2500);
      }
    }, delay);
  }
  async function startQrSession(payload, { autoRefresh = false } = {}) {
    stopQrPolling(); stopQrAutoRefresh();
    cancelActiveSms();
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
    cancelActiveQr(); resetSmsStage();
    const inferred = surface || (profile === 'desktop' ? 'windows-client' : 'mac-client');
    setLoginSurface(inferred);
    qrState.targetId = accountId; qrState.targetLabel = label; qrState.label = label;
    smsState.targetId = accountId; smsState.targetLabel = label; smsState.label = label;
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
    $('#qrTitle').textContent = (qrState.targetId || smsState.targetId)
      ? (loginMode === 'qr' ? '扫码更新登录态 · ' : '手机号登录更新账号 · ') + (qrState.targetLabel || smsState.targetLabel)
      : (loginMode === 'qr' ? '扫码登录豆包账号' : '手机号登录豆包账号');
    if (loginMode === 'sms') $('#smsMobile').focus(); else $('#qrLabel').focus();
  });
  $('#smsSendBtn').addEventListener('click', async () => {
    const mobile = $('#smsMobile').value.trim();
    const label = $('#qrLabel').value.trim();
    if (!/^(\+?86[\s-]?)?1\d{10}$/.test(mobile.replace(/[\s-]/g, ''))) {
      toast('请输入正确的中国大陆 11 位手机号', true); $('#smsMobile').focus(); return;
    }
    const btn = $('#smsSendBtn'); btn.disabled = true; btn.textContent = '发送中…';
    const payload = { label, mobile, enabled: true };
    if (smsState.targetId) payload.accountId = smsState.targetId;
    try { await startSmsSession(payload); }
    finally { btn.disabled = false; btn.textContent = '发送验证码'; }
  });
  $('#smsVerifyBtn').addEventListener('click', verifySmsSession);
  $('#smsCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); verifySmsSession(); } });
  $('#smsResendBtn').addEventListener('click', async () => {
    const mobile = smsState.mobileRaw || $('#smsMobile').value.trim();
    if (!mobile) { toast('请先填写手机号', true); return; }
    const payload = { label: smsState.label || $('#qrLabel').value.trim(), mobile, enabled: true };
    if (smsState.targetId) payload.accountId = smsState.targetId;
    $('#smsResendBtn').disabled = true; $('#smsResendBtn').textContent = '发送中…';
    await startSmsSession(payload);
  });
  $('#smsBackBtn').addEventListener('click', () => {
    const targetId = smsState.targetId, targetLabel = smsState.targetLabel;
    resetSmsStage();
    $('#smsStage').classList.add('hidden'); $('#qrSetup').classList.remove('hidden');
    $('#qrTitle').textContent = targetId ? '手机号登录更新账号 · ' + targetLabel : '手机号登录豆包账号';
    setLoginMode('sms');
    $('#smsMobile').focus();
  });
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
    cancelActiveQr(); cancelActiveSms(); qrReset();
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

