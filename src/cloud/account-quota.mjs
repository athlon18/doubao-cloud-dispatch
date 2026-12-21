// 读取豆包账号的订阅、额度与每日签到状态（仅后台显式刷新时调用，不自动轮询）。
// 请求身份必须来自账号扫码绑定的客户端身份，禁止内置假设备/旧版本号。
import { buildAccountMetadataHeaders, buildAccountMetadataQuery, resolveAccountRequestContext } from './account-request.mjs';
// 额度摘要：/alice/commerce/sale/subscription/quota/summary/
// 额度总数与分项：/alice/commerce/sale/subscription/quota_balance/detail/
// 每日签到：/alice/ug/campaign/v3/detail/ 与 /alice/ug/campaign/landing/checkin
const QUOTA_PATH = '/alice/commerce/sale/subscription/quota/summary/';
const BALANCE_PATH = '/alice/commerce/sale/subscription/quota_balance/detail/';
const CHECKIN_DETAIL_PATH = '/alice/ug/campaign/v3/detail/';
const CHECKIN_CLAIM_PATH = '/alice/ug/campaign/landing/checkin';
const CAMPAIGN_GROUP = 'pc_incentive_task_mvp_v3';
const LOGIN_INVALID = 710012001;
const NO_ACTIVITY = 710010702;

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 上游金额是 "2,100" 这类千分位字符串；解析失败返回 null（不是 0）。 */
function amountOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const digits = v.replace(/[,\s_]/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(digits)) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

function clampPercent(v) {
  return Math.max(0, Math.min(100, Math.round(num(v))));
}

function isoTime(ms) {
  const n = num(ms);
  if (!n) return null;
  const d = new Date(n);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function moneyText(parts, cents) {
  if (parts && typeof parts.formatted === 'string' && parts.formatted) return parts.formatted;
  if (Number.isFinite(Number(cents))) return 'CN¥' + (Number(cents) / 100).toFixed(2);
  return '';
}

function normalizeSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const trial = sub.trial_info && typeof sub.trial_info === 'object' ? sub.trial_info : {};
  const display = sub.display && typeof sub.display === 'object' ? sub.display : {};
  return {
    shortName: String(display.short_name || display.product_name || ''),
    productName: String(display.product_name || display.short_name || ''),
    skuKey: String(sub.sku_key || ''),
    isTrialing: trial.is_trialing === true,
    trialEndTime: isoTime(trial.trial_end_time),
    trialPrice: moneyText(trial.trial_price_parts, trial.trial_price),
    price: moneyText(sub.agreement_price_parts, sub.agreement_price),
    startTime: isoTime(sub.start_time),
    endTime: isoTime(sub.end_time),
    nextDeductTime: isoTime(sub.next_deduct_time),
    status: sub.status ?? null,
  };
}

function normalizeWindow(w) {
  const usedPercent = clampPercent(w?.used_percent);
  const total = amountOf(w?.total_amount);
  const used = amountOf(w?.used_amount);
  return {
    usedPercent,
    remainingPercent: Math.max(0, 100 - usedPercent),
    lessThanOnePercent: w?.less_than_one_percent === true,
    startTime: isoTime(w?.start_time),
    endTime: isoTime(w?.end_time),
    windowType: w?.window_type ?? null,
    itemType: w?.item_type ?? null,
    totalAmount: total,
    usedAmount: used,
    remainingAmount: total !== null && used !== null ? Math.max(0, total - used) : null,
  };
}

const GROUP_LABELS = {
  monthly_quota: '订阅额度',
  doubao_activity_reward_quota: '活动赠送额度',
  enterprise_quota: '企业额度',
};

function normalizeSection(key, sectionName, section) {
  const s = section && typeof section === 'object' ? section : {};
  const groups = Array.isArray(s.window_limit_groups) ? s.window_limit_groups : [];
  return groups.map((group) => {
    const featureGroup = String(group?.feature_group || key);
    const name = String(group?.feature_group_name || GROUP_LABELS[featureGroup] || sectionName || featureGroup);
    const windows = (Array.isArray(group?.window_limits) ? group.window_limits : []).map(normalizeWindow);
    const known = windows.filter((w) => w.totalAmount !== null || w.usedAmount !== null);
    const totalAmount = known.length ? known.reduce((sum, w) => sum + (w.totalAmount || 0), 0) : null;
    const usedAmount = known.length ? known.reduce((sum, w) => sum + (w.usedAmount || 0), 0) : null;
    return {
      section: key,
      featureGroup,
      name,
      entitlementCount: num(s.entitlement_count),
      usageExhausted: s.usage_exhausted === true,
      totalAmount,
      usedAmount,
      remainingAmount: totalAmount !== null && usedAmount !== null ? Math.max(0, totalAmount - usedAmount) : null,
      windows,
    };
  });
}

