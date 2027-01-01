// 活动中心 CLI 通用层：只依赖 hub.events()/hub.eventAction() 与 schema v1 活动契约，
// 为所有签到提供方提供一致的活动列表、筛选、刷新与动作执行命令，不包含平台专属分支。
// 本地时间展示与后台活动页一致，避免 CLI 出现原始 ISO 时间戳。
function formatEventTime(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text === '长期有效' || text === 'never') return '长期有效';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function cleanFlags(flags = {}) {
  return flags && typeof flags === 'object' ? flags : {};
}

function flagValue(flags, key) {
  const value = flags[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function accountMetricsText(account) {
  const metrics = Array.isArray(account.metrics) ? account.metrics : [];
  if (!metrics.length) return '-';
  return metrics.map((metric) => `${metric.label}=${metric.value}`).join(' · ');
}

// 过滤活动数据：支持按平台与活动 ID 筛选，未知平台/活动显式报错，避免把拼写错误静默当成空结果。
export function filterEventsData(data, { provider = '', eventId = '' } = {}) {
  const providerFilter = String(provider || '').trim().toLowerCase();
  const eventFilter = String(eventId || '').trim();
  const events = Array.isArray(data?.events) ? data.events : [];
  const providers = Array.isArray(data?.providers) ? data.providers : [];
  if (providerFilter) {
    const known = providers.some((item) => item.id === providerFilter) || events.some((event) => event.provider === providerFilter);
    if (!known) throw new Error(`unknown event provider: ${providerFilter}`);
  }
  if (eventFilter && !events.some((event) => event.id === eventFilter)) {
    throw new Error(`unknown event: ${eventFilter}`);
  }
  const filteredEvents = events.filter((event) => (
    (!providerFilter || event.provider === providerFilter)
    && (!eventFilter || event.id === eventFilter)
  ));
  const filteredProviders = providerFilter
    ? providers.filter((item) => item.id === providerFilter)
    : providers;
  return {
    ...data,
    events: filteredEvents,
    providers: filteredProviders,
  };
}

// 人类可读输出：按活动列出状态、来源、指标、奖励、规则与账号行；邀请码完整留给本机管理员使用。
export function formatEventsText(data) {
  const events = Array.isArray(data?.events) ? data.events : [];
  const accountsTotal = events.reduce((sum, event) => sum + (Array.isArray(event.accounts) ? event.accounts.length : 0), 0);
  const lines = [];
  lines.push(`活动中心：${events.length} 个活动 · ${accountsTotal} 个账号 · ${data?.from_cache ? '缓存数据' : '实时读取'} · 更新于 ${formatEventTime(data?.updated_at) || data?.updated_at || '-'}`);
  if (!events.length) {
    lines.push('没有匹配的活动。');
    return lines.join('\n');
  }
  for (const event of events) {
    const accounts = Array.isArray(event.accounts) ? event.accounts : [];
    const codes = accounts.filter((account) => account.code && !account.disabled).length;
    lines.push('');
    lines.push(`[${event.provider_name || event.provider}] ${event.title} (${event.id}) · ${event.status_label || event.status || '-'} · ${accounts.length} 个账号 · ${codes} 个可用邀请码`);
    if (event.subtitle) lines.push(`  说明：${event.subtitle}`);
    if (event.description) lines.push(`  描述：${event.description}`);
    const eventMetrics = Array.isArray(event.metrics) ? event.metrics : [];
    if (eventMetrics.length) lines.push(`  指标：${eventMetrics.map((metric) => `${metric.label}=${metric.value}`).join(' | ')}`);
    if (event.reward_text) lines.push(`  奖励：${event.reward_text}`);
    if (event.window_text) lines.push(`  时间：${event.window_text}`);
    if (event.link?.url) lines.push(`  入口：${event.link.url}`);
    if (!accounts.length) {
      lines.push(`  账号：${event.empty_text || '暂无账号活动数据'}`);
      continue;
    }
    for (const account of accounts) {
      const name = account.label && account.label !== account.name ? `${account.name} (${account.label})` : account.name;
      const state = `${account.status_label || '-'}${account.disabled ? ' · 已停用' : ''}`;
      const code = account.code ? `码=${account.code}${account.code_expires_at ? ` (有效期 ${formatEventTime(account.code_expires_at)})` : ''}` : '码=待生成/无';
      lines.push(`  - ${name} [${state}] ${code} · ${accountMetricsText(account)}`);
      if (account.note) lines.push(`    备注：${account.note}`);
      const actions = Array.isArray(account.actions) ? account.actions : [];
      if (actions.length) {
        lines.push(`    可执行动作：${actions.map((action) => `${action.id}(${action.label}${action.input ? '，需 --input' : ''})`).join('、')}`);
      }
    }
  }
  return lines.join('\n');
}

function requireArg(value, message, ArgError) {
  if (!value) throw new (ArgError || Error)(message);
  return value;
}

// CLI 主入口：list/status 默认列出活动，refresh 等价于带 --refresh 的列表，action 执行账号级动作。
// 动作为潜在有副作用的操作（如生成邀请码会消耗机会），必须显式传 --yes 才会执行。
export async function runEventsCli({ hub, flags = {}, positional = [], stdout = () => {}, ArgError = Error } = {}) {
  const opts = cleanFlags(flags);
  const args = Array.isArray(positional) ? positional : [];
  const action = String(args[0] || 'list').toLowerCase();

  if (action === 'list' || action === 'ls' || action === 'status' || action === 'refresh') {
    const data = await hub.events({ refresh: action === 'refresh' || Boolean(opts.refresh) });
    let filtered;
    try {
      filtered = filterEventsData(data, {
        provider: flagValue(opts, 'provider'),
        eventId: flagValue(opts, 'event'),
      });
    } catch (err) {
      throw new ArgError(err.message);
    }
    stdout(opts.json ? JSON.stringify(filtered, null, 2) : formatEventsText(filtered));
    return 0;
  }

  if (action === 'action' || action === 'run') {
    const provider = requireArg(args[1], 'events action requires <provider> <event-id> <action-id>', ArgError);
    const eventId = requireArg(args[2], 'events action requires <provider> <event-id> <action-id>', ArgError);
    const actionId = requireArg(args[3], 'events action requires <provider> <event-id> <action-id>', ArgError);
    if (!opts.yes) {
      throw new ArgError('activity actions may consume rewards or invite chances; add --yes to confirm');
    }
    const accountId = flagValue(opts, 'account');
    const input = flagValue(opts, 'input') || flagValue(opts, 'code');
    const result = await hub.eventAction({
      provider,
      event_id: eventId,
      action_id: actionId,
      ...(accountId ? { account_id: accountId } : {}),
      ...(input ? { input } : {}),
    });
    stdout(opts.json ? JSON.stringify(result, null, 2) : (result?.message || `活动动作已执行：${provider}/${eventId}/${actionId}`));
    return 0;
  }

  throw new ArgError(`unknown events action: ${action}`);
}

