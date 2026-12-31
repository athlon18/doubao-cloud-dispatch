// 备用模型列表（有状态功能组件）：管理隐藏字段、候选下拉、上移/下移/移除与变更通知。
// 页面只需传 schema 字段定义、模型目录与初始值；DOM 选择器全部限定在表单根节点内。
import { esc, icon } from '../../core/shared.js';

const byId = (root, id) => root.querySelector(`[id="${id}"]`);

export function fallbackModelsFieldHtml(field, initialIds) {
  return `<div class="field">
    <label>${esc(field.label)}</label>
    <input type="hidden" id="${esc(field.id)}" value="${esc((initialIds || []).join(','))}">
    <div class="row fallback-picker">
      <div class="fallback-picker-select">
        <select id="${esc(field.pickId)}" aria-label="选择备用模型"></select>
      </div>
      <button type="button" class="btn sm" id="${esc(field.addId)}">${icon('plus', 'sm')}添加备用</button>
    </div>
    <div id="${esc(field.listId)}" class="stack fallback-list"></div>
    <div class="help">${esc(field.help || '')}</div>
  </div>`;
}

export function mountFallbackModelsEditor({ root, field, models, initialIds, onChange }) {
  const ids = (initialIds || []).slice();
  const catalog = (models || []).concat(
    ids.filter((id) => !(models || []).some((m) => m.id === id)).map((id) => ({ id, name: id }))
  );
  const hidden = byId(root, field.id);
  const list = byId(root, field.listId);
  const pick = byId(root, field.pickId);
  const addBtn = byId(root, field.addId);
  const notify = () => { if (typeof onChange === 'function') onChange(); };

  function labelOf(id) {
    const m = catalog.find((x) => x.id === id);
    return m && m.name && m.name !== id ? `${m.name} (${id})` : id;
  }

  function paint() {
    hidden.value = ids.join(',');
    list.innerHTML = ids.length
      ? ids.map((id, i) => `<div class="fallback-item">
          <div class="fallback-meta"><b>${esc(labelOf(id))}</b><div class="mono small muted">${esc(id)}</div></div>
          <div class="fallback-actions">
            <button type="button" class="btn sm" data-fb-action="up" data-id="${esc(id)}" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
            <button type="button" class="btn sm" data-fb-action="down" data-id="${esc(id)}" ${i === ids.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
            <button type="button" class="btn sm danger" data-fb-action="remove" data-id="${esc(id)}">移除</button>
          </div>
        </div>`).join('')
      : '<div class="muted small">未配置备用模型（主模型排队时不会切换）</div>';
    const available = catalog.filter((m) => m && m.id && !ids.includes(m.id));
    pick.innerHTML = available.length
      ? available.map((m) => `<option value="${esc(m.id)}">${esc(m.name && m.name !== m.id ? `${m.name} — ${m.id}` : m.id)}</option>`).join('')
      : '<option value="">（没有可添加的模型）</option>';
    pick.disabled = !available.length;
    addBtn.disabled = !available.length;
  }

  addBtn.addEventListener('click', () => {
    const id = pick.value;
    if (!id || ids.includes(id)) return;
    ids.push(id);
    paint();
    notify();
  });
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fb-action]');
    if (!btn) return;
    const index = ids.indexOf(btn.dataset.id);
    if (index < 0) return;
    const action = btn.dataset.fbAction;
    if (action === 'remove') ids.splice(index, 1);
    else if (action === 'up' && index > 0) [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
    else if (action === 'down' && index < ids.length - 1) [ids[index + 1], ids[index]] = [ids[index + 1], ids[index]];
    paint();
    notify();
  });

  paint();
  return { getIds: () => ids.slice(), paint };
}