/** 将上游 quota/summary 的 data 归一化为后台展示结构（不包含任何账号标识）。 */
export function parseQuotaSummary(payload) {
  const data = payload?.data;
  if (!data || typeof data !== 'object') return null;
  const member = data.member_info && typeof data.member_info === 'object' ? data.member_info : {};
  const quotas = [
    ...normalizeSection('incentive_quota_section', '活动赠送额度', data.incentive_quota_section),
    ...normalizeSection('window_limit_section', '订阅额度', data.window_limit_section),
    ...normalizeSection('enterprise_window_limit_section', '企业额度', data.enterprise_window_limit_section),
  ].filter((q) => q.windows.length > 0 || q.entitlementCount > 0);
  const amounts = quotas.filter((q) => q.totalAmount !== null || q.usedAmount !== null);
  const totals = amounts.length
    ? {
        totalAmount: amounts.reduce((s, q) => s + (q.totalAmount || 0), 0),
        usedAmount: amounts.reduce((s, q) => s + (q.usedAmount || 0), 0),
        remainingAmount: amounts.reduce((s, q) => s + (q.remainingAmount || 0), 0),
      }
    : null;
  return {
    hasActiveSubscription: member.hasActiveSubscription === true,
    hasEnterpriseSubscription: member.hasEnterpriseSubscription === true,
    subscription: normalizeSubscription(data.current_subscription),
    quotas,
    totals,
    fetchedAt: new Date().toISOString(),
  };
}

const BALANCE_CATEGORY = {
  1: '套餐',
  2: '创作额度',
  3: '赠送',
  4: 'Agent 套餐',
  5: 'Agent 加购',
};

/** 解析额度余额明细（总数、套餐/赠送分项、每条套餐/赠送额度）。 */
export function parseQuotaBalance(payload) {
  const data = payload?.data;
  if (!data || typeof data !== 'object') return null;
  const groups = (Array.isArray(data.groups) ? data.groups : []).map((g) => {
    const category = num(g?.category);
    const items = (Array.isArray(g?.items) ? g.items : []).map((it) => {
      const total = amountOf(it?.total_amount);
      const used = amountOf(it?.used_amount);
      return {
        category: num(it?.category, category),
        name: String(it?.display_name || '').trim() || '未命名额度',
        totalAmount: total,
        usedAmount: used,
        remainingAmount: total !== null && used !== null ? Math.max(0, total - used) : null,
        usedPercent: clampPercent(it?.used_percent),
        endTime: isoTime(it?.end_time),
        timeType: it?.time_type ?? null,
      };
    });
    return {
      category,
      title: String(g?.title || '').trim() || BALANCE_CATEGORY[category] || '额度',
      items,
    };
  }).filter((g) => g.items.length > 0);
  const summaries = (Array.isArray(data.summaries) ? data.summaries : []).map((s) => {
    const category = num(s?.category);
    return {
      category,
      title: String(s?.title || '').trim() || BALANCE_CATEGORY[category] || '额度',
      remainingAmount: amountOf(s?.remaining_amount),
    };
  }).filter((s) => s.remainingAmount !== null);
  const totalRemaining = amountOf(data.total_remaining_amount);
  if (totalRemaining === null && summaries.length === 0 && groups.length === 0) return null;
  const allItems = groups.flatMap((g) => g.items);
  const knownTotal = allItems.filter((it) => it.totalAmount !== null);
  const knownUsed = allItems.filter((it) => it.usedAmount !== null);
  return {
    totalRemaining: totalRemaining !== null
      ? totalRemaining
      : summaries.reduce((sum, s) => sum + (s.remainingAmount || 0), 0),
    totalAmount: knownTotal.length ? knownTotal.reduce((sum, it) => sum + (it.totalAmount || 0), 0) : null,
    usedAmount: knownUsed.length ? knownUsed.reduce((sum, it) => sum + (it.usedAmount || 0), 0) : null,
    summaries,
    groups,
  };
}

