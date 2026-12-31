// 风控最近事件组件：每页 20 条分页展示，页码只在本组件内维护。
import { $, esc, fmtTime, fmtDuration } from '../../core/shared.js';
import { Card, EmptyState } from '../ui/index.js';
import { formatRiskBytes } from './risk-tables.js';

const RISK_EVENT_PAGE_SIZE = 20;

function eventRow(e, labels) {
  return `<tr>
        <td class="small">${esc(fmtTime(e.at))}</td>
        <td class="small">${esc(e.accountId ? (labels[e.accountId] || e.accountId) : '—')}</td>
        <td class="small">${esc(e.channel || '—')}<div class="muted small mono">${esc(e.endpoint || '')}</div></td>
        <td><span class="badge ${e.outcome === 'success' ? 'ok' : (e.outcome === 'verification' ? 'danger' : 'warn')}">${esc(e.outcome || '—')}</span></td>
        <td class="small">${esc(e.code ?? '—')}${e.httpStatus ? ' / HTTP ' + esc(String(e.httpStatus)) : ''}</td>
        <td class="small">${esc(fmtDuration(e.latencyMs))}</td>
        <td class="small">${esc(formatRiskBytes(e.responseBytes))}</td>
        <td class="small">${esc([e.subtype, e.verifyScene, e.decisionFrom].filter(Boolean).join(' · ') || '—')}</td>
      </tr>`;
}

export function mountRiskEventsPanel(host, { events = [], labels = {} } = {}) {
  let riskEventPage = 1;
  host.innerHTML = Card({
    title: '最近事件（100 条）',
    desc: '包含成功、限流、验证及延迟/响应字节；用来动态验证秒拒与共享风控时段',
    actions: '<div class="row risk-event-pager" id="riskEventPager" style="gap:6px"><span class="muted small" id="riskEventRange"></span><button class="btn sm" type="button" id="riskEventPrev">上一页</button><span class="muted small" id="riskEventPageInfo"></span><button class="btn sm" type="button" id="riskEventNext">下一页</button></div>',
    className: 'risk-events-card',
    body: '<div class="table-wrap"><table><thead><tr><th>时间</th><th>账号</th><th>通道</th><th>结果</th><th>错误码</th><th>延迟</th><th>响应字节</th><th>验证信息</th></tr></thead><tbody id="riskEventRows"></tbody></table></div>',
  });
  function paintRiskEvents() {
    const pages = Math.max(1, Math.ceil(events.length / RISK_EVENT_PAGE_SIZE));
    riskEventPage = Math.min(Math.max(1, riskEventPage), pages);
    const start = (riskEventPage - 1) * RISK_EVENT_PAGE_SIZE;
    const pageEvents = events.slice(start, start + RISK_EVENT_PAGE_SIZE);
    const tbody = $('#riskEventRows', host);
    if (!tbody) return;
    tbody.innerHTML = pageEvents.length ? pageEvents.map((e) => eventRow(e, labels)).join('') : EmptyState({ text: '没有事件', colspan: 8 });
    const pager = $('#riskEventPager', host);
    if (pager) pager.style.display = events.length > RISK_EVENT_PAGE_SIZE ? '' : 'none';
    const range = $('#riskEventRange', host);
    if (range) range.textContent = events.length ? `第 ${start + 1}–${Math.min(start + RISK_EVENT_PAGE_SIZE, events.length)} 条 / 共 ${events.length} 条` : '共 0 条';
    const info = $('#riskEventPageInfo', host);
    if (info) info.textContent = `第 ${riskEventPage} / ${pages} 页`;
    const prev = $('#riskEventPrev', host);
    const next = $('#riskEventNext', host);
    if (prev) prev.disabled = riskEventPage <= 1;
    if (next) next.disabled = riskEventPage >= pages;
  }
  $('#riskEventPrev', host).addEventListener('click', () => { riskEventPage -= 1; paintRiskEvents(); });
  $('#riskEventNext', host).addEventListener('click', () => { riskEventPage += 1; paintRiskEvents(); });
  paintRiskEvents();
  return { paint: paintRiskEvents };
}
