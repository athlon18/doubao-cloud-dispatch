// 版本巡检面板组件：拉取 /api/admin/version-monitor、挂载视图并绑定「立即检查」。
import { esc } from '../../core/shared.js';
import { versionMonitorDetailHtml } from './version-monitor-view.js';

async function fetchStatus() {
  const r = await fetch('/api/admin/version-monitor', { credentials: 'same-origin' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function buildPanel() {
  const panel = document.createElement('div');
  panel.className = 'card version-monitor-panel';
  panel.dataset.versionMonitorPanel = '1';
  panel.style.marginTop = '16px';
  panel.innerHTML = `
    <div class="card-head">
      <div><h2>版本巡检</h2><div class="desc">网关进程内定时对比 Windows / Mac 清单、网关健康与账号池状态、客户端版本上报；相同告警按冷却时间去重。不依赖系统 cron。</div></div>
      <button class="btn sm" type="button" data-version-monitor-check="1">立即检查</button>
    </div>
    <div data-version-monitor-body="1"><div class="help">正在加载版本巡检状态…</div></div>`;
  return panel;
}

async function renderPanel(panel) {
  const body = panel.querySelector('[data-version-monitor-body]');
  try {
    const data = await fetchStatus();
    if (body) body.innerHTML = versionMonitorDetailHtml(data);
  } catch (err) {
    if (body) body.innerHTML = `<div class="alert danger">版本巡检查询失败：${esc(err?.message || err)}</div>`;
  }
}

async function runCheck(btn, panel) {
  btn.disabled = true;
  btn.textContent = '检查中…';
  try {
    const r = await fetch('/api/admin/version-monitor/check', { method: 'POST', credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    await renderPanel(panel);
  } catch (err) {
    const body = panel.querySelector('[data-version-monitor-body]');
    if (body) body.innerHTML = `<div class="alert danger">立即检查失败：${esc(err?.message || err)}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = '立即检查';
  }
}

// 由版本中心页显式挂载到宿主节点，不再使用 MutationObserver 轮询 #content。
export async function mountVersionMonitorPanel(host) {
  if (!host) return null;
  if (host.querySelector('[data-version-monitor-panel]')) return host.querySelector('[data-version-monitor-panel]');
  const panel = buildPanel();
  const btn = panel.querySelector('[data-version-monitor-check]');
  btn?.addEventListener('click', () => runCheck(btn, panel));
  host.appendChild(panel);
  await renderPanel(panel);
  return panel;
}

