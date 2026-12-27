// 管理后台「版本巡检」卡片：挂载到概览页，读取 /api/admin/version-monitor，
// 支持「立即检查」按钮触发 POST /api/admin/version-monitor/check。仅展示公开版本元数据。
(function mountVersionMonitorPanel() {
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('zh-CN', { hour12: false });
  }

  function severityBadge(severity) {
    const cls = severity === 'danger' ? 'danger' : (severity === 'warn' ? 'warn' : 'ok');
    const label = severity === 'danger' ? '严重' : (severity === 'warn' ? '警告' : '提示');
    return `<span class="badge ${cls}">${label}</span>`;
  }

  function adaptersHtml(snapshot) {
    const adapters = Array.isArray(snapshot?.adapters) ? snapshot.adapters : [];
    if (!adapters.length) return '<div class="empty">暂无桌面适配器版本快照。</div>';
    return `<div class="table-wrap"><table>
      <thead><tr><th>平台</th><th>基线版本</th><th>当前清单</th><th>本机/客户端上报</th></tr></thead>
      <tbody>${adapters.map((a) => {
        const b = a.baseline || {};
        const e = a.effective || {};
        const lb = a.localBuild || null;
        const report = snapshot?.clientReports?.[a.surface] || null;
        const localLines = [];
        if (lb) localLines.push(`本机 pc ${esc(lb.pcVersion || '—')} · runtime ${esc(lb.hotUpdateRuntimeVersion || lb.bundledRuntimeVersion || '—')}`);
        if (report) localLines.push(`上报 pc ${esc(report.pcVersion || '—')} · runtime ${esc(report.runtimeVersion || '—')} · ${esc(fmtTime(report.reportedAt))}`);
        return `<tr>
          <td><b>${esc(a.label || a.surface)}</b><div class="help mono">${esc(a.surface)}</div></td>
          <td class="mono">pc ${esc(b.pcVersion || '—')}<div class="help mono">runtime ${esc(b.runtimeVersion || '—')} · chromium ${esc(b.chromiumVersion || '—')}</div></td>
          <td class="mono">pc ${esc(e.pcVersion || '—')}<div class="help mono">runtime ${esc(e.runtimeVersion || '—')} · chromium ${esc(e.chromiumVersion || '—')}</div></td>
          <td>${localLines.length ? localLines.map((l) => `<div class="help mono">${l}</div>`).join('') : '<span class="help">—</span>'}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;
  }

  function detailHtml(data) {
    const last = data?.lastCheck || {};
    const snap = data?.snapshot || null;
    const cfg = data?.config || {};
    const health = snap?.gateway || {};
    const accounts = snap?.accounts || {};
    const drifts = Array.isArray(data?.drifts) ? data.drifts : [];
    const changes = Array.isArray(data?.changes) ? data.changes : [];
    const activeAlerts = Array.isArray(data?.alerts?.active) ? data.alerts.active : [];
    const recentAlerts = Array.isArray(data?.alerts?.recent) ? data.alerts.recent : [];
    const alertList = activeAlerts.length ? activeAlerts : recentAlerts.slice(0, 5);
    const healthBadge = !snap ? '<span class="badge">未检查</span>'
      : (health.ok === true ? '<span class="badge ok">正常</span>' : `<span class="badge danger">${esc(health.status || '异常')}</span>`);
    return `
      <div class="kv" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr));display:grid;gap:10px;margin-bottom:12px">
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">上次检查</div>
          <div style="font-weight:600;margin-top:2px">${esc(fmtTime(last.at))}</div>
          <div class="help mono">${esc(last.reason || '—')} · 第 ${esc(last.checkCount || 0)} 次 · ${esc(last.durationMs || 0)}ms</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">巡检调度</div>
          <div style="font-weight:600;margin-top:2px">${data.running ? '运行中' : '未运行'} ${cfg.enabled === false ? '（已禁用）' : ''}</div>
          <div class="help mono">间隔 ${esc(cfg.intervalSec)}s · 抖动 ${esc(cfg.jitterSec)}s · 冷却 ${esc(cfg.cooldownSec)}s</div>
          <div class="help mono">下次 ${esc(fmtTime(data.nextCheckAt))}</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">网关健康 / 版本</div>
          <div style="font-weight:600;margin-top:2px">${healthBadge} <span class="mono">v${esc(snap?.gatewayVersion || '—')}</span></div>
          <div class="help mono">账号可用 ${esc(accounts.usable ?? '—')}/${esc(accounts.total ?? '—')} · 冷却 ${esc(accounts.coolingDown ?? '—')} · 验证 ${esc(accounts.manualVerification ?? '—')}</div>
        </div>
        <div style="border:1px solid var(--line);border-radius:12px;padding:10px 12px">
          <div class="help">漂移 / 告警</div>
          <div style="font-weight:600;margin-top:2px">漂移 ${esc(drifts.length)} · 活跃告警 ${esc(activeAlerts.length)}</div>
          <div class="help mono">最近告警 ${esc(fmtTime(data?.alerts?.lastAlertAt))}</div>
        </div>
      </div>
      ${adaptersHtml(snap)}
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">版本漂移</div>
        ${drifts.length
          ? `<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${drifts.map((d) => `<li>${severityBadge(d.severity)} <span class="mono">${esc(d.key)}</span> — ${esc(d.message)}</li>`).join('')}</ul>`
          : '<div class="help">未发现版本漂移。</div>'}
      </div>
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">版本变化</div>
        ${changes.length
          ? `<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${changes.map((c) => `<li><span class="mono">${esc(c.key)}</span>: ${esc(c.from ?? '—')} → ${esc(c.to ?? '—')}</li>`).join('')}</ul>`
          : '<div class="help">本次检查未发现版本变化。</div>'}
      </div>
      <div style="margin-top:12px">
        <div style="font-weight:650;font-size:12.5px;margin-bottom:6px">告警状态（相同告警冷却去重）</div>
        ${alertList.length
          ? `<ul style="margin:0;padding-left:18px;display:grid;gap:4px">${alertList.map((a) => `<li>${severityBadge(a.severity)} ${a.active ? '<span class="badge warn">活跃</span>' : '<span class="badge">已恢复</span>'} <span class="mono">${esc(a.key)}</span> — ${esc(a.message)} <span class="help">触发 ${esc(a.alertCount || 0)} 次 · 抑制 ${esc(a.suppressedCount || 0)} 次 · 上次 ${esc(fmtTime(a.lastAlertedAt))}</span></li>`).join('')}</ul>`
          : '<div class="help">暂无告警记录。</div>'}
      </div>`;
  }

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
      if (body) body.innerHTML = detailHtml(data);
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

  let anchor = null;
  let loading = false;
  async function ensurePanel() {
    const content = document.getElementById('content');
    if (!content || content.querySelector('[data-version-monitor-panel]')) return;
    if (!content.textContent.includes('连接信息') || !content.textContent.includes('命令行快速开始')) return;
    if (loading) return;
    if (!anchor || !anchor.isConnected) {
      anchor = document.createElement('div');
      anchor.dataset.versionMonitorAnchor = '1';
      content.appendChild(anchor);
    }
    loading = true;
    try {
      const panel = buildPanel();
      const btn = panel.querySelector('[data-version-monitor-check]');
      btn?.addEventListener('click', () => runCheck(btn, panel));
      if (anchor.isConnected && content.contains(anchor)) anchor.replaceWith(panel);
      else { loading = false; return; }
      renderPanel(panel);
    } finally {
      loading = false;
    }
  }

  const observer = new MutationObserver(() => { ensurePanel(); });
  function boot() {
    const content = document.getElementById('content');
    if (!content) return;
    observer.observe(content, { childList: true, subtree: false });
    ensurePanel();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();