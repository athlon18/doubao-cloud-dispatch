// 全局确认框 / 输入框：替代浏览器原生 confirm/prompt，保持与后台弹窗一致的视觉与键盘操作。

function focusLater(el) {
  if (!el) return;
  try { requestAnimationFrame(() => el.focus()); } catch { el.focus(); }
}

function bindDismiss(dialog, finish, value) {
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(value); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) finish(value); });
}

export function confirmAction({ title = '确认操作', message = '', confirmText = '确认', cancelText = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<div class="modal-card">
      <div class="modal-head"><h2></h2></div>
      <div class="modal-body"><div class="confirm-message"></div></div>
      <div class="modal-foot">
        <button class="btn" type="button" data-dialog-cancel></button>
        <button class="btn ${danger ? 'danger-solid' : 'primary'}" type="button" data-dialog-ok></button>
      </div>
    </div>`;
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('.confirm-message').textContent = message;
    const cancelBtn = dialog.querySelector('[data-dialog-cancel]');
    const okBtn = dialog.querySelector('[data-dialog-ok]');
    cancelBtn.textContent = cancelText;
    okBtn.textContent = confirmText;
    const previousFocus = document.activeElement;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
      if (dialog.open) dialog.close();
      dialog.remove();
      try { if (previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) previousFocus.focus(); } catch { /* ignore */ }
    };
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    bindDismiss(dialog, finish, false);
    document.body.appendChild(dialog);
    dialog.showModal();
    focusLater(okBtn);
  });
}

export function promptAction({
  title = '请输入', label = '', message = '', value = '', placeholder = '',
  confirmText = '保存', cancelText = '取消', maxLength = 120,
} = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<form method="dialog" class="modal-card">
      <div class="modal-head"><h2></h2></div>
      <div class="modal-body">
        <div class="field">
          <label></label>
          <input type="text" autocomplete="off">
          <div class="help"></div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn" type="button" data-dialog-cancel></button>
        <button class="btn primary" type="submit"></button>
      </div>
    </form>`;
    const form = dialog.querySelector('form');
    const input = dialog.querySelector('input');
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('label').textContent = label;
    const help = dialog.querySelector('.help');
    if (message) help.textContent = message; else help.remove();
    input.value = value;
    input.placeholder = placeholder;
    if (maxLength > 0) input.maxLength = maxLength;
    const cancelBtn = dialog.querySelector('[data-dialog-cancel]');
    const okBtn = dialog.querySelector('button[type="submit"]');
    cancelBtn.textContent = cancelText;
    okBtn.textContent = confirmText;
    const previousFocus = document.activeElement;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
      if (dialog.open) dialog.close();
      dialog.remove();
      try { if (previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) previousFocus.focus(); } catch { /* ignore */ }
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); finish(input.value); });
    cancelBtn.addEventListener('click', () => finish(null));
    bindDismiss(dialog, finish, null);
    document.body.appendChild(dialog);
    dialog.showModal();
    focusLater(input);
    try { input.select(); } catch { /* ignore */ }
  });
}
