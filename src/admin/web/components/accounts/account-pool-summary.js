// 账号池摘要与路由概览组件（纯渲染）：汇总指标、路由策略、线路状态徽标、批量操作栏。
import { esc, fmtTime, fmtInt, fmtDuration, icon } from '../../core/shared.js';
import { state } from '../../core/state.js';

export function statLine(stats) {
  if (!stats) return '请求 0 · 成功 0 · 失败 0';
  return `请求 ${stats.requests} · 成功 ${stats.successes} · 失败 ${stats.failures}`
    + (stats.lastDurationMs != null ? ` · 上次 ${fmtDuration(stats.lastDurationMs)}` : '')
    + (stats.lastUsedAt ? ` · ${fmtTime(stats.lastUsedAt)}` : '');
}

export function routingForAccount(id) {
  return (state.routing?.accounts || []).find((x) => x.id === id) || null;
}

export function routingStrategyText() {
  const s = state.routing?.strategy || 'round_robin';
  if (s === 'balanced') return '备用按实时额度加权，主账号仅兜底';
  if (s === 'priority') return '按优先级顺位';
  return '轮询';
}

export function routeStatusBadge(route) {
  if (route && route.enabled === false) return { cls: '', text: '线路已停用' };
  if (route && route.blocked) {
    if (route.block?.requiresManualVerification === true) return { cls: 'danger', text: '人工验证挂起' };
    const code = route.block?.code ? ' · ' + route.block.code : '';
    return { cls: 'warn', text: '冷却中 · ' + fmtDuration(route.block?.remainingMs) + code };
  }
  return { cls: 'ok', text: '正常' };
}

export function renderRouteOverview({ usableRoutes = 0, totalRoutes = 0, shareHtml = '暂无请求' } = {}) {
  return `
    <div class="rov-item"><div class="k">路由策略</div><div class="v">${esc(routingStrategyText())}</div></div>
    <div class="rov-item"><div class="k">可用线路</div><div class="v">${usableRoutes} / ${totalRoutes}</div></div>
    <div class="rov-item"><div class="k">实际分流（本次进程）</div><div class="v">${shareHtml}</div></div>`;
}


export function renderRouteGuide(accounts = []) {
  const bound = accounts.filter((a) => a.identityBound || a.identity || (a.routes || []).some((r) => r.profile && r.identityBound)).length;
  const total = accounts.length;
  const explicit = accounts.reduce((sum, a) => sum + (a.routes || []).length, 0);
  return `<details class="route-guide" data-route-guide open>
    <summary><span>通道线路说明 · 与网关配置的关系</span><span class="route-guide-hint">${bound}/${total} 个账号已绑定身份/线路 · ${explicit} 条线路配置</span></summary>
    <div class="route-guide-grid">
      <div class="route-guide-col">
        <div class="route-guide-title">账号池里的线路（本页）</div>
        <p><b>iOS 移动端通道</b>：用账号当前登录态（扫码或手机验证码登录得到的 Cookie，<span class="mono">sessionid</span> 就是 <span class="mono">x-Tt-Token</span>）套共享 iPad 签名模板生成，不需要真机抓包或人工导包。<b>Android 移动端通道</b>：同样用账号登录态作为 <span class="mono">x-Tt-Token</span>，由网关向 keyhub 实时握手生成该账号 <span class="mono">ee.info</span>（短票 + 长票，临近过期自动刷新）并调用部署机原生动态签名侧车，不需要离线包或抓包。<b>Mac 官方通道</b>：用账号绑定的 Mac 官方客户端身份走桌面 Samantha 协议。</p>
        <p>线路来自账号自身的 <span class="mono">routes</span> 配置，不是全局开关生成的。卡片里从上到下就是尝试顺序：某条线路冷却/失败会自动尝试该账号下一条线路，再轮到下个账号；每条线路独立冷却，不整号熔断。可在每条线路上直接启用/停用，至少保留一条；也可点「+ 添加线路」用账号当前登录态一键生成 iOS / Android 移动端线路，或补加账号已绑定端的官方通道。</p>
        <p><b>停用线路或停用账号只停止网关转发</b>：后台自动签到走账号自身 Cookie/身份的纯 HTTP 脱机签名，照常执行，并继续在账号池卡片和「签到中心 → 豆包签到」共享同一份状态；不会因为不走通道就让账号变空或停止签到。</p>
      </div>
      <div class="route-guide-col">
        <div class="route-guide-title">网关配置「模型与路由」</div>
        <p><b>默认模型 / 备用模型</b>只决定“用哪个模型”，与账号通道无关。 <b>默认通道 profile / 故障切换通道</b>只对<b>未绑定身份、未配置账号线路</b>的旧账号生效。</p>
        <p>${bound > 0 ? `当前 <b>${bound}/${total}</b> 个账号已绑定登录端身份或线路，实际派发以本页账号线路为准（从上到下），全局“默认通道/故障切换通道”不会覆盖账号自己的线路，也不会跨端串用身份。` : '当前账号都还没有绑定身份/线路，实际派发才会回退到网关配置里的默认通道与故障切换通道。'}</p>
      </div>
    </div>
  </details>`;
}

export function renderAccountSummary({ list, quotaKnown, quotaTotal, checkedCount, claimableCount, pendingCount, noneCount, errorCount, enabled, sessionOk, cooling }) {
  return `
    <div class="acc-sum-item" title="所有账号最近一次持久化额度快照之和"><div><div class="k">可用额度合计</div><div class="v">${quotaKnown.length ? fmtInt(quotaTotal) : '—'}<small> 积分 · ${quotaKnown.length}/${list.length} 个账号</small></div></div><div class="stat-icon brand">${icon('chart', 'sm')}</div></div>
    <div class="acc-sum-item" title="按签到判断拆分：已签到 / 今日可签（待自动领取）/ 暂不可领 / 待检查 / 异常"><div><div class="k">签到状态</div><div class="v" style="font-size:13px">已签到 ${checkedCount} · 今日可签 ${claimableCount}（待自动领取） · 暂不可领 ${noneCount} · 待检查 ${pendingCount} · 异常 ${errorCount}</div></div><div class="stat-icon ok">${icon('check', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">全部账号</div><div class="v">${list.length}</div></div><div class="stat-icon brand">${icon('accounts', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">启用 / 停用</div><div class="v">${enabled}<small> / ${list.length - enabled}</small></div></div><div class="stat-icon ok">${icon('check', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">登录态正常</div><div class="v">${sessionOk}<small> / ${list.length}</small></div></div><div class="stat-icon warn">${icon('qr', 'sm')}</div></div>
    <div class="acc-sum-item"><div><div class="k">冷却 / 验证挂起</div><div class="v">${cooling}</div></div><div class="stat-icon danger">${icon('clock', 'sm')}</div></div>`;
}

export function renderBulkBar(count) {
  if (!count) return '';
  return `<div class="bulk-bar"><span>已选 <b>${count}</b> 个账号</span><div class="row">
    <button class="btn sm" type="button" data-bulk="enable">批量启用</button>
    <button class="btn sm" type="button" data-bulk="disable">批量停用</button>
    <button class="btn sm danger" type="button" data-bulk="delete">${icon('trash', 'sm')}批量删除</button>
    <button class="btn sm ghost" type="button" data-bulk="clear">取消选择</button>
  </div></div>`;
}
