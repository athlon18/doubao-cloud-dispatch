// 运行状态页：账号统计、通道冷却与清理操作。
import { $, api, esc, icon, fmtTime, fmtDuration, toast, showToastError, state, loadTab, isManualCooldown } from '../core/shared.js';
import { confirmAction } from '../core/dialog.js';

  async function renderStatus(c) {
    const data = await api('/status'); state.status = data;
    const stats = Object.entries(data.stats || {});
    const accounts = state.accounts.length ? state.accounts : (((await api('/accounts')).accounts) || []);
    state.accounts = accounts;
    const nameById = Object.fromEntries(accounts.map((a) => [a.id, a.label]));
    const sum = data.accountSummary || {};
    const rs = data.routeSummary || {};
    const usableRoutes = Number(rs.usableRoutes ?? 0);
    const totalRoutes = Number(rs.totalRoutes ?? 0);
    const blockedRoutes = Number(rs.blockedRoutes ?? 0);
    const trafficAccounts = Number(sum.enabled ?? 0);
    const parkedAccounts = Number(sum.parked ?? 0);
    const disabledAccounts = Number(sum.disabled ?? 0);
    const totalAccounts = Number(sum.total ?? 0);
    const noTraffic = trafficAccounts === 0 && totalAccounts > 0;
    const summaryTone = Number(sum.usable) > 0 ? 'ok' : (noTraffic ? '' : 'danger');
    const summaryNotice = Number(sum.allUnavailable)
      ? ' · 全部账号不可用，请先确认上游状态后再到后台手动恢复'
      : (noTraffic ? ' · 当前没有账号承担网关流量（已停用/挂起，签到与活动照常）' : '');
    const summaryBanner = `<div class="alert ${summaryTone}" style="margin-bottom:12px">当前可用账号 <b>${esc(String(sum.usable ?? 0))}</b> / 承担流量 <b>${esc(String(trafficAccounts))}</b> · 挂起 <b>${esc(String(parkedAccounts))}</b> · 停用 <b>${esc(String(disabledAccounts))}</b> · 待人工验证 <b>${esc(String(sum.manualVerification ?? 0))}</b> · 限流冷却 <b>${esc(String(sum.coolingDown ?? 0))}</b> · 可用线路 <b>${usableRoutes}/${totalRoutes}</b> · 线路冷却 <b>${blockedRoutes}</b>${summaryNotice}</div>`;
    const statRows = stats.length ? stats.map(([id, s]) => `<tr><td>${esc(nameById[id] || id)}<div class="muted small mono">${esc(id)}</div></td><td>${s.requests}</td><td style="color:var(--ok)">${s.successes}</td><td style="color:${s.failures ? 'var(--danger)' : 'inherit'}">${s.failures}</td><td>${esc(fmtDuration(s.lastDurationMs))}</td><td class="small">${esc(fmtTime(s.lastUsedAt))}</td><td class="small">${esc(s.lastError || '—')}</td></tr>`).join('') : '<tr><td colspan="7"><div class="empty">暂无账号调用统计</div></td></tr>';
    const cdRows = (data.cooldowns || []).length ? data.cooldowns.map((x) => {
      const manual = isManualCooldown(x);
      const st = manual ? '需人工验证' : (x.active ? '限流冷却' : '已过期');
      const extra = [x.subtype ? 'subtype=' + x.subtype : '', x.verifyScene ? 'scene=' + x.verifyScene : '', x.reason || ''].filter(Boolean).join(' · ') || '—';
      return `<tr><td class="mono small">${esc(x.key)}</td><td><span class="badge ${manual ? 'danger' : (x.active ? 'warn' : '')}">${st}</span></td><td class="small" title="${esc(x.markedAt || '')}">${esc(x.markedAt ? fmtTime(x.markedAt) : '—')}</td><td class="small" title="${esc(x.blockedUntil || '')}">${esc(manual ? '人工确认后恢复' : (x.blockedUntil ? fmtTime(x.blockedUntil) : '—'))}</td><td>${esc(manual ? '—' : fmtDuration(x.remainingMs))}</td><td class="small">${esc(x.code ?? '—')}</td><td class="small">${esc(extra)}</td><td><button class="btn sm" data-clear="${esc(x.key)}">${manual ? '恢复账号' : '清除'}</button></td></tr>`;
    }).join('') : '<tr><td colspan="8"><div class="empty">没有冷却记录</div></td></tr>';
    const nowText = fmtTime(new Date().toISOString());
    c.innerHTML = `
      <div class="stack">
        ${summaryBanner}
        <div class="card">
          <div class="card-head"><div><h2>账号调用统计</h2><div class="desc">按账号汇总请求、成功/失败次数与最近错误 · 页面读取时间 ${esc(nowText)}</div></div><button class="btn sm" id="statusRefresh">${icon('refresh', 'sm')}刷新</button></div>
          <div class="table-wrap"><table><thead><tr><th>账号</th><th>请求</th><th>成功</th><th>失败</th><th>上次耗时</th><th>上次使用</th><th>最近错误</th></tr></thead><tbody>${statRows}</tbody></table></div>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>通道冷却 / 验证记录</h2><div class="desc">通道条目按 <span class="mono">channel:场景</span> 记录共享风控，线路条目按 <span class="mono">账号ID:profile</span> 记录单号+通道线路冷却，账号条目按 <span class="mono">账号ID:*</span> 记录单号限流/验证；参数与事件在「风控中心」动态维护，清理不会影响正在进行的请求</div></div><button class="btn sm danger" id="clearAllCd">全部清除</button></div>
          <div class="table-wrap"><table><thead><tr><th>条目</th><th>状态</th><th>标记时间</th><th>冷却至</th><th>剩余</th><th>错误码</th><th>原因</th><th>操作</th></tr></thead><tbody>${cdRows}</tbody></table></div>
        </div>
      </div>`;
    $('#statusRefresh').addEventListener('click', () => loadTab('status'));
    $('#clearAllCd').addEventListener('click', async () => {
      const ok = await confirmAction({ title: '清除全部冷却/挂起记录', message: '确认清除全部冷却/挂起记录？仅清除本地记录。', confirmText: '清除', danger: true });
      if (!ok) return;
      try { const r = await api('/status/clear-cooldowns', { method: 'POST', body: { all: true } }); toast('已清除 ' + (r.cleared || []).length + ' 条冷却'); await loadTab('status'); } catch (err) { showToastError(err); }
    });
    c.onclick = async (e) => {
      const b = e.target.closest('[data-clear]'); if (!b) return; b.disabled = true;
      try { await api('/status/clear-cooldowns', { method: 'POST', body: { key: b.dataset.clear } }); toast('已清除该条记录'); await loadTab('status'); } catch (err) { showToastError(err); b.disabled = false; }
    };
  }

export { renderStatus };
