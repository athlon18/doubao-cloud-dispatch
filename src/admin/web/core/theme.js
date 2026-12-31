// 主题系统：浅色 / 深色 / 跟随系统三态，持久化到 localStorage；系统主题变化时自动同步。
import { icon } from './icons.js';

const STORAGE_KEY = 'dcd_admin_theme';
const PREFS = ['light', 'dark', 'system'];
const LABELS = { light: '浅色', dark: '深色', system: '跟随系统' };
let mediaBound = false;

function systemTheme() {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function themePreference() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (PREFS.includes(saved)) return saved;
  } catch { /* localStorage 不可用时退回系统偏好 */ }
  return 'system';
}

function resolvePreference(pref) {
  return pref === 'system' ? systemTheme() : pref;
}

function syncThemeUI(resolved, pref) {
  const btn = document.getElementById('themeBtn');
  if (btn) {
    btn.innerHTML = icon(pref === 'system' ? 'monitor' : resolved === 'dark' ? 'sun' : 'moon', 'sm');
    btn.dataset.theme = resolved;
    btn.title = `主题：${LABELS[pref]}`;
    btn.setAttribute('aria-label', `主题：${LABELS[pref]}，打开主题菜单`);
  }
  document.querySelectorAll('[data-theme-choice]').forEach((el) => {
    const active = el.dataset.themeChoice === pref;
    el.classList.toggle('active', active);
    el.setAttribute('aria-checked', active ? 'true' : 'false');
  });
}

function applyThemePreference(pref, { persist = true } = {}) {
  const nextPref = PREFS.includes(pref) ? pref : 'light';
  if (persist) {
    try { localStorage.setItem(STORAGE_KEY, nextPref); } catch { /* ignore */ }
  }
  const resolved = resolvePreference(nextPref);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePreference = nextPref;
  root.style.colorScheme = resolved;
  syncThemeUI(resolved, nextPref);
  window.dispatchEvent(new CustomEvent('dcd:theme-change', { detail: { theme: resolved, preference: nextPref } }));
  return resolved;
}

export function setThemePreference(pref) {
  return applyThemePreference(pref);
}

export function toggleTheme() {
  return applyThemePreference(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

export function initTheme() {
  const pref = themePreference();
  const resolved = applyThemePreference(pref, { persist: false });
  if (!mediaBound) {
    mediaBound = true;
    try {
      window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
        if (themePreference() === 'system') applyThemePreference('system', { persist: false });
      });
    } catch { /* 旧浏览器不支持 addEventListener 时忽略 */ }
  }
  return resolved;
}
