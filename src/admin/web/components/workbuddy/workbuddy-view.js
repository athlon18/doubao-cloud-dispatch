// WorkBuddy 签到页面视图（纯渲染）：输入接口数据，返回完整页面 HTML，不含事件绑定与请求逻辑。
import { esc, icon } from '../../core/shared.js';
import { Card, Alert, Table, EmptyState } from '../ui/index.js';
import { workbuddyStatusMeta, workbuddySummary } from './workbuddy-model.js';

function statusBadge(status) {
  const meta = workbuddyStatusMeta(status);
  return `<span class="badge ${meta.tone}">${esc(meta.label)}</span>`;
}

export function renderWorkBuddyAccountRows(accounts = []) {
  return accounts.map((a) => {
    const st = a.state || {};
    const today = a.disabled
      ? '<span class="badge">已停用</span>'
      : (a.today_done
        ? '<span class="badge ok">今日已完成</span>'
        : (st.last_status === 'NEEDS_LOGIN'
          ? '<span class="badge danger">需重新登录</span>'
          : '<span class="badge warn">待签到</span>'));
    const detail = [
      a.nickname && a.nickname !== a.name ? esc(a.nickname) : '',
      a.user_id ? `UID ${esc(a.user_id)}` : '',
      a.source_name ? `来源 ${esc(a.source_name)}` : '',
    ].filter(Boolean).join('<div class="workbuddy-detail">');
    const recent = st.last_status
      ? `${statusBadge(st.last_status)}<div class="workbuddy-detail">${esc(st.last_message || '-')}</div>${st.last_attempt ? `<div class="workbuddy-detail mono">${esc(st.last_attempt)}</div>` : ''}`
      : '<span class="muted">尚未执行</span>';
    const rewardNum = Number(st.last_reward || 0);
    const reward = st.last_reward != null
      ? `<div class="workbuddy-reward">${rewardNum > 0 ? `+${esc(rewardNum)} 积分` : '0 积分'}</div>`
      : '<span class="muted">—</span>';
    const streak = st.streak_days != null ? `连续 ${esc(st.streak_days)} 天` : '';
    const balance = st.last_balance != null ? `余额 ${esc(st.last_balance)}` : '';
    const meta = [streak, balance].filter(Boolean).join(' · ');
    const success = Number(st.total_success || 0);
    const failures = Number(st.consecutive_failures || 0);
    const relogin = st.last_status === 'NEEDS_LOGIN'
      ? `<button class="btn sm" type="button" data-workbuddy-action="login" data-region="${esc(a.region)}" data-name="${esc(a.name)}">重新登录</button>`
      : '';
    return `<tr class="${a.disabled ? 'workbuddy-row-off' : ''}" data-workbuddy-account="${esc(a.name)}">
      <td><div class="workbuddy-acc-name"><b>${esc(a.name)}</b>${a.disabled ? '<span class="badge">停用</span>' : ''}</div>${detail}</td>
      <td class="nowrap"><span class="workbuddy-region">${esc(a.region_name || a.region || '-')}</span></td>
      <td><span class="badge">${esc(a.source_name || '手动令牌')}</span><div class="workbuddy-detail mono">${esc(a.credential || '-')}</div></td>
      <td class="nowrap">${today}</td>
      <td>${recent}</td>
      <td class="nowrap">${reward}<div class="workbuddy-detail muted">${esc(meta || '—')}</div><div class="workbuddy-detail muted">累计 ${success} 次${failures > 0 ? ` · 连败 ${failures}` : ''}</div></td>
      <td>
        <div class="workbuddy-actions">
          <button class="btn sm" type="button" data-workbuddy-action="run" data-name="${esc(a.name)}">签到</button>
          ${relogin}
          <button class="btn sm" type="button" data-workbuddy-action="toggle" data-name="${esc(a.name)}" data-disabled="${a.disabled ? '0' : '1'}">${a.disabled ? '启用' : '停用'}</button>
          <button class="btn sm" type="button" data-workbuddy-action="rename" data-name="${esc(a.name)}">改名</button>
          <button class="btn sm danger" type="button" data-workbuddy-action="delete" data-name="${esc(a.name)}">删除</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

export function renderWorkBuddyResultRows(results = []) {
  return results.map((r) => `<tr>
    <td><b>${esc(r.account || '-')}</b><div class="workbuddy-detail">${esc(r.region_name || r.region || '-')}</div></td>
    <td>${statusBadge(r.status)}</td>
    <td>${esc(r.message || '-')}${Number(r.credit || 0) > 0 ? ` <strong class="workbuddy-reward">+${esc(r.credit)} 积分</strong>` : ''}${r.balance != null ? `<div class="workbuddy-detail">余额 ${esc(r.balance)}</div>` : ''}</td>
    <td class="mono muted nowrap">${esc(r.at || '-')}</td>
  </tr>`).join('');
}

export function renderWorkBuddyPage({ status = {}, logs = [] } = {}) {
  const summary = workbuddySummary(status);
  const running = status.running === true;
  const s = summary;
  const schedule = status.schedule || {};
  const allDone = s.total > 0 && s.enabled > 0 && s.done >= s.enabled;
  const accountsBody = s.accounts.length
    ? Table({
      columns: ['账号', '区域', '凭证', '今日状态', '最近结果', '积分 / 余额', '操作'],
      rows: renderWorkBuddyAccountRows(s.accounts),
      className: 'workbuddy-accounts-table',
    })
    : EmptyState({ text: '还没有 WorkBuddy 账号。点击右上角「网页登录添加」授权，或「手动添加令牌」粘贴访问令牌开始。' });
  const resultsBody = status.results?.length
    ? Table({
      columns: ['账号', '状态', '详情', '时间'],
      rows: renderWorkBuddyResultRows(status.results),
      className: 'workbuddy-results-table',
    })
    : '<div class="empty">暂无执行记录</div>';
  const logText = Array.isArray(logs) ? logs.join('\n') : String(logs || '');
  const logBody = `<div class="workbuddy-log-box" data-workbuddy-logs>${logText
    ? `<pre class="workbuddy-log">${esc(logText)}</pre>`
    : '<div class="empty">暂无运行日志</div>'}</div>`;
  const lastAuto = status.last_scheduled?.at || '-';
  const lastManual = status.last_manual?.at || '-';
  const lastRun = status.last_manual?.at || status.last_scheduled?.at || s.lastAttempt || '尚未执行';
  const runAt = schedule.run_at || '00:05';
  const resetAt = schedule.reset_at || '00:00';
  const driverText = schedule.driver === 'hub' ? '通用调度器' : (schedule.driver || '自动');

  return `<div class="stack workbuddy-page" data-workbuddy-page>
    ${running ? Alert({ tone: 'info', html: '<span class="spinner"></span> 正在执行 WorkBuddy 签到，页面会自动刷新结果…', className: 'workbuddy-running-alert' }) : ''}
    <div class="grid stats workbuddy-stats">
      <div class="card stat-card">
        <div class="stat-top"><span class="label">WorkBuddy 账号</span><span class="stat-icon green">${icon('workbuddy')}</span></div>
        <div><div class="value ${s.enabled > 0 ? 'ok' : ''}">${s.enabled}<span class="muted" style="font-size:14px;font-weight:500"> / ${s.total}</span></div><div class="hint">启用 ${s.enabled} · 停用 ${s.disabled}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">今日已完成</span><span class="stat-icon ${allDone ? 'green' : 'amber'}">${icon('check')}</span></div>
        <div><div class="value ${allDone ? 'ok' : ''}">${s.done}<span class="muted" style="font-size:14px;font-weight:500"> / ${s.enabled}</span></div><div class="hint">${esc(status.today || '-')} · 待签到 ${s.pending}${s.needsLogin ? ` · 需登录 ${s.needsLogin}` : ''}${s.failed ? ` · 失败 ${s.failed}` : ''}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">调度计划</span><span class="stat-icon slate">${icon('clock')}</span></div>
        <div><div class="value text mono">${esc(runAt)}</div><div class="hint">每日 ${esc(runAt)} · ${esc(resetAt)} 换日 · ${esc(status.timezone || 'Asia/Shanghai')} · ${esc(driverText)} · ${running ? '正在执行' : '空闲'} · 现在 ${esc(status.now || '-')}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">最近执行</span><span class="stat-icon slate">${icon('status')}</span></div>
        <div><div class="value text">${esc(lastRun)}</div><div class="hint">手动 ${esc(lastManual)} · 自动 ${esc(lastAuto)}</div></div>
      </div>
    </div>

    ${Card({
      title: 'WorkBuddy 账号',
      desc: '腾讯 WorkBuddy 每日签到（国内版 copilot.tencent.com / 国际版 workbuddy.ai）：每日 00:05 自动领取，支持网页授权登录与手动令牌；凭证只保存在服务端 workbuddy/accounts.json（0600），页面仅显示脱敏值。',
      badge: `<span class="badge">${s.enabled} 启用 / ${s.total}</span>`,
      actions: `<button class="btn sm primary" type="button" data-workbuddy-action="run-all"${running ? ' disabled' : ''}>${icon('check', 'sm')}立即签到</button>
        <button class="btn sm" type="button" data-workbuddy-action="login">${icon('qr', 'sm')}网页登录添加</button>
        <button class="btn sm" type="button" data-workbuddy-action="add">${icon('plus', 'sm')}手动添加令牌</button>`,
      body: accountsBody,
    })}

    <div class="grid two-col workbuddy-bottom">
      ${Card({
        title: '最近执行结果',
        desc: '当前进程最近一轮签到的逐账号结果；服务重启后以账号行内「最近结果」为准。',
        body: resultsBody,
      })}
      ${Card({
        title: '运行日志',
        desc: '最近 150 行，访问令牌与刷新令牌已自动脱敏。',
        actions: logText ? `<button class="btn sm" type="button" data-workbuddy-action="copy-logs">${icon('copy', 'sm')}复制日志</button>` : '',
        body: logBody,
      })}
    </div>
  </div>`;
}
