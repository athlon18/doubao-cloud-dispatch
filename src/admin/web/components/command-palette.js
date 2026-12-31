// 命令面板（⌘K / Ctrl+K）：快速搜索并跳转页面或执行常用操作。
import { $, $$, icon, esc, showToastError } from '../core/shared.js';

export function initCommandPalette({ getCommands }) {
  const dialog = $('#commandDialog');
  const input = $('#commandInput');
  const list = $('#commandList');
  const trigger = $('#commandBtn');
  if (!dialog || !input || !list || typeof getCommands !== 'function') {
    return { open() {}, close() {} };
  }

  let items = [];
  let activeIndex = 0;

  function normalizeCommands() {
    const raw = getCommands() || [];
    return raw.filter((item) => item && item.label && typeof item.action === 'function');
  }

  function filterItems() {
    const query = input.value.trim().toLowerCase();
    const all = normalizeCommands();
    if (!query) return all;
    const parts = query.split(/\s+/).filter(Boolean);
    return all.filter((cmd) => {
      const haystack = [cmd.label, cmd.hint || '', cmd.group || '', ...(cmd.keywords || [])].join(' ').toLowerCase();
      return parts.every((part) => haystack.includes(part));
    });
  }

  function updateActive() {
    $$('.command-item', list).forEach((el) => {
      const on = Number(el.dataset.commandIndex) === activeIndex;
      el.classList.toggle('active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    });
    syncActiveDescendant();
  }

  function syncActiveDescendant() {
    const active = items[activeIndex];
    input.setAttribute('aria-activedescendant', active ? 'commandItem' + activeIndex : '');
  }

  function render() {
    items = filterItems();
    if (activeIndex >= items.length) activeIndex = Math.max(0, items.length - 1);
    if (!items.length) {
      list.innerHTML = '<div class="command-empty">没有找到匹配的页面或操作</div>';
      syncActiveDescendant();
      return;
    }
    let html = '';
    let lastGroup = '';
    items.forEach((cmd, index) => {
      if (cmd.group && cmd.group !== lastGroup) {
        html += `<div class="command-group">${esc(cmd.group)}</div>`;
        lastGroup = cmd.group;
      }
      const active = index === activeIndex;
      html += `<button type="button" id="commandItem${index}" class="command-item${active ? ' active' : ''}" data-command-index="${index}" role="option" aria-selected="${active ? 'true' : 'false'}">
        <span class="command-item-icon">${icon(cmd.icon || 'chevron', 'sm')}</span>
        <span class="command-item-main"><span class="command-item-label">${esc(cmd.label)}</span>${cmd.hint ? `<span class="command-item-hint">${esc(cmd.hint)}</span>` : ''}</span>
        <span class="command-item-enter">↵</span>
      </button>`;
    });
    list.innerHTML = html;
    syncActiveDescendant();
  }

  function setOpenState(open) {
    trigger?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function open() {
    input.value = '';
    activeIndex = 0;
    render();
    if (!dialog.open) dialog.showModal();
    setOpenState(true);
    requestAnimationFrame(() => input.focus());
  }

  function close() {
    if (dialog.open) dialog.close();
    setOpenState(false);
    input.removeAttribute('aria-activedescendant');
  }

  function run(index) {
    const cmd = items[index];
    if (!cmd) return;
    close();
    Promise.resolve(cmd.action()).catch((err) => showToastError(err));
  }

  input.addEventListener('input', () => { activeIndex = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { activeIndex = (activeIndex + 1) % items.length; updateActive(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { activeIndex = (activeIndex - 1 + items.length) % items.length; updateActive(); } }
    else if (e.key === 'Home') { e.preventDefault(); if (items.length) { activeIndex = 0; updateActive(); } }
    else if (e.key === 'End') { e.preventDefault(); if (items.length) { activeIndex = items.length - 1; updateActive(); } }
    else if (e.key === 'Enter') { e.preventDefault(); run(activeIndex); }
  });
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-command-index]');
    if (btn) run(Number(btn.dataset.commandIndex));
  });
  list.addEventListener('mousemove', (e) => {
    const btn = e.target.closest('[data-command-index]');
    if (!btn) return;
    const index = Number(btn.dataset.commandIndex);
    if (index !== activeIndex) { activeIndex = index; updateActive(); }
  });
  dialog.addEventListener('close', () => setOpenState(false));
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && String(e.key || '').toLowerCase() === 'k') {
      e.preventDefault();
      if (dialog.open) close(); else open();
    }
  });
  trigger?.addEventListener('click', open);
  return { open, close };
}
