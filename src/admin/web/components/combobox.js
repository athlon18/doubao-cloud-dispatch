// 模型选择组合框组件：搜索、键盘选择与自定义模型 ID。
import { $, $$, esc, icon } from '../core/shared.js';

  function comboboxHtml(hiddenId, models, selected, placeholder) {
    return `<div class="combobox" data-combobox data-placeholder="${esc(placeholder)}">
      <input type="hidden" id="${hiddenId}" value="${esc(selected || '')}">
      <button type="button" class="combobox-trigger" aria-haspopup="listbox" aria-expanded="false">
        <span class="cb-selected placeholder"><span class="cb-name">${esc(placeholder)}</span></span>
        <span class="chev">${icon('chevron', 'sm')}</span>
      </button>
      <div class="combobox-menu hidden">
        <div class="cb-search-box">${icon('search', 'sm')}<input type="text" class="cb-search" placeholder="搜索模型名称或 ID…" autocomplete="off"></div>
        <div class="cb-options" role="listbox"></div>
      </div>
    </div>`;
  }
  function initCombobox(root, models, { allowCustom = true } = {}) {
    const box = $('[data-combobox]', root); if (!box) return;
    const hidden = $('input[type=hidden]', box), trigger = $('.combobox-trigger', box), menu = $('.combobox-menu', box);
    const selectedEl = $('.cb-selected', box), search = $('.cb-search', box), optionsEl = $('.cb-options', box);
    const run = { query: '' };
    function modelById(id) { return models.find((m) => m.id === id); }
    function renderSelected() {
      const id = hidden.value;
      const m = modelById(id);
      if (m) {
        selectedEl.classList.remove('placeholder');
        selectedEl.innerHTML = `<span class="cb-name">${esc(m.name)}</span><span class="cb-id">${esc(m.id)}</span>`;
      } else if (id) {
        selectedEl.classList.remove('placeholder');
        selectedEl.innerHTML = `<span class="cb-name">自定义模型</span><span class="cb-id">${esc(id)}</span>`;
      } else {
        selectedEl.classList.add('placeholder');
        selectedEl.innerHTML = `<span class="cb-name">${esc(box.dataset.placeholder || '选择模型…')}</span>`;
      }
    }
    function renderOptions() {
      const q = run.query.trim().toLowerCase();
      const list = models.filter((m) => !q || `${m.name || ''} ${m.id || ''} ${m.modeName || ''}`.toLowerCase().includes(q));
      let html = list.map((m) => {
        const selected = hidden.value === m.id;
        const contextOptions = Array.isArray(m.contextLength?.options) ? m.contextLength.options : [];
        const contextMeta = contextOptions.length
          ? '上下文 ' + contextOptions.map((o) => o.name || o.key).join('/')
          : (m.contextWindow ? Math.round(m.contextWindow / 1000) + 'K' : '');
        const meta = [m.modeName, contextMeta].filter(Boolean).join(' · ');
        return `<button type="button" class="cb-option ${selected ? 'selected' : ''}" data-value="${esc(m.id)}" role="option" aria-selected="${selected}">
          <span class="opt-main"><span class="opt-name">${esc(m.name)}</span><span class="opt-id">${esc(m.id)}${meta ? ' · ' + esc(meta) : ''}</span></span>
          <span class="opt-check">${icon('check', 'sm')}</span>
        </button>`;
      }).join('');
      if (allowCustom && q && !models.some((m) => m.id.toLowerCase() === q)) {
        html += `<button type="button" class="cb-option custom" data-custom="${esc(run.query.trim())}"><span class="opt-main"><span class="opt-name">使用自定义模型 ID</span><span class="opt-id">${esc(run.query.trim())}</span></span></button>`;
      }
      if (allowCustom && !q) {
        html += `<button type="button" class="cb-option" data-value=""><span class="opt-main"><span class="opt-name">留空</span><span class="opt-id">使用模型目录第一项</span></span><span class="opt-check">${icon('check', 'sm')}</span></button>`;
      }
      if (!html) html = '<div class="cb-empty">没有匹配的模型</div>';
      optionsEl.innerHTML = html;
      $$('.cb-option', optionsEl).forEach((btn) => btn.addEventListener('click', () => {
        hidden.value = btn.dataset.custom || btn.dataset.value || '';
        close(); renderSelected(); hidden.dispatchEvent(new Event('change', { bubbles: true }));
      }));
    }
    function open() {
      $$('.combobox.open').forEach((el) => { if (el !== box) { el.classList.remove('open'); $('.combobox-menu', el)?.classList.add('hidden'); } });
      box.classList.add('open'); menu.classList.remove('hidden'); trigger.setAttribute('aria-expanded', 'true');
      renderOptions(); search.value = run.query; setTimeout(() => search.focus(), 0);
    }
    function close() { box.classList.remove('open'); menu.classList.add('hidden'); trigger.setAttribute('aria-expanded', 'false'); }
    box.dataset.placeholder = box.dataset.placeholder || '选择模型…';
    trigger.addEventListener('click', () => box.classList.contains('open') ? close() : open());
    search.addEventListener('input', () => { run.query = search.value; renderOptions(); });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { close(); trigger.focus(); }
      if (e.key === 'Enter') { e.preventDefault(); const first = $('.cb-option', optionsEl); if (first) first.click(); }
    });
    renderSelected();
  }

export { comboboxHtml, initCombobox };
