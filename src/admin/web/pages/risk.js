// 风控中心页：动态策略表单与最近风控事件分页记录。
import { $, api, esc, icon, fmtTime, fmtDuration, toast, showToastError, state, loadTab } from '../core/shared.js';
import { confirmAction } from '../core/dialog.js';
import { loadMeta } from '../core/meta.js';
import { routingForAccount, routeStatusBadge } from '../components/account-card.js';

  async function renderRisk(c) {
    const [data, meta] = await Promise.all([api('/risk?limit=100'), loadMeta()]);
    const riskSchema = meta?.riskPolicy;
    if (!riskSchema?.fields?.length) throw new Error('管理后台元数据不可用（缺少风控策略 schema）');
    let poolAccounts = [];
    try { const accData = await api('/accounts'); poolAccounts = accData.accounts || []; state.routing = accData.routing || state.routing; state.routeSummary = accData.routeSummary || state.routeSummary; } catch { poolAccounts = []; }
    const pol = data.policy || {};
    const labels = data.accountLabels || {};
    const blocks = Object.values(data.blocks || {});
    const channels = data.channels || [];
    const events = data.events || [];
    const sum = data.summary || {};
    const fmtBytes = (n) => (n == null ? '—' : (Number(n) >= 1024 ? (Number(n)/1024).toFixed(1) + ' KB' : Number(n) + ' B'));
    const latestCh = channels[0] || null;
    const banner = `<div class="alert ${Number(sum.activeChannelBlocks || 0) + Number(sum.activeRouteBlocks || 0) + Number(sum.activeAccountBlocks || 0) > 0 ? 'danger' : 'ok'}" style="margin-bottom:12px">
      风控策略 <b>${pol.enabled !== false ? '已启用' : '已关闭'}</b> ·
      通道冷却 <b>${Number(sum.activeChannelBlocks || 0)}</b> · 线路冷却 <b>${Number(sum.activeRouteBlocks || 0)}</b> · 账号级冷却/挂起 <b>${Number(sum.activeAccountBlocks || 0)}</b> ·
      人工验证挂起 <b>${Number(sum.manualVerifications || 0)}</b>
      ${latestCh ? ` · 最近通道 <b>${esc(latestCh.channel)}</b>（${esc(latestCh.lastOutcome || '—')}${latestCh.lastCode != null ? ' / ' + esc(String(latestCh.lastCode)) : ''}）` : ''}
    </div>`;
    const chRows = channels.length ? channels.map((x) => {
      const b = x.block;
      const active = b?.active;
      const status = active ? `<span class="badge danger">冷却 ${esc(fmtDuration(b.remainingMs))}</span>` : '<span class="badge ok">正常</span>';
      return `<tr>
        <td><b>${esc(x.channel)}</b><div class="muted small mono">${esc(x.endpoint)} · ${esc(x.transport)}</div></td>
        <td>${status}</td>
        <td>${x.successes}</td>
        <td style="color:${x.failures ? 'var(--danger)' : 'inherit'}">${x.failures}</td>
        <td>${x.rateLimited}</td>
        <td>${x.verifications}</td>
        <td>${esc(fmtDuration(x.avgLatencyMs))}</td>
        <td>${esc(fmtBytes(x.avgResponseBytes))}</td>
        <td class="small">${esc(x.lastEventAt ? fmtTime(x.lastEventAt) : '—')}<div class="muted small">${esc(x.lastOutcome || '—')}${x.lastCode != null ? ' · ' + esc(String(x.lastCode)) : ''}${x.lastSubtype ? ' · ' + esc(x.lastSubtype) : ''}${x.lastVerifyScene ? ' · ' + esc(x.lastVerifyScene) : ''}</div></td>
        <td>${active ? `<button class="btn sm" data-risk-clear="${esc(b.key)}">清除冷却</button>` : '—'}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="10"><div class="empty">还没有风控事件记录。新请求会按通道写入延迟与响应字节遥测。</div></td></tr>';
    const scopeLabelMap = { profile: '线路（账号+通道）', account: '账号', channel: '通道' };
    const poolRows = poolAccounts.map((a) => {
      const rt = routingForAccount(a.id);
      const roleBadge = a.primary
        ? '<span class="badge brand">主账号 · 兜底</span>'
        : (state.routing?.strategy === 'balanced' && rt && rt.share != null ? `<span class="badge brand">备用 · 加权 ${rt.share}%</span>` : '<span class="badge brand">备用</span>');
      const accountBlockBadge = a.accountBlock ? ' <span class="badge danger">账号级冷却/挂起</span>' : '';
      const accountClear = a.accountBlock?.key ? `<button class="btn sm" data-risk-clear="${esc(a.accountBlock.key)}">清除冷却</button>` : '—';
      return (a.routes || []).map((r) => {
        const b = routeStatusBadge(r);
        const clearBtn = r.blocked && r.block?.key ? `<button class="btn sm" data-risk-clear="${esc(r.block.key)}">清除冷却</button>` : '—';
        return `<tr>
          <td>${esc(a.label)}<div class="muted small mono">${esc(a.id)}</div>${roleBadge}${accountBlockBadge}</td>
          <td>${esc(r.label || r.profile)}</td>
          <td class="mono small">${esc(r.channel || r.surface || '')}</td>
          <td><span class="badge ${b.cls}">${esc(b.text)}</span></td>
          <td class="small">${a.stats?.requests ? `请求 ${a.stats.requests}` : '暂无调用'}${a.stats?.lastUsedAt ? ' · ' + esc(fmtTime(a.stats.lastUsedAt)) : ''}</td>
          <td>${clearBtn}${r.blocked && a.accountBlock?.key ? `<div class="muted small">账号：${accountClear}</div>` : ''}</td>
        </tr>`;
      }).join('');
    }).join('');
    const blockRows = blocks.length ? blocks.map((b) => {
      const manual = b.requiresManualVerification === true;
      const until = Number(b.blockedUntil) || 0;
      const active = manual || until > Date.now();
      const remain = manual ? '人工确认后恢复' : (active ? fmtDuration(until - Date.now()) : '已过期');
      return `<tr>
        <td class="mono small">${esc(b.key)}</td>
        <td><span class="badge ${b.scope === 'channel' ? 'warn' : ''}">${esc(scopeLabelMap[b.scope] || b.scope || 'profile')}</span></td>
        <td><span class="badge ${manual ? 'danger' : (active ? 'warn' : '')}">${manual ? '需人工验证' : (active ? '冷却中' : '已过期')}</span></td>
        <td class="small">${esc(b.channel || '—')}</td>
        <td class="small">${esc(b.accountId ? (labels[b.accountId] || b.accountId) : '—')}</td>
        <td class="small">${esc(b.code ?? '—')}</td>
        <td>${esc(remain)}</td>
        <td class="small">${esc(b.markedAt ? fmtTime(new Date(b.markedAt).toISOString()) : '—')}</td>
        <td><button class="btn sm" data-risk-clear="${esc(b.key)}">${manual ? '确认恢复' : '清除'}</button></td>
      </tr>`;
    }).join('') : '<tr><td colspan="9"><div class="empty">没有账号/通道冷却记录</div></td></tr>';
    const RISK_EVENT_PAGE_SIZE = 20;
    let riskEventPage = 1;
    const eventRow = (e) => `<tr>
        <td class="small">${esc(fmtTime(e.at))}</td>
        <td class="small">${esc(e.accountId ? (labels[e.accountId] || e.accountId) : '—')}</td>
        <td class="small">${esc(e.channel || '—')}<div class="muted small mono">${esc(e.endpoint || '')}</div></td>
        <td><span class="badge ${e.outcome === 'success' ? 'ok' : (e.outcome === 'verification' ? 'danger' : 'warn')}">${esc(e.outcome || '—')}</span></td>
        <td class="small">${esc(e.code ?? '—')}${e.httpStatus ? ' / HTTP ' + esc(String(e.httpStatus)) : ''}</td>
        <td class="small">${esc(fmtDuration(e.latencyMs))}</td>
        <td class="small">${esc(fmtBytes(e.responseBytes))}</td>
        <td class="small">${esc([e.subtype, e.verifyScene, e.decisionFrom].filter(Boolean).join(' · ') || '—')}</td>
      </tr>`;
    function paintRiskEvents() {
      const pages = Math.max(1, Math.ceil(events.length / RISK_EVENT_PAGE_SIZE));
      riskEventPage = Math.min(Math.max(1, riskEventPage), pages);
      const start = (riskEventPage - 1) * RISK_EVENT_PAGE_SIZE;
      const pageEvents = events.slice(start, start + RISK_EVENT_PAGE_SIZE);
      const tbody = $('#riskEventRows', c); if (!tbody) return;
      tbody.innerHTML = pageEvents.length ? pageEvents.map(eventRow).join('') : '<tr><td colspan="8"><div class="empty">没有事件</div></td></tr>';
      const pager = $('#riskEventPager', c);
      if (pager) pager.style.display = events.length > RISK_EVENT_PAGE_SIZE ? '' : 'none';
      const range = $('#riskEventRange', c);
      if (range) range.textContent = events.length ? `第 ${start + 1}–${Math.min(start + RISK_EVENT_PAGE_SIZE, events.length)} 条 / 共 ${events.length} 条` : '共 0 条';
      const info = $('#riskEventPageInfo', c);
      if (info) info.textContent = `第 ${riskEventPage} / ${pages} 页`;
      const prev = $('#riskEventPrev', c), next = $('#riskEventNext', c);
      if (prev) prev.disabled = riskEventPage <= 1;
      if (next) next.disabled = riskEventPage >= pages;
    }
    const scopesObj = pol.codeScopes || riskSchema.defaults?.codeScopes || {};
    const scopes = Object.entries(scopesObj).map(([k, v]) => `"${k}": "${v}"`).join(',\n  ');
    const renderPolicyField = (f) => {
      const value = pol[f.key] !== undefined && pol[f.key] !== null ? pol[f.key] : f.default;
      if (f.type === 'checkbox') {
        return `<label class="chip-check"${f.help ? ` title="${esc(f.help)}"` : ''}><input id="${f.id}" type="checkbox" ${value !== false ? 'checked' : ''}> ${esc(f.label)}</label>`;
      }
      if (f.type === 'number') {
        return `<div class="field"><label for="${f.id}">${esc(f.label)}</label><input id="${f.id}" type="number" min="${esc(f.min)}" max="${esc(f.max)}" step="${esc(f.step ?? 1)}" value="${esc(value ?? '')}">${f.help ? `<div class="help">${esc(f.help)}</div>` : ''}</div>`;
      }
      if (f.type === 'json') {
        return `<div class="field"><label for="${f.id}">${esc(f.label)}</label><textarea id="${f.id}" spellcheck="false">{\n  ${esc(scopes)}\n}</textarea>${f.help ? `<div class="help">${esc(f.help)}</div>` : ''}</div>`;
      }
      return '';
    };
    const policyFields = riskSchema.fields;
    const topFieldsHtml = policyFields.filter((f) => f.layout === 'top').map(renderPolicyField).join('');
    const gridFieldsHtml = policyFields.filter((f) => f.layout === 'grid').map(renderPolicyField).join('');
    const bottomFieldsHtml = policyFields.filter((f) => f.layout !== 'top' && f.layout !== 'grid').map(renderPolicyField).join('');
    c.innerHTML = `<div class="stack">
      ${banner}
      <div class="card">
        <div class="card-head"><div><h2>通道状态与流量遥测（24h）</h2><div class="desc">710022004 等按「账号+通道线路」隔离冷却：只停失败线路，同账号其它平台通道与其它账号继续可用，不整号/整池冷却；延迟极短且响应字节很小的失败会记入事件表，用来识别「秒拒不费流量」。</div></div><div class="row"><button class="btn sm danger" id="riskClearChannels">清除全部通道冷却</button><button class="btn sm" id="riskRefresh">${icon('refresh', 'sm')}刷新</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>通道 / 接口</th><th>状态</th><th>成功</th><th>失败</th><th>限流</th><th>验证</th><th>平均耗时</th><th>平均字节</th><th>最近事件</th><th>操作</th></tr></thead><tbody>${chRows}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>账号线路池（实时分流与冷却状态）</h2><div class="desc">逐账号逐线路展示角色、通道与冷却 / 人工验证挂起状态；活跃线路冷却可直接清除，清除后下一次请求重新参与派发。</div></div></div>
        <div class="table-wrap"><table class="pool-route-table"><thead><tr><th>账号</th><th>线路</th><th>通道</th><th>状态</th><th>最近使用 / 请求</th><th>操作</th></tr></thead><tbody>${poolRows || '<tr><td colspan="6"><div class="empty">暂无账号线路</div></td></tr>'}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>冷却 / 挂起记录</h2><div class="desc">通道键 <span class="mono">channel:场景</span>；线路键 <span class="mono">账号ID:profile</span>；账号键 <span class="mono">账号ID:*</span>；数据持久化在 SQLite：${esc('~/.config/doubao-cloud-dispatch/risk-ledger.sqlite3')}</div></div></div>
        <div class="table-wrap"><table><thead><tr><th>条目</th><th>作用域</th><th>状态</th><th>通道</th><th>账号</th><th>错误码</th><th>剩余</th><th>标记时间</th><th>操作</th></tr></thead><tbody>${blockRows}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>动态风控策略</h2><div class="desc">所有参数存在 SQLite 的 risk_policies 表，保存后下一次请求立即生效，无需改代码或重启</div></div></div>
        <form id="riskPolicyForm" class="stack" novalidate>
          <div class="row" style="gap:14px;flex-wrap:wrap">${topFieldsHtml}</div>
          <div class="form-grid">${gridFieldsHtml}</div>
          ${bottomFieldsHtml}
          <div class="row"><button class="btn primary" type="submit">保存动态策略</button><span class="muted small">保存后立即生效</span></div>
        </form>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>最近事件（100 条）</h2><div class="desc">包含成功、限流、验证及延迟/响应字节；用来动态验证秒拒与共享风控时段</div></div><div class="row" id="riskEventPager" style="gap:6px"><span class="muted small" id="riskEventRange"></span><button class="btn sm" type="button" id="riskEventPrev">上一页</button><span class="muted small" id="riskEventPageInfo"></span><button class="btn sm" type="button" id="riskEventNext">下一页</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>时间</th><th>账号</th><th>通道</th><th>结果</th><th>错误码</th><th>延迟</th><th>响应字节</th><th>验证信息</th></tr></thead><tbody id="riskEventRows"></tbody></table></div>
      </div>
    </div>`;
    paintRiskEvents();
    $('#riskEventPrev').addEventListener('click', () => { riskEventPage -= 1; paintRiskEvents(); });
    $('#riskEventNext').addEventListener('click', () => { riskEventPage += 1; paintRiskEvents(); });
    $('#riskRefresh').addEventListener('click', () => loadTab('risk'));
    $('#riskClearChannels').addEventListener('click', async () => {
      const ok = await confirmAction({ title: '清除全部通道冷却', message: '确认清除全部通道冷却记录？仅清除本地记录。', confirmText: '清除', danger: true });
      if (!ok) return;
      try { const r = await api('/risk/clear', { method: 'POST', body: { scope: 'channel' } }); toast('已清除 ' + (r.cleared || 0) + ' 条通道冷却'); await loadTab('risk'); } catch (err) { showToastError(err); }
    });
    c.onclick = async (e) => {
      const b = e.target.closest('[data-risk-clear]'); if (!b) return; b.disabled = true;
      try { await api('/risk/clear', { method: 'POST', body: { key: b.dataset.riskClear } }); toast('已清除该条记录'); await loadTab('risk'); } catch (err) { showToastError(err); b.disabled = false; }
    };
    $('#riskPolicyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const policy = {};
      for (const f of policyFields) {
        const el = $('#' + f.id);
        if (!el) continue;
        if (f.type === 'checkbox') policy[f.key] = el.checked;
        else if (f.type === 'number') policy[f.key] = Number(el.value);
        else if (f.type === 'json') {
          try { policy[f.key] = JSON.parse(el.value || '{}'); } catch { toast('错误码作用域必须是合法 JSON', true); return; }
        }
      }
      try { await api('/risk/policy', { method: 'PUT', body: { policy } }); toast('风控策略已保存并立即生效'); await loadTab('risk'); } catch (err) { showToastError(err); }
    });
  }

export { renderRisk };
