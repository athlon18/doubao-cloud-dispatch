// Qoder 签到视图模型（纯函数）：状态徽标、汇总指标与显示文案，不接触 DOM 与网络。

export const QODER_STATUS_META = Object.freeze({
  CLAIMED: { tone: 'ok', label: '已领取' },
  ALREADY_CLAIMED: { tone: 'ok', label: '已领取' },
  SKIPPED: { tone: '', label: '已跳过' },
  BLOCKED: { tone: 'warn', label: '同设备已领' },
  NO_CAMPAIGN: { tone: 'warn', label: '待放出' },
  FAILED: { tone: 'danger', label: '失败' },
  DRY_RUN: { tone: '', label: '预演' },
});

export function qoderStatusMeta(status) {
  return QODER_STATUS_META[status] || { tone: '', label: status || '未执行' };
}

export function qoderSummary(status = {}) {
  const accounts = Array.isArray(status.accounts) ? status.accounts : [];
  const enabled = accounts.filter((a) => !a.disabled);
  const done = enabled.filter((a) => a.today_done).length;
  const failed = enabled.filter((a) => a.state?.last_status === 'FAILED').length;
  const pending = enabled.length - done;
  const lastAttempt = accounts
    .map((a) => a.state?.last_attempt || '')
    .filter(Boolean)
    .sort()
    .pop() || '';
  return { accounts, total: accounts.length, enabled: enabled.length, disabled: accounts.length - enabled.length, done, failed, pending, lastAttempt };
}

export function qoderExpiresText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
