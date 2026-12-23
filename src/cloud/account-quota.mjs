// 读取豆包账号的订阅、额度与每日签到状态（仅后台显式刷新时调用，不自动轮询）。
// 请求身份必须来自账号扫码绑定的客户端身份，禁止内置假设备/旧版本号。
import crypto from 'node:crypto';
import { buildAccountMetadataHeaders, buildAccountMetadataQuery, resolveAccountRequestContext } from './account-request.mjs';
import { createSigner } from './signer.mjs';
import { claimCheckinViaClientRunner, hasClientRunnerForAccount } from './client-checkin.mjs';
// 额度摘要：/alice/commerce/sale/subscription/quota/summary/
// 额度总数与分项：/alice/commerce/sale/subscription/quota_balance/detail/
// 每日签到：/alice/ug/campaign/v3/detail/ 与 /alice/ug/campaign/landing/checkin
const QUOTA_PATH = '/alice/commerce/sale/subscription/quota/summary/';
const BALANCE_PATH = '/alice/commerce/sale/subscription/quota_balance/detail/';
const CHECKIN_DETAIL_PATH = '/alice/ug/campaign/v3/detail/';
const CHECKIN_LANDING_PATH = '/alice/ug/campaign/landing/get';
const CAMPAIGN_GROUP = 'pc_incentive_task_mvp_v3';
const CAMPAIGN_AID = '1044603'; // 豆包工作桌面端活动业务线；497858 是另一条产品线，会返回 campaign not found
const LOGIN_INVALID = 710012001;
const CLAIM_SYSTEM_ERROR = 710010702; // 上游系统错误码（风控/签名校验失败等）；不是「无活动」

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
  const task = tasks.find((t) => t && (
    t.task_kind === 'daily_signin'
    || t.campaign_code === 'daily_signin'
    || /daily_signin/i.test(String(t.task_kind || ''))
  ));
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

/** 解析 landing/get 里的「立即签到」卡片：只有卡片和签到按钮同时存在才算今日可领。 */
export function parseLandingCheckinCard(payload) {
  const code = Number(payload?.code);
  if (!Number.isFinite(code) || code !== 0) {
    return { ok: false, code: Number.isFinite(code) ? code : null, hasCard: false, claimable: false, buttonLabel: '' };
  }
  const cards = Array.isArray(payload?.data?.landing_cards) ? payload.data.landing_cards : [];
  const card = cards.find((c) => c && (
    c.card_code === 'daily_signin' || c.task_code === 'daily_signin' || /daily_signin/i.test(String(c.card_code || c.task_code || ''))
  ));
  if (!card) return { ok: true, hasCard: false, claimable: false, buttonLabel: '' };
  const buttons = Array.isArray(card.buttons) ? card.buttons : [];
  const button = buttons.find((b) => b && (b.button_id === 'checkin' || /立即签到/.test(String(b.content || ''))));
  return {
    ok: true,
    hasCard: true,
    claimable: Boolean(button),
    buttonLabel: button ? String(button.content || '立即签到') : '',
  };
}

const CHECKIN_PATH = '/alice/ug/campaign/landing/checkin';

/**
 * 纯 HTTP 脱机签到：不启动浏览器、不连客户端。用 DCD 现有 bdms 签名器生成 a_bogus，
 * 按桌面客户端活动页的真实请求体 { scene: campaign_group_code } 提交。
 * 请求体里的 biz_params / AgwCommonParam 在页面调用 DailyCheckIn 时并未传入，
 * JSON 序列化后只有 scene；AgwCommonParam 只用于其他活动接口。
 */
