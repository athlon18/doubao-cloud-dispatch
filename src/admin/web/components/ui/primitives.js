// 展示层基础组件（无状态）：只接收 props 返回 HTML 片段，不直接读取全局 DOM 或发请求。
// 页面与功能组件通过组合这些基础组件拼装界面，避免在页面里重复写卡片/表单/徽标结构。
import { esc, icon } from '../../core/shared.js';

export function Badge({ text, tone = '', className = '' }) {
  return `<span class="badge ${tone} ${className}">${esc(text)}</span>`;
}

export function Card({ title = '', desc = '', descHtml = '', badge = '', actions = '', body = '', className = '', id = '', tight = false }) {
  const hasHead = title || desc || descHtml || badge || actions;
  const head = hasHead
    ? `<div class="card-head">
        <div>${title ? `<h2>${esc(title)}</h2>` : ''}${(desc || descHtml) ? `<div class="desc">${descHtml || esc(desc)}</div>` : ''}</div>
        ${badge || actions ? `<div class="row card-head-actions" style="gap:8px;align-items:center">${badge}${actions}</div>` : ''}
      </div>`
    : '';
  return `<section class="card${tight ? ' tight' : ''}${className ? ` ${className}` : ''}"${id ? ` id="${esc(id)}"` : ''}>${head}${body}</section>`;
}

export function Alert({ tone = 'info', text = '', html = '', className = '' }) {
  return `<div class="alert ${tone}${className ? ` ${className}` : ''}">${html || esc(text)}</div>`;
}

export function SummaryPill({ label, value, ok = true }) {
  return `<span class="summary-pill"><span class="dot ${ok ? 'ok' : 'warn'}"></span>${esc(label)}：${esc(value)}</span>`;
}

export function EmptyState({ text, colspan = 0 }) {
  const inner = `<div class="empty">${esc(text)}</div>`;
  return colspan ? `<tr><td colspan="${colspan}">${inner}</td></tr>` : inner;
}

export function Table({ columns = [], rows = '', className = '' }) {
  return `<div class="table-wrap"><table${className ? ` class="${esc(className)}"` : ''}><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function IconButton({ id = '', label, iconName = '', className = 'btn sm', title = '', attrs = {} }) {
  const extra = Object.entries(attrs)
    .filter(([, v]) => v !== false && v !== undefined && v !== null)
    .map(([k, v]) => (v === true ? esc(k) : `${esc(k)}="${esc(v)}"`))
    .join(' ');
  return `<button class="${esc(className)}" type="button"${id ? ` id="${esc(id)}"` : ''} aria-label="${esc(label || title)}"${title ? ` title="${esc(title)}"` : ''}${extra ? ` ${extra}` : ''}>${iconName ? icon(iconName, 'sm') : ''}${label && !iconName ? esc(label) : ''}</button>`;
}
