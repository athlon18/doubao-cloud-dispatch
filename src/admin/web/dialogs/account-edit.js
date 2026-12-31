// 账号编辑弹窗：备注、优先级、登录端与启用状态修改。
import { $, $$, api, toast, showToastError, state, loadTab } from '../core/shared.js';

  const accountEditDialog = $('#accountEditDialog');
  function syncEditProfileSeg() {
    const cur = $('#editAccountProfile').value;
    $$('#editProfileSeg .seg-btn', accountEditDialog).forEach((b) => {
      const active = (b.dataset.profile || '') === (cur || '');
      const blocked = Boolean(state.editingBoundProfile && (b.dataset.profile || '') !== state.editingBoundProfile);
      b.disabled = blocked;
      b.classList.toggle('active', active);
      b.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }
  function openAccountEditDialog(account) {
    state.editingAccountId = account.id;
    $('#accountEditTitle').textContent = '编辑账号 · ' + account.label;
    $('#editAccountLabel').value = account.label || '';
    $('#editAccountNickHelp').textContent = account.nickname
      ? `已读取豆包昵称：${account.nickname}。留空保存会使用该昵称；昵称仅在手动刷新资料时读取。`
      : '留空保存会使用账号标签；需要更新昵称请点卡片刷新。';
    $('#editAccountPriority').value = account.priority != null ? account.priority : 0;
    $('#editAccountProfile').value = account.profile || '';
    $('#editAccountEnabled').checked = !!account.enabled;
    const primaryBox = $('#editAccountPrimary');
    primaryBox.checked = !!account.primary;
    primaryBox.disabled = !!account.primary;
    $('#editAccountMeta').textContent = (account.nickname ? '豆包昵称：' + account.nickname + ' · ' : '') + '账号 ID：' + account.id + ' · 登录态：' + (account.hasSession ? '有效' : '缺少 sessionid') + ' · Cookie 字段 ' + account.cookieCount + ' 个' + (account.identity ? ' · 登录端：' + (account.identity.label || account.surface) + '（' + account.identity.deviceIdMasked + '）' : ' · 身份未绑定');
    state.editingBoundProfile = account.identity?.profile || '';
    syncEditProfileSeg();
    accountEditDialog.showModal();
  }
  $('#accountEditCloseBtn').addEventListener('click', () => accountEditDialog.close());
  $('#accountEditCancelBtn').addEventListener('click', () => accountEditDialog.close());
  $('#editProfileSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-profile]'); if (!btn || btn.disabled) return;
    $('#editAccountProfile').value = btn.dataset.profile || '';
    syncEditProfileSeg();
  });
  $('#accountEditForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = state.editingAccountId; const acc = state.accounts.find((a) => a.id === id);
    if (!id || !acc) return;
    const label = $('#editAccountLabel').value.trim();
    const payload = {
      label,
      priority: Number($('#editAccountPriority').value),
      profile: $('#editAccountProfile').value,
      enabled: $('#editAccountEnabled').checked,
    };
    if ($('#editAccountPrimary').checked && !acc.primary) payload.primary = true;
    const btn = $('#accountEditSaveBtn'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 保存中';
    try {
      await api('/accounts/' + encodeURIComponent(id), { method: 'PATCH', body: payload });
      accountEditDialog.close();
      toast('账号设置已更新');
      await loadTab('accounts');
    } catch (err) {
      showToastError(err); btn.disabled = false; btn.textContent = '保存修改';
    }
  });


export { openAccountEditDialog };
