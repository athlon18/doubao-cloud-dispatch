// 通用签到页视图（纯渲染）：只依赖标准 status 视图、ui 描述与能力声明，不接触 DOM/网络。
// Qoder / 豆包 / WorkBuddy 共用同一套统计卡、账号表、执行结果、详情抽屉与日志布局；平台差异只由数据驱动。
import { esc, icon } from '../../core/shared.js';
import { Card, Alert, Table, EmptyState } from '../ui/index.js';
import { normalizeCheckinStatus, checkinStatusMeta } from './provider-contract.js';

export function formatCheckinTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function badgeFor(row) {
  const meta = checkinStatusMeta(row);
  return `<span class="badge ${meta.tone}">${esc(meta.label)}</span>`;
}

function renderFactChips(facts = []) {
  if (!facts.length) return '';
  return `<div class="checkin-fact-grid">${facts.map((f) => `<div class="checkin-fact"><span>${esc(f.label)}</span><b>${esc(f.value)}</b></div>`).join('')}</div>`;
}

function renderActivityDetails(activity) {
  if (!activity || typeof activity !== 'object') return '';
  const name = activity.activity_name || activity.theme_name || '';
  if (!name && !activity.active && !activity.today_checked_in) return '';
  const items = [
    activity.activity_name ? ['活动', activity.activity_name] : null,
    activity.theme_name ? ['主题', activity.theme_name] : null,
    activity.season ? ['赛季', `第 ${activity.season} 季`] : null,
    activity.start_time || activity.end_time ? ['周期', `${activity.start_time || '?'} ~ ${activity.end_time || '?'}`] : null,
    activity.today_credit != null ? ['今日已领', `${activity.today_credit} 积分`] : null,
    activity.daily_credit != null ? ['每日奖励', `${activity.daily_credit} 积分`] : null,
    activity.tomorrow_credit != null ? ['明日奖励', `${activity.tomorrow_credit} 积分`] : null,
    activity.cumulative_days != null ? ['累计签到', `${activity.cumulative_days} 天`] : null,
    activity.streak_days != null ? ['连续签到', `${activity.streak_days} 天`] : null,
    activity.total_credits != null ? ['活动累计', `${activity.total_credits} 积分`] : null,
    activity.bonus_credit ? ['额外奖励', `${activity.bonus_credit} 积分`] : null,
    activity.next_streak_day ? ['下一连续节点', `第 ${activity.next_streak_day} 天`] : null,
    activity.streak_bonus_days ? ['连续奖励', `${activity.streak_bonus_days} 天 / ${activity.streak_bonus_credit} 积分`] : null,
    activity.week_checkin_days != null ? ['本周已签', `${activity.week_checkin_days} 天`] : null,
    activity.claim_button_text ? ['领取按钮', activity.claim_button_text] : null,
  ].filter(Boolean);
  const week = Array.isArray(activity.week_progress) && activity.week_progress.length
    ? `<div class="checkin-week-row"><span>本周进度</span><div class="checkin-week-dots">${activity.week_progress.map((ok, i) => `<i class="${ok ? 'on' : ''}" title="第 ${i + 1} 天${ok ? ' 已签' : ' 未签'}"></i>`).join('')}</div></div>`
    : '';
  const dates = Array.isArray(activity.checkin_dates) && activity.checkin_dates.length
    ? `<div class="checkin-dates"><span>近期签到</span><code>${esc(activity.checkin_dates.slice(-14).join(' · '))}</code></div>`
    : '';
  return `<div class="checkin-detail-block"><h4>签到活动</h4><div class="checkin-fact-grid">${items.map(([k, v]) => `<div class="checkin-fact"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>${week}${dates}</div>`;
}

function renderBalanceDetails(balance) {
  if (!balance || typeof balance !== 'object') return '';
  const packages = Array.isArray(balance.packages) ? balance.packages : [];
  const head = `<div class="checkin-balance-head"><b>${esc(balance.remaining ?? 0)}</b>${balance.total ? `<span> / ${esc(balance.total)} 可用额度</span>` : '<span> 可用额度</span>'}${balance.totalDosage ? `<span class="muted"> · 累计消耗 ${esc(balance.totalDosage)}</span>` : ''}</div>`;
  const list = packages.length ? `<div class="checkin-package-list">${packages.map((p) => `<div class="checkin-package"><span>${esc(p.name || '资源包')}</span><b>${esc(p.remaining ?? 0)}${p.total ? ` / ${esc(p.total)}` : ''}</b>${p.cycle_end ? `<em>至 ${esc(String(p.cycle_end).slice(0, 10))}</em>` : ''}${p.status ? `<small>${esc(p.status)}</small>` : ''}</div>`).join('')}</div>` : '';
  return `<div class="checkin-detail-block"><h4>余额与资源包${balance.count != null ? `（${esc(balance.count)}）` : ''}</h4>${head}${list}</div>`;
}

function renderTokenDetails(token) {
  if (!token || typeof token !== 'object') return '';
  const rows = [
    token.domain ? ['域名', token.domain] : null,
    token.token_type ? ['令牌类型', token.token_type] : null,
    token.access_expires_at ? ['访问令牌到期', token.access_expires_at] : null,
    token.refresh_expires_at ? ['刷新令牌到期', token.refresh_expires_at] : null,
    token.last_refresh_at ? ['最近刷新', token.last_refresh_at] : null,
    token.expires_at ? ['有效期至', token.expires_at] : null,
    token.token_expired === true ? ['访问令牌', '已过期'] : (token.token_expired === false ? ['访问令牌', '有效'] : null),
    token.refreshable === true ? ['令牌续期', '支持刷新'] : (token.refreshable === false ? ['令牌续期', '不可刷新'] : null),
  ].filter(Boolean);
  if (!rows.length) return '';
  return `<div class="checkin-detail-block"><h4>令牌信息</h4><div class="checkin-fact-grid">${rows.map(([k, v]) => `<div class="checkin-fact"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div></div>`;
}

function accountDetails(a, ui = {}) {
  const sections = Array.isArray(ui.detail_sections) && ui.detail_sections.length
    ? ui.detail_sections
    : ['facts', 'activity', 'balance', 'token'];
  const facts = sections.includes('facts') ? renderFactChips(a.facts || []) : '';
  const activity = sections.includes('activity') ? renderActivityDetails(a.activity) : '';
  const balance = sections.includes('balance') ? renderBalanceDetails(a.balance_detail) : '';
  const token = sections.includes('token') ? renderTokenDetails(a.token) : '';
  if (!activity && !balance && !facts && !token) return '';
  const summaryBits = [
    a.activity?.activity_name ? `活动：${a.activity.activity_name}` : '',
    a.balance_detail ? `余额 ${a.balance_detail.remaining ?? 0}${a.balance_detail.total ? `/${a.balance_detail.total}` : ''}` : '',
    token ? '令牌信息' : '',
    (a.facts?.length && sections.includes('facts')) ? `${a.facts.length} 项账号信息` : '',
  ].filter(Boolean).join(' · ');
  return `<details class="checkin-account-details" data-checkin-details="${esc(a.id)}">
    <summary>展开详情：${esc(summaryBits || '账号信息')}</summary>
    <div class="checkin-detail-body">${facts}${activity}${balance}${token}</div>
  </details>`;
}

export function renderProviderAccountRows(accounts = [], prefix = 'checkin', capabilities = {}, ui = {}) {
  return accounts.map((a) => {
    const st = a.state || {};
    const today = a.disabled
      ? '<span class="badge">已停用</span>'
      : (a.today_done ? '<span class="badge ok">今日已完成</span>' : badgeFor(a));
    const detail = [
      a.nickname && a.nickname !== a.name ? esc(a.nickname) : '',
      a.user_id ? `UID ${esc(a.user_id)}` : '',
      a.facts?.find((f) => f.label === '账号类型') ? esc(a.facts.find((f) => f.label === '账号类型').value) : '',
      a.channel ? `来源 ${esc(a.channel)}` : '',
    ].filter(Boolean).join('<div class="checkin-detail">');
    const recent = (a.status_label || st.last_status)
      ? `${badgeFor({ status_label: a.status_label || st.last_status, status_tone: a.status_tone })}<div class="checkin-detail">${esc(a.status_message || st.last_message || '-')}</div>${(a.last_attempt || st.last_attempt) ? `<div class="checkin-detail mono">${esc(a.last_attempt || st.last_attempt)}</div>` : ''}`
      : '<span class="muted">尚未执行</span>';
    const rewardNum = Number(a.last_reward ?? st.last_reward ?? 0);
    const reward = (a.last_reward ?? st.last_reward) != null
      ? `<div class="checkin-reward">${rewardNum > 0 ? `+${esc(rewardNum)}` : '0'}${a.reward_unit ? ` ${esc(a.reward_unit)}` : ''}</div>`
      : '<span class="muted">—</span>';
    const meta = [
      a.quota_text ? esc(a.quota_text) : '',
      a.streak_days != null && Number(a.streak_days) > 0 ? `连续 ${esc(a.streak_days)} 天` : '',
      a.balance != null ? `余额 ${esc(a.balance)}` : '',
    ].filter(Boolean).join(' · ');
    const success = Number(a.total_success || st.total_success || 0);
    const failures = Number(a.consecutive_failures || st.consecutive_failures || 0);
    const actions = [];
    if (capabilities.run_account !== false) actions.push(`<button class="btn sm" type="button" data-${prefix}-action="run" data-name="${esc(a.name)}" data-run-id="${esc(a.id || a.name)}">签到</button>`);
    if (capabilities.oauth_login && a.status_code === 'NEEDS_LOGIN') actions.push(`<button class="btn sm" type="button" data-${prefix}-action="login" data-region="${esc(a.region || '')}" data-name="${esc(a.name)}">重新登录</button>`);
    if (capabilities.toggle) actions.push(`<button class="btn sm" type="button" data-${prefix}-action="toggle" data-name="${esc(a.name)}" data-disabled="${a.disabled ? '0' : '1'}">${a.disabled ? '启用' : '停用'}</button>`);
    if (capabilities.rename) actions.push(`<button class="btn sm" type="button" data-${prefix}-action="rename" data-name="${esc(a.name)}">改名</button>`);
    if (capabilities.delete) actions.push(`<button class="btn sm danger" type="button" data-${prefix}-action="delete" data-name="${esc(a.name)}">删除</button>`);
    const colspan = 7;
    return `<tr class="${a.disabled ? `checkin-row-off ${prefix}-row-off` : ''}" data-${prefix}-account="${esc(a.name)}">
      <td data-label="账号"><div class="checkin-acc-name"><b>${esc(a.name)}</b>${a.disabled ? '<span class="badge">停用</span>' : ''}${a.gateway_parked ? '<span class="badge warn" title="账号已挂起、不接网关流量，后台仍按调度自动签到">网关挂起 · 签到照常</span>' : (a.gateway_disabled ? '<span class="badge warn" title="仅停止网关通道转发，后台仍按调度自动签到">网关停用 · 签到照常</span>' : '')}</div>${detail}</td>
      <td class="nowrap" data-label="区域"><span class="checkin-region">${esc(a.region_name || a.region || '-')}</span></td>
      <td data-label="凭证"><span class="badge">${esc(a.source_name || a.channel || '凭证')}</span><div class="checkin-detail mono">${esc(a.credential || '-')}</div></td>
      <td class="nowrap" data-label="今日状态">${today}</td>
      <td data-label="最近结果">${recent}</td>
      <td class="nowrap" data-label="积分 / 余额">${reward}<div class="checkin-detail muted">${esc(meta || '—')}</div><div class="checkin-detail muted">累计 ${success} 次${failures > 0 ? ` · 连败 ${failures}` : ''}</div></td>
      <td data-label="操作"><div class="checkin-actions">${actions.join('')}</div></td>
    </tr>
    ${accountDetails(a, ui) ? `<tr class="checkin-detail-row" data-${prefix}-details-row="${esc(a.name)}"><td colspan="${colspan}">${accountDetails(a, ui)}</td></tr>` : ''}`;
  }).join('');
}

export function renderProviderResultRows(results = []) {
  return results.map((r) => `<tr>
    <td data-label="账号"><b>${esc(r.account || r.label || '-')}</b><div class="checkin-detail">${esc(r.region_name || r.region || '')}</div></td>
    <td data-label="状态">${badgeFor(r)}</td>
    <td data-label="详情"><span>${esc(r.message || r.error || '-')}${Number(r.reward ?? r.credit ?? r.reward_amount ?? 0) > 0 ? ` <strong class="checkin-reward">+${esc(r.reward ?? r.credit ?? r.reward_amount)} ${esc(r.reward_unit || '积分')}</strong>` : ''}${r.balance != null ? `<div class="checkin-detail">余额 ${esc(r.balance)}</div>` : ''}${r.refreshed ? '<div class="checkin-detail">已自动续期令牌</div>' : ''}</span></td>
    <td class="mono muted checkin-result-time" data-label="时间">${String(r.at || '-').trim().split(/\s+/).slice(0, 2).map((part) => `<span>${esc(part)}</span>`).join('')}</td>
  </tr>`).join('');
}

export function renderCheckinProviderPage({ status = {}, logs = [], prefix = 'checkin', pageLabel = '' } = {}) {
  const model = normalizeCheckinStatus(status);
  const s = model.summary;
  const ui = model.ui;
  const caps = model.capabilities;
  const running = status.running === true;
  const schedule = model.schedule || {};
  const label = ui.account_label || (pageLabel ? `${pageLabel} 账号` : `${model.brand || '签到'} 账号`);
  const allDone = s.enabled > 0 && s.done >= s.enabled;
  const accountsBody = s.accounts.length
    ? Table({
      columns: ['账号', '区域', '凭证', '今日状态', '最近结果', '积分 / 余额', '操作'],
      rows: renderProviderAccountRows(s.accounts, prefix, caps, ui),
      className: `${prefix}-accounts-table checkin-accounts-table`,
    })
    : EmptyState({ text: ui.account_empty_text || `还没有 ${pageLabel || model.brand || '可用'} 账号。` });
  const resultsBody = model.results.length
    ? Table({
      columns: ['账号', '状态', '详情', '时间'],
      rows: renderProviderResultRows(model.results),
      className: `${prefix}-results-table checkin-results-table`,
    })
    : '<div class="empty">暂无执行记录</div>';
  const logText = Array.isArray(logs) ? logs.join('\n') : String(logs || '');
  const logBody = `<div class="${prefix}-log-box checkin-log-box" data-${prefix}-logs>${logText
    ? `<pre class="${prefix}-log checkin-log">${esc(logText)}</pre>`
    : '<div class="empty">暂无运行日志</div>'}</div>`;
  const lastAuto = status.last_scheduled?.at || '-';
  const lastManual = status.last_manual?.at || '-';
  const lastRun = status.last_manual?.at || status.last_scheduled?.at || s.lastAttempt || '尚未执行';
  const runAt = schedule.run_at || '00:05';
  const resetAt = schedule.reset_at || '00:00';
  const driverText = schedule.driver === 'hub' ? '通用调度器' : (schedule.driver === 'gateway' ? '网关既有调度器' : (schedule.driver === 'service' ? '提供方调度器' : (schedule.driver || '自动')));
  const actions = [];
  if (caps.run) actions.push(`<button class="btn sm primary" type="button" data-${prefix}-action="run-all"${running ? ' disabled' : ''}>${icon('check', 'sm')}立即签到</button>`);
  if (caps.oauth_login) actions.push(`<button class="btn sm" type="button" data-${prefix}-action="login">${icon('qr', 'sm')}网页登录添加</button>`);
  if (caps.manual_token) actions.push(`<button class="btn sm" type="button" data-${prefix}-action="add">${icon('plus', 'sm')}手动添加令牌</button>`);
  return `<div class="stack ${prefix}-page checkin-provider-page" data-${prefix}-page data-checkin-provider-page="${esc(model.provider || prefix)}">
    ${running ? Alert({ tone: 'info', html: `<span class="spinner"></span> 正在执行 ${esc(model.brand || pageLabel || '')} 签到，页面会自动刷新结果…`, className: `${prefix}-running-alert checkin-running-alert` }) : ''}
    <div class="grid stats ${prefix}-stats checkin-provider-stats">
      <div class="card stat-card">
        <div class="stat-top"><span class="label">${esc(label)}</span><span class="stat-icon green">${icon(ui.icon || model.icon || 'check')}</span></div>
        <div><div class="value ${s.enabled > 0 ? 'ok' : ''}">${s.enabled}<span class="muted" style="font-size:14px;font-weight:500"> / ${s.total}</span></div><div class="hint">参与签到 ${s.enabled} · 停用 ${s.disabled}${s.gatewayDisabled ? ` · 网关停用 ${s.gatewayDisabled}（签到照常）` : ''}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">今日已完成</span><span class="stat-icon ${allDone ? 'green' : 'amber'}">${icon('check')}</span></div>
        <div><div class="value ${allDone ? 'ok' : ''}">${s.done}<span class="muted" style="font-size:14px;font-weight:500"> / ${s.enabled}</span></div><div class="hint">${esc(status.today || '-')} · 待签到 ${s.pending}${s.needsLogin ? ` · 需登录 ${s.needsLogin}` : ''}${s.failed ? ` · 失败 ${s.failed}` : ''}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">调度计划</span><span class="stat-icon slate">${icon('clock')}</span></div>
        <div><div class="value text mono">${esc(runAt)}</div><div class="hint">每日 ${esc(runAt)} · ${esc(resetAt)} 换日 · ${esc(status.timezone || schedule.timezone || 'Asia/Shanghai')} · ${esc(driverText)} · ${running ? '正在执行' : '空闲'}${status.now ? ` · 现在 ${esc(status.now)}` : ''}${schedule.cron ? ` · cron ${esc(schedule.cron)}` : ''}${schedule.note ? `<br>${esc(schedule.note)}` : ''}</div></div>
      </div>
      <div class="card stat-card">
        <div class="stat-top"><span class="label">最近执行</span><span class="stat-icon slate">${icon('status')}</span></div>
        <div><div class="value text">${esc(lastRun)}</div><div class="hint">手动 ${esc(lastManual)} · 自动 ${esc(lastAuto)}</div></div>
      </div>
    </div>

    ${Card({
      title: label,
      desc: ui.account_description || `每日自动签到；凭证仅保存在服务端，页面只展示脱敏值。`,
      badge: `<span class="badge">${s.enabled} 参与签到 / ${s.total}</span>`,
      actions: actions.join(''),
      body: accountsBody,
    })}

    <div class="grid two-col ${prefix}-bottom checkin-provider-bottom">
      ${Card({
        title: '最近执行结果',
        desc: '当前进程最近一轮签到的逐账号结果；服务重启后以账号行内「最近结果」为准。',
        body: resultsBody,
      })}
      ${Card({
        title: '运行日志',
        desc: ui.logs_description || '最近 150 行，访问令牌与刷新令牌已自动脱敏。',
        actions: (caps.copy_logs && logText) ? `<button class="btn sm" type="button" data-${prefix}-action="copy-logs">${icon('copy', 'sm')}复制日志</button>` : '',
        body: logBody,
      })}
    </div>
  </div>`;
}
