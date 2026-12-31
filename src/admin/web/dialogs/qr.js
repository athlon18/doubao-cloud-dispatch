// 登录弹窗装配入口：组合扫码/手机号登录组件，并承载手动 Cookie 更新弹窗。
import { $, api, toast, showToastError, loadTab } from '../core/shared.js';
import { createSmsLogin } from '../components/login/sms-login.js';
import { createLoginDialog } from '../components/login/login-dialog.js';

const qrDialog = $('#qrDialog');
let loginDialog = null;
const smsLogin = createSmsLogin({ dialog: qrDialog, onModeChange: (mode) => loginDialog?.setLoginMode(mode) });
loginDialog = createLoginDialog({ dialog: qrDialog, smsLogin, onManualCookie: openCookieDialog });
smsLogin.bindEvents();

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


function openQrDialog(options) { return loginDialog.openQrDialog(options); }
function stopQrPolling() { return loginDialog.stopQrPolling(); }

export { openQrDialog, stopQrPolling };
