// 风控中心展示组件（纯渲染）：策略横幅、通道遥测表、账号线路池表、冷却/挂起记录表。
import { esc, fmtTime, fmtDuration } from '../../core/shared.js';
import { routingForAccount, routeStatusBadge } from '../accounts/account-pool-summary.js';
import { Card, EmptyState } from '../ui/index.js';

export const formatRiskBytes = (n) => (n == null ? '—' : (Number(n) >= 1024 ? (Number(n) / 1024).toFixed(1) + ' KB' : Number(n) + ' B'));

export function renderRiskBannerHtml({ policy = {}, summary = {}, channels = [] }) {
  const latestCh = channels[0] || null;
  return `
      风控策略 <b>${policy.enabled !== false ? '已启用' : '已关闭'}</b> ·
      通道冷却 <b>${Number(summary.activeChannelBlocks || 0)}</b> · 线路冷却 <b>${Number(summary.activeRouteBlocks || 0)}</b> · 账号级冷却/挂起 <b>${Number(summary.activeAccountBlocks || 0)}</b> ·
      人工验证挂起 <b>${Number(summary.manualVerifications || 0)}</b>
      ${latestCh ? ` · 最近通道 <b>${esc(latestCh.channel)}</b>（${esc(latestCh.lastOutcome || '—')}${latestCh.lastCode != null ? ' / ' + esc(String(latestCh.lastCode)) : ''}）` : ''}`;
}

export function renderChannelRows(channels = []) {
  return channels.length ? channels.map((x) => {
    const b = x.block;
    const active = b?.active;
    const status = active ? `<span class="badge danger">冷却 ${esc(fmtDuration(b.remainingMs))}</span>` : '<span class="badge ok">正常</span>';
    return `<tr>
        <td><b>${esc(x.channel)}</b><div class="muted small mono">${esc(x.endpoint)} · ${esc(x.transport)}</div></td>
        <td>${status}</td>
        <td>${x.successes}</td>
        <td style="color:${x.failures ? 'var(--danger)' : 'inherit'}">${x.failures}</td>
        <td>${x.rateLimited}</td>
        <td>${x.verifications}</td>
        <td>${esc(fmtDuration(x.avgLatencyMs))}</td>
        <td>${esc(formatRiskBytes(x.avgResponseBytes))}</td>
        <td class="small">${esc(x.lastEventAt ? fmtTime(x.lastEventAt) : '—')}<div class="muted small">${esc(x.lastOutcome || '—')}${x.lastCode != null ? ' · ' + esc(String(x.lastCode)) : ''}${x.lastSubtype ? ' · ' + esc(x.lastSubtype) : ''}${x.lastVerifyScene ? ' · ' + esc(x.lastVerifyScene) : ''}</div></td>
        <td>${active ? `<button class="btn sm" data-risk-clear="${esc(b.key)}">清除冷却</button>` : '—'}</td>
      </tr>`;
  }).join('') : EmptyState({ text: '还没有风控事件记录。新请求会按通道写入延迟与响应字节遥测。', colspan: 10 });
}

export function renderPoolRows(poolAccounts = [], strategy = '') {
  return poolAccounts.map((a) => {
    const rt = routingForAccount(a.id);
    const roleBadge = a.primary
      ? '<span class="badge brand">主账号 · 兜底</span>'
      : (strategy === 'balanced' && rt && rt.share != null ? `<span class="badge brand">备用 · 加权 ${rt.share}%</span>` : '<span class="badge brand">备用</span>');
    const accountBlockBadge = a.accountBlock ? ' <span class="badge danger">账号级冷却/挂起</span>' : '';
    const accountClear = a.accountBlock?.key ? `<button class="btn sm" data-risk-clear="${esc(a.accountBlock.key)}">清除冷却</button>` : '—';
    return (a.routes || []).map((r) => {
      const b = routeStatusBadge(r);
      const clearBtn = r.blocked && r.block?.key ? `<button class="btn sm" data-risk-clear="${esc(r.block.key)}">清除冷却</button>` : '—';
      return `<tr>
          <td>${esc(a.label)}<div class="muted small mono">${esc(a.id)}</div>${roleBadge}${accountBlockBadge}</td>
          <td>${esc(r.label || r.profile)}</td>
          <td class="mono small">${esc(r.channel || r.surface || '')}</td>
          <td><span class="badge ${b.cls}">${esc(b.text)}</span></td>
          <td class="small">${a.stats?.requests ? `请求 ${a.stats.requests}` : '暂无调用'}${a.stats?.lastUsedAt ? ' · ' + esc(fmtTime(a.stats.lastUsedAt)) : ''}</td>
          <td>${clearBtn}${r.blocked && a.accountBlock?.key ? `<div class="muted small">账号：${accountClear}</div>` : ''}</td>
        </tr>`;
    }).join('');
  }).join('') || EmptyState({ text: '暂无账号线路', colspan: 6 });
}

export function renderBlockRows(blocks = [], labels = {}) {
  const scopeLabelMap = { profile: '线路（账号+通道）', account: '账号', channel: '通道' };
  return blocks.length ? blocks.map((b) => {
    const manual = b.requiresManualVerification === true;
    const until = Number(b.blockedUntil) || 0;
    const active = manual || until > Date.now();
    const remain = manual ? '人工确认后恢复' : (active ? fmtDuration(until - Date.now()) : '已过期');
    return `<tr>
        <td class="mono small">${esc(b.key)}</td>
        <td><span class="badge ${b.scope === 'channel' ? 'warn' : ''}">${esc(scopeLabelMap[b.scope] || b.scope || 'profile')}</span></td>
        <td><span class="badge ${manual ? 'danger' : (active ? 'warn' : '')}">${manual ? '需人工验证' : (active ? '冷却中' : '已过期')}</span></td>
        <td class="small">${esc(b.channel || '—')}</td>
        <td class="small">${esc(b.accountId ? (labels[b.accountId] || b.accountId) : '—')}</td>
        <td class="small">${esc(b.code ?? '—')}</td>
        <td>${esc(remain)}</td>
        <td class="small">${esc(b.markedAt ? fmtTime(new Date(b.markedAt).toISOString()) : '—')}</td>
        <td><button class="btn sm" data-risk-clear="${esc(b.key)}">${manual ? '确认恢复' : '清除'}</button></td>
      </tr>`;
  }).join('') : EmptyState({ text: '没有账号/通道冷却记录', colspan: 9 });
}

export function riskTableCard(title, descHtml, head, rows, tableClass = '') {
  return Card({
    title,
    descHtml,
    body: `<div class="table-wrap"><table${tableClass ? ` class="${tableClass}"` : ''}><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`,
  });
}
