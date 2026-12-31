// 账号用量弹窗 Token 消耗区块（纯渲染）：汇总 KPI、近 7 天与最近调用明细表。
import { esc, fmtInt, fmtTime, fmtDuration } from '../../core/shared.js';

export function usageTokenHtml(usage, stats) {
  const totals = usage?.totals || {};
  const daily = (Array.isArray(usage?.daily) ? usage.daily : []).slice().reverse().slice(0, 7);
  const recent = (Array.isArray(usage?.recent) ? usage.recent : []).slice(0, 10);
  const dailyRows = daily.length ? daily.map((d) => `<tr><td>${esc(d.date)}</td><td>${fmtInt(d.requests)}</td><td>${fmtInt(d.promptTokens)}</td><td>${fmtInt(d.completionTokens)}</td><td><b>${fmtInt(d.totalTokens)}</b></td></tr>`).join('')
    : '<tr><td colspan="5" class="empty" style="padding:14px">暂无按日记录</td></tr>';
  const recentRows = recent.length ? recent.map((r) => `<tr><td>${esc(fmtTime(r.at))}</td><td>${esc(r.model || '—')}</td><td>${fmtInt(r.promptTokens)}</td><td>${fmtInt(r.completionTokens)}</td><td><b>${fmtInt(r.totalTokens)}</b></td><td>${esc(fmtDuration(r.durationMs))}</td></tr>`).join('')
    : '<tr><td colspan="6" class="empty" style="padding:14px">暂无调用记录，等下一次请求完成后会自动累计</td></tr>';
  return `<div class="usage-section">
    <div class="usage-section-head">
      <div><h3>Token 消耗</h3><div class="sub">按账号累计的成功请求；上游不返回精确 usage，以下为文本长度估算</div></div>
      <span class="badge">估算</span>
    </div>
    <div class="usage-kpis">
      <div class="usage-kpi"><div class="k">成功请求</div><div class="v">${fmtInt(totals.requests)}<small> 次</small></div></div>
      <div class="usage-kpi"><div class="k">输入 Token</div><div class="v">${fmtInt(totals.promptTokens)}</div></div>
      <div class="usage-kpi"><div class="k">输出 Token</div><div class="v">${fmtInt(totals.completionTokens)}</div></div>
      <div class="usage-kpi"><div class="k">合计 Token</div><div class="v">${fmtInt(totals.totalTokens)}</div></div>
    </div>
    <div class="muted small" style="margin-top:8px">最近使用：${esc(fmtTime(totals.lastUsedAt))}${totals.lastModel ? ' · 模型 ' + esc(totals.lastModel) : ''}${stats ? ' · 请求失败 ' + fmtInt(stats.failures || 0) + ' 次' : ''}</div>
    <div style="margin-top:14px"><div class="usage-subtitle">近 7 天</div><div class="table-wrap"><table><thead><tr><th>日期</th><th>请求</th><th>输入</th><th>输出</th><th>合计</th></tr></thead><tbody>${dailyRows}</tbody></table></div></div>
    <div style="margin-top:14px"><div class="usage-subtitle">最近调用</div><div class="table-wrap"><table><thead><tr><th>时间</th><th>模型</th><th>输入</th><th>输出</th><th>合计</th><th>耗时</th></tr></thead><tbody>${recentRows}</tbody></table></div></div>
  </div>`;
}