/** 解析每日签到任务状态（「天天领额度」）。 */
export function parseCheckinDetail(payload) {
  const code = Number(payload?.code);
  if (code === LOGIN_INVALID) return { ok: false, code, authInvalid: true, error: '豆包登录态已失效（Cookie 过期）' };
  if (Number.isFinite(code) && code !== 0) {
    const msg = String(payload?.msg || payload?.message || '');
    if (code === 2 && /campaign not found/i.test(msg)) {
      return { ok: false, code, noTask: true, error: '该账号当前没有「每日签到」活动' };
    }
    return { ok: false, code, error: `签到面板返回异常 ${code}: ${msg.slice(0, 120)}` };
  }
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  const task = tasks.find((t) => t?.task_kind === 'daily_signin');
  if (!task) {
    const kinds = [...new Set(tasks.map((t) => t?.task_kind).filter(Boolean))];
    return { ok: false, noTask: true, error: '该账号没有「每日签到」任务（工作版/飞书企业账号可能没有）', taskKinds: kinds };
  }
  const c = task.daily_checkin && typeof task.daily_checkin === 'object' ? task.daily_checkin : {};
  return {
    ok: true,
    checkedInToday: c.checked_in_today === true,
    continuousDays: num(c.continuous_days),
    lastCheckinDate: c.last_checkin_date ? String(c.last_checkin_date) : null,
    rewardAmount: num(c.reward?.reward_amount),
    rewardType: String(c.reward?.reward_type || ''),
    totalDays: num(c.total_days),
    totalRewardAmount: num(data.progress?.total_amount),
    fetchedAt: new Date().toISOString(),
  };
}

async function postDoubao({ baseUrl, path, query, body, headers, fetchImpl, timeoutMs }) {
  const url = String(baseUrl).replace(/\/$/, '') + path + (query ? `?${query}` : '');
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* handled below */ }
  return { resp, json };
}

function metadataHttp({ account, cookieHeader, identity, env = process.env, referer, origin } = {}) {
  const ctx = resolveAccountRequestContext({ account, cookieHeader, identity, env });
  if (!ctx.cookieHeader) return { error: 'missing account cookie' };
  if (!ctx.identity) return { error: 'missing account identity' };
  const { query } = buildAccountMetadataQuery({ account, cookieHeader, identity, env });
  const { headers } = buildAccountMetadataHeaders({
    account, cookieHeader, identity, env,
    accept: 'application/json, text/plain, */*',
    referer,
    origin: origin || 'https://www.doubao.com',
  });
  return { ...ctx, query, headers: { ...headers, cookie: ctx.cookieHeader } };
}

/**
 * 调用上游额度摘要 + 额度余额明细接口。失败时返回 ok:false 而不是抛错，方便后台优雅降级。
 */
export async function fetchAccountQuota({ account, cookieHeader, identity, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 15000, baseUrl = 'https://www.doubao.com' } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'fetch is not available' };
  let http;
  try { http = metadataHttp({ account, cookieHeader, identity, env, referer: 'https://www.doubao.com/chat/' }); }
  catch (err) { return { ok: false, error: String(err?.message || err).slice(0, 200) }; }
  if (http.error) return { ok: false, error: http.error };
  const { query, headers } = http;
  try {
    const [summaryRes, balanceRes] = await Promise.all([
      postDoubao({ baseUrl, path: QUOTA_PATH, query, body: { product_line: '' }, headers, fetchImpl, timeoutMs }),
      postDoubao({ baseUrl, path: BALANCE_PATH, query, body: { product_line: 'membership' }, headers, fetchImpl, timeoutMs })
        .catch(() => ({ resp: { ok: false }, json: null })),
    ]);
    const { resp, json } = summaryRes;
    if (!resp.ok) return { ok: false, error: `quota upstream HTTP ${resp.status}` };
    if (!json || typeof json !== 'object') return { ok: false, error: 'invalid quota response' };
    if (json.code != null && json.code !== 0) return { ok: false, error: `quota upstream code ${json.code}: ${String(json.msg || json.message || '').slice(0, 120)}` };
    const parsed = parseQuotaSummary(json);
    if (!parsed) return { ok: false, error: 'empty quota response' };
    const balance = balanceRes?.json && balanceRes.json.code === 0 ? parseQuotaBalance(balanceRes.json) : null;
    if (balance) {
      parsed.balance = balance;
      parsed.totals = {
        remainingAmount: balance.totalRemaining,
        totalAmount: balance.totalAmount,
        usedAmount: balance.usedAmount,
      };
    } else {
      parsed.balance = null;
    }
    return { ok: true, ...parsed };
  } catch (err) {
    const msg = String(err?.name === 'TimeoutError' ? 'quota request timed out' : (err?.message || err || 'quota request failed'));
    return { ok: false, error: msg.slice(0, 200) };
  }
}

