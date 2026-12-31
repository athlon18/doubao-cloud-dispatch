// 手动粘贴 Cookie 导入组件：折叠高级表单、提交校验与按钮忙碌态。
import { $, icon, showToastError } from '../../core/shared.js';
import { Field, TextInput, TextareaInput, ChipCheck, FormActions } from '../ui/index.js';

export function mountManualCookieForm(container, { onSubmit }) {
  container.innerHTML = `<div class="card accounts-manual-card">
    <div class="details-card">
      <details>
        <summary>${icon('manual', 'sm')}高级：手动粘贴 Cookie 导入 <span class="chev">${icon('chevron', 'sm')}</span></summary>
        <div class="details-body">
          <form id="accountForm" class="stack">
            <div class="inline">
              ${Field({ label: '账号名称（可选）', forId: 'accLabel', control: TextInput({ id: 'accLabel', placeholder: '留空自动使用豆包昵称', attrs: { maxlength: 80 } }) })}
              <div class="field" style="flex:0 0 auto;min-width:auto"><label>启用</label>${ChipCheck({ id: 'accEnabled', checked: true, label: '添加后立即参与路由' })}</div>
            </div>
            ${Field({
              label: 'Cookie 登录态',
              forId: 'accCookie',
              help: '需要包含 sessionid / sessionid_ss 等登录字段；添加前会校验格式并只返回脱敏摘要。',
              control: TextareaInput({ id: 'accCookie', placeholder: '粘贴 doubao.com 的 Cookie 头字符串，或 {"sessionid":"..."} 形式的 JSON 对象', attrs: { required: true } }),
            })}
            ${FormActions({ submitId: 'accAddBtn', submitLabel: '添加账号' })}
          </form>
        </div>
      </details>
    </div>
  </div>`;

  const form = container.querySelector('#accountForm');
  const btn = container.querySelector('#accAddBtn');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 添加中';
    try {
      await onSubmit({
        label: $('#accLabel', container).value.trim(),
        cookie: $('#accCookie', container).value.trim(),
        enabled: $('#accEnabled', container).checked,
      });
    } catch (err) {
      showToastError(err);
      btn.disabled = false;
      btn.textContent = '添加账号';
    }
  });
  return { form };
}
