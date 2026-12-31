// 顶栏主题菜单组件：展开/收起浅色、深色、跟随系统三态切换。
import { $ } from '../../core/shared.js';
import { setThemePreference } from '../../core/theme.js';

export function setupThemeMenu() {
  const btn = $('#themeBtn');
  const menu = $('#themeMenu');
  if (!btn || !menu) return;
  const closeMenu = () => {
    menu.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !opening);
    btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
  });
  menu.addEventListener('click', (e) => {
    const option = e.target.closest('[data-theme-choice]');
    if (!option) return;
    setThemePreference(option.dataset.themeChoice);
    closeMenu();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#themePicker')) closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
}