/** 给路由/保活使用的轻量额度快照：总剩余 + 最早到期时间（用于临期额度优先）。 */
export function summarizeQuotaForRouting(quota, nowMs = Date.now()) {
  if (!quota || quota.ok !== true) return { ok: false, totalRemaining: null, expiringAt: null };
  const rawTotal = quota?.balance?.totalRemaining ?? quota?.totals?.remainingAmount ?? null;
  const n = Number(rawTotal);
  const totalRemaining = Number.isFinite(n) && n >= 0 ? n : null;
  if (totalRemaining === null) return { ok: false, totalRemaining: null, expiringAt: null };
  let earliest = null;
  const consider = (iso) => {
    if (!iso) return;
    const ms = Date.parse(String(iso));
    if (!Number.isFinite(ms) || ms <= nowMs) return;
    if (earliest === null || ms < earliest) earliest = ms;
  };
  const groups = Array.isArray(quota?.balance?.groups) ? quota.balance.groups : [];
  for (const group of groups) {
    for (const item of Array.isArray(group?.items) ? group.items : []) {
      if (Number(item?.remainingAmount) > 0) consider(item?.endTime);
    }
  }
  if (quota?.subscription?.isTrialing === true) consider(quota.subscription.trialEndTime);
  return {
    ok: true,
    totalRemaining,
    expiringAt: earliest === null ? null : new Date(earliest).toISOString(),
  };
}

/** 读取账号每日签到状态（只读，仅手动刷新）。 */
export async function fetchDailyCheckin({ account, cookieHeader, identity, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 15000, baseUrl = 'https://www.doubao.com' } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'fetch is not available' };
  let http;
  try { http = metadataHttp({ account, cookieHeader, identity, env, referer: 'https://www.doubao.com/chat/' }); }
  catch (err) { return { ok: false, error: String(err?.message || err).slice(0, 200) }; }
  if (http.error) return { ok: false, error: http.error };
  try {
    const { resp, json } = await postDoubao({
      baseUrl, path: CHECKIN_DETAIL_PATH, query: http.query,
      body: { campaign_group_code: CAMPAIGN_GROUP },
      headers: http.headers, fetchImpl, timeoutMs,
    });
    if (!resp.ok) return { ok: false, error: `checkin upstream HTTP ${resp.status}` };
    if (!json || typeof json !== 'object') return { ok: false, error: 'invalid checkin response' };
    return parseCheckinDetail(json);
  } catch (err) {
    const msg = String(err?.name === 'TimeoutError' ? 'checkin request timed out' : (err?.message || err || 'checkin request failed'));
    return { ok: false, error: msg.slice(0, 200) };
  }
}

/**
 * 执行每日签到（写操作）。仅在后台用户明确点击「立即签到」并确认后调用。
 * 已签到会直接返回 state:'already'，不会重复领取。
 */
export async function claimDailyCheckin({ account, cookieHeader, identity, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 15000, baseUrl = 'https://www.doubao.com' } = {}) {
  const status = await fetchDailyCheckin({ account, cookieHeader, identity, env, fetchImpl, timeoutMs, baseUrl });
  if (!status.ok) return status;
  if (status.checkedInToday) return { ok: true, state: 'already', ...status };
  let http;
  try { http = metadataHttp({ account, cookieHeader, identity, env, referer: 'https://www.doubao.com/chat/' }); }
  catch (err) { return { ok: false, error: String(err?.message || err).slice(0, 200) }; }
  if (http.error) return { ok: false, error: http.error };
  try {
    const { resp, json } = await postDoubao({
      baseUrl, path: CHECKIN_CLAIM_PATH, query: http.query,
      body: { scene: CAMPAIGN_GROUP },
      headers: http.headers, fetchImpl, timeoutMs,
    });
    if (!resp.ok) return { ok: false, error: `checkin claim HTTP ${resp.status}` };
    if (!json || typeof json !== 'object') return { ok: false, error: 'invalid checkin claim response' };
    const code = Number(json.code);
    if (code === LOGIN_INVALID) return { ok: false, code, authInvalid: true, error: '豆包登录态已失效（Cookie 过期）' };
    if (code === NO_ACTIVITY) return { ok: false, code, noTask: true, error: '该账号当前没有可领取的签到活动' };
    if (Number.isFinite(code) && code !== 0) {
      return { ok: false, code, error: `签到返回异常 ${code}: ${String(json.msg || json.message || '').slice(0, 120)}` };
    }
    const d = json.data && typeof json.data === 'object' ? json.data : {};
    if (d.idempotent === true) return { ok: true, state: 'already', ...status };
    const rewardAmount = num(d.reward_amount) || status.rewardAmount;
    return { ok: true, state: 'signed', rewardAmount, checkedInToday: true };
  } catch (err) {
    const msg = String(err?.name === 'TimeoutError' ? 'checkin claim request timed out' : (err?.message || err || 'checkin claim failed'));
    return { ok: false, error: msg.slice(0, 200) };
  }
}
