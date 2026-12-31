// 客户端画像包面板组件：多版本明细、详情展开、新增/编辑/删除、设为当前、灰度与回滚。
import { esc } from '../../core/shared.js';
import { confirmAction, promptAction } from '../../core/dialog.js';
import { clientPacksRowsHtml } from './client-pack-view.js';
import { packFormHtml } from './client-pack-form-view.js';
import { fillPackForm, collectPackForm } from './client-pack-form.js';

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

function findPack(catalog, packId) {
  for (const surface of catalog?.surfaces || []) {
    const pack = (surface.packs || []).find((p) => p.id === packId);
    if (pack) return { surface, pack };
  }
  return null;
}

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
        const confirmed = await confirmAction({ title: '删除外部画像包', message: `确认删除外部画像包 ${packId}？删除后不可恢复，若它正被 active/灰度引用会自动回退。`, confirmText: '删除', danger: true });
        if (!confirmed) { actionBtn.disabled = false; return; }
        const data = await adminJson(`/api/admin/client-packs/${encodeURIComponent(packId)}${surface ? `?surface=${encodeURIComponent(surface)}` : ''}`, { method: 'DELETE' });
        replacePanel(data.catalog, `已删除 ${packId}`);
      } else if (action === 'activate') {
        const data = await adminJson('/api/admin/client-packs/activate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surface, packId }) });
        replacePanel(data.catalog, `已切换当前版本为 ${packId}`);
      } else if (action === 'canary') {
        const input = await promptAction({ title: '设置灰度比例', label: '灰度百分比（0-100，0 表示清除）', value: '20', placeholder: '0-100', confirmText: '应用', maxLength: 3 });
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
