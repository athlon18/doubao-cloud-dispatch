// 标准签到状态视图构建器：Qoder / 豆包 / WorkBuddy 共用同一套 schema v1 输出。
// 各提供方只需要传入原始账号/结果/调度信息，文案、状态映射、统计与字段默认值全部在这里统一收敛。
import { normalizeCheckinCapabilities, normalizeCheckinSchedule, normalizeCheckinUi } from './contract.mjs';

export const CHECKIN_STATUS_SCHEMA_VERSION = 1;

const TONES = new Set(['', 'ok', 'warn', 'danger', 'info']);
const FALLBACK_STATUS_META = Object.freeze({
  PENDING: { label: '待签到', tone: 'warn' },
  pending: { label: '待签到', tone: 'warn' },
  CLAIMED: { label: '已领取', tone: 'ok' },
  ALREADY_CLAIMED: { label: '今日已签', tone: 'ok' },
  NO_ACTIVITY: { label: '无活动', tone: 'warn' },
  no_activity: { label: '无活动', tone: '' },
  NEEDS_LOGIN: { label: '需重新登录', tone: 'danger' },
  FAILED: { label: '失败', tone: 'danger' },
  failed: { label: '失败', tone: 'danger' },
  DRY_RUN: { label: '预演', tone: '' },
  SKIPPED: { label: '已跳过', tone: '' },
  BLOCKED: { label: '同设备已领', tone: 'warn' },
  NO_CAMPAIGN: { label: '待放出', tone: 'warn' },
  signed: { label: '今日已签', tone: 'ok' },
  already: { label: '今日已签', tone: 'ok' },
  claim_capped: { label: '今日已签', tone: 'ok' },
  unavailable: { label: '暂不可领', tone: '' },
  auth_invalid: { label: '登录失效', tone: 'danger' },
  claim_rejected: { label: '领取被拒', tone: 'danger' },
  paused: { label: '已暂停', tone: 'warn' },
  unknown: { label: '待确认', tone: 'warn' },
});

function cleanText(value, max = 300) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanLocalTime(value, timezone) {
  const text = cleanText(value, 80);
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(text)) {
    const ms = Date.parse(text);
    if (Number.isFinite(ms)) return formatCheckinLocalDateTime(ms, timezone || 'Asia/Shanghai');
  }
  return text;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function nonNegative(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function statusMetaFor(code, rawLabel, rawTone, ui) {
  const meta = ui?.status_meta?.[code] || FALLBACK_STATUS_META[code] || null;
  const label = cleanText(rawLabel, 80) || meta?.label || cleanText(code) || '待签到';
  const candidateTone = cleanText(rawTone, 20);
  const tone = TONES.has(candidateTone) && candidateTone ? candidateTone : (meta?.tone || '');
  return { label, tone: TONES.has(tone) ? tone : '' };
}

function standardizeFacts(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue;
    const label = cleanText(item.label, 80);
    const value = cleanText(item.value, 500);
    if (!label || !value) continue;
    out.push({ ...item, label, value });
  }
  return out;
}

