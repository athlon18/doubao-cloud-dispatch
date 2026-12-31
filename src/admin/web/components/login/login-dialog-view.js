// 登录弹窗视图组件（纯 DOM 渲染）：登录端/模式切换、扫码步骤、状态徽标、遮罩与错误态。
import { $, $$ } from '../../core/shared.js';
import { clearQrCanvas, renderQrCanvas } from './qr-canvas.js';

export function renderLoginSurfaceView(dialog, surface) {
  const input = $('#qrSurface');
  if (input) input.value = surface;
  $$('#qrSurfaceSeg .seg-btn', dialog).forEach((b) => {
    const on = b.dataset.surface === surface;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

export function renderLoginModeView(dialog, mode) {
  $$('#loginModeSeg .seg-btn', dialog).forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#qrSetupQr').classList.toggle('hidden', mode !== 'qr');
  $('#smsSetup').classList.toggle('hidden', mode !== 'sms');
  $('#qrSetupHint').textContent = mode === 'qr'
    ? '使用豆包 App 扫一扫完成登录，按所选登录端生成独立身份并自动写入账号池；服务端保存登录态，浏览器不会接触 Cookie 明文。'
    : '输入中国大陆手机号，接收短信验证码完成登录；按所选登录端生成独立身份并写入账号池，Cookie 只留存在服务端。';
}

export function renderQrStepsView(dialog, step) {
  const order = ['scan', 'confirm', 'done'];
  $$('.qr-step', dialog).forEach((el) => {
    if (!el.dataset.step) return;
    const idx = order.indexOf(el.dataset.step), cur = order.indexOf(step);
    const on = idx === cur;
    el.classList.toggle('active', on);
    if (on) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
  });
}

export function renderLoginTitleView(text) {
  const title = $('#qrTitle');
  if (title) title.textContent = text;
}

export function setQrStatusMessage(text) {
  const status = $('#qrStatusText');
  if (status) status.textContent = text;
}

export function renderSmsSetupStageView({ accountId = '', label = '' } = {}) {
  $('#qrStage').classList.add('hidden');
  $('#smsStage').classList.add('hidden');
  $('#qrSetup').classList.remove('hidden');
  $('#qrLabel').value = label || '';
  renderLoginTitleView(accountId ? '手机号登录更新账号 · ' + (label || '') : '手机号登录豆包账号');
}

export function renderQrStageOpenView({ accountId = '', label = '', manualText = '' } = {}) {
  $('#smsMobile').value = '';
  renderLoginTitleView(accountId ? '扫码更新登录态 · ' + (label || '') : '扫码登录豆包账号');
  $('#qrSetup').classList.add('hidden');
  $('#smsStage').classList.add('hidden');
  $('#qrStage').classList.remove('hidden');
  if (manualText) $('#qrManualBtn').textContent = manualText;
}

export function renderQrSetupCollapsedView() {
  $('#qrStage').classList.add('hidden');
  $('#qrSetup').classList.remove('hidden');
  $('#qrLabel').value = '';
}

export function resetQrStageView() {
  const img = $('#qrImage'); img.removeAttribute('src');
  clearQrCanvas();
  $('#qrMask').classList.add('hidden'); $('#qrLoading').classList.add('hidden');
  $('#qrRegenerateBtn').style.display = 'none';
  $('#qrStartBtn').disabled = false; $('#qrStartBtn').textContent = '生成登录二维码';
}

export function renderQrStartingView(autoRefresh) {
  $('#qrSetup').classList.add('hidden'); $('#smsStage').classList.add('hidden'); $('#qrStage').classList.remove('hidden');
  $('#qrMask').classList.add('hidden'); $('#qrLoading').classList.remove('hidden'); $('#qrRegenerateBtn').style.display = 'none';
  $('#qrStatusBadge').className = 'status-pill waiting'; $('#qrStatusBadge').textContent = autoRefresh ? '刷新中' : '生成中';
  $('#qrStatusText').textContent = autoRefresh ? '二维码即将过期，正在自动刷新…' : '正在获取二维码…';
  if (!autoRefresh) { $('#qrImage').removeAttribute('src'); clearQrCanvas(); }
}

export function renderQrErrorView(err) {
  $('#qrLoading').classList.add('hidden'); $('#qrMask').classList.remove('hidden'); $('#qrMaskText').textContent = '生成二维码失败';
  $('#qrStatusBadge').className = 'status-pill danger'; $('#qrStatusBadge').textContent = '生成失败'; $('#qrStatusText').textContent = String(err?.message || err);
  $('#qrRegenerateBtn').style.display = 'inline';
}

export function renderQrStatusView(dialog, view) {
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
  if (status === 'waiting_scan') renderQrStepsView(dialog, 'scan');
  else if (status === 'scanned') renderQrStepsView(dialog, 'confirm');
  else if (status === 'confirmed') renderQrStepsView(dialog, 'done');
  return status;
}
