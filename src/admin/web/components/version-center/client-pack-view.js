// 客户端画像包展示组件（纯渲染）：版本明细行、详情展开区与新增/编辑表单模板。
import { esc } from '../../core/shared.js';

const PACK_SURFACE_LABELS = { 'mac-client': 'macOS', 'windows-client': 'Windows', android: 'Android', ios: 'iOS' };

function packStateBadge(state) {
  if (state === 'supported') return '<span class="badge ok">supported</span>';
  if (state === 'deprecated') return '<span class="badge warn">deprecated</span>';
  return `<span class="badge" style="color:#b91c1c;border-color:#fca5a5">${esc(state || 'blocked')}</span>`;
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


export function clientPacksRowsHtml(catalog) {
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

export function packFormHtml(catalog) {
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
