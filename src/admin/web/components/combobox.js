// 模型选择组合框组件：搜索、键盘选择与自定义模型 ID。
import { $, $$, esc, icon } from '../core/shared.js';

let comboboxSeq = 0;

  function comboboxHtml(hiddenId, models, selected, placeholder) {
    const uid = ++comboboxSeq;
    const listId = `cbList${uid}`;
    return `<div class="combobox" data-combobox data-cb-uid="${uid}" data-placeholder="${esc(placeholder)}">
      <input type="hidden" id="${hiddenId}" value="${esc(selected || '')}">
      <button type="button" class="combobox-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="${listId}">
        <span class="cb-selected placeholder"><span class="cb-name">${esc(placeholder)}</span></span>
        <span class="chev">${icon('chevron', 'sm')}</span>
      </button>
      <div class="combobox-menu hidden">
        <div class="cb-search-box">${icon('search', 'sm')}<input type="text" class="cb-search" placeholder="搜索模型名称或 ID…" autocomplete="off" role="combobox" aria-label="搜索模型名称或 ID" aria-autocomplete="list" aria-expanded="false" aria-controls="${listId}" aria-activedescendant=""></div>
        <div class="cb-options" id="${listId}" role="listbox"></div>
      </div>
    </div>`;
  }
  function closeComboboxes(except = null) {
    $$('.combobox.open').forEach((el) => {
      if (el === except) return;
      el.classList.remove('open');
      $('.combobox-menu', el)?.classList.add('hidden');
      $('.combobox-trigger', el)?.setAttribute('aria-expanded', 'false');
      const s = $('.cb-search', el);
      if (s) { s.setAttribute('aria-expanded', 'false'); s.removeAttribute('aria-activedescendant'); }
    });
  }

  function initCombobox(root, models, { allowCustom = true } = {}) {
    const box = $('[data-combobox]', root); if (!box) return;
    const hidden = $('input[type=hidden]', box), trigger = $('.combobox-trigger', box), menu = $('.combobox-menu', box);
    const selectedEl = $('.cb-selected', box), search = $('.cb-search', box), optionsEl = $('.cb-options', box);
    const uid = box.dataset.cbUid || String(++comboboxSeq);
    const run = { query: '', active: -1 };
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
    function optionEls() { return $$('.cb-option', optionsEl); }
    function setActive(index, { scroll = true } = {}) {
      const opts = optionEls();
      if (!opts.length) { run.active = -1; search.setAttribute('aria-activedescendant', ''); return; }
      if (index < 0) index = opts.length - 1;
      if (index >= opts.length) index = 0;
      run.active = index;
      opts.forEach((el, i) => el.classList.toggle('highlight', i === index));
      const active = opts[index];
      const id = active.id || `cbOpt${uid}_${index}`;
      active.id = id;
      search.setAttribute('aria-activedescendant', id);
      if (scroll && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
    }
    function renderOptions() {
      const q = run.query.trim().toLowerCase();
      const list = models.filter((m) => !q || `${m.name || ''} ${m.id || ''} ${m.modeName || ''}`.toLowerCase().includes(q));
      const selectedIndex = list.findIndex((m) => m.id === hidden.value);
      let html = list.map((m, index) => {
        const selected = hidden.value === m.id;
        const contextOptions = Array.isArray(m.contextLength?.options) ? m.contextLength.options : [];
        const contextMeta = contextOptions.length
          ? '上下文 ' + contextOptions.map((o) => o.name || o.key).join('/')
          : (m.contextWindow ? Math.round(m.contextWindow / 1000) + 'K' : '');
        const meta = [m.modeName, contextMeta].filter(Boolean).join(' · ');
        return `<button type="button" id="cbOpt${uid}_${index}" class="cb-option ${selected ? 'selected' : ''}" data-value="${esc(m.id)}" role="option" aria-selected="${selected}">
          <span class="opt-main"><span class="opt-name">${esc(m.name)}</span><span class="opt-id">${esc(m.id)}${meta ? ' · ' + esc(meta) : ''}</span></span>
          <span class="opt-check">${icon('check', 'sm')}</span>
        </button>`;
      }).join('');
      let extraIndex = list.length;
      if (allowCustom && q && !models.some((m) => m.id.toLowerCase() === q)) {
        html += `<button type="button" id="cbOpt${uid}_${extraIndex++}" class="cb-option custom" data-custom="${esc(run.query.trim())}" role="option" aria-selected="false"><span class="opt-main"><span class="opt-name">使用自定义模型 ID</span><span class="opt-id">${esc(run.query.trim())}</span></span></button>`;
      }
      if (allowCustom && !q) {
        html += `<button type="button" id="cbOpt${uid}_${extraIndex++}" class="cb-option" data-value="" role="option" aria-selected="${hidden.value ? 'false' : 'true'}"><span class="opt-main"><span class="opt-name">留空</span><span class="opt-id">使用模型目录第一项</span></span><span class="opt-check">${icon('check', 'sm')}</span></button>`;
      }
      if (!html) html = '<div class="cb-empty">没有匹配的模型</div>';
      optionsEl.innerHTML = html;
      const opts = optionEls();
      opts.forEach((btn, index) => {
        btn.addEventListener('click', () => {
          hidden.value = btn.dataset.custom || btn.dataset.value || '';
          close(); renderSelected(); hidden.dispatchEvent(new Event('change', { bubbles: true }));
        });
        btn.addEventListener('mouseenter', () => setActive(index, { scroll: false }));
      });
      const initial = selectedIndex >= 0 ? selectedIndex : 0;
      setActive(initial, { scroll: false });
    }
    function open() {
      closeComboboxes(box);
      box.classList.add('open'); menu.classList.remove('hidden');
      trigger.setAttribute('aria-expanded', 'true');
      search.setAttribute('aria-expanded', 'true');
      renderOptions(); search.value = run.query; setTimeout(() => search.focus(), 0);
    }
    function close() {
      box.classList.remove('open'); menu.classList.add('hidden');
      trigger.setAttribute('aria-expanded', 'false');
      search.setAttribute('aria-expanded', 'false');
      search.removeAttribute('aria-activedescendant');
      run.active = -1;
    }
    box.dataset.placeholder = box.dataset.placeholder || '选择模型…';
    trigger.addEventListener('click', () => box.classList.contains('open') ? close() : open());
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!box.classList.contains('open')) open(); }
    });
    search.addEventListener('input', () => { run.query = search.value; renderOptions(); });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); trigger.focus(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(run.active + 1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive(run.active - 1); return; }
      if (e.key === 'Home') { e.preventDefault(); setActive(0); return; }
      if (e.key === 'End') { e.preventDefault(); setActive(optionEls().length - 1); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const opts = optionEls();
        const target = opts[run.active] || opts[0];
        if (target) target.click();
      }
    });
    renderSelected();
  }

export { comboboxHtml, initCombobox, closeComboboxes };
