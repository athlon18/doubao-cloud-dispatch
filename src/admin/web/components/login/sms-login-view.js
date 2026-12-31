// 手机号登录视图组件（纯 DOM 渲染）：验证步骤、验证码状态、冷却按钮与返回设置视图。
import { $ } from '../../core/shared.js';

function smsStepsView(step) {
  const order = ['send', 'verify', 'done'];
  const cur = order.indexOf(step);
  for (const el of $('#qrDialog').querySelectorAll('[data-sms-step]')) {
    const on = order.indexOf(el.dataset.smsStep) === cur;
    el.classList.toggle('active', on);
    if (on) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
  }
}

export function setSmsResendState(text, disabled) {
  const btn = $('#smsResendBtn');
  if (!btn) return;
  btn.disabled = !!disabled;
  btn.textContent = text;
}

export function setSmsVerifyState(text, disabled) {
  const btn = $('#smsVerifyBtn');
  if (!btn) return;
  btn.disabled = !!disabled;
  btn.textContent = text;
}

export function setSmsSendState(text, disabled) {
  const btn = $('#smsSendBtn');
  if (!btn) return;
  btn.disabled = !!disabled;
  btn.textContent = text;
}

export function resetSmsStageView() {
  $('#smsStage').classList.add('hidden');
  const code = $('#smsCode');
  if (code) { code.value = ''; code.disabled = false; }
  setSmsVerifyState('验证并登录', false);
  setSmsResendState('重新发送验证码', false);
}

export function renderSmsOpeningView({ accountId, label }) {
  $('#qrSetup').classList.add('hidden');
  $('#qrStage').classList.add('hidden');
  $('#smsStage').classList.remove('hidden');
  $('#qrTitle').textContent = accountId ? '手机号登录更新账号 · ' + (label || '') : '手机号登录豆包账号';
  $('#smsStatusText').textContent = '正在发送验证码…';
  const code = $('#smsCode');
  code.value = ''; code.disabled = true;
  setSmsVerifyState('验证并登录', true);
  setSmsResendState('重新发送验证码', true);
  smsStepsView('send');
}

export function renderSmsConfirmedView() {
  smsStepsView('done');
  setSmsVerifyState('登录成功', true);
}

export function renderSmsCodeSentView() {
  smsStepsView('verify');
  const code = $('#smsCode');
  code.disabled = false;
  code.focus();
  setSmsVerifyState('验证并登录', false);
}

export function renderSmsFailedView(message) {
  smsStepsView('send');
  $('#smsStatusText').textContent = message || '验证码登录失败，请重新发送';
  setSmsVerifyState('验证并登录', true);
  setSmsResendState('重新发送验证码', false);
}

export function renderSmsErrorFallbackView() {
  $('#smsStage').classList.add('hidden');
  $('#qrSetup').classList.remove('hidden');
}

export function renderSmsBackToSetupView(targetId, targetLabel) {
  $('#smsStage').classList.add('hidden');
  $('#qrSetup').classList.remove('hidden');
  $('#qrTitle').textContent = targetId ? '手机号登录更新账号 · ' + targetLabel : '手机号登录豆包账号';
}
