// 登录与会话面板组件：首次初始化提示、管理员令牌登录、退出登录与服务端会话探测。
import { $, api, copyText } from '../../core/shared.js';

export function createAuthPanel({ loadTab, resolveTab, onBeforeShowLogin }) {
  function showLogin() {
    onBeforeShowLogin?.();
    $('#appView').classList.add('hidden');
    $('#loginView').classList.remove('hidden');
  }

  function showApp() {
    $('#loginView').classList.add('hidden');
    $('#appView').classList.remove('hidden');
  }

  function showLoginError(err) {
    const el = $('#loginError');
    el.textContent = String(err?.message || err);
    el.classList.remove('hidden');
  }

  async function login(e) {
    e.preventDefault();
    const btn = $('#loginBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 登录中';
    try {
      await api('/login', { method: 'POST', body: { token: $('#adminToken').value.trim() } });
      $('#adminToken').value = '';
      $('#loginError').classList.add('hidden');
      showApp();
      await loadTab(resolveTab());
    } catch (err) {
      showLoginError(err);
    } finally {
      btn.disabled = false;
      btn.textContent = '登录';
    }
  }

  async function logout() {
    try { await api('/logout', { method: 'POST' }); } catch { /* 退出失败也回到登录页 */ }
    showLogin();
  }

  function bind() {
    $('#loginForm').addEventListener('submit', login);
    $('#copySetupBtn').addEventListener('click', () => copyText('dcd setup'));
    $('#setupRefreshBtn').addEventListener('click', init);
    $('#logoutBtn').addEventListener('click', logout);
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
      await loadTab(resolveTab());
    } catch (err) {
      showLogin();
      showLoginError(err);
    }
  }

  return { showLogin, showApp, bind, init };
}
