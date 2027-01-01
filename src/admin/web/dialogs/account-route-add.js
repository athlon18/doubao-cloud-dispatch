// 账号添加线路弹窗：可为账号追加 iOS/Android 离线通道（选择已导入的脱机会话包）或账号已绑定端的官方通道。
import { api, toast, showToastError, loadTab, esc } from '../core/shared.js';

const PROFILE_META = [
  { value: 'ios', label: 'iOS 离线通道', hint: '使用该账号独立的 iOS 脱机会话包（mobile-ios*.json）走移动端协议，不需要手机在线。' },
  { value: 'android', label: 'Android 离线通道', hint: '使用该账号独立的 Android 脱机会话包（mobile-android*.json）走移动端协议，不需要手机在线。' },
  { value: 'mac', label: 'Mac 官方通道', hint: '使用账号已绑定的 Mac 官方客户端身份与 Cookie。' },
  { value: 'desktop', label: '桌面官方通道', hint: '仅当账号当前绑定桌面客户端身份时可直接添加。' },
];

function bundleOptions(bundles, profile, accountId) {
  const list = bundles.filter((b) => b.profile === profile);
  if (!list.length) return { html: '', empty: true };
  const html = list.map((b) => {
    const other = (b.usedBy || []).find((u) => u.id !== accountId);
    const notes = [
      b.expired ? '已过期，需重新导入' : '',
      other ? `已绑定账号「${other.label}」，不能串用` : '',
      b.expiresAt ? `到期 ${String(b.expiresAt).slice(0, 10)}` : '未设置到期时间',
    ].filter(Boolean).join(' · ');
    const disabled = !b.valid || b.expired || Boolean(other);
    return `<option value="${esc(b.file)}" ${disabled ? 'disabled' : ''}>${esc(b.file)}${notes ? ' · ' + esc(notes) : ''}</option>`;
  }).join('');
  const usableCount = list.filter((b) => b.valid && !b.expired && !(b.usedBy || []).some((u) => u.id !== accountId)).length;
  return { html, empty: false, usableCount };
}

