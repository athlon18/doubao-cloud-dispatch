// 客户端画像包面板组件：多版本明细、详情展开、新增/编辑/删除、设为当前、灰度与回滚。
import { esc } from '../../core/shared.js';
import { clientPacksRowsHtml } from './client-pack-view.js';
import { packFormHtml } from './client-pack-form-view.js';
import { bindClientPackActions } from './client-pack-actions.js';

let packNotice = null;

export function buildClientPacksPanel(catalog) {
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

  bindClientPackActions({ wrap, catalog, showMessage, replacePanel });
  return wrap;
}
