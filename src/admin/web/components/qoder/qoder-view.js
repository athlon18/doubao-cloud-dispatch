// Qoder 签到页面视图（纯渲染）：输入接口数据，返回完整页面 HTML，不含事件绑定与请求逻辑。
import { esc, icon } from '../../core/shared.js';
import { Card, Alert, Table, EmptyState } from '../ui/index.js';
import { qoderStatusMeta, qoderSummary } from './qoder-model.js';

function statusBadge(status) {
  const meta = qoderStatusMeta(status);
  return `<span class="badge ${meta.tone}">${esc(meta.label)}</span>`;
}

export function renderQoderAccountRows(accounts = []) {
  return accounts.map((a) => {
    const st = a.state || {};
    const today = a.disabled
      ? '<span class="badge">已停用</span>'
      : (a.today_done ? '<span class="badge ok">已完成</span>' : '<span class="badge warn">待签到</span>');
    const detail = [
      a.nickname && a.nickname !== a.name ? esc(a.nickname) : '',
      a.uid ? `UID ${esc(a.uid)}` : '',
    ].filter(Boolean).join('<div class="qoder-detail">');
    const recent = st.last_status
      ? `${statusBadge(st.last_status)}<div class="qoder-detail">${esc(st.last_message || '-')}</div>${st.last_attempt ? `<div class="qoder-detail mono">${esc(st.last_attempt)}</div>` : ''}`
      : '<span class="muted">尚未执行</span>';
    const quota = st.last_quota
      ? `<div class="qoder-quota">${esc(st.last_quota)}</div>`
      : '<span class="muted">—</span>';
    const success = Number(st.total_success || 0);
    const failures = Number(st.consecutive_failures || 0);
    return `<tr class="${a.disabled ? 'qoder-row-off' : ''}" data-qoder-account="${esc(a.name)}">
      <td><div class="qoder-acc-name"><b>${esc(a.name)}</b>${a.disabled ? '<span class="badge">停用</span>' : ''}</div>${detail}</td>
      <td class="nowrap"><span class="qoder-realm">${esc(a.realm_name || a.realm || '-')}</span></td>
      <td><span class="badge">${esc(a.mode_name || a.mode || '-')}</span><div class="qoder-detail mono">${esc(a.credential || '-')}</div></td>
      <td class="nowrap">${today}</td>
      <td>${recent}</td>
      <td class="nowrap">${quota}<div class="qoder-detail muted">累计 ${success} 次${failures > 0 ? ` · 连败 ${failures}` : ''}</div></td>
      <td>
        <div class="qoder-actions">
          <button class="btn sm" type="button" data-qoder-action="run" data-name="${esc(a.name)}">签到</button>
          <button class="btn sm" type="button" data-qoder-action="toggle" data-name="${esc(a.name)}" data-disabled="${a.disabled ? '0' : '1'}">${a.disabled ? '启用' : '停用'}</button>
          <button class="btn sm" type="button" data-qoder-action="rename" data-name="${esc(a.name)}">改名</button>
          <button class="btn sm danger" type="button" data-qoder-action="delete" data-name="${esc(a.name)}">删除</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

export function renderQoderResultRows(results = []) {
  return results.map((r) => `<tr>
    <td><b>${esc(r.account || '-')}</b></td>
    <td>${statusBadge(r.status)}</td>
    <td>${esc(r.message || '-')}${Number(r.credits || 0) > 0 ? ` <strong class="qoder-credits">+${esc(r.credits)} Credits</strong>` : ''}${r.quota ? `<div class="qoder-detail">${esc(r.quota)}</div>` : ''}</td>
    <td class="mono muted nowrap">${esc(r.at || '-')}</td>
  </tr>`).join('');
}

export function renderQoderPage({ status = {}, logs = [] } = {}) {
  const summary = qoderSummary(status);
  const running = status.running === true;
  const s = summary;
  const allDone = s.total > 0 && s.enabled > 0 && s.done >= s.enabled;
  const accountsBody = s.accounts.length
    ? Table({
      columns: ['账号', '区域', '鉴权方式 / 凭证', '今日状态', '最近结果', '套餐剩余', '操作'],
      rows: renderQoderAccountRows(s.accounts),
      className: 'qoder-accounts-table',
    })
    : EmptyState({ text: '还没有 Qoder 账号。点击右上角「扫码添加账号」或「添加 PAT」开始。' });
  const resultsBody = status.results?.length
    ? Table({
      columns: ['账号', '状态', '详情', '时间'],
      rows: renderQoderResultRows(status.results),
      className: 'qoder-results-table',
    })
    : '<div class="empty">暂无执行记录</div>';
  const logText = Array.isArray(logs) ? logs.join('\n') : String(logs || '');
  const logBody = `<div class="qoder-log-box" data-qoder-logs>${logText
    ? `<pre class="qoder-log">${esc(logText)}</pre>`
    : '<div class="empty">暂无运行日志</div>'}</div>`;

  return `<div class="stack qoder-page" data-qoder-page>
    ${running ? Alert({ tone: 'info', html: '<span class="spinner"></span> 正在执行签到，页面会自动刷新结果…', className: 'qoder-running-alert' }) : ''}
    <div class="grid stats qoder-stats">
      <div class="card stat-card">
        <div class="stat-top"><span class="label">Qoder 账号</span><span class="stat-icon green">${icon('qoder')}</span></div>
        <div><div class="value ${s.enabled > 0 ? 'ok' : ''}">${s.enabled}<span class="muted" style="font-size:14px;font-weight:500"> / ${s.total}</span></div><div class="hint">启用 ${s.enabled} · 停用 ${s.disabled}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">今日已完成</span><span class="stat-icon ${allDone ? 'green' : 'amber'}">${icon('check')}</span></div>
        <div><div class="value ${allDone ? 'ok' : ''}">${s.done}<span class="muted" style="font-size:14px;font-weight:500"> / ${s.enabled}</span></div><div class="hint">${esc(status.today || '-')} · 待签到 ${s.pending}${s.failed ? ` · 失败 ${s.failed}` : ''}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">调度计划</span><span class="stat-icon slate">${icon('clock')}</span></div>
        <div><div class="value text mono">${esc(status.cron || '-')}</div><div class="hint">${esc(status.timezone || 'Asia/Shanghai')} · ${running ? '正在执行' : '空闲'} · 现在 ${esc(status.now || '-')}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">最近执行</span><span class="stat-icon slate">${icon('status')}</span></div>
        <div><div class="value text">${esc(s.lastAttempt || '尚未执行')}</div><div class="hint mono" title="${esc(status.api_base || '')}">${esc(status.api_base || '-')}</div></div>
      </div>
    </div>

    ${Card({
      title: 'Qoder 账号',
      desc: '每日自动领取 Qoder Credits / QBot 活动奖励；网页登录账号会自动轮换并回写令牌，停用后不参与定时与批量签到。凭证只保存在服务端，页面仅显示脱敏值。',
      badge: `<span class="badge">${s.enabled} 启用 / ${s.total}</span>`,
      actions: `<button class="btn sm primary" type="button" data-qoder-action="run-all"${running ? ' disabled' : ''}>${icon('check', 'sm')}立即签到</button>
        <button class="btn sm" type="button" data-qoder-action="login">${icon('qr', 'sm')}扫码添加账号</button>
        <button class="btn sm" type="button" data-qoder-action="add">${icon('plus', 'sm')}添加 PAT</button>`,
      body: accountsBody,
    })}

    <div class="grid two-col qoder-bottom">
      ${Card({
        title: '最近执行结果',
        desc: '当前进程最近一轮签到的逐账号结果；服务重启后以账号行内「最近结果」为准。',
        body: resultsBody,
      })}
      ${Card({
        title: '运行日志',
        desc: '最近 150 行，令牌与 Cookie 片段已自动脱敏。',
        actions: logText ? `<button class="btn sm" type="button" data-qoder-action="copy-logs">${icon('copy', 'sm')}复制日志</button>` : '',
        body: logBody,
      })}
    </div>
  </div>`
  ;
}
