// 客户端画像包详情组件（纯渲染）：状态/来源徽标、运行时/协议/能力单元格与展开详情行。
import { esc } from '../../core/shared.js';

export function packStateBadge(state) {
  if (state === 'supported') return '<span class="badge ok">supported</span>';
  if (state === 'deprecated') return '<span class="badge warn">deprecated</span>';
  return `<span class="badge" style="color:#b91c1c;border-color:#fca5a5">${esc(state || 'blocked')}</span>`;
}

export function packSourceBadge(source) {
  if (source === 'builtin') return '<span class="badge">内置基线</span>';
  if (source === 'file') return '<span class="badge brand">外部文件</span>';
  return `<span class="badge">${esc(source || '—')}</span>`;
}

export function packRuntimeHtml(p) {
  const lines = [];
  if (p.runtimeVersion) lines.push(`<span class="cp-cell-main mono">runtime ${esc(p.runtimeVersion)}</span>`);
  if (p.signerProfile || p.signerVersion) lines.push(`<span class="${p.runtimeVersion ? 'cp-cell-sub' : 'cp-cell-main'} mono">signer ${esc(p.signerProfile || '—')}${p.signerVersion ? `@${esc(p.signerVersion)}` : ''}</span>`);
  const tail = [p.chromiumVersion ? `Chromium ${p.chromiumVersion}` : '', p.channel || ''].filter(Boolean).join(' · ');
  if (tail) lines.push(`<span class="cp-cell-sub mono">${esc(tail)}</span>`);
  return lines.length ? lines.join('') : '<span class="muted">—</span>';
}

export function packProtocolHtml(p) {
  const proto = p.protocol || {};
  if (!proto.endpoint && !proto.transport && !proto.profile) return '<span class="muted">—</span>';
  return `<span class="cp-cell-main mono">${esc(proto.endpoint || '—')}</span><span class="cp-cell-sub mono">${esc([proto.profile, proto.transport, proto.signing].filter(Boolean).join(' · '))}</span>`;
}

export function packCapabilitiesHtml(p) {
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

export function packDetailRowHtml(p, colSpan = 8) {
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
