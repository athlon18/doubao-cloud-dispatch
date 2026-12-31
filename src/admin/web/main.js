// 管理后台入口：装配主题、导航、哈希路由、登录态与各页面/弹窗/面板模块。
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/accounts.css';
import './styles/tables.css';
import './styles/dialogs.css';
import './styles/packs.css';
import './styles/theme.css';
import './styles/palette.css';

import { $, $$, esc, icon, copyText, state, titles, NAV, setTabLoader, setUnauthorizedHandler } from './core/shared.js';
import { initTheme, setThemePreference } from './core/theme.js';
import { createAuthPanel } from './components/shell/auth-panel.js';
import { setupThemeMenu } from './components/shell/theme-menu.js';
import { renderSkeleton } from './core/skeleton.js';
import { initCommandPalette } from './components/command-palette.js';
import { stopQrPolling } from './dialogs/qr.js';
import './dialogs/account-edit.js';
import './dialogs/account-usage.js';
import { renderOverview } from './pages/overview.js';
import { renderVersions } from './pages/versions.js';
import { renderAccounts } from './pages/accounts.js';
import { renderKeys } from './pages/keys.js';
import { renderConfig } from './pages/config.js';
import { renderModels } from './pages/models.js';
import { renderTest } from './pages/test.js';
import { renderRisk } from './pages/risk.js';
import { renderStatus } from './pages/status.js';

