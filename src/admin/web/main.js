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

import { $, $$, api, icon, copyText, state, titles, NAV, setTabLoader, setUnauthorizedHandler } from './core/shared.js';
import { initTheme, setThemePreference } from './core/theme.js';
import { confirmAction, promptAction } from './core/dialog.js';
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
// 版本类面板：保留独立 IIFE 文件，挂载到版本中心的 [data-version-center] 宿主内。
import './panels/desktop-adapters-ui.js';
import './panels/version-monitor-ui.js';

// 面板脚本在独立 IIFE 中运行，通过全局桥接复用后台统一的确认/输入弹窗。
window.__dcdConfirm = confirmAction;
window.__dcdPrompt = promptAction;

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

function showLogin() {
  stopQrPolling();
  $('#themeMenu')?.classList.add('hidden');
  $('#themeBtn')?.setAttribute('aria-expanded', 'false');
  const commandDialog = $('#commandDialog');
  if (commandDialog?.open) commandDialog.close();
  $('#appView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
}

function showApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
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
    else if (next === 'versions') renderVersions(c);
    else if (next === 'accounts') await renderAccounts(c);
    else if (next === 'keys') await renderKeys(c);
    else if (next === 'config') await renderConfig(c);
    else if (next === 'models') await renderModels(c, force);
    else if (next === 'test') await renderTest(c);
    else if (next === 'risk') await renderRisk(c);
    else if (next === 'status') await renderStatus(c);
  } catch (err) {
    c.innerHTML = '<div class="alert danger">加载失败：' + String(err?.message || err) + '</div>';
  }
}

function buildCommands() {
  return [
    ...NAV.map(([id, label, ic]) => ({
      group: '页面', label, hint: titles[id]?.[1] || '', icon: ic, keywords: [id],
      action: () => loadTab(id),
    })),
    { group: '操作', label: '刷新当前页面', hint: '重新读取当前页数据', icon: 'refresh', keywords: ['refresh', 'reload', '刷新'], action: () => loadTab(state.tab, true) },
    { group: '操作', label: '复制网关 API 地址', hint: location.origin + '/v1', icon: 'copy', keywords: ['copy', 'api', 'url'], action: () => copyText(location.origin + '/v1') },
    { group: '操作', label: '复制管理后台地址', hint: location.origin + '/admin', icon: 'copy', keywords: ['copy', 'admin'], action: () => copyText(location.origin + '/admin') },
    { group: '外观', label: '主题：浅色', hint: '使用浅色外观', icon: 'sun', keywords: ['theme', 'light'], action: () => setThemePreference('light') },
    { group: '外观', label: '主题：深色', hint: '使用深色外观', icon: 'moon', keywords: ['theme', 'dark'], action: () => setThemePreference('dark') },
    { group: '外观', label: '主题：跟随系统', hint: '随系统浅色/深色自动切换', icon: 'monitor', keywords: ['theme', 'system', 'auto'], action: () => setThemePreference('system') },
    { group: '操作', label: '退出登录', hint: '结束当前管理会话', icon: 'logout', keywords: ['logout', 'sign out', '退出'], action: () => $('#logoutBtn')?.click() },
  ];
}

function setupThemeMenu() {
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

function initShell() {
  setTabLoader(loadTab);
  setUnauthorizedHandler(showLogin);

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

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#loginBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 登录中';
    try {
      await api('/login', { method: 'POST', body: { token: $('#adminToken').value.trim() } });
      $('#adminToken').value = '';
      $('#loginError').classList.add('hidden');
      showApp();
      await loadTab(tabFromHash() || state.tab);
    } catch (err) {
      const el = $('#loginError');
      el.textContent = String(err?.message || err);
      el.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = '登录';
    }
  });
  $('#copySetupBtn').addEventListener('click', () => copyText('dcd setup'));
  $('#setupRefreshBtn').addEventListener('click', () => init());
  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/logout', { method: 'POST' }); } catch { /* 退出失败也回到登录页 */ }
    showLogin();
  });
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

async function init() {
  try {
    const s = await api('/session');
    if (s.setupRequired) {
      $('#loginSetup').classList.remove('hidden');
      $('#loginForm').classList.add('hidden');
    } else {
      $('#loginSetup').classList.add('hidden');
      $('#loginForm').classList.remove('hidden');
    }
    if (!s.authenticated) return showLogin();
    showApp();
    await loadTab(tabFromHash() || state.tab);
  } catch (err) {
    showLogin();
    const e = $('#loginError');
    e.textContent = String(err?.message || err);
    e.classList.remove('hidden');
  }
}

state.tab = tabFromHash() || 'overview';
initShell();
init();