export async function claimCheckinOffline({ account, cookieHeader, identity, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 15000, baseUrl = 'https://www.doubao.com' } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'fetch is not available' };
  let http;
  try {
    http = metadataHttp({
      account, cookieHeader, identity, env,
      referer: 'https://www.doubao.com/pc/agent-explore',
      origin: 'https://www.doubao.com',
    });
  } catch (err) { return { ok: false, error: String(err?.message || err).slice(0, 200) }; }
  if (http.error) return { ok: false, error: http.error };
  const params = new URLSearchParams(http.query);
  if (!params.get('web_tab_id')) {
    params.set('web_tab_id', String(account?.identity?.webTabId || identity?.webTabId || crypto.randomUUID()));
  }
  const query = params.toString();
  const body = JSON.stringify({ scene: CAMPAIGN_GROUP });
  const platform = String(account?.identity?.platform || identity?.platform || '').toLowerCase().startsWith('mac') ? 'mac' : 'windows';
  let signer;
  try {
    signer = await createSigner({ platform, ua: http.headers['user-agent'] });
    const signed = await signer.sign(CHECKIN_PATH + '?' + query, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    const target = /^https?:\/\//.test(signed.url)
      ? signed.url
      : String(baseUrl).replace(/\/$/, '') + signed.url;
    const resp = await fetchImpl(target, {
      method: 'POST',
      headers: { ...http.headers, ...signed.headers, cookie: http.cookieHeader },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* handled below */ }
    if (!resp.ok) return { ok: false, error: `checkin upstream HTTP ${resp.status}` };
    if (!json || typeof json !== 'object') return { ok: false, error: 'invalid checkin response' };
    const code = Number(json.code ?? json.status_code);
    if (Number.isFinite(code) && code !== 0) {
      if (code === LOGIN_INVALID) {
        return { ok: false, code, authInvalid: true, error: String(json.msg || json.message || '豆包登录态已失效（Cookie 过期）').slice(0, 120) };
      }
      if (code === CLAIM_SYSTEM_ERROR) {
        return { ok: false, code, claimRejected: true, error: '签到提交被上游拒绝（710010702）' };
      }
      return { ok: false, code: Number.isFinite(code) ? code : null, error: String(json.msg || json.message || '签到失败').slice(0, 160) };
    }
    const data = json.data && typeof json.data === 'object' ? json.data : {};
    if (data.checked_in !== true) return { ok: false, state: 'failed', error: '签到接口未返回 checked_in' };
    return {
      ok: true,
      state: data.idempotent === true ? 'already' : 'signed',
      checkedInToday: true,
      idempotent: data.idempotent === true,
      rewardAmount: num(data.reward_amount),
      checkinDate: data.checkin_date ? String(data.checkin_date) : null,
      continuousDays: num(data.continuous_days) || null,
    };
  } catch (err) {
    return { ok: false, state: 'failed', error: String(err?.name === 'TimeoutError' ? '签到请求超时' : (err?.message || err || '签到失败')).slice(0, 200) };
  } finally {
    try { signer?.close(); } catch { /* ignore */ }
  }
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

function metadataHttp({ account, cookieHeader, identity, env = process.env, referer, origin, campaign = false } = {}) {
  const ctx = resolveAccountRequestContext({ account, cookieHeader, identity, env });
  if (!ctx.cookieHeader) return { error: 'missing account cookie' };
  if (!ctx.identity) return { error: 'missing account identity' };
  const built = buildAccountMetadataQuery({ account, cookieHeader, identity, env });
  let query = built.query;
  if (campaign) {
    // 签到活动属于豆包工作桌面端（aid=1044603）；且活动页请求必须带本次 web_tab_id，
    // 缺它或缺 device_id 时详情报 campaign not found，会被误判成「无活动」。
    const params = new URLSearchParams(query);
    params.set('aid', CAMPAIGN_AID);
    params.set('real_aid', CAMPAIGN_AID);
    params.set('doubao_device_platform', 'desktop');
    params.set('web_platform', 'desktop');
    if (!params.get('web_tab_id')) params.set('web_tab_id', crypto.randomUUID());
    query = params.toString();
  }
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
  try { http = metadataHttp({ account, cookieHeader, identity, env, referer: 'https://www.doubao.com/pc/agent-explore', campaign: true }); }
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
    const status = parseCheckinDetail(json);
    if (!status.ok) return status;
    if (status.checkedInToday) {
      return { ...status, claimable: false, cardPresent: false, buttonLabel: '', eligibility: 'checked' };
    }
    // 只读判断今天到底有没有「立即签到」按钮：detail 有任务不等于今天可领。
    try {
      const landing = await postDoubao({
        baseUrl, path: CHECKIN_LANDING_PATH, query: http.query,
        body: { scene: CAMPAIGN_GROUP, target_card_group_id: '' },
        headers: http.headers, fetchImpl, timeoutMs,
      });
      if (!landing.resp.ok || !landing.json || typeof landing.json !== 'object') {
        return { ...status, claimable: null, cardPresent: false, buttonLabel: '', eligibility: 'unknown', landingError: `landing HTTP ${landing.resp.status}` };
      }
      const card = parseLandingCheckinCard(landing.json);
      return {
        ...status,
        claimable: card.ok ? card.claimable === true : null,
        cardPresent: card.hasCard === true,
        buttonLabel: card.buttonLabel || '',
        eligibility: card.ok ? (card.claimable ? 'claimable_desktop' : 'unavailable') : 'unknown',
      };
    } catch (err) {
      return { ...status, claimable: null, cardPresent: false, buttonLabel: '', eligibility: 'unknown', landingError: String(err?.message || err).slice(0, 120) };
    }
  } catch (err) {
    const msg = String(err?.name === 'TimeoutError' ? 'checkin request timed out' : (err?.message || err || 'checkin request failed'));
    return { ok: false, error: msg.slice(0, 200) };
  }
}

/**
 * 读取每日签到状态并自动领取：
 * - 先只读查询 detail + landing；已签到直接返回 already，暂不可领返回 unavailable；
 * - 可签时优先调用客户端签到 runner（Mac dcd_runner.py → Playwright 点「立即签到」，正统链路）；
 * - 没配 runner 的账号再退回纯 HTTP 脱机签名（DCD bdms SDK 生成 a_bogus；landing/checkin 易被 710010702 拦）；
 * - 可通过 clientClaimImpl / offlineClaimImpl 注入替身（测试）；传 null 可禁用对应驱动。
 */
export async function claimDailyCheckin({
  account, cookieHeader, identity, env = process.env,
  fetchImpl = globalThis.fetch, timeoutMs = 15000, baseUrl = 'https://www.doubao.com',
  clientClaimImpl = null,
  offlineClaimImpl = claimCheckinOffline,
} = {}) {
  const status = await fetchDailyCheckin({ account, cookieHeader, identity, env, fetchImpl, timeoutMs, baseUrl });
  if (!status.ok) return status;
  if (status.checkedInToday) return { ok: true, state: 'already', ...status };
  if (status.claimable === false) {
    return {
      ok: false, state: 'unavailable', checkedInToday: false,
      claimable: false, eligibility: 'unavailable',
      error: '今日没有可领取的签到按钮（活动未开放或暂不可领）',
    };
  }
  // 驱动选择：显式注入 > 已配置客户端 runner 的账号（正统：Mac 客户端凭据 + 页面点击） > 纯 HTTP 脱机。
  let claimImpl = typeof clientClaimImpl === 'function' ? clientClaimImpl : null;
  let driverName = claimImpl ? 'client-runner' : '';
  if (!claimImpl && hasClientRunnerForAccount(account, env)) {
    claimImpl = claimCheckinViaClientRunner;
    driverName = 'client-runner';
  }
  if (!claimImpl && typeof offlineClaimImpl === 'function') { claimImpl = offlineClaimImpl; driverName = 'offline-http'; }
  if (typeof claimImpl !== 'function') {
    return { ok: false, state: 'driver_unavailable', error: '签到驱动未启用，无法自动领取；今日状态已保留' };
  }
  let offline;
  try {
    offline = await claimImpl({ account, cookieHeader, identity, env, fetchImpl, timeoutMs, baseUrl });
  } catch (err) {
    return { ok: false, error: `脱机签到异常: ${String(err?.message || err).slice(0, 160)}` };
  }
  if (!offline || typeof offline !== 'object') {
    return { ok: false, state: 'failed', error: '脱机签到返回无效结果' };
  }
  if (offline.ok === true) {
    if (offline.state === 'already') {
      return { ok: true, state: 'already', ...status, checkedInToday: true, rewardAmount: offline.rewardAmount ?? status.rewardAmount ?? null };
    }
    const rewardAmount = num(offline.rewardAmount) || status.rewardAmount;
    return { ok: true, state: 'signed', rewardAmount, checkedInToday: true, offline: true, checkinDate: offline.checkinDate || null, continuousDays: offline.continuousDays || null };
  }
  if (offline.authInvalid === true) {
    return { ok: false, code: offline.code ?? LOGIN_INVALID, authInvalid: true, error: String(offline.error || '豆包登录态已失效（Cookie 过期）').slice(0, 160) };
  }
  if (offline.claimRejected === true) {
    return { ok: false, code: offline.code ?? CLAIM_SYSTEM_ERROR, claimRejected: true, error: String(offline.error || '签到提交被上游拒绝').slice(0, 160) };
  }
  return { ok: false, code: offline.code, state: offline.state || 'failed', error: String(offline.error || '脱机签到失败').slice(0, 160) };
}