export function standardizeCheckinAccount(raw, { ui, schedule } = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const timezone = schedule?.timezone || 'Asia/Shanghai';
  const id = cleanText(src.id || src.name || src.label, 120) || 'account';
  const name = cleanText(src.name || src.label || id, 120) || id;
  const disabled = src.disabled === true || src.enabled === false;
  const enabled = !disabled;
  const todayDone = src.today_done === true;
  const statusCode = cleanText(src.status_code || src.status || src.state?.last_status || '', 60)
    || (todayDone ? 'ALREADY_CLAIMED' : 'PENDING');
  const meta = statusMetaFor(statusCode, src.status_label || src.message, src.status_tone, ui);
  const region = cleanText(src.region || src.realm, 40) || 'default';
  const regionName = cleanText(src.region_name || src.realm_name, 80) || region;
  const channel = cleanText(src.channel || src.source_name || src.mode_name || src.source, 80) || '默认';
  const sourceName = cleanText(src.source_name || src.channel || src.mode_name || src.source, 80) || channel;
  const credential = cleanText(src.credential, 120) || '-';
  const rewardUnit = cleanText(src.reward_unit, 20) || ui?.reward_unit || '积分';
  const facts = standardizeFacts(src.facts);
  const nextAttempt = cleanLocalTime(src.next_attempt_at || '', timezone);
  if (nextAttempt && !facts.some((f) => f.label === '下次检查')) facts.push({ label: '下次检查', value: nextAttempt });
  const quotaText = cleanText(src.quota_text || src.last_quota || '', 160);
  if (quotaText && !facts.some((f) => f.label === '套餐剩余')) facts.push({ label: '套餐剩余', value: quotaText });
  const actions = Array.isArray(src.actions) ? src.actions.map((x) => cleanText(x, 40)).filter(Boolean) : [];
  const state = src.state && typeof src.state === 'object' && !Array.isArray(src.state) ? { ...src.state } : {};
  return {
    ...src,
    id, name, label: name,
    nickname: cleanText(src.nickname, 120),
    region, region_name: regionName,
    channel, source_name: sourceName, credential,
    disabled, enabled, today_done: todayDone,
    status_code: statusCode, status_label: meta.label, status_tone: meta.tone,
    status_message: cleanText(src.status_message || src.message || '', 300),
    last_attempt: cleanLocalTime(src.last_attempt || state.last_attempt || '', timezone),
    next_attempt_at: nextAttempt,
    last_reward: numberOrNull(src.last_reward ?? src.reward_amount),
    reward_unit: rewardUnit,
    streak_days: numberOrNull(src.streak_days ?? src.continuous_days),
    balance: numberOrNull(src.balance),
    quota_text: quotaText,
    total_success: nonNegative(src.total_success ?? state.total_success),
    consecutive_failures: nonNegative(src.consecutive_failures ?? state.consecutive_failures),
    primary: src.primary === true,
    facts,
    activity: src.activity && typeof src.activity === 'object' && !Array.isArray(src.activity) ? src.activity : null,
    balance_detail: src.balance_detail && typeof src.balance_detail === 'object' && !Array.isArray(src.balance_detail) ? src.balance_detail : null,
    token: src.token && typeof src.token === 'object' && !Array.isArray(src.token) ? src.token : null,
    actions,
    state,
  };
}

export function standardizeCheckinResult(raw, { ui, timezone } = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const account = cleanText(src.account || src.label || src.account_id || src.accountId || src.id, 120) || '-';
  const statusCode = cleanText(src.status_code || src.status || src.state || src.code, 60)
    || (src.ok === true ? 'OK' : 'FAILED');
  const meta = statusMetaFor(statusCode, src.status_label || src.message, src.status_tone, ui);
  const rewardRaw = src.reward ?? src.credit ?? src.reward_amount ?? src.credits ?? 0;
  const reward = Number.isFinite(Number(rewardRaw)) ? Number(rewardRaw) : 0;
  const rewardUnit = cleanText(src.reward_unit, 20) || ui?.reward_unit || '积分';
  let message = cleanText(src.message || src.error || '', 300);
  if (!message) {
    if (statusCode === 'CLAIMED' || statusCode === 'signed') message = '签到成功';
    else if (statusCode === 'ALREADY_CLAIMED' || statusCode === 'already') message = '今日已签到';
    else if (statusCode === 'NO_ACTIVITY' || statusCode === 'no_activity') message = '当前无签到活动';
    else if (statusCode === 'paused') message = '账号冷却/暂停中，待重试';
  }
  return {
    ...src,
    account,
    region: cleanText(src.region || src.realm || '', 40),
    region_name: cleanText(src.region_name || src.realm_name || '', 80),
    status_code: statusCode,
    status_label: meta.label,
    status_tone: meta.tone,
    message,
    reward,
    reward_unit: rewardUnit,
    credit: reward,
    balance: numberOrNull(src.balance),
    at: cleanLocalTime(src.at, timezone),
    refreshed: src.refreshed === true,
    ok: typeof src.ok === 'boolean' ? src.ok : !['FAILED', 'failed', 'error'].includes(statusCode),
  };
}

