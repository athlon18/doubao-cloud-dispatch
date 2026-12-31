// 表单基础组件（无状态）：统一字段、输入框、开关行、分段选择与表单区块的 DOM 契约。

import { esc } from '../../core/shared.js';

function renderAttrs(attrs = {}) {
  return Object.entries(attrs)
    .filter(([, value]) => value !== false && value !== undefined && value !== null)
    .map(([key, value]) => (value === true ? esc(key) : `${esc(key)}="${esc(value)}"`))
    .join(' ');
}

export function Field({ label = '', forId = '', help = '', control = '', className = '' }) {
  return `<div class="field${className ? ` ${className}` : ''}">
    ${label ? `<label${forId ? ` for="${esc(forId)}"` : ''}>${esc(label)}</label>` : ''}
    ${control}
    ${help ? `<div class="help">${esc(help)}</div>` : ''}
  </div>`;
}

export function TextInput({ id, value = '', placeholder = '', attrs = {} }) {
  const extra = renderAttrs({ placeholder: placeholder || undefined, ...attrs });
  return `<input id="${esc(id)}" type="text" value="${esc(value)}"${extra ? ` ${extra}` : ''}>`;
}

export function NumberInput({ id, value = '', min, max, step = 1, unit = '', attrs = {} }) {
  const input = `<input id="${esc(id)}" type="number" min="${esc(min)}" max="${esc(max)}" step="${esc(step)}" value="${esc(value)}"${Object.keys(attrs).length ? ` ${renderAttrs(attrs)}` : ''}>`;
  return unit ? `<div class="input-suffix">${input}<span>${esc(unit)}</span></div>` : input;
}

export function TextareaInput({ id, value = '', placeholder = '', attrs = {} }) {
  const extra = renderAttrs({ placeholder: placeholder || undefined, ...attrs });
  return `<textarea id="${esc(id)}"${extra ? ` ${extra}` : ''}>${esc(value)}</textarea>`;
}

export function SwitchRow({ id, checked = false, title, descHtml = '', ariaLabel = '' }) {
  return `<div class="switch-row">
    <div><div class="sw-title">${esc(title)}</div><div class="sw-desc">${descHtml}</div></div>
    <label class="switch"><input type="checkbox" id="${esc(id)}"${checked ? ' checked' : ''} aria-label="${esc(ariaLabel || title)}"></label>
  </div>`;
}

export function SegmentedControl({ id, hiddenId, value, options = [], ariaLabel = '' }) {
  return `<input type="hidden" id="${esc(hiddenId)}" value="${esc(value)}">
    <div class="segmented" id="${esc(id)}" role="radiogroup" aria-label="${esc(ariaLabel)}">
      ${options.map((option) => `<button type="button" class="seg-btn${option.value === value ? ' active' : ''}" data-option-value="${esc(option.value)}" role="radio" aria-checked="${option.value === value}">${esc(option.label)}</button>`).join('')}
    </div>`;
}

export function ChipCheck({ id, checked = false, label, title = '' }) {
  return `<label class="chip-check"${title ? ` title="${esc(title)}"` : ''}><input id="${esc(id)}" type="checkbox"${checked ? ' checked' : ''}> ${esc(label)}</label>`;
}

export function CheckboxGroup({ id, inputClass, options = [], selected = [] }) {
  const picked = new Set(selected);
  return `<div class="row" id="${esc(id)}">${options.map((option) => `<label class="chip-check"><input type="checkbox" class="${esc(inputClass)}" value="${esc(option.value)}"${picked.has(option.value) ? ' checked' : ''}> ${esc(option.label)}</label>`).join('')}</div>`;
}

export function FormSection({ kicker = '', title, body = '', className = '' }) {
  return `<div class="form-section${className ? ` ${className}` : ''}">
    ${kicker ? `<div class="section-kicker">${esc(kicker)}</div>` : ''}
    <h3 style="margin-bottom:12px">${esc(title)}</h3>
    ${body}
  </div>`;
}

export function FormActions({ submitId, submitLabel = '保存', hint = '' }) {
  return `<div class="form-actions"><button class="btn primary" type="submit" id="${esc(submitId)}">${esc(submitLabel)}</button>${hint ? `<span class="muted small">${esc(hint)}</span>` : ''}</div>`;
}
