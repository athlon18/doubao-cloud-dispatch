// 豆包签到页面视图（纯渲染）：输入 /api/admin/checkin/doubao/status 的响应，输出完整页面 HTML。
import { esc, icon } from '../../core/shared.js';
import { Card, Alert, Table, EmptyState } from '../ui/index.js';

const STATE_META = {
  signed: { label: '今日已签', tone: 'ok' },
  already: { label: '今日已签', tone: 'ok' },
  claim_capped: { label: '今日已签', tone: 'ok' },
  no_activity: { label: '无活动', tone: '' },
  unavailable: { label: '暂不可领', tone: '' },
  pending: { label: '待签到', tone: 'warn' },
  unknown: { label: '待确认', tone: 'warn' },
  failed: { label: '失败', tone: 'danger' },
  claim_rejected: { label: '领取被拒', tone: 'danger' },
  paused: { label: '已暂停', tone: 'warn' },
  auth_invalid: { label: '登录失效', tone: 'danger' },
};

function stateBadge(account) {
  const meta = STATE_META[account.state] || { label: account.state || '未知', tone: '' };
  if (account.today_done) return `<span class="badge ok">${esc(meta.label === '未知' ? '今日已签' : meta.label)}</span>`;
  return `<span class="badge ${meta.tone}">${esc(meta.label)}</span>`;
}

export function renderDoubaoAccountRows(accounts = []) {
  return accounts.map((a) => {
    const detail = [
      a.nickname && a.nickname !== a.label ? esc(a.nickname) : '',
      a.profile ? esc(a.profile) : '',
    ].filter(Boolean).join('<div class="doubao-detail">');
    const result = [
      a.state ? stateBadge(a) : '',
      a.reward_amount != null ? `<strong class="doubao-reward">+${esc(a.reward_amount)}</strong>` : '',
      a.continuous_days != null ? `<div class="doubao-detail">连续 ${esc(a.continuous_days)} 天</div>` : '',
      a.message ? `<div class="doubao-detail">${esc(a.message)}</div>` : '',
    ].join(' ');
    const next = a.next_attempt_at
      ? `<div class="mono doubao-detail">${esc(a.next_attempt_at)}</div>`
      : '<span class="muted">—</span>';
    const last = a.last_attempt ? `<div class="mono doubao-detail">${esc(a.last_attempt)}</div>` : '<span class="muted">尚未执行</span>';
    return `<tr class="${a.enabled ? '' : 'doubao-row-off'}" data-doubao-account="${esc(a.id)}">
      <td><div class="doubao-acc-name"><b>${esc(a.label || a.id)}</b>${a.enabled ? '' : '<span class="badge">停用</span>'}${a.primary ? '<span class="badge">主账号</span>' : ''}</div>${detail}</td>
      <td class="nowrap">${stateBadge(a)}</td>
      <td>${result}</td>
      <td>${last}</td>
      <td>${next}</td>
      <td><div class="doubao-actions"><button class="btn sm" type="button" data-doubao-action="run" data-account-id="${esc(a.id)}">立即检查</button></div></td>
    </tr>`;
  }).join('');
}

export function renderDoubaoManualResults(lastManual) {
  const results = Array.isArray(lastManual?.results) ? lastManual.results : [];
  if (!results.length) return '<div class="empty">暂无手动执行记录</div>';
  return Table({
    columns: ['账号', '结果', '详情', '下次检查'],
    rows: results.map((r) => `<tr>
      <td><b>${esc(r.label || r.account_id || '-')}</b></td>
      <td>${r.ok ? '<span class="badge ok">成功</span>' : `<span class="badge warn">${esc(r.state || '待重试')}</span>`}</td>
      <td>${esc(r.error || '—')}</td>
      <td class="mono muted nowrap">${esc(r.next_attempt_at || '—')}</td>
    </tr>`).join(''),
    className: 'doubao-results-table',
  });
}

export function renderDoubaoPage({ status = {} } = {}) {
  const s = status.stats || {};
  const schedule = status.schedule || {};
  const running = status.running === true;
  const enabled = Number(s.enabled || 0);
  const total = Number(s.total || 0);
  const signed = Number(s.signed || 0);
  const allDone = enabled > 0 && signed >= enabled;
  const accounts = Array.isArray(status.accounts) ? status.accounts : [];
  const emptyText = '还没有豆包账号。请先在「账号池」添加或扫码登录豆包账号，签到状态会自动汇总到这里。';
  const body = accounts.length
    ? Table({
      columns: ['账号', '今日状态', '最近结果', '最近执行', '下次检查', '操作'],
      rows: renderDoubaoAccountRows(accounts),
      className: 'doubao-accounts-table',
    })
    : EmptyState({ text: emptyText });
  return `<div class="stack doubao-page" data-doubao-page>
    ${running ? Alert({ tone: 'info', html: '<span class="spinner"></span> 豆包签到正在执行，页面会自动刷新结果…', className: 'doubao-running-alert' }) : ''}
    <div class="grid stats doubao-stats">
      <div class="card stat-card">
        <div class="stat-top"><span class="label">豆包账号</span><span class="stat-icon green">${icon('checkin')}</span></div>
        <div><div class="value ${total > 0 ? 'ok' : ''}">${total}<span class="muted" style="font-size:14px;font-weight:500"> · 启用 ${enabled}</span></div><div class="hint">${accounts.length ? `登录失效 ${Number(s.auth_invalid || 0)} · 无活动 ${Number(s.no_activity || 0)}` : '账号池暂无账号'}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">今日已完成</span><span class="stat-icon ${allDone ? 'green' : 'amber'}">${icon('check')}</span></div>
        <div><div class="value ${allDone ? 'ok' : ''}">${signed}<span class="muted" style="font-size:14px;font-weight:500"> / ${enabled}</span></div><div class="hint">${esc(status.today || '-')} · 待签 ${Number(s.pending || 0)} · 需关注 ${Number(s.failed || 0)}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">调度计划</span><span class="stat-icon slate">${icon('clock')}</span></div>
        <div><div class="value text mono">每日 ${esc(schedule.run_at || '00:05')}</div><div class="hint">${esc(schedule.timezone || 'Asia/Shanghai')} · ${esc(schedule.reset_at || '00:00')} 换日 · ${running ? '正在执行' : (status.scheduler?.started ? '网关调度运行中' : '调度未启动')}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">最近手动触发</span><span class="stat-icon slate">${icon('status')}</span></div>
        <div><div class="value text">${esc(status.last_manual?.at || '尚未触发')}</div><div class="hint">${esc(schedule.note || '复用账号池既有签到调度')}</div></div>
      </div>
    </div>

    ${Card({
      title: '豆包账号签到',
      desc: '复用豆包账号池既有签到调度与状态快照（北京时间 00:00 换日，00:05 后自动检查）；停用账号仍参与后台签到。此处只展示脱敏摘要，不包含 Cookie 或设备码。',
      badge: `<span class="badge">${signed} 已签 / ${enabled} 启用</span>`,
      actions: `<button class="btn sm primary" type="button" data-doubao-action="run"${running || accounts.length === 0 ? ' disabled' : ''}>${icon('check', 'sm')}立即检查全部</button>`,
      body,
    })}

    ${Card({
      title: '最近手动执行结果',
      desc: '当前进程最近一次通过签到中心手动触发的结果；自动调度结果以上方账号状态为准。',
      body: renderDoubaoManualResults(status.last_manual),
    })}
  </div>`;
}
