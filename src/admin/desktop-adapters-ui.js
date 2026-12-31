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

  const PACK_SURFACE_LABELS = { 'mac-client': 'macOS', 'windows-client': 'Windows', android: 'Android', ios: 'iOS' };
  const PACK_FIELD_NAMES = [
    'appVersion', 'state', 'label', 'build', 'versionCode', 'packageName',
    'runtimeVersion', 'chromiumVersion', 'channel', 'signerProfile', 'signerVersion',
    'verification', 'verifiedAt', 'lastVerifiedVersion', 'lastVerifiedAt',
    'stateReason', 'protocol.profile', 'protocol.endpoint', 'protocol.transport', 'protocol.signing',
    'userAgent', 'capabilities', 'requires',
  ];

  function packErrorText(err) {
    return String(err?.message || err || '操作失败');
  }

  async function adminJson(url, options = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...options });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    if (!r.ok) {
      const msg = data?.error?.message || `HTTP ${r.status}`;
      throw new Error(msg);
    }
    return data || {};
  }

  function formatCapabilities(caps) {
    if (!caps || typeof caps !== 'object') return '—';
    const parts = [];
    for (const [key, value] of Object.entries(caps)) {
      if (value === true) parts.push(key);
      else if (value && typeof value === 'object') {
        const supported = value.supported !== false && value.enabled !== false;
        if (!supported) continue;
        const opts = Array.isArray(value.options) ? value.options.map((x) => (typeof x === 'string' ? x : (x && (x.key || x.id || x.value)) || '')).filter(Boolean) : [];
        parts.push(opts.length ? `${key}(${opts.join('/')})` : key);
      }
    }
    return parts.length ? parts.join(' · ') : '—';
  }

  function packStateBadge(state) {
    if (state === 'supported') return '<span class="badge ok">supported</span>';
    if (state === 'deprecated') return '<span class="badge warn">deprecated</span>';
    return `<span class="badge" style="color:#b91c1c;border-color:#fca5a5">${esc(state || 'blocked')}</span>`;
  }

  function findPack(catalog, packId) {
    for (const surface of catalog?.surfaces || []) {
      const pack = (surface.packs || []).find((p) => p.id === packId);
      if (pack) return { surface, pack };
    }
    return null;
  }

  function packSourceBadge(source) {
    if (source === 'builtin') return '<span class="badge">内置基线</span>';
    if (source === 'file') return '<span class="badge brand">外部文件</span>';
    return `<span class="badge">${esc(source || '—')}</span>`;
  }

  function packRuntimeHtml(p) {
    const lines = [];
    if (p.runtimeVersion) lines.push(`<span class="cp-cell-main mono">runtime ${esc(p.runtimeVersion)}</span>`);
    if (p.signerProfile || p.signerVersion) lines.push(`<span class="${p.runtimeVersion ? 'cp-cell-sub' : 'cp-cell-main'} mono">signer ${esc(p.signerProfile || '—')}${p.signerVersion ? `@${esc(p.signerVersion)}` : ''}</span>`);
    const tail = [p.chromiumVersion ? `Chromium ${p.chromiumVersion}` : '', p.channel || ''].filter(Boolean).join(' · ');
    if (tail) lines.push(`<span class="cp-cell-sub mono">${esc(tail)}</span>`);
    return lines.length ? lines.join('') : '<span class="muted">—</span>';
  }

  function packProtocolHtml(p) {
    const proto = p.protocol || {};
    if (!proto.endpoint && !proto.transport && !proto.profile) return '<span class="muted">—</span>';
    return `<span class="cp-cell-main mono">${esc(proto.endpoint || '—')}</span><span class="cp-cell-sub mono">${esc([proto.profile, proto.transport, proto.signing].filter(Boolean).join(' · '))}</span>`;
  }

  function packCapabilitiesHtml(p) {
    const entries = Object.entries(p.capabilities && typeof p.capabilities === 'object' ? p.capabilities : {});
    if (!entries.length) return '<span class="muted">—</span>';
    return `<div class="cp-cap-list">${entries.map(([key, value]) => {
      let cls = 'cp-cap';
      let text = key;
      if (value === true) {
        text = key;
      } else if (value === false) {
        cls += ' off';
        text = key;
      } else if (value && typeof value === 'object') {
        const unsupported = value.supported === false || value.enabled === false;
        const opts = Array.isArray(value.options)
          ? value.options.map((x) => (typeof x === 'string' ? x : (x && (x.key || x.id || x.value)) || '')).filter(Boolean)
          : [];
        if (unsupported) cls += ' off';
        text = `${key}${opts.length ? ` · ${opts.join(' / ')}` : ''}`;
      } else {
        text = `${key} = ${String(value)}`;
      }
      return `<span class="${cls}" title="${esc(text)}">${esc(text)}</span>`;
    }).join('')}</div>`;
  }

  function packDetailRowHtml(p, colSpan = 8) {
    const fp = p.fingerprint || {};
    const proto = p.protocol || {};
    const kvRow = (k, v) => `<dt>${esc(k)}</dt><dd>${v === '' || v == null ? '<span class="muted">—</span>' : `<span class="mono">${esc(v)}</span>`}</dd>`;
    const pretty = (obj) => JSON.stringify(obj == null ? {} : obj, null, 2);
    return `<tr class="cp-detail-row" data-pack-detail="${esc(p.id)}" hidden>
      <td colspan="${colSpan}">
        <div class="cp-detail-panel">
          <div class="cp-detail-head">
            <div><b class="mono">${esc(p.id)}</b> <span class="muted small">${esc(p.label || '')}</span></div>
            <div class="cp-detail-tags">${packStateBadge(p.state)}${packSourceBadge(p.source)}${p.stateReason ? `<span class="badge warn">${esc(p.stateReason)}</span>` : ''}</div>
          </div>
          <div class="cp-detail-grid">
            <section><h4>版本与文件</h4><dl class="cp-kv">
              ${kvRow('appVersion', p.appVersion)}
              ${kvRow('build', p.build)}
              ${kvRow('versionCode', p.versionCode)}
              ${kvRow('packageName', p.packageName)}
              ${kvRow('runtimeVersion', p.runtimeVersion)}
              ${kvRow('chromiumVersion', p.chromiumVersion)}
              ${kvRow('channel', p.channel)}
              ${kvRow('sourceRef', p.sourceRef)}
            </dl></section>
            <section><h4>协议与签名</h4><dl class="cp-kv">
              ${kvRow('signerProfile', p.signerProfile)}
              ${kvRow('signerVersion', p.signerVersion)}
              ${kvRow('protocol.profile', proto.profile)}
              ${kvRow('protocol.endpoint', proto.endpoint)}
              ${kvRow('protocol.transport', proto.transport)}
              ${kvRow('protocol.signing', proto.signing)}
            </dl></section>
            <section><h4>校验信息</h4><dl class="cp-kv">
              ${kvRow('verification', p.verification)}
              ${kvRow('verifiedAt', p.verifiedAt)}
              ${kvRow('lastVerifiedVersion', p.lastVerifiedVersion)}
              ${kvRow('lastVerifiedAt', p.lastVerifiedAt)}
              ${kvRow('stateReason', p.stateReason)}
            </dl></section>
            <section><h4>公开指纹</h4><dl class="cp-kv">
              ${kvRow('fingerprint', p.fingerprintId || fp.id || '')}
              ${kvRow('algorithm', fp.algorithm || '')}
            </dl></section>
          </div>
          <div class="cp-detail-json">
            <section><h4>capabilities</h4><pre class="cp-pre">${esc(pretty(p.capabilities))}</pre></section>
            <section><h4>requires</h4><pre class="cp-pre">${esc(pretty(p.requires))}</pre></section>
          </div>
          <details class="cp-detail-fold">
            <summary>userAgent · 指纹组件 · 完整 JSON</summary>
            <div class="cp-detail-fold-body">
              <div class="cp-kv-label">userAgent</div>
              <pre class="cp-pre">${esc(p.userAgent || '—')}</pre>
              <div class="cp-kv-label">fingerprint.components</div>
              <pre class="cp-pre">${esc(pretty(fp.components || {}))}</pre>
              <div class="cp-kv-label">完整 pack JSON</div>
              <pre class="cp-pre">${esc(pretty(p))}</pre>
            </div>
          </details>
        </div>
      </td>
    </tr>`;
  }

  function clientPacksRowsHtml(catalog) {
    const list = Array.isArray(catalog?.surfaces) ? catalog.surfaces : [];
    if (!list.length) return '<div class="empty">暂无客户端画像包目录。</div>';
    return list.map((s) => {
      const fp = s.activeFingerprint || {};
      const packs = [...(Array.isArray(s.packs) ? s.packs : [])].sort((a, b) => String(b.appVersion || '').localeCompare(String(a.appVersion || ''), undefined, { numeric: true }));
      const rows = packs.map((p) => {
        const isActive = p.id === s.activePackId;
        const canary = s.canary && s.canary.packId === p.id ? s.canary : null;
        const editable = p.source === 'file';
        const actions = [
          `<button class="btn-link" type="button" data-pack-action="detail" data-pack-id="${esc(p.id)}">查看详情</button>`,
          (p.state === 'supported' && !isActive) ? `<button class="btn sm soft" type="button" data-pack-action="activate" data-pack-id="${esc(p.id)}" data-surface="${esc(s.surface)}">设为当前</button>` : '',
          (p.state === 'supported' && !isActive) ? `<button class="btn sm" type="button" data-pack-action="canary" data-pack-id="${esc(p.id)}" data-surface="${esc(s.surface)}">灰度</button>` : '',
          editable ? `<button class="btn sm" type="button" data-pack-action="edit" data-pack-id="${esc(p.id)}">编辑</button>` : '',
          editable ? `<button class="btn sm danger" type="button" data-pack-action="delete" data-pack-id="${esc(p.id)}">删除</button>` : '',
        ].filter(Boolean).join('');
        return `<tr class="${isActive ? 'cp-row-active' : ''}" data-pack-row="${esc(p.id)}">
          <td>
            <div class="cp-ver"><span class="cp-ver-num mono">${esc(p.appVersion)}</span>${isActive ? '<span class="badge brand">当前</span>' : ''}${canary ? `<span class="badge">灰度 ${esc(canary.percent)}%</span>` : ''}</div>
            <div class="cp-cell-sub">${esc(p.label || p.id)}</div>
          </td>
          <td>${packStateBadge(p.state)}${p.stateReason ? `<div class="cp-cell-sub">${esc(p.stateReason)}</div>` : ''}</td>
          <td>${packSourceBadge(p.source)}</td>
          <td>${packRuntimeHtml(p)}</td>
          <td>${packProtocolHtml(p)}</td>
          <td>${packCapabilitiesHtml(p)}</td>
          <td><span class="mono cp-fp">${esc(p.fingerprintId || (p.fingerprint && p.fingerprint.id) || '')}</span></td>
          <td><div class="cp-actions">${actions}</div></td>
        </tr>${packDetailRowHtml(p)}`;
      }).join('');

      const selectionNote = s.activeSource === 'fallback'
        ? `<span class="cp-note cp-note-warn">active 指针 ${esc(s.activeRequestedPackId || '—')} 不可用（${esc(s.activeFallbackReason || 'fallback')}），已回退到 ${esc(s.activePackId || '—')}</span>`
        : (s.activeSource === 'active'
          ? '<span class="cp-note">当前来源：active.json 指针</span>'
          : '<span class="cp-note">当前来源：内置基线（未设置 active 指针）</span>');
      const canaryNote = s.canary
        ? `<span class="cp-note cp-note-info">灰度：${esc(s.canary.packId)} · ${esc(s.canary.percent)}%${s.canary.eligible ? '' : '（目标不可用，自动忽略）'}</span>`
        : '';

      const hist = Array.isArray(s.rollbackHistory) ? s.rollbackHistory : [];
      const historyHtml = hist.length
        ? hist.slice(0, 10).map((h, i) => {
          const found = packs.find((p) => p.id === h.id);
          const prefix = i === 0 ? '上一版' : `#${i + 1}`;
          const label = `${prefix} · ${h.id}${h.state ? ` · ${h.state}` : ''}`;
          return found
            ? `<button class="cp-chip cp-chip-btn" type="button" data-pack-action="focus" data-pack-id="${esc(h.id)}" title="展开该历史版本详情">${esc(label)}</button>`
            : `<span class="cp-chip cp-chip-missing">${esc(label)}${h.state === 'missing' ? '（文件已删除）' : ''}</span>`;
        }).join('')
        : '<span class="cp-note">暂无切换记录</span>';

      return `<section class="cp-surface" data-pack-surface="${esc(s.surface)}">
        <div class="cp-surface-head">
          <div class="cp-surface-title">
            <span class="cp-surface-badge">${esc(s.platform || s.surface)}</span>
            <div>
              <div class="cp-surface-name">${esc(s.label || s.surface)}<span class="cp-surface-code mono">${esc(s.surface)}</span></div>
              <div class="cp-surface-meta">
                <span>当前 <b class="mono">${esc(s.activePackId || '—')}</b></span>
                <span>·</span>
                <span>指纹 <b class="mono">${esc(fp.id || '—')}</b></span>
                <span>·</span>
                <span>${packs.length} 个版本</span>
              </div>
            </div>
          </div>
          <div class="cp-surface-actions">
            <button class="btn sm soft" type="button" data-pack-add="1" data-surface="${esc(s.surface)}">＋ 新增版本</button>
            <button class="btn sm" type="button" data-pack-action="rollback" data-surface="${esc(s.surface)}">回滚上一版</button>
          </div>
        </div>
        <div class="cp-surface-notes">${selectionNote}${canaryNote ? `<span class="cp-note-sep">·</span>${canaryNote}` : ''}</div>
        <div class="cp-history-row"><span class="cp-note-label">历史回滚栈</span>${historyHtml}</div>
        <div class="table-wrap cp-table-wrap">
          <table class="cp-table">
            <thead><tr><th>版本</th><th>状态</th><th>来源</th><th>运行时 / 签名</th><th>协议</th><th>能力</th><th>指纹</th><th>操作</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="8"><div class="empty">该端暂无画像包。</div></td></tr>'}</tbody>
          </table>
        </div>
      </section>`;
    }).join('');
  }

  function packFormHtml(catalog) {
    const surfaces = Array.isArray(catalog?.surfaces) && catalog.surfaces.length
      ? catalog.surfaces
      : Object.keys(PACK_SURFACE_LABELS).map((surface) => ({ surface, label: PACK_SURFACE_LABELS[surface] }));
    const surfaceOptions = surfaces.map((s) => `<option value="${esc(s.surface)}">${esc(s.label || PACK_SURFACE_LABELS[s.surface] || s.surface)} (${esc(s.surface)})</option>`).join('');
    const field = (name, label, attrs = '') => `<label class="cp-field"><span>${esc(label)}</span><input type="text" name="${esc(name)}" ${attrs}></label>`;
    return `
      <div data-pack-form-wrap="1" class="cp-form-panel" hidden>
        <div class="cp-form-head">
          <div><b data-pack-form-title="1">新增版本画像</b><div class="cp-form-desc">写入 <span class="mono">config-dir/client-packs/&lt;surface&gt;/&lt;version&gt;.json</span>；仅保存公开版本元数据，禁止 Cookie / device_id / iid / fp / token 等凭据字段。</div></div>
          <button class="btn sm" type="button" data-pack-form-cancel="1">收起</button>
        </div>
        <form data-pack-form="1" class="cp-form">
          <input type="hidden" name="mode" value="create"><input type="hidden" name="originalId" value="">
          <div class="cp-form-section">基本信息</div>
          <div class="cp-form-grid">
            <label class="cp-field"><span>平台</span><select name="surface">${surfaceOptions}</select></label>
            ${field('appVersion', '版本号（如 2.42.13）', 'required placeholder="2.42.13"')}
            <label class="cp-field"><span>状态</span><select name="state"><option value="supported">supported</option><option value="deprecated">deprecated</option><option value="blocked">blocked</option></select></label>
            ${field('label', '显示名')}
            ${field('stateReason', '状态原因（blocked/deprecated 时填写）')}
          </div>
          <div class="cp-form-section">版本与文件</div>
          <div class="cp-form-grid">
            ${field('build', 'build')}
            ${field('versionCode', 'versionCode')}
            ${field('packageName', 'packageName')}
            ${field('runtimeVersion', 'runtimeVersion')}
            ${field('chromiumVersion', 'chromiumVersion')}
            ${field('channel', 'channel')}
            ${field('signerProfile', 'signerProfile')}
            ${field('signerVersion', 'signerVersion')}
          </div>
          <div class="cp-form-section">校验信息</div>
          <div class="cp-form-grid">
            ${field('verification', 'verification（如 live-verified）')}
            ${field('verifiedAt', 'verifiedAt')}
            ${field('lastVerifiedVersion', 'lastVerifiedVersion')}
            ${field('lastVerifiedAt', 'lastVerifiedAt')}
          </div>
          <div class="cp-form-section">协议</div>
          <div class="cp-form-grid">
            ${field('protocol.profile', 'protocol.profile')}
            ${field('protocol.endpoint', 'protocol.endpoint')}
            ${field('protocol.transport', 'protocol.transport')}
            ${field('protocol.signing', 'protocol.signing')}
          </div>
          <div class="cp-form-section">请求头与能力</div>
          <label class="cp-field"><span>userAgent</span><textarea name="userAgent" rows="2" class="cp-mono"></textarea></label>
          <div class="cp-form-grid">
            <label class="cp-field"><span>capabilities（JSON，如 {"context_length":{"supported":true,"options":["256k","1m"]}}）</span><textarea name="capabilities" rows="6" class="cp-mono"></textarea></label>
            <label class="cp-field"><span>requires（JSON 依赖约束）</span><textarea name="requires" rows="6" class="cp-mono"></textarea></label>
          </div>
          <div class="cp-form-actions">
            <button class="btn primary" type="submit" data-pack-submit="1">保存</button>
            <button class="btn" type="button" data-pack-form-cancel="1">取消</button>
            <span class="help" data-pack-form-msg="1"></span>
          </div>
        </form>
      </div>`;
  }

  function fillPackForm(panel, { mode, surface, pack, catalog }) {
    const wrap = panel.querySelector('[data-pack-form-wrap]');
    const form = panel.querySelector('[data-pack-form]');
    if (!wrap || !form) return;
    const targetSurface = surface || pack?.surface || (catalog?.surfaces?.[0]?.surface) || 'mac-client';
    const surfaceView = (catalog?.surfaces || []).find((s) => s.surface === targetSurface);
    const basePack = pack || (surfaceView?.packs || []).find((p) => p.id === surfaceView.activePackId) || surfaceView?.packs?.[0] || {};
    form.reset();
    form.elements.mode.value = mode;
    form.elements.originalId.value = pack?.id || '';
    form.elements.surface.value = basePack.surface || targetSurface;
    form.elements.surface.disabled = mode === 'edit';
    form.elements.appVersion.value = pack?.appVersion || '';
    form.elements.appVersion.disabled = mode === 'edit';
    form.elements.state.value = basePack.state || 'supported';
    form.elements.label.value = pack?.label || (mode === 'create' ? '' : (basePack.label || ''));
    for (const name of ['build', 'versionCode', 'packageName', 'runtimeVersion', 'chromiumVersion', 'channel', 'signerProfile', 'signerVersion', 'verification', 'verifiedAt', 'lastVerifiedVersion', 'lastVerifiedAt', 'stateReason', 'userAgent']) {
      if (form.elements[name]) form.elements[name].value = basePack[name] || '';
    }
    const proto = basePack.protocol || {};
    for (const key of ['profile', 'endpoint', 'transport', 'signing']) {
      if (form.elements[`protocol.${key}`]) form.elements[`protocol.${key}`].value = proto[key] || '';
    }
    form.elements.capabilities.value = JSON.stringify(basePack.capabilities || {}, null, 2);
    form.elements.requires.value = JSON.stringify(basePack.requires || {}, null, 2);
    wrap.querySelector('[data-pack-form-title]').textContent = mode === 'edit' ? `编辑版本画像：${pack.id}` : '新增版本画像';
    const msg = wrap.querySelector('[data-pack-form-msg]');
    if (msg) msg.textContent = '';
    wrap.hidden = false;
    if (mode === 'create') {
      form.elements.appVersion.value = '';
      form.elements.label.value = '';
      form.elements.stateReason.value = '';
      form.elements.appVersion.focus();
    }
  }

  function readJsonField(form, name) {
    const raw = String(form.elements[name]?.value || '').trim();
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('必须是 JSON 对象');
      return parsed;
    } catch (err) {
      throw new Error(`${name} 不是合法 JSON 对象：${err?.message || err}`);
    }
  }

  function collectPackForm(form) {
    const val = (name) => String(form.elements[name]?.value || '').trim();
    return {
      surface: val('surface'),
      appVersion: val('appVersion'),
      state: val('state'),
      label: val('label'),
      build: val('build'),
      versionCode: val('versionCode'),
      packageName: val('packageName'),
      runtimeVersion: val('runtimeVersion'),
      chromiumVersion: val('chromiumVersion'),
      channel: val('channel'),
      signerProfile: val('signerProfile'),
      signerVersion: val('signerVersion'),
      verification: val('verification'),
      verifiedAt: val('verifiedAt'),
      lastVerifiedVersion: val('lastVerifiedVersion'),
      lastVerifiedAt: val('lastVerifiedAt'),
      stateReason: val('stateReason'),
      userAgent: val('userAgent'),
      protocol: {
        profile: val('protocol.profile'),
        endpoint: val('protocol.endpoint'),
        transport: val('protocol.transport'),
        signing: val('protocol.signing'),
      },
      capabilities: readJsonField(form, 'capabilities'),
      requires: readJsonField(form, 'requires'),
    };
  }

  let packNotice = null;

  function buildClientPacksPanel(catalog) {
    const wrap = document.createElement('div');
    wrap.className = 'card client-packs-panel';
    wrap.dataset.clientPacksPanel = '1';
    wrap.style.marginTop = '16px';
    const summary = catalog?.summary || {};
    const notice = packNotice;
    packNotice = null;
    wrap.innerHTML = `
      <div class="card-head cp-head">
        <div>
          <h2>客户端画像包</h2>
          <div class="cp-desc">同一登录端多版本共存，每个版本是一份公开画像包（版本字段、协议入口、能力档位、依赖、状态与指纹）。配置目录 <span class="mono">client-packs/</span> 热加载，可新增/编辑/删除外部版本、设为当前、灰度与回滚，无需重启服务。</div>
        </div>
        <div class="cp-head-side">
          <div class="cp-stats">
            <span class="cp-stat"><b>${esc(summary.total ?? 0)}</b>版本</span>
            <span class="cp-stat ok"><b>${esc(summary.supported ?? 0)}</b>可用</span>
            <span class="cp-stat warn"><b>${esc(summary.deprecated ?? 0)}</b>弃用</span>
            <span class="cp-stat danger"><b>${esc(summary.blocked ?? 0)}</b>禁用</span>
            ${summary.warnings ? `<span class="cp-stat warn"><b>${esc(summary.warnings)}</b>告警</span>` : ''}
          </div>
          <button class="btn primary sm" type="button" data-pack-add="1">＋ 新增版本</button>
        </div>
      </div>
      <div data-pack-msg="1">${notice ? `<div class="alert ${notice.type === 'error' ? 'danger' : 'ok'}" style="margin-bottom:12px">${esc(notice.text)}</div>` : ''}</div>
      <div class="cp-surface-list">${clientPacksRowsHtml(catalog)}</div>
      ${packFormHtml(catalog)}
      <div class="help" style="margin-top:12px">内置基线 pack 只读；外部 pack 位于配置目录，可直接编辑、设为当前、灰度、删除与回滚。版本表格每行可展开「查看详情」，包括版本字段、协议、校验、指纹组件、userAgent 与 capabilities/requires 完整 JSON。pack 只保存公开元数据，Cookie、device_id、iid、fp 等凭据仍由账号身份独立保存。</div>`;

    const showMessage = (type, text) => {
      const el = wrap.querySelector('[data-pack-msg]');
      if (!el) return;
      el.innerHTML = `<div class="alert ${type === 'error' ? 'danger' : 'ok'}" style="margin-bottom:12px">${esc(text)}</div>`;
    };
    const replacePanel = (nextCatalog, message) => {
      if (!nextCatalog) return;
      packNotice = message ? { type: 'ok', text: message } : null;
      const next = buildClientPacksPanel(nextCatalog);
      if (wrap.isConnected) wrap.replaceWith(next);
    };

    wrap.addEventListener('click', async (event) => {
      const addBtn = event.target.closest('[data-pack-add]');
      const actionBtn = event.target.closest('[data-pack-action]');
      const cancelBtn = event.target.closest('[data-pack-form-cancel]');
      if (cancelBtn) {
        const fw = wrap.querySelector('[data-pack-form-wrap]');
        if (fw) fw.hidden = true;
        return;
      }
      if (addBtn) {
        fillPackForm(wrap, { mode: 'create', surface: addBtn.dataset.surface || '', pack: null, catalog });
        return;
      }
      if (!actionBtn) return;
      const action = actionBtn.dataset.packAction;
      const packId = actionBtn.dataset.packId || '';
      const surface = actionBtn.dataset.surface || '';
      if (action === 'detail' || action === 'focus') {
        const detailRows = [...wrap.querySelectorAll('[data-pack-detail]')];
        const target = detailRows.find((row) => row.dataset.packDetail === packId);
        if (!target) { showMessage('error', `未找到历史版本 ${packId}（可能已删除）`); return; }
        const willOpen = action === 'focus' || target.hasAttribute('hidden');
        if (action === 'focus') detailRows.forEach((row) => { if (row !== target) row.setAttribute('hidden', ''); });
        if (willOpen) target.removeAttribute('hidden'); else target.setAttribute('hidden', '');
        if (action === 'focus' && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      if (action === 'edit') {
        const found = findPack(catalog, packId);
        if (!found) { showMessage('error', `未找到 pack：${packId}`); return; }
        fillPackForm(wrap, { mode: 'edit', surface: found.surface.surface, pack: { ...found.pack, surface: found.surface.surface }, catalog });
        return;
      }
      actionBtn.disabled = true;
      try {
        if (action === 'delete') {
          if (!window.confirm(`确认删除外部画像包 ${packId}？删除后不可恢复，若它正被 active/灰度引用会自动回退。`)) { actionBtn.disabled = false; return; }
          const data = await adminJson(`/api/admin/client-packs/${encodeURIComponent(packId)}${surface ? `?surface=${encodeURIComponent(surface)}` : ''}`, { method: 'DELETE' });
          replacePanel(data.catalog, `已删除 ${packId}`);
        } else if (action === 'activate') {
          const data = await adminJson('/api/admin/client-packs/activate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface, packId }) });
          replacePanel(data.catalog, `已切换当前版本为 ${packId}`);
        } else if (action === 'canary') {
          const input = window.prompt(`设置 ${packId} 的灰度百分比（0-100，0 表示清除）`, '20');
          if (input === null) { actionBtn.disabled = false; return; }
          const percent = Number(input);
          if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('灰度百分比必须是 0-100 的数字');
          const data = await adminJson('/api/admin/client-packs/canary', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface, packId, percent }) });
          replacePanel(data.catalog, percent === 0 ? `已清除 ${surface} 灰度` : `已设置 ${packId} 灰度 ${Math.round(percent)}%`);
        } else if (action === 'rollback') {
          const data = await adminJson('/api/admin/client-packs/rollback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface }) });
          replacePanel(data.catalog, `已回滚 ${surface} 到 ${data.activePackId}`);
        }
      } catch (err) {
        showMessage('error', `${action} 失败：${packErrorText(err)}`);
        actionBtn.disabled = false;
      }
    });

    wrap.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-pack-form]');
      if (!form) return;
      event.preventDefault();
      const msg = wrap.querySelector('[data-pack-form-msg]');
      const submitBtn = form.querySelector('[data-pack-submit]');
      try {
        const payload = collectPackForm(form);
        const mode = form.elements.mode.value;
        if (mode === 'edit') {
          const originalId = form.elements.originalId.value;
          const data = await adminJson(`/api/admin/client-packs/${encodeURIComponent(originalId)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
          replacePanel(data.catalog, `已更新 ${originalId}`);
        } else {
          const data = await adminJson('/api/admin/client-packs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
          replacePanel(data.catalog, `已创建 ${data.pack?.id || payload.appVersion}`);
        }
      } catch (err) {
        if (msg) msg.textContent = `保存失败：${packErrorText(err)}`;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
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
      const catalog = data?.clientVersionPacks || data?.clientVersions?.clientProfilePacks;
      const packsPanel = buildClientPacksPanel(catalog);
      if (anchor.isConnected && content.contains(anchor)) anchor.replaceWith(panel, versionsPanel, packsPanel);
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
