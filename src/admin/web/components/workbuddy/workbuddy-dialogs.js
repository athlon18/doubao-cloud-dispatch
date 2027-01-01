// WorkBuddy 签到弹窗组件：手动添加令牌弹窗与网页授权登录（二维码 + 状态轮询）弹窗。
// 不直接依赖管理 API；数据读写通过注入的 onSave / onStart / onPoll / onCancel 回调完成。
import { esc, icon } from '../../core/shared.js';
import { Field, TextInput } from '../ui/index.js';
import { workbuddyExpiresText } from './workbuddy-model.js';

function removeDialog(dialog, previousFocus) {
  if (dialog.open) dialog.close();
  dialog.remove();
  try { if (previousFocus && document.contains(previousFocus)) previousFocus.focus(); } catch { /* ignore */ }
}

export function openWorkBuddyAccountDialog({ onSave, onDone = null } = {}) {
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'workbuddy-dialog';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'workbuddyAccountDialogTitle');
  dialog.innerHTML = `<form method="dialog" class="modal-card workbuddy-account-modal" id="workbuddyAccountForm" novalidate>
    <div class="modal-head">
      <h2 id="workbuddyAccountDialogTitle">手动添加 WorkBuddy 令牌</h2>
      <button class="btn sm icon-only ghost" type="button" data-wb-dialog-close aria-label="关闭">${icon('close', 'sm')}</button>
    </div>
    <div class="modal-body stack">
      <div class="form-grid">
        ${Field({ label: '账号名称', forId: 'workbuddyAccName', control: TextInput({ id: 'workbuddyAccName', placeholder: '例如：主账号 / work', attrs: { maxlength: 80, autocomplete: 'off', required: true } }), help: '本地展示名称，同名会覆盖原账号。' })}
        ${Field({ label: '区域', forId: 'workbuddyAccRegion', control: '<select id="workbuddyAccRegion"><option value="cn">WorkBuddy 国内版（www.workbuddy.cn）</option><option value="intl">WorkBuddy 国际版（www.workbuddy.ai）</option></select>', help: '决定站点域名、授权 platform（workbuddy / workbuddy-ai）与客户端画像；保存后不串区。' })}
      </div>
      ${Field({ label: '访问令牌 access_token', forId: 'workbuddyAccToken', control: '<input id="workbuddyAccToken" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴 WorkBuddy 网页登录后的 access token">', help: '凭证只保存在服务端 workbuddy/accounts.json（0600），接口与页面不会回显明文。' })}
      <div class="form-grid">
        ${Field({ label: '刷新令牌 refresh_token（可选）', forId: 'workbuddyAccRefresh', control: '<input id="workbuddyAccRefresh" type="password" autocomplete="off" spellcheck="false" placeholder="可留空">', help: '填写后可自动续期；不填则访问令牌过期后需要重新登录。' })}
        ${Field({ label: 'User ID（可选）', forId: 'workbuddyAccUserId', control: TextInput({ id: 'workbuddyAccUserId', placeholder: '登录后账号的 user_id', attrs: { maxlength: 120, autocomplete: 'off' } }), help: '部分签到接口会带上 X-User-Id；网页授权会自动填写。' })}
      </div>
      ${Field({ label: '企业 / 租户 ID（可选）', forId: 'workbuddyAccEnterprise', control: TextInput({ id: 'workbuddyAccEnterprise', placeholder: 'enterprise_id / tenant_id', attrs: { maxlength: 120, autocomplete: 'off' } }), help: '企业账号会同时作为 X-Enterprise-Id 与 X-Tenant-Id 发送。' })}
      <div class="alert danger hidden" id="workbuddyAccountError" role="alert"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-wb-dialog-close>取消</button>
      <button class="btn primary" type="submit" id="workbuddyAccountSubmit">保存账号</button>
    </div>
  </form>`;
  const form = dialog.querySelector('form');
  const errBox = dialog.querySelector('#workbuddyAccountError');
  const submitBtn = dialog.querySelector('#workbuddyAccountSubmit');
  let saving = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    removeDialog(dialog, previousFocus);
  };
  dialog.querySelectorAll('[data-wb-dialog-close]').forEach((b) => b.addEventListener('click', close));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (!saving) close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog && !saving) close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    const payload = {
      name: String(form.querySelector('#workbuddyAccName').value || '').trim(),
      region: form.querySelector('#workbuddyAccRegion').value === 'intl' ? 'intl' : 'cn',
      access_token: String(form.querySelector('#workbuddyAccToken').value || '').trim(),
      refresh_token: String(form.querySelector('#workbuddyAccRefresh').value || '').trim(),
      user_id: String(form.querySelector('#workbuddyAccUserId').value || '').trim(),
      enterprise_id: String(form.querySelector('#workbuddyAccEnterprise').value || '').trim(),
    };
    errBox.classList.add('hidden');
    if (!payload.name) { errBox.textContent = '请填写账号名称'; errBox.classList.remove('hidden'); form.querySelector('#workbuddyAccName').focus(); return; }
    if (!payload.access_token) { errBox.textContent = '请填写访问令牌 access_token'; errBox.classList.remove('hidden'); form.querySelector('#workbuddyAccToken').focus(); return; }
    saving = true;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner"></span> 保存中';
    try {
      const result = await onSave(payload);
      saving = false;
      close();
      if (typeof onDone === 'function') onDone(result);
    } catch (err) {
      saving = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '保存账号';
      errBox.textContent = String(err?.message || err || '保存失败');
      errBox.classList.remove('hidden');
    }
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  requestAnimationFrame(() => { try { form.querySelector('#workbuddyAccName').focus(); } catch { /* ignore */ } });
  return dialog;
}

