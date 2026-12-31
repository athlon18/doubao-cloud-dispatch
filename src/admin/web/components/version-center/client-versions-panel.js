// 跨端版本态势面板组件：展示 iOS/Android/Windows/macOS 版本画像与漂移状态。
import { esc } from '../../core/shared.js';

function versionRowsHtml(clientVersions, timeline) {
  const list = Array.isArray(clientVersions?.surfaces) ? clientVersions.surfaces : [];
  const timelineBySurface = new Map(Object.entries(timeline?.surfaces || {}).map(([k, v]) => [k, v]));
  if (!list.length) return '<tr><td colspan="9"><div class="empty">暂无跨端版本画像（服务端可能尚未升级到包含版本态势的版本）。</div></td></tr>';
  return list.map((s) => {
    const t = timelineBySurface.get(s.surface) || {};
    const drift = s.drift?.isDrifted ? `<div class="help mono" style="color:#b45309">drift: ${esc((s.drift.fields || []).map((f) => f.field).join(', '))}</div>` : '';
    const status = s.compatibility === 'verified'
      ? '<span class="badge ok">已验证</span>'
      : (s.compatibility === 'candidate_unverified' ? '<span class="badge warn">待验证 / 有差异</span>' : '<span class="badge">仅基线</span>');
    const runtime = (s.surface === 'mac-client' || s.surface === 'windows-client')
      ? `runtime ${esc(s.runtimeVersion || '—')} <span class="help mono">${esc(s.runtimeSource || '')}</span>`
      : `signer ${esc(s.signerProfile || '—')} <span class="help mono">@${esc(s.signerVersion || '—')}</span>`;
    const candidate = t.candidateVersion ? `<span class="mono">${esc(t.candidateVersion)}</span>` : '—';
    const accounts = t.activeAccounts != null ? String(t.activeAccounts) : '—';
    const duration = t.adaptationDuration || (t.adaptationDurationMs != null ? `${t.adaptationDurationMs}ms` : '—');
    const last = t.recentEvents && t.recentEvents[0];
    const recentEvent = last ? `<div class="help mono">${esc(last.type)} ${esc(last.at ? last.at.slice(11, 16) : '')}</div>` : '';
    return `<tr>
      <td><b>${esc(s.label || s.surface)}</b><div class="help mono">${esc(s.surface)}</div></td>
      <td><span class="mono">${esc(s.appVersion || '—')}</span>${s.versionCode ? `<div class="help mono">code ${esc(s.versionCode)}</div>` : ''}</td>
      <td>${candidate}</td>
      <td>${runtime}</td>
      <td>${accounts}</td>
      <td><span class="mono">${esc(duration)}</span></td>
      <td><span class="mono">${esc(s.protocol?.endpoint || '—')}</span><div class="help mono">${esc(s.protocol?.signing || '')}</div></td>
      <td><span class="mono">${esc(s.verification || '—')}</span><div class="help mono">${esc(s.verifiedAt ? `verified ${s.verifiedAt}` : (s.lastVerifiedVersion ? `last verified ${s.lastVerifiedVersion}` : ''))}</div>${recentEvent}${drift}</td>
      <td>${status}</td>
    </tr>`;
  }).join('');
}

export function buildClientVersionsPanel(clientVersions, timeline) {
  const wrap = document.createElement('div');
  wrap.className = 'card client-versions-panel';
  wrap.dataset.clientVersionsPanel = '1';
  wrap.style.marginTop = '16px';
  const summary = clientVersions?.summary || {};
  wrap.innerHTML = `
    <div class="card-head"><div><h2>跨端版本态势</h2><div class="desc">iOS / Android / Windows / macOS 统一版本画像（schema <span class="mono">dcd.client-version/v1</span>）；仅展示公开版本元数据，不包含 Cookie、device_id 或本机路径。当前共 ${esc(summary.total ?? 0)} 端，已探测 ${esc(summary.detected ?? 0)} 端，已验证 ${esc(summary.verified ?? 0)} 端，待验证 ${esc(summary.candidateUnverified ?? 0)} 端，漂移 ${esc(summary.drifted ?? 0)} 端。</div></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>平台</th><th>客户端版本</th><th>待验证版本</th><th>runtime / 签名</th><th>活跃账号</th><th>适配耗时</th><th>协议入口</th><th>验证等级 / 最近事件</th><th>兼容状态</th></tr></thead>
      <tbody>${versionRowsHtml(clientVersions, timeline)}</tbody>
    </table></div>
    <div class="help" style="margin-top:10px">新版本会出现 <span class="mono">candidate_unverified</span> 并列出漂移字段；完成真机线上验收后才升级为 <span class="mono">verified</span>。待验证版本、活跃账号数与首次发现→已验证耗时来自本地版本历史。命令行：<span class="mono">npm run versions:status</span>、<span class="mono">npm run versions:history</span>、<span class="mono">npm run check:version -- --client-only</span>。</div>`;
  return wrap;
}
