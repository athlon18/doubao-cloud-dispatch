// 网关配置字段渲染组件（纯渲染）：/api/admin/meta 字段 schema → 表单控件，按 basic/advanced 分组输出。
import { esc, icon } from '../../core/shared.js';
import { Field, TextInput, NumberInput, SwitchRow, SegmentedControl, CheckboxGroup, FormSection } from '../ui/index.js';
import { comboboxHtml } from '../combobox.js';
import { fallbackModelsFieldHtml } from './fallback-models-editor.js';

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

export function renderSection(section, gateway, modelsRes) {
  return FormSection({
    kicker: section.kicker || '',
    title: section.title,
    body: renderBlocks(section.blocks || [], gateway, modelsRes),
  });
}
