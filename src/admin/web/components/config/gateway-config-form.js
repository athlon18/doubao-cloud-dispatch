// 网关配置表单（schema 驱动功能组件）：
// 负责把 /api/admin/meta 下发的字段 schema 映射到 UI 表单组件，并统一收集保存 payload 与 CLI 参数。
import { $, $$, esc, icon, cliQuote } from '../../core/shared.js';
import { Field, TextInput, NumberInput, SwitchRow, SegmentedControl, CheckboxGroup, FormSection } from '../ui/index.js';
import { comboboxHtml, initCombobox } from '../combobox.js';
import { fallbackModelsFieldHtml, mountFallbackModelsEditor } from './fallback-models-editor.js';

const raw = (v, def = true) => (v === undefined || v === null ? def : !!v);
const number = (v, def) => (v === undefined || v === null || Number.isNaN(Number(v)) ? def : Number(v));

export function fieldRawValue(field, gateway) {
  const value = gateway[field.key];
  if (field.type === 'checkbox') return raw(value, field.default !== undefined ? field.default : true);
  if (field.type === 'number') return number(value, field.default !== undefined ? field.default : 0);
  if (field.type === 'segmented') {
    const v = String(value ?? field.default ?? '').trim().toLowerCase();
    const values = (field.options || []).map((o) => o.value);
    return values.includes(v) ? v : (field.default || values[0] || '');
  }
  if (field.type === 'checkboxGroup') {
    if (Array.isArray(value)) return value;
    return String(value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (field.type === 'fallbackModels') {
    return Array.isArray(value) ? value.slice() : String(value ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  return value === undefined || value === null ? '' : String(value);
}

export function configModeTabsHtml(mode) {
  const tabs = [
    ['basic', '基础设置', 'overview', '基础项'],
    ['advanced', '高级设置', 'config', '高级项'],
  ];
  return `<div class="config-tabs" id="cfgModeTabs" role="tablist" aria-label="配置模式">
    ${tabs.map(([value, label, iconName, hint]) => {
      const active = mode === value;
      return `<button type="button" class="config-tab${active ? ' active' : ''}" data-cfg-mode="${value}" role="tab" aria-selected="${active}" aria-controls="${value === 'basic' ? 'cfgBasic' : 'cfgAdvanced'}">
        ${icon(iconName, 'sm')}<span class="config-tab-label">${esc(label)}</span><span class="config-tab-hint">${esc(hint)}</span>
      </button>`;
    }).join('')}
  </div>`;
}

function renderField(field, gateway, modelsRes) {
  const value = fieldRawValue(field, gateway);
  if (field.type === 'combobox') {
    const help = modelsRes.ok
      ? `可选模型来自当前豆包账号目录（${modelsRes.models.length} 个）；也可以输入任意模型 ID。`
      : `暂时无法读取模型目录：${modelsRes.error || '请先配置账号'}。仍可手动填写模型 ID。`;
    return Field({ label: field.label, help, control: comboboxHtml(field.id, modelsRes.models, value, field.placeholder || '') });
  }
  if (field.type === 'fallbackModels') return fallbackModelsFieldHtml(field, value);
  if (field.type === 'segmented') {
    return Field({
      label: field.label,
      help: field.help || '',
      control: SegmentedControl({ id: field.segmentedId, hiddenId: field.id, value, options: field.options || [], ariaLabel: field.label }),
    });
  }
  if (field.type === 'checkboxGroup') {
    return Field({
      label: field.label,
      help: field.help || '',
      control: CheckboxGroup({ id: field.id, inputClass: field.inputClass, options: field.options || [], selected: value }),
    });
  }
  if (field.type === 'checkbox') {
    const descHtml = field.endpoint
      ? `<span class="mono">${esc(field.endpoint)}</span> · ${esc(field.desc || '')}`
      : esc(field.help || '');
    return SwitchRow({ id: field.id, checked: value, title: field.label, descHtml, ariaLabel: field.label });
  }
  if (field.type === 'number') {
    return Field({
      label: field.label,
      forId: field.id,
      help: field.help || '',
      control: NumberInput({ id: field.id, value, min: field.min, max: field.max, step: field.step ?? 1, unit: field.unit || '' }),
    });
  }
  return Field({
    label: field.label,
    forId: field.id,
    help: field.help || '',
    control: TextInput({ id: field.id, value, placeholder: field.placeholder || '' }),
  });
}

function renderBlockFields(block, gateway, modelsRes) {
  return (block.fields || []).map((field) => renderField(field, gateway, modelsRes)).join('');
}

function renderBlocks(blocks, gateway, modelsRes) {
  if (!blocks.length) return '';
  if (blocks.length === 1) return `<div class="${esc(blocks[0].layout)}">${renderBlockFields(blocks[0], gateway, modelsRes)}</div>`;
  return `<div class="stack">${blocks.map((block) => (block.layout === 'stack'
    ? renderBlockFields(block, gateway, modelsRes)
    : `<div class="${esc(block.layout)}">${renderBlockFields(block, gateway, modelsRes)}</div>`)).join('')}</div>`;
}

function renderSection(section, gateway, modelsRes) {
  return FormSection({
    kicker: section.kicker || '',
    title: section.title,
    body: renderBlocks(section.blocks || [], gateway, modelsRes),
  });
}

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
