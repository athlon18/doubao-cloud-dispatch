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

  function clientPacksRowsHtml(catalog) {
    const list = Array.isArray(catalog?.surfaces) ? catalog.surfaces : [];
    if (!list.length) return '<tr><td colspan="6"><div class="empty">暂无客户端画像包目录。</div></td></tr>';
    return list.map((s) => {
      const fp = s.activeFingerprint || {};
      const packs = Array.isArray(s.packs) ? s.packs : [];
      const packLines = packs.map((p) => {
        const editable = p.source === 'file';
        const actions = [
          p.state === 'supported' ? `<button class="btn sm" type="button" data-pack-action="activate" data-pack-id="${esc(p.id)}" data-surface="${esc(s.surface)}">设为当前</button>` : '',
          p.state === 'supported' ? `<button class="btn sm" type="button" data-pack-action="canary" data-pack-id="${esc(p.id)}" data-surface="${esc(s.surface)}">灰度</button>` : '',
          editable ? `<button class="btn sm" type="button" data-pack-action="edit" data-pack-id="${esc(p.id)}">编辑</button>` : '',
          editable ? `<button class="btn sm" type="button" data-pack-action="delete" data-pack-id="${esc(p.id)}" style="color:#b91c1c">删除</button>` : '',
        ].filter(Boolean).join(' ');
        return `<div style="margin:4px 0;padding:4px 0;border-bottom:1px dashed var(--line, #e5e7eb)" data-pack-row="${esc(p.id)}">
          <span class="mono">${esc(p.id)}</span> ${packStateBadge(p.state)}
          <span class="help mono">${esc(p.fingerprintId || '')} · ${esc(p.source || '')}${p.stateReason ? ` · ${esc(p.stateReason)}` : ''}</span>
          <span style="margin-left:6px">${actions}</span>
        </div>`;
      }).join('');
      const selectionNote = s.activeSource === 'fallback'
        ? `<div class="help" style="color:#b45309">active 指针 ${esc(s.activeRequestedPackId || '—')} 不可用（${esc(s.activeFallbackReason || 'fallback')}），已回退到 ${esc(s.activePackId || '—')}</div>`
        : (s.activeSource === 'active' ? '<div class="help">来源：active.json 指针</div>' : '<div class="help">来源：内置基线（未设置 active 指针）</div>');
      const canaryNote = s.canary
        ? `<div class="help" style="color:#0369a1">灰度：${esc(s.canary.packId)} ${esc(s.canary.percent)}%${s.canary.eligible ? '' : '（目标不可用，自动忽略）'}</div>`
        : '';
      return `<tr>
        <td><b>${esc(s.label || s.surface)}</b><div class="help mono">${esc(s.surface)}</div>
          <div style="margin-top:6px"><button class="btn sm" type="button" data-pack-add="1" data-surface="${esc(s.surface)}">新增版本</button>
          <button class="btn sm" type="button" data-pack-action="rollback" data-surface="${esc(s.surface)}">回滚</button></div></td>
        <td><span class="mono">${esc(s.activePackId || '—')}</span>${selectionNote}${canaryNote}</td>
        <td><span class="mono">${esc(fp.id || '—')}</span><div class="help mono">${esc(fp.algorithm || '')}</div></td>
        <td>${packLines || '—'}</td>
        <td>${esc(formatCapabilities((packs.find((p) => p.id === s.activePackId) || {}).capabilities))}</td>
      </tr>`;
    }).join('');
  }

  function packFormHtml(catalog) {
    const surfaces = Array.isArray(catalog?.surfaces) && catalog.surfaces.length
      ? catalog.surfaces
      : Object.keys(PACK_SURFACE_LABELS).map((surface) => ({ surface, label: PACK_SURFACE_LABELS[surface] }));
    const surfaceOptions = surfaces.map((s) => `<option value="${esc(s.surface)}">${esc(s.label || PACK_SURFACE_LABELS[s.surface] || s.surface)} (${esc(s.surface)})</option>`).join('');
    const field = (name, label, attrs = '') => `<label style="display:flex;flex-direction:column;gap:4px;font-size:12px"><span class="help">${esc(label)}</span><input name="${esc(name)}" ${attrs} style="padding:6px 8px;border:1px solid var(--line, #d1d5db);border-radius:6px;background:var(--bg, #fff);color:inherit"></label>`;
    return `
      <div data-pack-form-wrap="1" style="display:none;margin-top:14px;padding:12px;border:1px solid var(--line, #d1d5db);border-radius:10px;background:var(--bg-soft, rgba(127,127,127,.04))">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div><b data-pack-form-title="1">新增版本画像</b><div class="help">写入 <span class="mono">config-dir/client-packs/&lt;surface&gt;/&lt;version&gt;.json</span>；仅公开版本元数据，禁止 Cookie / device_id / iid / fp / token 等凭据。</div></div>
          <button class="btn sm" type="button" data-pack-form-cancel="1">收起</button>
        </div>
        <form data-pack-form="1">
          <input type="hidden" name="mode" value="create"><input type="hidden" name="originalId" value="">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">
            <label style="display:flex;flex-direction:column;gap:4px;font-size:12px"><span class="help">平台</span><select name="surface" style="padding:6px 8px;border:1px solid var(--line, #d1d5db);border-radius:6px;background:var(--bg, #fff);color:inherit">${surfaceOptions}</select></label>
            ${field('appVersion', '版本号（如 2.42.13）', 'required placeholder="2.42.13"')}
            <label style="display:flex;flex-direction:column;gap:4px;font-size:12px"><span class="help">状态</span><select name="state" style="padding:6px 8px;border:1px solid var(--line, #d1d5db);border-radius:6px;background:var(--bg, #fff);color:inherit"><option value="supported">supported</option><option value="deprecated">deprecated</option><option value="blocked">blocked</option></select></label>
            ${field('label', '显示名')}
            ${field('build', 'build')}
            ${field('versionCode', 'versionCode')}
            ${field('packageName', 'packageName')}
            ${field('runtimeVersion', 'runtimeVersion')}
            ${field('chromiumVersion', 'chromiumVersion')}
            ${field('channel', 'channel')}
            ${field('signerProfile', 'signerProfile')}
            ${field('signerVersion', 'signerVersion')}
            ${field('verification', 'verification（如 live-verified）')}
            ${field('verifiedAt', 'verifiedAt')}
            ${field('lastVerifiedVersion', 'lastVerifiedVersion')}
            ${field('lastVerifiedAt', 'lastVerifiedAt')}
          </div>
          ${field('stateReason', '状态原因（blocked/deprecated 时说明）')}
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:10px">
            ${field('protocol.profile', 'protocol.profile')}
            ${field('protocol.endpoint', 'protocol.endpoint')}
            ${field('protocol.transport', 'protocol.transport')}
            ${field('protocol.signing', 'protocol.signing')}
          </div>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;margin-top:10px"><span class="help">userAgent</span><textarea name="userAgent" rows="2" style="padding:6px 8px;border:1px solid var(--line, #d1d5db);border-radius:6px;background:var(--bg, #fff);color:inherit"></textarea></label>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-top:10px">
            <label style="display:flex;flex-direction:column;gap:4px;font-size:12px"><span class="help">capabilities（JSON，如 {"context_length":{"supported":true,"options":["256k","1m"]}}）</span><textarea name="capabilities" rows="5" style="padding:6px 8px;border:1px solid var(--line, #d1d5db);border-radius:6px;font-family:ui-monospace,monospace;background:var(--bg, #fff);color:inherit"></textarea></label>
            <label style="display:flex;flex-direction:column;gap:4px;font-size:12px"><span class="help">requires（JSON 依赖约束）</span><textarea name="requires" rows="5" style="padding:6px 8px;border:1px solid var(--line, #d1d5db);border-radius:6px;font-family:ui-monospace,monospace;background:var(--bg, #fff);color:inherit"></textarea></label>
          </div>
          <div style="margin-top:12px;display:flex;gap:8px;align-items:center">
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
    wrap.style.display = 'block';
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
      <div class="card-head"><div><h2>客户端画像包（Client Profile Pack）</h2><div class="desc">同一登录端多版本共存：每个 pack 声明版本字段、协议入口、能力（如 <span class="mono">context_length</span> 档位）、依赖与状态，并带公开指纹；配置目录 <span class="mono">client-packs/</span> 热加载，支持新增/编辑/删除外部版本、active 切换、灰度、回滚，无需重启主进程。共 ${esc(summary.total ?? 0)} 个 pack（supported ${esc(summary.supported ?? 0)} / deprecated ${esc(summary.deprecated ?? 0)} / blocked ${esc(summary.blocked ?? 0)}），告警 ${esc(summary.warnings ?? 0)} 条。</div></div>
        <button class="btn sm" type="button" data-pack-add="1">新增版本</button></div>
      <div data-pack-msg="1">${notice ? `<div class="alert ${notice.type === 'error' ? 'danger' : ''}" style="${notice.type === 'error' ? '' : 'border:1px solid #86efac;background:#f0fdf4;color:#166534;border-radius:8px;padding:8px 10px;margin-bottom:8px'}">${esc(notice.text)}</div>` : ''}</div>
      <div class="table-wrap"><table>
        <thead><tr><th>平台</th><th>当前生效 pack</th><th>指纹</th><th>全部版本（可操作）</th><th>当前能力</th></tr></thead>
        <tbody>${clientPacksRowsHtml(catalog)}</tbody>
      </table></div>
      ${packFormHtml(catalog)}
      <div class="help" style="margin-top:10px">内置基线 pack 只读（新增版本基于该端当前 active/基线复制即可）；外部 pack 存于配置目录，可直接编辑、设为当前、灰度、删除与回滚。接口：<span class="mono">GET/POST /api/admin/client-packs</span>、<span class="mono">PUT/DELETE /api/admin/client-packs/&lt;packId&gt;</span>、<span class="mono">POST /api/admin/client-packs/activate|canary|rollback</span>。pack 仅含公开版本元数据，Cookie、device_id、iid、fp 等凭据仍由账号身份独立保存。</div>`;

    const showMessage = (type, text) => {
      const el = wrap.querySelector('[data-pack-msg]');
      if (!el) return;
      el.innerHTML = `<div class="alert ${type === 'error' ? 'danger' : ''}" style="${type === 'error' ? '' : 'border:1px solid #86efac;background:#f0fdf4;color:#166534;border-radius:8px;padding:8px 10px;margin-bottom:8px'}">${esc(text)}</div>`;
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
        if (fw) fw.style.display = 'none';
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