const LOGIN_BADGE = {
  pending: { tone: 'warn', label: '等待授权' },
  ok: { tone: 'ok', label: '登录成功' },
  expired: { tone: 'danger', label: '授权已过期' },
  error: { tone: 'danger', label: '授权失败' },
  cancelled: { tone: '', label: '已取消' },
  unknown: { tone: 'danger', label: '会话已失效' },
};

export function openWorkBuddyLoginDialog({
  sites = [], onStart, onPoll, onCancel, onDone = null, pollIntervalMs = 1500,
  initialRegion = 'cn', initialName = '',
} = {}) {
  const previousFocus = document.activeElement;
  const siteList = sites.length ? sites : [
    { id: 'cn', name: 'WorkBuddy 国内版（www.workbuddy.cn）' },
    { id: 'intl', name: 'WorkBuddy 国际版（www.workbuddy.ai）' },
  ];
  const dialog = document.createElement('dialog');
  dialog.className = 'workbuddy-dialog workbuddy-login-dialog';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'workbuddyLoginDialogTitle');
  dialog.innerHTML = `<div class="modal-card workbuddy-login-modal">
    <div class="modal-head">
      <div><h2 id="workbuddyLoginDialogTitle">网页登录添加 WorkBuddy 账号</h2><div class="desc">通过 WorkBuddy 官方插件授权流程获取令牌，扫码或打开授权链接完成登录</div></div>
      <button class="btn sm icon-only ghost" type="button" data-wb-dialog-close aria-label="关闭">${icon('close', 'sm')}</button>
    </div>
    <div class="modal-body stack">
      <div data-login-setup class="stack">
        <div class="form-grid">
          ${Field({ label: '区域', forId: 'workbuddyLoginRegion', control: `<select id="workbuddyLoginRegion">${siteList.map((s) => `<option value="${esc(s.id)}"${s.id === initialRegion ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`, help: '国内版与 WorkBuddy 国际版账号、接口域名和协议头完全隔离，不能串区。' })}
          ${Field({ label: '账号备注（可选）', forId: 'workbuddyLoginName', control: TextInput({ id: 'workbuddyLoginName', value: initialName, placeholder: '留空使用账号昵称或自动命名', attrs: { maxlength: 80, autocomplete: 'off' } }), help: '填写已存在的账号名会复用原条目并更新凭证。' })}
        </div>
        <div class="row">
          <button class="btn primary" type="button" id="workbuddyLoginStart">${icon('qr', 'sm')}生成登录二维码</button>
        </div>
        <div class="alert danger hidden" id="workbuddyLoginError" role="alert"></div>
      </div>
      <div class="workbuddy-login-panel hidden" data-login-panel>
        <div class="workbuddy-login-grid">
          <div class="workbuddy-qr-frame">
            <img id="workbuddyLoginQr" alt="WorkBuddy 登录二维码">
            <div class="workbuddy-qr-mask hidden" data-login-mask><div class="stack" style="justify-items:center;gap:8px"><span data-login-mask-text>二维码已失效</span><button class="btn sm primary" type="button" data-login-restart>重新生成二维码</button></div></div>
          </div>
          <div class="stack workbuddy-login-side">
            <div class="workbuddy-login-state"><span class="badge" data-login-badge>等待授权</span><span class="workbuddy-login-msg" data-login-msg role="status" aria-live="polite">等待网页登录授权</span></div>
            <div class="workbuddy-login-expire small muted" data-login-expire></div>
            <div class="copy-row"><code data-login-url></code><button class="btn sm" type="button" data-login-copy>${icon('copy', 'sm')}复制链接</button></div>
            <div class="row">
              <a class="btn sm" data-login-open target="_blank" rel="noopener">${icon('qr', 'sm')}打开授权页面</a>
              <button class="btn sm" type="button" data-login-restart>重新生成二维码</button>
            </div>
            <div class="help">用浏览器打开授权链接或用 WorkBuddy App 扫码；授权完成后会自动读取账号信息并保存。授权会话约 5 分钟有效，页面停留期间每 1.5 秒自动轮询状态。</div>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-wb-dialog-close>关闭</button>
    </div>
  </div>`;
  const setupEl = dialog.querySelector('[data-login-setup]');
  const startBtn = dialog.querySelector('#workbuddyLoginStart');
  const errorBox = dialog.querySelector('#workbuddyLoginError');
  const regionEl = dialog.querySelector('#workbuddyLoginRegion');
  const nameEl = dialog.querySelector('#workbuddyLoginName');
  const panel = dialog.querySelector('[data-login-panel]');
  const qrImg = dialog.querySelector('#workbuddyLoginQr');
  const mask = dialog.querySelector('[data-login-mask]');
  const maskText = dialog.querySelector('[data-login-mask-text]');
  const badge = dialog.querySelector('[data-login-badge]');
  const msg = dialog.querySelector('[data-login-msg]');
  const expireEl = dialog.querySelector('[data-login-expire]');
  const urlCode = dialog.querySelector('[data-login-url]');
  const openLink = dialog.querySelector('[data-login-open]');
  const copyBtn = dialog.querySelector('[data-login-copy]');
  let timer = null;
  let activeState = '';
  let starting = false;
  let doneSuccess = false;
  let closed = false;

  const setBadge = (status, text) => {
    const meta = LOGIN_BADGE[status] || LOGIN_BADGE.pending;
    badge.className = `badge ${meta.tone}`;
    badge.textContent = meta.label;
    if (text) msg.textContent = text;
  };
  const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const showError = (text) => { errorBox.textContent = text; errorBox.classList.remove('hidden'); };
  const clearError = () => { errorBox.textContent = ''; errorBox.classList.add('hidden'); };

  const close = () => {
    if (closed) return;
    closed = true;
    stopTimer();
    const pendingState = activeState;
    activeState = '';
    if (pendingState && !doneSuccess && typeof onCancel === 'function') {
      try { Promise.resolve(onCancel(pendingState)).catch(() => {}); } catch { /* ignore */ }
    }
    removeDialog(dialog, previousFocus);
  };

  const schedulePoll = () => {
    stopTimer();
    if (closed || !activeState) return;
    timer = setTimeout(() => { timer = null; poll(); }, pollIntervalMs);
  };

  const poll = async () => {
    if (closed || !activeState) return;
    const stateId = activeState;
    let snapshot;
    try {
      snapshot = await onPoll(stateId);
    } catch (err) {
      if (closed || activeState !== stateId) return;
      setBadge('error', `查询授权状态失败：${String(err?.message || err)}`);
      schedulePoll();
      return;
    }
    if (closed || activeState !== stateId) return;
    const st = String(snapshot?.status || 'unknown');
    const message = String(snapshot?.message || '');
    if (st === 'pending') {
      setBadge('pending', message || '等待网页登录授权');
      schedulePoll();
      return;
    }
    if (st === 'ok') {
      doneSuccess = true;
      activeState = '';
      stopTimer();
      const label = snapshot?.account_name || snapshot?.name || '账号已添加';
      badge.className = 'badge ok';
      badge.textContent = '登录成功';
      msg.textContent = message || `登录成功，账号已保存：${label}`;
      mask.classList.add('hidden');
      dialog.querySelectorAll('[data-login-restart]').forEach((b) => { b.disabled = true; });
      const doneSnapshot = snapshot;
      setTimeout(() => {
        if (closed) return;
        close();
        if (typeof onDone === 'function') onDone(doneSnapshot);
      }, 500);
      return;
    }
    activeState = '';
    stopTimer();
    setBadge(st, message || '授权未完成');
    maskText.textContent = LOGIN_BADGE[st]?.label || '授权未完成';
    mask.classList.remove('hidden');
    dialog.querySelectorAll('[data-login-restart]').forEach((b) => { b.disabled = false; });
  };

  const startFlow = async () => {
    if (starting || closed) return;
    if (activeState && typeof onCancel === 'function') {
      try { await onCancel(activeState); } catch { /* ignore */ }
    }
    stopTimer();
    activeState = '';
    doneSuccess = false;
    starting = true;
    clearError();
    startBtn.disabled = true;
    startBtn.innerHTML = '<span class="spinner"></span> 生成中';
    dialog.querySelectorAll('[data-login-restart]').forEach((b) => { b.disabled = true; });
    panel.classList.remove('hidden');
    setupEl.classList.add('hidden');
    mask.classList.add('hidden');
    qrImg.removeAttribute('src');
    qrImg.classList.add('hidden');
    badge.className = 'badge warn';
    badge.textContent = '生成二维码';
    msg.textContent = '正在向 WorkBuddy 授权服务申请登录会话…';
    expireEl.textContent = '';
    urlCode.textContent = '';
    openLink.removeAttribute('href');
    try {
      const res = await onStart({ region: regionEl.value === 'intl' ? 'intl' : 'cn', name: String(nameEl.value || '').trim() });
      if (closed) {
        if (res?.state && typeof onCancel === 'function') Promise.resolve(onCancel(res.state)).catch(() => {});
        return;
      }
      starting = false;
      startBtn.disabled = false;
      startBtn.innerHTML = `${icon('qr', 'sm')}生成登录二维码`;
      regionEl.disabled = true;
      nameEl.disabled = true;
      activeState = String(res.state || '');
      if (!activeState) throw new Error('授权服务未返回登录会话');
      qrImg.src = res.qrcode || `/api/admin/checkin/workbuddy/login/qr?state=${encodeURIComponent(activeState)}`;
      qrImg.classList.remove('hidden');
      urlCode.textContent = res.auth_url || '';
      if (res.auth_url) openLink.href = res.auth_url; else openLink.removeAttribute('href');
      expireEl.textContent = res.expires_at ? `有效期至 ${workbuddyExpiresText(res.expires_at)}` : '';
      setBadge('pending', '等待网页登录授权');
      dialog.querySelectorAll('[data-login-restart]').forEach((b) => { b.disabled = false; });
      schedulePoll();
    } catch (err) {
      if (closed) return;
      starting = false;
      startBtn.disabled = false;
      startBtn.innerHTML = `${icon('qr', 'sm')}生成登录二维码`;
      dialog.querySelectorAll('[data-login-restart]').forEach((b) => { b.disabled = false; });
      panel.classList.add('hidden');
      setupEl.classList.remove('hidden');
      regionEl.disabled = false;
      nameEl.disabled = false;
      showError(String(err?.message || err || '生成二维码失败'));
    }
  };

  startBtn.addEventListener('click', startFlow);
  dialog.querySelectorAll('[data-login-restart]').forEach((b) => b.addEventListener('click', () => {
    if (starting) return;
    if (activeState && typeof onCancel === 'function') {
      try { Promise.resolve(onCancel(activeState)).catch(() => {}); } catch { /* ignore */ }
    }
    activeState = '';
    stopTimer();
    regionEl.disabled = false;
    nameEl.disabled = false;
    setupEl.classList.remove('hidden');
    panel.classList.add('hidden');
    startFlow();
  }));
  copyBtn.addEventListener('click', async () => {
    const url = urlCode.textContent || '';
    if (!url) return;
    try {
      await navigator.clipboard?.writeText(url);
      copyBtn.textContent = '已复制';
      setTimeout(() => { copyBtn.innerHTML = `${icon('copy', 'sm')}复制链接`; }, 1200);
    } catch { showError('复制失败，请手动选择授权链接复制'); }
  });
  dialog.querySelectorAll('[data-wb-dialog-close]').forEach((b) => b.addEventListener('click', close));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  requestAnimationFrame(() => { try { startBtn.focus(); } catch { /* ignore */ } });
  return dialog;
}
