// 通用活动卡片视图（纯渲染）：只依赖活动契约 schema v1，不包含任何平台专属分支。
// 卡片统一展示活动说明、奖励概览、规则、账号邀请码/进度与平台动作；Qoder / 豆包 / WorkBuddy 共用同一布局。
import { esc, icon } from '../../core/shared.js';

const KIND_LABELS = Object.freeze({
  limited: '限时活动',
  invite: '邀请活动',
  campaign: '运营活动',
});

export function formatEventTime(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text === '长期有效' || text === 'never') return '长期有效';
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return text;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderMetrics(metrics = [], className = '', itemClass = 'event-metric') {
  if (!Array.isArray(metrics) || !metrics.length) return '';
  return `<div class="${className}">${metrics.map((m) => `<span class="${itemClass}${m.tone ? ` ${esc(m.tone)}` : ''}"><span>${esc(m.label)}</span><b>${esc(m.value)}</b></span>`).join('')}</div>`;
}

function renderAccountActions(event, account) {
  if (!Array.isArray(account.actions) || !account.actions.length) return '<span class="muted">—</span>';
  return `<div class="event-account-actions">${account.actions.map((action) => {
    const cls = action.kind === 'primary' ? 'btn sm primary' : (action.kind === 'danger' ? 'btn sm danger' : 'btn sm');
    const input = action.input && typeof action.input === 'object' ? action.input : null;
    const inputAttrs = input
      ? ` data-action-input="1" data-input-label="${esc(input.label || '')}" data-input-placeholder="${esc(input.placeholder || '')}" data-input-message="${esc(input.message || '')}" data-input-max-length="${esc(input.maxLength || 120)}"`
      : '';
    return `<button class="${cls}" type="button" data-event-op="account-action" data-provider="${esc(event.provider)}" data-event-id="${esc(event.id)}" data-action-id="${esc(action.id)}" data-account-id="${esc(account.id)}" data-action-label="${esc(action.label)}"${action.confirm ? ` data-confirm="${esc(action.confirm)}"` : ''}${inputAttrs}>${esc(action.label)}</button>`;
  }).join('')}</div>`;
}

function renderCodeCell(account) {
  if (!account.code) return '<span class="muted">—</span>';
  const expiry = account.code_expires_at
    ? `<div class="event-code-expiry">${account.code_expires_at === '长期有效' ? '长期有效' : `有效期至 ${esc(formatEventTime(account.code_expires_at))}`}</div>`
    : '';
  const link = account.link
    ? `<a class="btn sm" href="${esc(account.link.url)}" target="_blank" rel="noopener noreferrer">${icon('external', 'sm')}${esc(account.link.label || '打开')}</a>`
    : '';
  return `<div class="event-code-line"><code class="event-code" data-event-code>${esc(account.code)}</code><button class="btn sm" type="button" data-event-op="copy" data-code="${esc(account.code)}" aria-label="复制邀请码">${icon('copy', 'sm')}复制</button>${link}</div>${expiry}`;
}

function renderAccountRow(event, account) {
  const badge = `<span class="badge ${esc(account.status_tone || '')}">${esc(account.status_label)}</span>`;
  const note = account.note ? `<div class="event-account-note">${esc(account.note)}</div>` : '';
  return `<tr class="event-account-row${account.disabled ? ' event-account-off' : ''}" data-event-account="${esc(account.id)}">
    <td data-label="账号"><div class="event-account-name"><b>${esc(account.name)}</b>${account.label ? `<span class="event-account-tag">${esc(account.label)}</span>` : ''}</div>${account.meta ? `<div class="event-account-meta">${esc(account.meta)}</div>` : ''}</td>
    <td data-label="邀请码">${renderCodeCell(account)}</td>
    <td data-label="状态">${badge}${note}</td>
    <td data-label="活动进度">${renderMetrics(account.metrics, 'event-account-metrics', 'event-account-metric')}</td>
    <td data-label="操作">${renderAccountActions(event, account)}</td>
  </tr>`;
}

function renderAccounts(event) {
  const accounts = Array.isArray(event.accounts) ? event.accounts : [];
  if (!accounts.length) return `<div class="empty event-empty">${esc(event.empty_text || '暂无可展示的账号活动数据')}</div>`;
  return `<div class="table-wrap event-table-wrap">
    <table class="event-account-table">
      <thead><tr><th>账号</th><th>邀请码</th><th>状态</th><th>活动进度</th><th>操作</th></tr></thead>
      <tbody>${accounts.map((account) => renderAccountRow(event, account)).join('')}</tbody>
    </table>
  </div>`;
}

function renderRules(event) {
  const rules = Array.isArray(event.rules) ? event.rules : [];
  if (!rules.length && !event.notice) return '';
  const list = rules.length
    ? `<div class="event-rule-list">${rules.map((rule) => `<div class="event-rule"><span>${esc(rule.label)}</span><b>${esc(rule.value)}</b></div>`).join('')}</div>`
    : '';
  const notice = event.notice ? `<div class="event-notice">${esc(event.notice)}</div>` : '';
  return `<details class="event-rules"><summary>活动规则与说明</summary>${list}${notice}</details>`;
}

export function renderEventCard(event, { hidden = false } = {}) {
  const iconName = event.icon || 'gift';
  const kindLabel = KIND_LABELS[event.kind] || '活动';
  const link = event.link
    ? `<a class="btn sm" href="${esc(event.link.url)}" target="_blank" rel="noopener noreferrer">${icon('external', 'sm')}${esc(event.link.label)}</a>`
    : '';
  return `<article class="card event-card${hidden ? ' hidden' : ''}" data-event-card data-event-provider="${esc(event.provider)}" data-event-id="${esc(event.id)}" data-event-status="${esc(event.status)}">
    <header class="event-card-head">
      <div class="event-brand">
        <span class="event-brand-icon event-brand-${esc(event.provider)}">${icon(iconName, 'lg')}</span>
        <div class="event-brand-text">
          <div class="event-title-row">
            <h3>${esc(event.title)}</h3>
            <span class="badge ${esc(event.status_tone || '')}">${esc(event.status_label)}</span>
            <span class="badge brand">${esc(event.provider_name)}</span>
            <span class="badge">${esc(kindLabel)}</span>
          </div>
          ${event.subtitle ? `<p class="event-subtitle">${esc(event.subtitle)}</p>` : ''}
        </div>
      </div>
      ${link ? `<div class="event-head-actions">${link}</div>` : ''}
    </header>
    ${event.description ? `<p class="event-desc">${esc(event.description)}</p>` : ''}
    ${renderMetrics(event.metrics, 'event-metrics')}
    ${(event.reward_text || event.window_text) ? `<div class="event-reward-bar">
      <span class="event-reward-main">${icon('gift', 'sm')}${esc(event.reward_text || '')}</span>
      ${event.window_text ? `<span class="event-window">${esc(event.window_text)}</span>` : ''}
    </div>` : ''}
    ${renderAccounts(event)}
    ${renderRules(event)}
    <footer class="event-foot">
      <span>数据来源：${esc(event.source || event.provider_name)}</span>
      <span>更新于 ${esc(formatEventTime(event.updated_at) || '-')}</span>
    </footer>
  </article>`;
}
