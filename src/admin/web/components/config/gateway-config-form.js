// 网关配置表单控制器：挂载 schema 渲染结果、组合备用模型编辑器、收集保存 payload 与 CLI 参数。
import { $, $$, cliQuote } from '../../core/shared.js';
import { initCombobox } from '../combobox.js';
import { fieldRawValue, renderSection } from './config-field-renderer.js';
import { mountFallbackModelsEditor } from './fallback-models-editor.js';

// 组件挂载：root 为 <form id="configForm">，内部包含 #cfgBasic / #cfgAdvanced 两个宿主。
// 返回控制器方法（collectPayload / collectCli / readChecked / readValue）供页面使用，页面不访问组件内部 DOM。
export function mountGatewayConfigForm({ root, schema, gateway, modelsRes, onChange }) {
  const fields = schema.sections.flatMap((s) => (s.blocks || []).flatMap((b) => b.fields || []));
  const fieldByKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  const basic = schema.sections.filter((s) => s.group === 'basic').map((s) => renderSection(s, gateway, modelsRes)).join('');
  const advanced = schema.sections.filter((s) => s.group !== 'basic').map((s) => renderSection(s, gateway, modelsRes)).join('');
  $('#cfgBasic', root).innerHTML = basic;
  $('#cfgAdvanced', root).innerHTML = advanced;

  initCombobox(root, modelsRes.models, { allowCustom: true });
  const notify = () => { if (typeof onChange === 'function') onChange(); };

  const fallbackField = fieldByKey.fallbackModels;
  const fallbackEditor = fallbackField
    ? mountFallbackModelsEditor({ root, field: fallbackField, models: modelsRes.models, initialIds: fieldRawValue(fallbackField, gateway), onChange: notify })
    : null;

  for (const field of fields.filter((x) => x.type === 'segmented')) {
    const wrap = $('#' + field.segmentedId, root);
    if (!wrap) continue;
    wrap.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-option-value]');
      if (!btn) return;
      $('#' + field.id, root).value = btn.dataset.optionValue;
      $$('.seg-btn', wrap).forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      notify();
    });
  }
  root.addEventListener('input', notify);
  root.addEventListener('change', notify);

  const readChecked = (key) => {
    const field = fieldByKey[key];
    return field ? $('#' + field.id, root).checked : false;
  };
  const readValue = (key) => {
    const field = fieldByKey[key];
    return field ? $('#' + field.id, root).value : '';
  };
  const collectPayload = () => {
    const payload = {};
    for (const field of fields) {
      if (field.type === 'checkbox') payload[field.key] = $('#' + field.id, root).checked;
      else if (field.type === 'number') payload[field.key] = Number($('#' + field.id, root).value);
      else if (field.type === 'checkboxGroup') payload[field.key] = $$('.' + field.inputClass + ':checked', root).map((x) => x.value);
      else if (field.type === 'fallbackModels') payload[field.key] = $('#' + field.id, root).value.split(',').map((x) => x.trim()).filter(Boolean);
      else payload[field.key] = $('#' + field.id, root).value.trim();
    }
    return payload;
  };
  const collectCli = () => fields.map((field) => {
    let value;
    if (field.type === 'checkbox') value = $('#' + field.id, root).checked ? 'true' : 'false';
    else if (field.type === 'checkboxGroup') value = $$('.' + field.inputClass + ':checked', root).map((x) => x.value).join(',');
    else value = $('#' + field.id, root).value.trim();
    return [field.cliFlag, value];
  });

  return { fields, fieldByKey, collectPayload, collectCli, readChecked, readValue, fallbackEditor };
}

export function buildCliText(pairs) {
  // 保留空字符串字段，保证 --default-model '' 等清空操作与页面保存等效。
  const lines = pairs.filter(([, v]) => v !== undefined && v !== null).map(([k, v], i, arr) => k + ' ' + cliQuote(v) + (i < arr.length - 1 ? ' \\' : ''));
  return 'dcd config set \\\n  ' + lines.join('\n  ');
}
