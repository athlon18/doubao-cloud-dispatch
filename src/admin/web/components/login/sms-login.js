// 手机号登录组件：短信验证码发送、冷却倒计时、验证与登录成功收尾的状态机与事件绑定。
import { $, api, toast, loadTab } from '../../core/shared.js';
import { setSmsResendState, setSmsVerifyState, setSmsSendState, resetSmsStageView, renderSmsOpeningView, renderSmsConfirmedView, renderSmsCodeSentView, renderSmsFailedView, renderSmsErrorFallbackView, renderSmsBackToSetupView } from './sms-login-view.js';

export function createSmsLogin({ dialog, onModeChange }) {
  const state = { id: '', targetId: '', targetLabel: '', label: '', surface: 'mac-client', active: false, cooldownTimer: null, cooldownUntil: 0, mobileRaw: '' };

  function setSurface(surface) { state.surface = surface; }
  function setTarget(accountId = '', label = '') { state.targetId = accountId; state.targetLabel = label; state.label = label; }
  function getTargetId() { return state.targetId; }
  function getTargetLabel() { return state.targetLabel; }
  function getLabel() { return state.label; }

  function stopSmsCooldown() {
    if (state.cooldownTimer) { clearInterval(state.cooldownTimer); state.cooldownTimer = null; }
    setSmsResendState('重新发送验证码', false);
  }
  function tickSmsCooldown() {
    const left = Math.ceil((state.cooldownUntil - Date.now()) / 1000);
    if (left > 0) setSmsResendState('重新发送验证码（' + left + 's）', true);
    else stopSmsCooldown();
  }
  function startSmsCooldown(seconds = 60) {
    if (state.cooldownTimer) { clearInterval(state.cooldownTimer); state.cooldownTimer = null; }
    state.cooldownUntil = Date.now() + seconds * 1000;
    tickSmsCooldown();
    if (state.cooldownUntil > Date.now()) state.cooldownTimer = setInterval(tickSmsCooldown, 1000);
  }
  function cancelActive() {
    stopSmsCooldown();
    const id = state.id; const active = state.active;
    state.id = ''; state.active = false; state.cooldownUntil = 0;
    if (id && active) { try { api('/accounts/sms/' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {}); } catch {} }
  }
  function resetStage() {
    cancelActive();
    resetSmsStageView();
  }
  function smsApply(view) {
    state.id = view.id || state.id;
    const status = view.status || 'code_sent';
    $('#smsStatusText').textContent = view.message || '验证码已发送';
    if (status === 'confirmed') {
      stopSmsCooldown(); state.active = false; state.id = '';
      renderSmsConfirmedView();
      const label = view.account?.label || state.targetLabel || $('#qrLabel').value.trim() || '账号';
      setTimeout(async () => { if (dialog.open) dialog.close(); toast('登录成功，已保存账号「' + label + '」'); await loadTab('accounts'); }, 700);
      return;
    }
    if (status === 'code_sent') {
      state.active = true;
      renderSmsCodeSentView();
      if (state.cooldownTimer || Date.now() < state.cooldownUntil) tickSmsCooldown();
      return;
    }
    stopSmsCooldown(); state.active = false; state.id = '';
    renderSmsFailedView(view.message);
    toast(view.message || '验证码登录失败，请重新发送', true);
  }
  async function startSession(payload) {
    cancelActive();
    payload = { ...payload, surface: payload.surface || state.surface || 'mac-client' };
    state.surface = payload.surface;
    state.active = true; state.id = '';
    state.label = payload.label || ''; state.targetId = payload.accountId || ''; state.targetLabel = payload.label || ''; state.mobileRaw = payload.mobile || '';
    renderSmsOpeningView({ accountId: payload.accountId, label: payload.label });
    try {
      const view = await api('/accounts/sms', { method: 'POST', body: payload });
      smsApply(view);
      if (view.status === 'code_sent') startSmsCooldown(60);
    } catch (err) {
      state.active = false; state.id = '';
      renderSmsErrorFallbackView(); onModeChange?.('sms');
      toast(String(err?.message || err), true);
    }
  }
  async function verifySession() {
    const id = state.id;
    if (!id) { toast('请先发送验证码', true); return; }
    const code = $('#smsCode').value.replace(/\s+/g, '');
    if (!/^\d{4,8}$/.test(code)) { toast('请输入正确的短信验证码', true); $('#smsCode').focus(); return; }
    setSmsVerifyState('验证中…', true);
    try {
      const view = await api('/accounts/sms/' + encodeURIComponent(id) + '/verify', { method: 'POST', body: { code } });
      smsApply(view);
    } catch (err) {
      toast(String(err?.message || err), true);
      setSmsVerifyState('验证并登录', false);
      $('#smsCode').focus(); $('#smsCode').select();
    }
  }
  function bindEvents() {
    $('#smsSendBtn').addEventListener('click', async () => {
      const mobile = $('#smsMobile').value.trim();
      const label = $('#qrLabel').value.trim();
      if (!/^(\+?86[\s-]?)?1\d{10}$/.test(mobile.replace(/[\s-]/g, ''))) {
        toast('请输入正确的中国大陆 11 位手机号', true); $('#smsMobile').focus(); return;
      }
      setSmsSendState('发送中…', true);
      const payload = { label, mobile, enabled: true };
      if (state.targetId) payload.accountId = state.targetId;
      try { await startSession(payload); }
      finally { setSmsSendState('发送验证码', false); }
    });
    $('#smsVerifyBtn').addEventListener('click', verifySession);
    $('#smsCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); verifySession(); } });
    $('#smsResendBtn').addEventListener('click', async () => {
      const mobile = state.mobileRaw || $('#smsMobile').value.trim();
      if (!mobile) { toast('请先填写手机号', true); return; }
      const payload = { label: state.label || $('#qrLabel').value.trim(), mobile, enabled: true };
      if (state.targetId) payload.accountId = state.targetId;
      setSmsResendState('发送中…', true);
      await startSession(payload);
    });
    $('#smsBackBtn').addEventListener('click', () => {
      const targetId = state.targetId, targetLabel = state.targetLabel;
      resetStage();
      renderSmsBackToSetupView(targetId, targetLabel);
      onModeChange?.('sms');
      $('#smsMobile').focus();
    });
  }

  return { setSurface, setTarget, getTargetId, getTargetLabel, getLabel, cancelActive, resetStage, startSession, verifySession, bindEvents };
}