function tabFromHash() {
  const raw = String(location.hash || '').replace(/^#\/?/, '').split(/[?&]/)[0].replace(/\/+$/, '');
  return Object.prototype.hasOwnProperty.call(titles, raw) ? raw : '';
}

function syncRoute(tab) {
  const nextHash = '#/' + tab;
  if (location.hash === nextHash) return;
  try {
    const url = location.pathname + location.search + nextHash;
    if (!location.hash || !tabFromHash()) window.history.replaceState({ tab }, '', url);
    else window.history.pushState({ tab }, '', url);
  } catch {
    location.hash = nextHash;
  }
}

function syncNavActive(tab) {
  $$('#nav [data-tab]').forEach((el) => {
    const active = el.dataset.tab === tab;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}

async function loadTab(tab, force = false) {
  const next = Object.prototype.hasOwnProperty.call(titles, tab) ? tab : 'overview';
  const switching = state.tab !== next;
  state.tab = next;
  syncRoute(next);
  syncNavActive(next);
  const [t, sub] = titles[next] || titles.overview;
  $('#pageTitle').textContent = t;
  $('#pageSub').textContent = sub;
  document.title = `${t} · Doubao Cloud Dispatch`;
  const c = $('#content');
  c.innerHTML = renderSkeleton(next);
  if (switching) {
    try { window.scrollTo({ top: 0 }); } catch { /* ignore */ }
  }
  try {
    if (next === 'overview') await renderOverview(c);
    else if (next === 'versions') await renderVersions(c);
    else if (next === 'accounts') await renderAccounts(c);
    else if (next === 'keys') await renderKeys(c);
    else if (next === 'config') await renderConfig(c);
    else if (next === 'models') await renderModels(c, force);
    else if (next === 'test') await renderTest(c);
    else if (next === 'risk') await renderRisk(c);
    else if (next === 'status') await renderStatus(c);
  } catch (err) {
    c.innerHTML = '<div class="alert danger">加载失败：' + esc(String(err?.message || err)) + ' <button class="btn sm" type="button" data-goto-tab="' + esc(next) + '">重试</button></div>';
  }
}

function beforeShowLogin() {
  stopQrPolling();
  $('#themeMenu')?.classList.add('hidden');
  $('#themeBtn')?.setAttribute('aria-expanded', 'false');
  const commandDialog = $('#commandDialog');
  if (commandDialog?.open) commandDialog.close();
}

const auth = createAuthPanel({
  loadTab,
  resolveTab: () => tabFromHash() || state.tab,
  onBeforeShowLogin: beforeShowLogin,
});

function buildCommands() {
  return [
    ...NAV.map(([id, label, ic]) => ({
      group: '页面', label, hint: titles[id]?.[1] || '', icon: ic, keywords: [id],
      action: () => loadTab(id),
    })),
    { group: '操作', label: '刷新当前页面', hint: '重新读取当前页数据', icon: 'refresh', keywords: ['refresh', 'reload', '刷新'], action: () => loadTab(state.tab, true) },
    { group: '操作', label: '复制网关 API 地址', hint: location.origin + '/v1', icon: 'copy', keywords: ['copy', 'api', 'url'], action: () => copyText(location.origin + '/v1') },
    { group: '操作', label: '复制管理后台地址', hint: location.origin + '/admin', icon: 'copy', keywords: ['copy', 'admin'], action: () => copyText(location.origin + '/admin') },
    { group: '操作', label: '复制当前页面链接', hint: '包含当前页签的直达地址', icon: 'copy', keywords: ['copy', 'link', 'url', '页面'], action: () => copyText(location.origin + '/admin' + location.hash) },
    { group: '外观', label: '主题：浅色', hint: '使用浅色外观', icon: 'sun', keywords: ['theme', 'light'], action: () => setThemePreference('light') },
    { group: '外观', label: '主题：深色', hint: '使用深色外观', icon: 'moon', keywords: ['theme', 'dark'], action: () => setThemePreference('dark') },
    { group: '外观', label: '主题：跟随系统', hint: '随系统浅色/深色自动切换', icon: 'monitor', keywords: ['theme', 'system', 'auto'], action: () => setThemePreference('system') },
    { group: '操作', label: '退出登录', hint: '结束当前管理会话', icon: 'logout', keywords: ['logout', 'sign out', '退出'], action: () => $('#logoutBtn')?.click() },
  ];
}

function initShell() {
  setTabLoader(loadTab);
  setUnauthorizedHandler(() => auth.showLogin());

  $('#nav').innerHTML = NAV.map(([id, label, ic]) => `<a href="#/${id}" data-tab="${id}" class="nav-item${id === state.tab ? ' active' : ''}">${icon(ic)}<span>${label}</span></a>`).join('');
  $('#loginLogo').innerHTML = icon('shield', 'lg');
  $('#appLogo').innerHTML = icon('layers', 'lg');
  $('#menuBtn').innerHTML = icon('menu');
  $('#qrCloseBtn').innerHTML = icon('close', 'sm');
  $('#cookieCloseBtn').innerHTML = icon('close', 'sm');
  $('#accountEditCloseBtn').innerHTML = icon('close', 'sm');
  $('#refreshBtn').innerHTML = icon('refresh', 'sm') + '刷新';
  $('#logoutBtn').innerHTML = icon('logout', 'sm') + '退出登录';
  $('#commandBtnIcon').innerHTML = icon('search', 'sm');
  $('#commandSearchIcon').innerHTML = icon('search', 'sm');
  $$('[data-theme-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.themeIcon, 'sm'); });
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K';
  $('#commandKbd').textContent = shortcutLabel;
  $('#commandFootKbd').textContent = shortcutLabel;

  initTheme();
  setupThemeMenu();
  initCommandPalette({ getCommands: buildCommands });
  auth.bind();
  $('#refreshBtn').addEventListener('click', () => loadTab(state.tab, true));
  $('#menuBtn').addEventListener('click', () => $('#side').classList.toggle('open'));
  $('#nav').addEventListener('click', (e) => {
    const link = e.target.closest('a[data-tab]');
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    $('#side').classList.remove('open');
    loadTab(link.dataset.tab);
  });
  document.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-goto-tab]');
    if (goto) { loadTab(goto.dataset.gotoTab); return; }
    const copy = e.target.closest('[data-copy]');
    if (copy) copyText(copy.dataset.copy);
    if (!e.target.closest('[data-combobox]')) {
      $$('.combobox.open').forEach((el) => {
        el.classList.remove('open');
        $('.combobox-menu', el)?.classList.add('hidden');
      });
    }
  });
  const onLocationChange = () => {
    const tab = tabFromHash() || 'overview';
    if (tab === state.tab) { syncNavActive(tab); return; }
    loadTab(tab);
  };
  window.addEventListener('popstate', onLocationChange);
  window.addEventListener('hashchange', onLocationChange);
}

state.tab = tabFromHash() || 'overview';
initShell();
auth.init();
