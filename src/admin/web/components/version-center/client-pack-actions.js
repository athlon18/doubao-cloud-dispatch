// 客户端画像包动作组件：处理详情展开、设为当前、灰度、回滚、编辑/删除与新增/编辑表单提交。
import { confirmAction, promptAction } from '../../core/dialog.js';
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

export function bindClientPackActions({ wrap, catalog, showMessage, replacePanel }) {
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
}
