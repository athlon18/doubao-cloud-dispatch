// 客户端画像包列表视图（纯渲染）：按登录端渲染版本明细表、当前/灰度/回退提示与历史回滚栈。
import { esc } from '../../core/shared.js';
import { packStateBadge, packSourceBadge, packDetailRowHtml, packRuntimeHtml, packProtocolHtml, packCapabilitiesHtml } from './client-pack-detail.js';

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
