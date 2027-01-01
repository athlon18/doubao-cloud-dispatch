// 活动中心导出通用层：按活动契约把账号/邀请码/进度展开为 CSV。
// 纯函数供页面与测试共用，不包含任何平台专属字段或分支。

function normalizeQuery(value) {
  return String(value || '').trim().toLowerCase();
}

function metricPairs(metrics) {
  return (Array.isArray(metrics) ? metrics : []).map((metric) => ({
    label: String(metric?.label || ''),
    value: String(metric?.value ?? ''),
  }));
}

// 与页面搜索保持同一匹配范围：账号名/标签/邀请码/状态/备注/活动进度。
export function eventAccountSearchText(event, account) {
  const metrics = metricPairs(account?.metrics).map((metric) => `${metric.label} ${metric.value}`).join(' ');
  return [
    event?.provider_name || '', event?.provider || '', event?.title || '',
    account?.name || '', account?.label || '', account?.meta || '', account?.code || '',
    account?.code_expires_at || '', account?.status_label || '', account?.note || '', metrics,
  ].join(' ').toLowerCase();
}

// 过滤活动与账号：平台筛选与搜索词同时生效；搜索为空时保留全部账号（含零账号活动）。
export function filterEventAccountGroups(events, { provider = 'all', query = '' } = {}) {
  const providerId = String(provider || 'all');
  const needle = normalizeQuery(query);
  const groups = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (providerId !== 'all' && event.provider !== providerId) continue;
    const accounts = Array.isArray(event.accounts) ? event.accounts : [];
    const matched = needle
      ? accounts.filter((account) => eventAccountSearchText(event, account).includes(needle))
      : accounts;
    if (needle && matched.length === 0) continue;
    groups.push({ event, accounts: matched });
  }
  return groups;
}

export function escapeCsvCell(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildEventsCsv(events, { provider = 'all', query = '' } = {}) {
  const header = ['平台', '活动', '账号', '标签', '邀请码', '有效期', '状态', '活动进度', '备注', '是否停用'];
  const lines = [header.map(escapeCsvCell).join(',')];
  for (const { event, accounts } of filterEventAccountGroups(events, { provider, query })) {
    for (const account of accounts) {
      const progress = metricPairs(account.metrics).map((metric) => `${metric.label}=${metric.value}`).join('; ');
      lines.push([
        event.provider_name || event.provider || '',
        event.title || '',
        account.name || '',
        account.label || '',
        account.code || '',
        account.code_expires_at || '',
        account.status_label || '',
        progress,
        account.note || '',
        account.disabled ? '是' : '否',
      ].map(escapeCsvCell).join(','));
    }
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function exportFileName(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  return `dcd-events-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.csv`;
}
