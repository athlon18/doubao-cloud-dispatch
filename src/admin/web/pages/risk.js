// 风控中心页（编排层）：组合摘要告警、冷却/线路/事件表格与动态策略表单组件。
import { $, api, esc, icon, toast, showToastError, state, loadTab } from '../core/shared.js';
import { confirmAction } from '../core/dialog.js';
import { loadMeta } from '../core/meta.js';
import { Alert, Card } from '../components/ui/index.js';
import { mountRiskPolicyForm } from '../components/risk/risk-policy-form.js';
import { renderRiskBannerHtml, renderChannelRows, renderPoolRows, renderBlockRows, riskTableCard } from '../components/risk/risk-tables.js';
import { mountRiskEventsPanel } from '../components/risk/risk-events.js';

async function renderRisk(c) {
  const [data, meta] = await Promise.all([api('/risk?limit=100'), loadMeta()]);
  const riskSchema = meta?.riskPolicy;
  if (!riskSchema?.fields?.length) throw new Error('管理后台元数据不可用（缺少风控策略 schema）');
  let poolAccounts = [];
  try {
    const accData = await api('/accounts');
    poolAccounts = accData.accounts || [];
    state.routing = accData.routing || state.routing;
    state.routeSummary = accData.routeSummary || state.routeSummary;
  } catch { poolAccounts = []; }
  const pol = data.policy || {};
  const labels = data.accountLabels || {};
  const blocks = Object.values(data.blocks || {});
  const channels = data.channels || [];
  const events = data.events || [];
  const sum = data.summary || {};
  const activeBlocks = Number(sum.activeChannelBlocks || 0) + Number(sum.activeRouteBlocks || 0) + Number(sum.activeAccountBlocks || 0) > 0;

  c.innerHTML = `<div class="stack risk-page">
      ${Alert({ tone: activeBlocks ? 'danger' : 'ok', className: 'risk-banner', html: renderRiskBannerHtml({ policy: pol, summary: sum, channels }) })}
      ${Card({
        title: '通道状态与流量遥测（24h）',
        desc: '710022004 等按「账号+通道线路」隔离冷却：只停失败线路，同账号其它平台通道与其它账号继续可用，不整号/整池冷却；延迟极短且响应字节很小的失败会记入事件表，用来识别「秒拒不费流量」。',
        actions: `<button class="btn sm danger" id="riskClearChannels">清除全部通道冷却</button><button class="btn sm" id="riskRefresh">${icon('refresh', 'sm')}刷新</button>`,
        body: `<div class="table-wrap"><table><thead><tr>${['通道 / 接口', '状态', '成功', '失败', '限流', '验证', '平均耗时', '平均字节', '最近事件', '操作'].map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${renderChannelRows(channels)}</tbody></table></div>`,
      })}
      ${riskTableCard('账号线路池（实时分流与冷却状态）', '逐账号逐线路展示角色、通道与冷却 / 人工验证挂起状态；活跃线路冷却可直接清除，清除后下一次请求重新参与派发。', ['账号', '线路', '通道', '状态', '最近使用 / 请求', '操作'], renderPoolRows(poolAccounts, state.routing?.strategy), 'pool-route-table')}
      ${riskTableCard('冷却 / 挂起记录', '通道键 <span class="mono">channel:场景</span>；线路键 <span class="mono">账号ID:profile</span>；账号键 <span class="mono">账号ID:*</span>；数据持久化在 SQLite：' + esc('~/.config/doubao-cloud-dispatch/risk-ledger.sqlite3'), ['条目', '作用域', '状态', '通道', '账号', '错误码', '剩余', '标记时间', '操作'], renderBlockRows(blocks, labels))}
      ${Card({
        title: '动态风控策略',
        desc: '所有参数存在 SQLite 的 risk_policies 表，保存后下一次请求立即生效，无需改代码或重启',
        body: '<div id="riskPolicyFormHost"></div>',
      })}
      <div id="riskEventsHost"></div>
    </div>`;

  mountRiskPolicyForm({
    container: $('#riskPolicyFormHost', c),
    schema: riskSchema,
    policy: pol,
    onSubmit: async (policy) => {
      await api('/risk/policy', { method: 'PUT', body: { policy } });
      toast('风控策略已保存并立即生效');
      await loadTab('risk');
    },
  });
  mountRiskEventsPanel($('#riskEventsHost', c), { events, labels });

  $('#riskRefresh', c).addEventListener('click', () => loadTab('risk'));
  $('#riskClearChannels', c).addEventListener('click', async () => {
    const ok = await confirmAction({ title: '清除全部通道冷却', message: '确认清除全部通道冷却记录？仅清除本地记录。', confirmText: '清除', danger: true });
    if (!ok) return;
    try {
      const r = await api('/risk/clear', { method: 'POST', body: { scope: 'channel' } });
      toast('已清除 ' + (r.cleared || 0) + ' 条通道冷却');
      await loadTab('risk');
    } catch (err) { showToastError(err); }
  });
  c.onclick = async (e) => {
    const b = e.target.closest('[data-risk-clear]');
    if (!b) return;
    b.disabled = true;
    try {
      await api('/risk/clear', { method: 'POST', body: { key: b.dataset.riskClear } });
      toast('已清除该条记录');
      await loadTab('risk');
    } catch (err) { showToastError(err); b.disabled = false; }
  };
}

export { renderRisk };
