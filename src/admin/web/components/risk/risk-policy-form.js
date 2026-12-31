// 动态风控策略表单组件：按 /api/admin/meta 下发的 riskPolicy.fields schema 渲染并收集策略。
import { toast, showToastError } from '../../core/shared.js';
import { Field, NumberInput, TextareaInput, ChipCheck } from '../ui/index.js';

function renderPolicyField(field, policy, scopes) {
  const value = policy[field.key] !== undefined && policy[field.key] !== null ? policy[field.key] : field.default;
  if (field.type === 'checkbox') {
    return ChipCheck({ id: field.id, checked: value !== false, label: field.label, title: field.help || '' });
  }
  if (field.type === 'number') {
    return Field({
      label: field.label,
      forId: field.id,
      help: field.help || '',
      control: NumberInput({ id: field.id, value: value ?? '', min: field.min, max: field.max, step: field.step ?? 1 }),
    });
  }
  if (field.type === 'json') {
    return Field({
      label: field.label,
      forId: field.id,
      help: field.help || '',
      control: TextareaInput({ id: field.id, value: `{\n  ${scopes}\n}`, attrs: { spellcheck: 'false' } }),
    });
  }
  return '';
}

export function mountRiskPolicyForm({ container, schema, policy, onSubmit }) {
  const fields = schema.fields;
  const scopesObj = policy.codeScopes || schema.defaults?.codeScopes || {};
  const scopes = Object.entries(scopesObj).map(([k, v]) => `"${k}": "${v}"`).join(',\n  ');
  const top = fields.filter((f) => f.layout === 'top');
  const grid = fields.filter((f) => f.layout === 'grid');
  const bottom = fields.filter((f) => f.layout !== 'top' && f.layout !== 'grid');

  container.innerHTML = `<form id="riskPolicyForm" class="stack risk-policy-form" novalidate>
    <div class="row risk-policy-toggles">${top.map((f) => renderPolicyField(f, policy, scopes)).join('')}</div>
    <div class="form-grid risk-policy-grid">${grid.map((f) => renderPolicyField(f, policy, scopes)).join('')}</div>
    ${bottom.map((f) => renderPolicyField(f, policy, scopes)).join('')}
    <div class="form-actions"><button class="btn primary" type="submit">保存动态策略</button><span class="muted small">保存后立即生效</span></div>
  </form>`;

  const form = container.querySelector('#riskPolicyForm');
  function collectPolicy() {
    const next = {};
    for (const field of fields) {
      const el = form.querySelector('#' + field.id);
      if (!el) continue;
      if (field.type === 'checkbox') next[field.key] = el.checked;
      else if (field.type === 'number') next[field.key] = Number(el.value);
      else if (field.type === 'json') {
        try { next[field.key] = JSON.parse(el.value || '{}'); }
        catch { throw new Error('错误码作用域必须是合法 JSON'); }
      }
    }
    return next;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    let next;
    try { next = collectPolicy(); }
    catch (err) { toast(err.message, true); return; }
    try { await onSubmit(next); }
    catch (err) { showToastError(err); }
  });

  return { form, collectPolicy };
}
