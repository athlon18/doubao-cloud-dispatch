// 管理后台入口：装配主题、导航、路由、登录态与各页面/弹窗/面板模块。
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/accounts.css';
import './styles/tables.css';
import './styles/dialogs.css';
import './styles/packs.css';
import './styles/theme.css';

import { $, $$, api, icon, copyText, state, titles, NAV, loadTab as navigateTab, setTabLoader, setUnauthorizedHandler } from './core/shared.js';
import { initTheme, toggleTheme } from './core/theme.js';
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

function showLogin() {
  stopQrPolling();
  $('#appView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
}

function showApp() {
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
}

function syncNavActive(tab) {
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
}

async function loadTab(tab, force = false) {
  state.tab = tab;
  syncNavActive(tab);
  const [t, sub] = titles[tab] || titles.overview;
  $('#pageTitle').textContent = t;
  $('#pageSub').textContent = sub;
  const c = $('#content');
  c.innerHTML = '<div class="loading-block"><span class="spinner"></span> 加载中…</div>';
  try {
    if (tab === 'overview') await renderOverview(c);
    else if (tab === 'versions') renderVersions(c);
    else if (tab === 'accounts') await renderAccounts(c);
    else if (tab === 'keys') await renderKeys(c);
    else if (tab === 'config') await renderConfig(c);
    else if (tab === 'models') await renderModels(c, force);
    else if (tab === 'test') await renderTest(c);
    else if (tab === 'risk') await renderRisk(c);
    else if (tab === 'status') await renderStatus(c);
  } catch (err) {
    c.innerHTML = '<div class="alert danger">加载失败：' + String(err?.message || err) + '</div>';
  }
}

function paintThemeButton() {
  const btn = $('#themeBtn');
  if (btn) btn.innerHTML = icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 'sm');
}

function initShell() {
  setTabLoader(loadTab);
  setUnauthorizedHandler(showLogin);

  $('#nav').innerHTML = NAV.map(([id, label, ic]) => `<button data-tab="${id}" class="${id === state.tab ? 'active' : ''}">${icon(ic)}<span>${label}</span><span class="nav-dot"></span></button>`).join('');
  $('#loginLogo').innerHTML = icon('shield', 'lg');
  $('#appLogo').innerHTML = icon('layers', 'lg');
  $('#menuBtn').innerHTML = icon('menu');
  $('#qrCloseBtn').innerHTML = icon('close', 'sm');
  $('#cookieCloseBtn').innerHTML = icon('close', 'sm');
  $('#accountEditCloseBtn').innerHTML = icon('close', 'sm');
  $('#refreshBtn').innerHTML = icon('refresh', 'sm') + '刷新';
  $('#logoutBtn').innerHTML = icon('logout', 'sm') + '退出登录';
  initTheme();
  paintThemeButton();
  window.addEventListener('dcd:theme-change', paintThemeButton);

  $('#themeBtn').addEventListener('click', () => { toggleTheme(); paintThemeButton(); });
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
      await loadTab(state.tab);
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
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    $('#side').classList.remove('open');
    loadTab(btn.dataset.tab);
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
    await loadTab(state.tab);
  } catch (err) {
    showLogin();
    const e = $('#loginError');
    e.textContent = String(err?.message || err);
    e.classList.remove('hidden');
  }
}

initShell();
init();
