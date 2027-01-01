// Qoder 签到弹窗组件（控制器）：添加 PAT / 令牌账号弹窗与网页登录（二维码 + 轮询）弹窗。
// 不直接依赖管理 API；数据读写通过注入的 onSave / onStart / onPoll / onCancel 回调完成。
import { esc, icon } from '../../core/shared.js';
import { Field, TextInput } from '../ui/index.js';
import { qoderExpiresText } from './qoder-model.js';

function removeDialog(dialog, previousFocus) {
  if (dialog.open) dialog.close();
  dialog.remove();
  try { if (previousFocus && document.contains(previousFocus)) previousFocus.focus(); } catch { /* ignore */ }
}

export function openQoderAccountDialog({ onSave, onDone = null } = {}) {
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'qoder-dialog';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'qoderAccountDialogTitle');
  dialog.innerHTML = `<form method="dialog" class="modal-card qoder-account-modal" id="qoderAccountForm" novalidate>
    <div class="modal-head">
      <h2 id="qoderAccountDialogTitle">添加 Qoder 账号</h2>
      <button class="btn sm icon-only ghost" type="button" data-qoder-dialog-close aria-label="关闭">${icon('close', 'sm')}</button>
    </div>
    <div class="modal-body stack">
      <div class="form-grid">
        ${Field({ label: '账号名称', forId: 'qoderAccName', control: TextInput({ id: 'qoderAccName', placeholder: '例如：主账号 / work', attrs: { maxlength: 80, autocomplete: 'off', required: true } }), help: '本地展示名称，同名会覆盖原账号。' })}
        ${Field({ label: '区域', forId: 'qoderAccRealm', control: '<select id="qoderAccRealm"><option value="cn">国内版 qoder.com.cn</option><option value="intl">国际版 qoder.com</option></select>', help: '决定接口域名与鉴权请求头，保存后不串区。' })}
      </div>
      <div class="qoder-dialog-section">PAT 令牌（推荐，长期有效）</div>
      ${Field({ label: 'Personal Access Token', forId: 'qoderAccPat', control: '<input id="qoderAccPat" type="password" autocomplete="off" spellcheck="false" placeholder="pt-...">', help: '凭证只保存在服务端 qoder/accounts.json（0600），接口与页面不会回显明文。' })}
      <div class="qoder-dialog-section">或：短期令牌 / 网页登录令牌</div>
      ${Field({ label: '访问令牌（可选）', forId: 'qoderAccToken', control: '<input id="qoderAccToken" type="password" autocomplete="off" spellcheck="false" placeholder="jt-... / dt-...">', help: '与 PAT 二选一；若同时填写，优先使用 PAT。' })}
      ${Field({ label: '刷新令牌（可选）', forId: 'qoderAccRefresh', control: '<input id="qoderAccRefresh" type="password" autocomplete="off" spellcheck="false" placeholder="jrt-... / drt-...">', help: '填写后令牌过期时自动续期；轮换后的新令牌会立即回写服务端。' })}
      <div class="alert danger hidden" id="qoderAccountError" role="alert"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-qoder-dialog-close>取消</button>
      <button class="btn primary" type="submit" id="qoderAccountSubmit">保存账号</button>
    </div>
  </form>`;
  const form = dialog.querySelector('form');
  const errBox = dialog.querySelector('#qoderAccountError');
  const submitBtn = dialog.querySelector('#qoderAccountSubmit');
  let saving = false;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    removeDialog(dialog, previousFocus);
  };
  dialog.querySelectorAll('[data-qoder-dialog-close]').forEach((b) => b.addEventListener('click', close));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (!saving) close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog && !saving) close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    const payload = {
      name: String(form.querySelector('#qoderAccName').value || '').trim(),
      region: form.querySelector('#qoderAccRealm').value === 'intl' ? 'intl' : 'cn',
      pat: String(form.querySelector('#qoderAccPat').value || '').trim(),
      token: String(form.querySelector('#qoderAccToken').value || '').trim(),
      refresh_token: String(form.querySelector('#qoderAccRefresh').value || '').trim(),
    };
    errBox.classList.add('hidden');
    if (!payload.name) { errBox.textContent = '请填写账号名称'; errBox.classList.remove('hidden'); form.querySelector('#qoderAccName').focus(); return; }
    if (!payload.pat && !payload.token) { errBox.textContent = '请填写 PAT 或访问令牌'; errBox.classList.remove('hidden'); form.querySelector('#qoderAccPat').focus(); return; }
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
  requestAnimationFrame(() => { try { form.querySelector('#qoderAccName').focus(); } catch { /* ignore */ } });
  return dialog;
}

const LOGIN_BADGE = {
  pending: { tone: 'warn', label: '等待授权' },
  ok: { tone: 'ok', label: '登录成功' },
  expired: { tone: 'danger', label: '二维码已过期' },
  error: { tone: 'danger', label: '授权失败' },
  cancelled: { tone: '', label: '已取消' },
  unknown: { tone: 'danger', label: '会话已失效' },
};

