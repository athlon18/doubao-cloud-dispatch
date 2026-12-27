// 管理后台「桌面客户端适配器」面板：通过 MutationObserver 挂载到概览页，
// 由 /api/admin/overview 的 desktopAdapters 公开矩阵渲染。仅展示公开版本元数据。
(function mountDesktopAdaptersPanel() {
  const SOURCE_LABELS = { explicit: '显式覆盖', env: '环境变量', 'hot-update': '客户端热更新', bundled: '安装包内置', identity: '账号身份', fallback: '静态基线' };

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function rowsHtml(adapters) {
    if (!Array.isArray(adapters) || adapters.length === 0) {
      return '<tr><td colspan="7"><div class="empty">暂无桌面适配器信息（服务端可能尚未更新到包含本面板的版本）。</div></td></tr>';
    }
    return adapters.map((a) => {
      const eff = a.effective || {};
      const verify = (a.verification === 'live-verified' || a.verification === 'live-verified-baseline')
        ? `<span class="badge ok">${a.verification === 'live-verified' ? '实机验证通过' : '基线实机验证'}</span>`
        : (a.verification === 'resource-inspected' ? '<span class="badge warn">资源已核对 · 待实机验收</span>' : esc(a.verification || '未验证'));
      return `<tr>
        <td><b>${esc(a.label || a.surface)}</b><div class="help mono">${esc(a.surface)}</div></td>
        <td><span class="mono">${esc(a.profile || '—')}</span></td>
        <td><span class="mono">${esc(a.channel || '—')}</span><div class="help mono">${esc(a.transport || '')}</div></td>
        <td><span class="mono">${esc(a.endpoint || '—')}</span></td>
        <td><span class="mono">pc ${esc(eff.pcVersion || '—')}</span><div class="help mono">runtime ${esc(eff.runtimeVersion || '—')} · chromium ${esc(eff.chromiumVersion || '—')}</div></td>
        <td>${esc(SOURCE_LABELS[eff.runtimeSource] || eff.runtimeSource || '—')}<div class="help mono">${esc(eff.channel || a.baseline?.channel || '')}</div></td>
        <td>${verify}</td>
      </tr>`;
    }).join('');
  }

  function buildPanel(adapters) {
    const wrap = document.createElement('div');
    wrap.className = 'card desktop-adapters-panel';
    wrap.dataset.desktopAdaptersPanel = '1';
    wrap.style.marginTop = '16px';
    wrap.innerHTML = `
      <div class="card-head"><div><h2>桌面客户端适配器</h2><div class="desc">Windows / Mac 官方客户端按账号绑定的登录端（surface）自动选择通道、协议与动态版本画像；仅新增/升级版本元数据时无需改业务代码。未绑定身份的传统 desktop profile 仍走 <span class="mono">desktop:work</span>。</div></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>平台 / 登录端</th><th>profile</th><th>通道 / transport</th><th>普通聊天接口</th><th>生效版本画像</th><th>来源 / channel</th><th>校验状态</th></tr></thead>
        <tbody>${rowsHtml(adapters)}</tbody>
      </table></div>
      <div class="help" style="margin-top:10px">版本画像按端隔离：Mac 优先读取本机 <span class="mono">Doubao 2.app/Contents/Resources/manifest.json</span> 并叠加 hot_fix / gecko / 内置 local_webcontents；Windows 读取 <span class="mono">app/manifest.json</span> 与 local_webcontents / gecko 资源。通用旧文件 <span class="mono">samantha-hotupdate.json</span> 仅兼容 Mac，避免跨端串用。</div>`;
    return wrap;
  }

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

  function buildClientVersionsPanel(clientVersions, timeline) {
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

  let lastFetchAt = 0;
  let inflight = null;
  async function ensurePanel() {
    const content = document.getElementById('content');
    if (!content || content.querySelector('[data-desktop-adapters-panel]')) return;
    // 仅在概览页挂载：概览页包含连接信息/命令行快速开始卡片，其它 tab 不含该标识。
    if (!content.textContent.includes('连接信息') || !content.textContent.includes('命令行快速开始')) return;
    if (content.querySelector('[data-desktop-adapters-anchor]')) return;
    const anchor = document.createElement('div');
    anchor.dataset.desktopAdaptersAnchor = '1';
    content.appendChild(anchor);
    try {
      if (!inflight && Date.now() - lastFetchAt > 1500) {
        inflight = fetch('/api/admin/overview', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).finally(() => { inflight = null; lastFetchAt = Date.now(); });
      }
      const data = await (inflight || fetch('/api/admin/overview', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)));
      const adapters = Array.isArray(data?.desktopAdapters?.adapters) ? data.desktopAdapters.adapters : [];
      const panel = buildPanel(adapters);
      const versionsPanel = buildClientVersionsPanel(data?.clientVersions, data?.clientVersionTimeline);
      if (anchor.isConnected && content.contains(anchor)) anchor.replaceWith(panel, versionsPanel);
      else anchor.remove();
    } catch {
      anchor.remove();
    }
  }

  const observer = new MutationObserver(() => { ensurePanel(); });
  function boot() {
    const content = document.getElementById('content');
    if (!content) return;
    observer.observe(content, { childList: true, subtree: false });
    ensurePanel();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