function standardizeRound(round, ui, timezone) {
  if (!round || typeof round !== 'object' || Array.isArray(round)) return null;
  const out = { ...round };
  if (typeof round.at === 'string') out.at = cleanLocalTime(round.at, timezone);
  if (Array.isArray(round.results)) out.results = round.results.map((r) => standardizeCheckinResult(r, { ui, timezone }));
  return out;
}

export function computeCheckinStats(accounts) {
  const enabled = accounts.filter((a) => !a.disabled);
  const done = enabled.filter((a) => a.today_done).length;
  const needsLogin = enabled.filter((a) => a.status_code === 'NEEDS_LOGIN' || a.status_code === 'auth_invalid').length;
  const failed = enabled.filter((a) => ['FAILED', 'failed', 'claim_rejected'].includes(a.status_code)).length;
  return {
    total: accounts.length,
    enabled: enabled.length,
    disabled: accounts.length - enabled.length,
    today_done: done,
    pending: Math.max(0, enabled.length - done),
    needs_login: needsLogin,
    failed,
  };
}

export function formatCheckinLocalDateTime(ms, timeZone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

// 统一状态视图构建入口：输入提供方元信息 + 原始账号/结果，产出通过 statusView 契约的 schema v1 视图。
export function buildCheckinStatusView({
  provider, title, short_title, brand, description, icon,
  capabilities, ui, schedule,
  today, now, timezone, running = false,
  accounts = [], results = [], last_manual = null, last_scheduled = null,
  stats: extraStats = {}, ...extra
} = {}) {
  const caps = normalizeCheckinCapabilities(capabilities, provider);
  const normUi = normalizeCheckinUi(ui, {
    id: provider, title, short_title: short_title || title, description, icon, capabilities: caps,
  });
  const normSchedule = normalizeCheckinSchedule(schedule, provider);
  const tz = cleanText(timezone || normSchedule.timezone || 'Asia/Shanghai', 64);
  const stdAccounts = (Array.isArray(accounts) ? accounts : []).map((a) => standardizeCheckinAccount(a, { ui: normUi, schedule: { ...normSchedule, timezone: tz } }));
  const stdResults = (Array.isArray(results) ? results : []).map((r) => standardizeCheckinResult(r, { ui: normUi, timezone: tz }));
  const computed = computeCheckinStats(stdAccounts);
  const extraStatsSafe = {};
  if (extraStats && typeof extraStats === 'object') {
    for (const [k, v] of Object.entries(extraStats)) {
      if (!(k in computed) && typeof v === 'number' && Number.isFinite(v)) extraStatsSafe[k] = v;
    }
  }
  const reserved = new Set([
    'schema_version', 'provider', 'title', 'short_title', 'brand', 'description', 'icon',
    'capabilities', 'ui', 'today', 'now', 'timezone', 'schedule', 'running', 'stats',
    'accounts', 'results', 'last_manual', 'last_scheduled',
  ]);
  const extraSafe = {};
  for (const [k, v] of Object.entries(extra)) if (!reserved.has(k)) extraSafe[k] = v;
  return {
    ...extraSafe,
    schema_version: CHECKIN_STATUS_SCHEMA_VERSION,
    provider,
    title: cleanText(title, 120),
    short_title: cleanText(short_title || title, 80),
    brand: cleanText(brand || normUi.brand, 80),
    description: cleanText(description, 400),
    icon: cleanText(icon || normUi.icon, 40),
    capabilities: caps,
    ui: normUi,
    today: cleanText(today, 40),
    now: cleanText(now || formatCheckinLocalDateTime(Date.now(), tz), 80),
    timezone: tz,
    schedule: normSchedule,
    running: running === true,
    stats: { ...computed, ...extraStatsSafe },
    accounts: stdAccounts,
    results: stdResults,
    last_manual: standardizeRound(last_manual, normUi, tz),
    last_scheduled: standardizeRound(last_scheduled, normUi, tz),
  };
}
