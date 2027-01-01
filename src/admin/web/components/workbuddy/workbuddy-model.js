// WorkBuddy 签到视图模型（纯函数）：状态徽标、汇总指标与时间文案，不接触 DOM 与网络。
export const WORKBUDDY_STATUS_META = Object.freeze({
  CLAIMED: { tone: 'ok', label: '已领取' },
  ALREADY_CLAIMED: { tone: 'ok', label: '今日已签' },
  NO_ACTIVITY: { tone: 'warn', label: '无活动' },
  NEEDS_LOGIN: { tone: 'danger', label: '需重新登录' },
  FAILED: { tone: 'danger', label: '失败' },
  DRY_RUN: { tone: '', label: '预演' },
});

export function workbuddyStatusMeta(status) {
  return WORKBUDDY_STATUS_META[status] || { tone: '', label: status || '未执行' };
}

export function workbuddySummary(status = {}) {
  const accounts = Array.isArray(status.accounts) ? status.accounts : [];
  const enabled = accounts.filter((a) => !a.disabled);
  const done = enabled.filter((a) => a.today_done).length;
  const needsLogin = enabled.filter((a) => a.state?.last_status === 'NEEDS_LOGIN').length;
  const failed = enabled.filter((a) => a.state?.last_status === 'FAILED').length;
  const pending = Math.max(0, enabled.length - done);
  const lastAttempt = accounts
    .map((a) => a.state?.last_attempt || '')
    .filter(Boolean)
    .sort()
    .pop() || '';
  return {
    accounts, total: accounts.length, enabled: enabled.length,
    disabled: accounts.length - enabled.length, done, needsLogin, failed, pending, lastAttempt,
  };
}

export function workbuddyExpiresText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