export async function openAddRouteDialog(account) {
  const existing = new Set((account.routes || []).map((r) => r.profile));
  const officialBound = new Set([
    account.profile,
    String(account.identity?.profile || '').replace(/-client$/, ''),
    String(account.identity?.surface || '').replace(/-client$/, ''),
  ].filter(Boolean));
  const candidates = PROFILE_META.filter((p) => !existing.has(p.value) && (p.value === 'ios' || p.value === 'android' || officialBound.has(p.value)));
  if (!candidates.length) { toast('该账号已配置全部通道线路'); return; }
  let bundles = [];
  try {
    const res = await api('/accounts/offline-bundles');
    bundles = Array.isArray(res?.bundles) ? res.bundles : [];
  } catch (err) { showToastError(err); return; }

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', `为 ${account.label} 添加线路`);
  const profileOpts = candidates.map((p) => `<option value="${p.value}">${esc(p.label)}</option>`).join('');
  dialog.innerHTML = `<form method="dialog" class="modal-card" id="routeAddForm">
    <div class="modal-head"><h2>添加线路 · ${esc(account.label)}</h2><button class="btn sm icon-only ghost" type="button" data-route-close aria-label="关闭">✕</button></div>
    <div class="modal-body">
      <div class="field">
        <label for="routeAddProfile">线路类型</label>
        <select id="routeAddProfile">${profileOpts}</select>
        <div class="help" id="routeAddProfileHelp"></div>
      </div>
      <div class="field" id="routeAddBundleField">
        <label for="routeAddBundle">脱机会话包</label>
        <select id="routeAddBundle"></select>
        <div class="help" id="routeAddBundleHelp">脱机会话包需先用 <span class="mono">scripts/import-mobile-offline.mjs</span> 从该账号真机抓包导入 config 目录；一个包只能绑定一个账号，避免身份串台。</div>
      </div>
      <div class="field">
        <label for="routeAddLabel">线路名称（可选）</label>
        <input id="routeAddLabel" type="text" maxlength="60" placeholder="留空使用默认名称">
        <div class="help">例如显示为「iOS 离线通道」；仅用于展示，不影响实际协议。</div>
      </div>
      <div class="alert info" id="routeAddHint"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-route-close>取消</button>
      <button class="btn primary" type="submit" id="routeAddSaveBtn">添加线路</button>
    </div>
  </form>`;
  document.body.appendChild(dialog);

  const profileEl = dialog.querySelector('#routeAddProfile');
  const bundleField = dialog.querySelector('#routeAddBundleField');
  const bundleEl = dialog.querySelector('#routeAddBundle');
  const helpEl = dialog.querySelector('#routeAddProfileHelp');
  const bundleHelpEl = dialog.querySelector('#routeAddBundleHelp');
  const hintEl = dialog.querySelector('#routeAddHint');
  const saveBtn = dialog.querySelector('#routeAddSaveBtn');
  const originalBundleHelp = bundleHelpEl.innerHTML;

  function sync() {
    const meta = PROFILE_META.find((p) => p.value === profileEl.value) || PROFILE_META[0];
    helpEl.textContent = meta.hint;
    const needBundle = meta.value === 'ios' || meta.value === 'android';
    bundleField.classList.toggle('hidden', !needBundle);
    if (needBundle) {
      const { html, empty, usableCount } = bundleOptions(bundles, meta.value, account.id);
      if (empty || usableCount === 0) {
        bundleEl.innerHTML = `<option value="">${empty ? '没有可用的脱机会话包' : '已有脱机会话包均已绑定其他账号或已过期'}</option>`;
        bundleEl.disabled = true;
        saveBtn.disabled = true;
        bundleHelpEl.innerHTML = empty
          ? `${originalBundleHelp}<br><b>当前 config 目录还没有 ${esc(meta.label)} 的脱机会话包</b>，请先导入该账号真机抓到的抓包文件后再回来添加。`
          : `${originalBundleHelp}<br><b>没有可绑定的 ${esc(meta.label)} 会话包</b>：已有包均已绑定其他账号或已过期，请先导入该账号自己的新脱机会话包，不能复用其他账号的包。`;
        hintEl.textContent = 'iOS / Android 离线通道不是凭空生成的，必须先导入该账号真机抓到的脱机会话包。';
      } else {
        bundleEl.innerHTML = html;
        bundleEl.disabled = false;
        saveBtn.disabled = false;
        bundleHelpEl.innerHTML = originalBundleHelp;
        hintEl.textContent = '添加后该账号会按卡片从上到下的顺序尝试线路；单条线路失败/冷却只切到下一条线路，不影响其他账号或后台签到。';
      }
    } else {
      bundleEl.disabled = true;
      saveBtn.disabled = false;
      hintEl.textContent = '该线路使用账号已绑定的客户端身份与 Cookie；若账号当前绑定的是其他端身份，会被拒绝。';
    }
  }
  profileEl.addEventListener('change', sync);
  sync();

  function close() { if (dialog.open) dialog.close(); dialog.remove(); }
  dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-route-close]')) close(); });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.querySelector('#routeAddForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const profile = profileEl.value;
    const payload = { routeAdd: { profile } };
    if (profile === 'ios' || profile === 'android') {
      const offlineFile = bundleEl.value;
      if (!offlineFile) { toast('请选择可用的脱机会话包', true); return; }
      payload.routeAdd.offlineFile = offlineFile;
    }
    const label = dialog.querySelector('#routeAddLabel').value.trim();
    if (label) payload.routeAdd.label = label;
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner"></span> 添加中';
    try {
      await api('/accounts/' + encodeURIComponent(account.id), { method: 'PATCH', body: payload });
      close();
      toast('线路已添加');
      await loadTab('accounts');
    } catch (err) {
      showToastError(err);
      saveBtn.disabled = false;
      saveBtn.textContent = '添加线路';
    }
  });
  dialog.showModal();
}
