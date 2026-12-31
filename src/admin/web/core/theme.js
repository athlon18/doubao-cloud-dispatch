// 主题切换：浅色（默认中性白）/ 深色两套主题，持久化到 localStorage 并跟随系统初始值。
const STORAGE_KEY = 'dcd_admin_theme';
const VALID = new Set(['light', 'dark']);

export function getInitialTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (VALID.has(saved)) return saved;
  } catch { /* localStorage 不可用时退回系统偏好 */ }
  try {
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch { /* ignore */ }
  return 'light';
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  const btn = document.getElementById('themeBtn');
  if (btn) {
    const dark = next === 'dark';
    btn.dataset.theme = next;
    btn.title = dark ? '切换到浅色主题' : '切换到深色主题';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }
  window.dispatchEvent(new CustomEvent('dcd:theme-change', { detail: { theme: next } }));
  return next;
}

export function toggleTheme() {
  return applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

export function initTheme() {
  return applyTheme(getInitialTheme());
}
