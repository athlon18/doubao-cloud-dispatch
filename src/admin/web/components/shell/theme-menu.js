// 顶栏主题菜单组件：三态切换、键盘方向键导航与焦点归还。
import { $ } from '../../core/shared.js';
import { setThemePreference } from '../../core/theme.js';

export function setupThemeMenu() {
  const btn = $('#themeBtn');
  const menu = $('#themeMenu');
  if (!btn || !menu) return;
  const options = () => [...menu.querySelectorAll('[data-theme-choice]')];
  const isOpen = () => !menu.classList.contains('hidden');

  const closeMenu = ({ restoreFocus = false } = {}) => {
    if (!isOpen()) return;
    menu.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
    if (restoreFocus) btn.focus();
  };
  const focusOption = (index) => {
    const opts = options();
    if (!opts.length) return;
    const next = ((index % opts.length) + opts.length) % opts.length;
    opts[next].focus();
  };
  const openMenu = ({ focus = 'selected' } = {}) => {
    menu.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    const opts = options();
    if (!opts.length) return;
    if (focus === 'last') { focusOption(opts.length - 1); return; }
    if (focus === 'first') { focusOption(0); return; }
    const selected = opts.findIndex((el) => el.getAttribute('aria-checked') === 'true');
    focusOption(selected >= 0 ? selected : 0);
  };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen()) closeMenu(); else openMenu();
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (isOpen()) focusOption(0); else openMenu({ focus: 'first' }); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); openMenu({ focus: 'last' }); }
  });
  menu.addEventListener('keydown', (e) => {
    const opts = options();
    const current = opts.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); focusOption(current + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusOption(current - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusOption(0); }
    else if (e.key === 'End') { e.preventDefault(); focusOption(opts.length - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeMenu({ restoreFocus: true }); }
    else if (e.key === 'Tab') { closeMenu(); }
  });
  menu.addEventListener('click', (e) => {
    const option = e.target.closest('[data-theme-choice]');
    if (!option) return;
    setThemePreference(option.dataset.themeChoice);
    closeMenu({ restoreFocus: true });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#themePicker')) closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) closeMenu({ restoreFocus: true });
  });
}