export function openQoderLoginDialog({ sites = [], initialRegion = 'cn', initialName = '', onStart, onPoll, onCancel, onDone = null, pollIntervalMs = 1500 } = {}) {
  const previousFocus = document.activeElement;
  const siteList = sites.length ? sites : [{ id: 'cn', name: '国内版 qoder.com.cn' }, { id: 'intl', name: '国际版 qoder.com' }];
  const dialog = document.createElement('dialog');
  dialog.className = 'qoder-dialog';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'qoderLoginDialogTitle');
  dialog.innerHTML = `<div class="modal-card qoder-login-modal">
    <div class="modal-head">
      <div><h2 id="qoderLoginDialogTitle">网页登录添加 Qoder 账号</h2><div class="desc">通过 Qoder 官方设备授权流程获取令牌，扫码或打开授权链接完成登录</div></div>
      <button class="btn sm icon-only ghost" type="button" data-qoder-dialog-close aria-label="关闭">${icon('close', 'sm')}</button>
    </div>
    <div class="modal-body stack">
      <div data-login-setup class="stack">
        <div class="form-grid">
          ${Field({ label: '区域', forId: 'qoderLoginRealm', control: `<select id="qoderLoginRealm">${siteList.map((s) => `<option value="${esc(s.id)}"${s.id === initialRegion ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`, help: '国内版使用 qoder.com.cn，国际版使用 qoder.com；nonce 与接口域名按区域隔离。' })}
          ${Field({ label: '账号备注（可选）', forId: 'qoderLoginName', control: TextInput({ id: 'qoderLoginName', value: initialName, placeholder: '留空使用 Qoder 昵称或自动命名', attrs: { maxlength: 80, autocomplete: 'off' } }), help: '同名账号会复用原条目并更新凭证。' })}
        </div>
        <div class="row">
          <button class="btn primary" type="button" id="qoderLoginStart">${icon('qr', 'sm')}生成登录二维码</button>
        </div>
        <div class="alert danger hidden" id="qoderLoginError" role="alert"></div>
      </div>
      <div class="qoder-login-panel hidden" data-login-panel>
        <div class="qoder-login-grid">
          <div class="qoder-qr-frame">
            <img id="qoderLoginQr" alt="Qoder 登录二维码">
            <div class="qoder-qr-mask hidden" data-login-mask><div class="stack" style="justify-items:center;gap:8px"><span data-login-mask-text>二维码已失效</span><button class="btn sm primary" type="button" data-login-restart>重新生成二维码</button></div></div>
          </div>
          <div class="stack qoder-login-side">
            <div class="qoder-login-state"><span class="badge" data-login-badge>等待授权</span><span class="qoder-login-msg" data-login-msg role="status" aria-live="polite">等待网页登录授权</span></div>
            <div class="qoder-login-expire small muted" data-login-expire></div>
            <div class="copy-row"><code data-login-url></code><button class="btn sm" type="button" data-login-copy>${icon('copy', 'sm')}复制链接</button></div>
            <div class="row">
              <a class="btn sm" data-login-open target="_blank" rel="noopener">${icon('qr', 'sm')}打开授权页面</a>
              <button class="btn sm" type="button" data-login-restart>重新生成二维码</button>
            </div>
            <div class="help">用 Qoder 客户端或浏览器扫码/打开授权链接，完成登录后会自动保存账号并立即试签一次。二维码约 10 分钟有效，页面停留期间每 1.5 秒自动轮询授权状态。</div>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-qoder-dialog-close>关闭</button>
    </div>
  </div>`;
  const setupEl = dialog.querySelector('[data-login-setup]');
  const startBtn = dialog.querySelector('#qoderLoginStart');
  const errorBox = dialog.querySelector('#qoderLoginError');
  const realmEl = dialog.querySelector('#qoderLoginRealm');
  const nameEl = dialog.querySelector('#qoderLoginName');
  const panel = dialog.querySelector('[data-login-panel]');
  const qrImg = dialog.querySelector('#qoderLoginQr');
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
    // expired / error / cancelled / unknown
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
    msg.textContent = '正在向 Qoder 授权服务申请登录会话…';
    expireEl.textContent = '';
    urlCode.textContent = '';
    openLink.removeAttribute('href');
    try {
      const res = await onStart({ region: realmEl.value === 'intl' ? 'intl' : 'cn', name: String(nameEl.value || '').trim() });
      if (closed) {
        if (res?.state && typeof onCancel === 'function') Promise.resolve(onCancel(res.state)).catch(() => {});
        return;
      }
      starting = false;
      startBtn.disabled = false;
      startBtn.innerHTML = `${icon('qr', 'sm')}生成登录二维码`;
      realmEl.disabled = true;
      nameEl.disabled = true;
      activeState = String(res.state || '');
      if (!activeState) throw new Error('授权服务未返回登录会话');
      qrImg.src = res.qrcode || `/api/admin/qoder/login/qr?state=${encodeURIComponent(activeState)}`;
      qrImg.classList.remove('hidden');
      urlCode.textContent = res.auth_url || '';
      if (res.auth_url) openLink.href = res.auth_url; else openLink.removeAttribute('href');
      expireEl.textContent = res.expires_at ? `有效期至 ${qoderExpiresText(res.expires_at)}` : '';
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
      realmEl.disabled = false;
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
    realmEl.disabled = false;
    setupEl.classList.remove('hidden');
    panel.classList.add('hidden');
    startFlow();
  }));
  copyBtn.addEventListener('click', async () => {
    const url = urlCode.textContent || '';
    if (!url) return;
    try { await navigator.clipboard?.writeText(url); copyBtn.textContent = '已复制'; setTimeout(() => { copyBtn.innerHTML = `${icon('copy', 'sm')}复制链接`; }, 1200); }
    catch { showError('复制失败，请手动选择授权链接复制'); }
  });
  dialog.querySelectorAll('[data-qoder-dialog-close]').forEach((b) => b.addEventListener('click', close));
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  requestAnimationFrame(() => { try { startBtn.focus(); } catch { /* ignore */ } });
  return dialog;
}
