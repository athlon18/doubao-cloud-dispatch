// WorkBuddy HTTP 客户端：签到状态/领取/余额、插件账号与令牌续期。
// 所有请求依赖注入的 fetchImpl，便于契约测试；错误统一转成带 code 的 WorkBuddyError。
import crypto from 'node:crypto';
import { WORKBUDDY_CODES, WORKBUDDY_ENDPOINTS, productForRegion } from './constants.mjs';
import { safeSnippet } from './redact.mjs';

export class WorkBuddyError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'WorkBuddyError';
    this.code = code;
    if (extra.apiCode !== undefined) this.apiCode = Number(extra.apiCode);
  }
}

function timeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 30000));
  }
  return undefined;
}

function pickField(src, ...keys) {
  for (const key of keys) {
    const value = src?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
}

function unwrapData(json) {
  return json?.data && typeof json.data === 'object' ? json.data : json;
}

function readBool(src, ...keys) {
  for (const key of keys) {
    if (src && src[key] === true) return true;
    if (src && src[key] === 1) return true;
  }
  return false;
}

function readNum(src, ...keys) {
  for (const key of keys) {
    const n = Number(src?.[key]);
    if (Number.isFinite(n) && src?.[key] !== '' && src?.[key] !== null && src?.[key] !== undefined) return n;
  }
  return 0;
}

export function normalizeExpiry(value, inSeconds, nowMs = Date.now()) {
  if (value !== undefined && value !== null && value !== '') {
    if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) {
        // 小于 1e11 按秒处理（2001 年之前的毫秒时间戳不存在），否则按毫秒。
        const ms = n < 1e11 ? n * 1000 : n;
        return new Date(ms).toISOString();
      }
    } else {
      const ms = Date.parse(String(value));
      if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString();
    }
  }
  const sec = Number(inSeconds);
  if (Number.isFinite(sec) && sec > 0) return new Date(nowMs + sec * 1000).toISOString();
  return '';
}

export function normalizeTokenBundle(input, nowMs = Date.now()) {
  const src = input && typeof input === 'object' ? input : {};
  const accessToken = String(pickField(src, 'accessToken', 'access_token', 'token') || '');
  const refreshToken = String(pickField(src, 'refreshToken', 'refresh_token') || '');
  return {
    accessToken,
    refreshToken,
    domain: String(pickField(src, 'domain', 'apiDomain', 'api_domain') || ''),
    tokenType: String(pickField(src, 'tokenType', 'token_type', 'type') || ''),
    expiresAt: normalizeExpiry(pickField(src, 'expiresAt', 'expires_at'), pickField(src, 'expiresIn', 'expires_in'), nowMs),
    refreshExpiresAt: normalizeExpiry(
      pickField(src, 'refreshExpiresAt', 'refresh_expires_at'),
      pickField(src, 'refreshExpiresIn', 'refresh_expires_in'),
      nowMs,
    ),
  };
}

function clientHeaders(product) {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Product': 'SaaS',
    'X-Product-Code': product.productCode,
    'X-IDE-Type': 'WorkBuddy',
    'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Version': product.appVersion,
    'X-Private-Data': 'true',
    'User-Agent': product.userAgent,
  };
}

export function workbuddyHeaders(credential, product) {
  const headers = {
    Authorization: `Bearer ${credential.access_token}`,
    ...clientHeaders(product),
    'X-Domain': credential.domain || product.apiDomain,
  };
  if (credential.user_id) headers['X-User-Id'] = String(credential.user_id);
  if (credential.enterprise_id) {
    headers['X-Enterprise-Id'] = String(credential.enterprise_id);
    headers['X-Tenant-Id'] = String(credential.enterprise_id);
  }
  return headers;
}

export function anonWorkbuddyHeaders(product, extra = {}) {
  return {
    ...clientHeaders(product),
    'X-Domain': product.apiDomain,
    'X-No-Authorization': 'true',
    'X-No-User-Id': 'true',
    'X-No-Enterprise-Id': 'true',
    'X-No-Department-Info': 'true',
    ...extra,
  };
}

async function requestJson(url, { method = 'GET', headers, body, fetchImpl = globalThis.fetch, timeoutMs = 30000 } = {}) {
  const signal = timeoutSignal(timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      method,
      headers,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_NETWORK', `连不上 ${new URL(url).host}：${error?.message || error}`);
  }
  const text = typeof response.text === 'function' ? await response.text() : '';
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { response, text, json };
}

async function postJson(product, credential, pathname, body = {}, { fetchImpl = globalThis.fetch, timeoutMs = 30000 } = {}) {
  let result;
  try {
    result = await requestJson(`${product.endpoint}${pathname}`, {
      method: 'POST', headers: workbuddyHeaders(credential, product), body, fetchImpl, timeoutMs,
    });
  } catch (error) {
    if (error instanceof WorkBuddyError) {
      throw new WorkBuddyError('WORKBUDDY_NETWORK', `连不上 ${product.apiDomain}：${error.message.replace(/^连不上 [^：]+：/, '')}`);
    }
    throw error;
  }
  const { response, text, json } = result;
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new WorkBuddyError('WORKBUDDY_AUTH', `登录已失效（HTTP ${response.status}），请重新登录或更新访问令牌`);
    }
    throw new WorkBuddyError('WORKBUDDY_HTTP', `HTTP ${response.status}：${safeSnippet(text, 120)}`);
  }
  if (!json || typeof json !== 'object') {
    throw new WorkBuddyError('WORKBUDDY_BAD_RESPONSE', '返回无法解析（多半是认证头不对，服务端回了 HTML）');
  }
  return json;
}

export async function fetchWorkBuddyStatus(product, credential, opts = {}) {
  const json = await postJson(product, credential, WORKBUDDY_ENDPOINTS.checkinStatus, {}, opts);
  const code = Number(json.code);
  if (code === WORKBUDDY_CODES.noQualification || code === WORKBUDDY_CODES.activityEnded) {
    return {
      active: false, todayCheckedIn: false, inactive: true,
      streakDays: 0, cumulativeDays: 0, dailyCredit: 0, todayCredit: 0, totalCredits: 0,
      activityName: '', activityTheme: '', season: 0, checkinDates: [], startTime: '', endTime: '',
      bonusCredit: 0, tomorrowCredit: 0, isStreakDay: false, nextStreakDay: 0,
      streakBonusDays: 0, streakBonusCredit: 0, weekCheckinDays: 0, weekProgress: [],
      claimButtonText: '', actionButton: null,
      message: String(json.msg || json.message || '当前无签到活动'),
    };
  }
  if (code !== 0) {
    throw new WorkBuddyError('WORKBUDDY_API', String(json.msg || json.message || `查询签到状态失败（code ${code}）`), { apiCode: code });
  }
  const data = unwrapData(json);
  const obj = data && typeof data === 'object' ? data : {};
  const actionRaw = obj.action_button || obj.actionButton;
  const weekRaw = obj.week_progress || obj.weekProgress;
  return {
    active: readBool(obj, 'active'),
    todayCheckedIn: readBool(obj, 'today_checked_in', 'todayCheckedIn'),
    streakDays: readNum(obj, 'streak_days', 'streakDays'),
    cumulativeDays: readNum(obj, 'cumulative_days', 'cumulativeDays'),
    dailyCredit: readNum(obj, 'daily_credit', 'dailyCredit'),
    todayCredit: readNum(obj, 'today_credit', 'todayCredit'),
    totalCredits: readNum(obj, 'total_credits', 'totalCredits'),
    activityName: String(pickField(obj, 'activity_name', 'activityName') || ''),
    activityTheme: String(pickField(obj, 'theme_name', 'themeName') || ''),
    season: readNum(obj, 'season'),
    checkinDates: Array.isArray(obj.checkin_dates || obj.checkinDates) ? (obj.checkin_dates || obj.checkinDates).map(String) : [],
    startTime: String(pickField(obj, 'start_time', 'startTime') || ''),
    endTime: String(pickField(obj, 'end_time', 'endTime') || ''),
    bonusCredit: readNum(obj, 'bonus_credit', 'bonusCredit'),
    tomorrowCredit: readNum(obj, 'tomorrow_credit', 'tomorrowCredit'),
    isStreakDay: readBool(obj, 'is_streak_day', 'isStreakDay'),
    nextStreakDay: readNum(obj, 'next_streak_day', 'nextStreakDay'),
    streakBonusDays: readNum(obj, 'streak_bonus_days', 'streakBonusDays'),
    streakBonusCredit: readNum(obj, 'streak_bonus_credit', 'streakBonusCredit'),
    weekCheckinDays: readNum(obj, 'week_checkin_days', 'weekCheckinDays'),
    weekProgress: Array.isArray(weekRaw) ? weekRaw.map(Boolean) : [],
    claimButtonText: String(pickField(obj, 'claim_button_text', 'claimButtonText') || ''),
    actionButton: actionRaw && typeof actionRaw === 'object' ? {
      show: actionRaw.show === true,
      text: String(actionRaw.text || ''),
      action: String(actionRaw.action || ''),
    } : null,
  };
}

function extractBalancePackages(obj) {
  const response = obj?.Response && typeof obj.Response === 'object' ? obj.Response : obj;
  const data = response?.Data && typeof response.Data === 'object' ? response.Data : response;
  const candidates = [
    data?.Accounts, data?.accounts, data?.packages, data?.Packages,
    data?.PackageList, data?.packageList, obj?.Accounts, obj?.accounts,
  ];
  for (const list of candidates) {
    if (Array.isArray(list)) return { list, totalDosage: readNum(data, 'TotalDosage', 'totalDosage') || readNum(obj, 'TotalDosage', 'totalDosage') };
  }
  return { list: [], totalDosage: 0 };
}

export async function fetchWorkBuddyBalance(product, credential, opts = {}) {
  const json = await postJson(product, credential, WORKBUDDY_ENDPOINTS.userResource, {}, opts);
  const code = Number(json.code);
  if (code !== 0) {
    throw new WorkBuddyError('WORKBUDDY_API', String(json.msg || json.message || `查询余额失败（code ${code}）`), { apiCode: code });
  }
  const { list, totalDosage } = extractBalancePackages(unwrapData(json));
  let remaining = 0;
  let total = 0;
  const packages = [];
  for (const pkg of list) {
    const rem = readNum(pkg, 'CycleCapacityRemain', 'cycleCapacityRemain', 'CapacityRemain', 'capacityRemain', 'remaining', 'Remaining');
    const size = readNum(pkg, 'CycleCapacitySize', 'cycleCapacitySize', 'CapacitySize', 'capacitySize', 'total', 'Total');
    const used = readNum(pkg, 'CycleCapacityUsed', 'cycleCapacityUsed', 'CapacityUsed', 'capacityUsed', 'used');
    if (list.length && pkg && typeof pkg === 'object') {
      remaining += rem;
      total += size || rem + used;
      packages.push({
        name: String(pickField(pkg, 'PackageName', 'packageName', 'Name', 'name') || '资源包'),
        remaining: rem,
        total: size || rem + used,
        used,
        cycle_start: String(pickField(pkg, 'CycleStartTime', 'cycleStartTime', 'StartTime', 'startTime') || ''),
        cycle_end: String(pickField(pkg, 'CycleEndTime', 'cycleEndTime', 'EndTime', 'endTime') || ''),
        status: String(pickField(pkg, 'Status', 'status') || ''),
      });
    }
  }
  return { remaining, total, count: list.length, totalDosage, packages: packages.slice(0, 12) };
}

export async function claimWorkBuddyCheckin(product, credential, opts = {}) {
  const json = await postJson(product, credential, WORKBUDDY_ENDPOINTS.dailyCheckin, {}, opts);
  const code = Number(json.code);
  const message = String(json.msg || json.message || '');
  if (code === WORKBUDDY_CODES.alreadyClaimed || code === WORKBUDDY_CODES.alreadyClaimedAlt) {
    return { state: 'already', message: message || '今天已签到', credit: 0, streakDays: 0 };
  }
  if (code === WORKBUDDY_CODES.noQualification || code === WORKBUDDY_CODES.activityEnded) {
    return { state: 'inactive', message: message || '当前无领取资格', credit: 0, streakDays: 0 };
  }
  if (code !== 0) {
    throw new WorkBuddyError('WORKBUDDY_API', message || `领取失败（code ${code}）`, { apiCode: code });
  }
  const data = unwrapData(json);
  const obj = data && typeof data === 'object' ? data : {};
  return {
    state: 'signed',
    message: message || '领取成功',
    credit: readNum(obj, 'credit', 'today_credit', 'todayCredit') || readNum(json, 'credit'),
    streakDays: readNum(obj, 'streak_days', 'streakDays'),
  };
}

async function callLoginJson(fetchImpl, url, { method = 'GET', headers, body, timeoutMs = 20000 } = {}) {
  const res = await requestJson(url, { method, headers, body, fetchImpl, timeoutMs });
  return { ok: Boolean(res.response.ok), status: Number(res.response.status), json: res.json, text: res.text };
}

export async function requestWorkBuddyAuthState(product, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const url = `${product.endpoint}${WORKBUDDY_ENDPOINTS.authState}?platform=${encodeURIComponent(product.platform)}`;
  let res;
  try {
    res = await callLoginJson(fetchImpl, url, { method: 'POST', headers: anonWorkbuddyHeaders(product), body: {}, timeoutMs });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_LOGIN_NETWORK', `连不上 ${product.apiDomain}：${error?.message || error}`);
  }
  if (!res.ok || !res.json) {
    const msg = res.json ? (res.json.msg || res.json.message || '') : safeSnippet(res.text, 100);
    throw new WorkBuddyError('WORKBUDDY_LOGIN_STATE', `申请登录状态失败（HTTP ${res.status}）${msg ? `：${msg}` : ''}`);
  }
  const data = unwrapData(res.json);
  const state = String(pickField(data, 'state') || '');
  const authUrl = String(pickField(data, 'authUrl', 'auth_url') || '');
  if (!state) throw new WorkBuddyError('WORKBUDDY_LOGIN_STATE', '服务端没返回 state，登录流程无法继续');
  if (!authUrl) throw new WorkBuddyError('WORKBUDDY_LOGIN_STATE', '服务端没返回授权地址');
  return { state, authUrl };
}

export function decorateWorkBuddyAuthUrl(authUrl, product) {
  if (!product?.appendSessionParams) return authUrl;
  try {
    const url = new URL(authUrl);
    if (product.appVersion || product.pluginVersion) url.searchParams.set('version', product.appVersion || product.pluginVersion);
    url.searchParams.set('loginSessionId', crypto.randomUUID());
    return url.toString();
  } catch {
    return authUrl;
  }
}

export async function pollWorkBuddyToken(product, state, { fetchImpl = globalThis.fetch, timeoutMs = 20000, nowMs = Date.now() } = {}) {
  const url = `${product.endpoint}${WORKBUDDY_ENDPOINTS.authToken}?state=${encodeURIComponent(state)}`;
  let res;
  try {
    res = await callLoginJson(fetchImpl, url, {
      headers: anonWorkbuddyHeaders(product, { 'X-No-Authorization': 'true' }),
      timeoutMs,
    });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_LOGIN_NETWORK', `连接授权服务失败：${error?.message || error}`);
  }
  if (res.ok && res.json) {
    const data = unwrapData(res.json);
    const token = normalizeTokenBundle(data && typeof data === 'object' ? data : {}, nowMs);
    if (token.accessToken) return { status: 'ready', token };
    const code = Number(res.json.code ?? res.json.errorCode);
    if (code === WORKBUDDY_CODES.tokenNotReady || code === 0) return { status: 'pending' };
    throw new WorkBuddyError('WORKBUDDY_LOGIN_TOKEN', `取令牌失败（code ${code}）：${safeSnippet(res.json.msg || res.json.message || '', 120)}`);
  }
  const code = Number(res.json?.code ?? res.json?.errorCode);
  if (code === WORKBUDDY_CODES.tokenNotReady) return { status: 'pending' };
  throw new WorkBuddyError('WORKBUDDY_LOGIN_TOKEN', `取令牌失败（HTTP ${res.status}${Number.isFinite(code) && code ? ` code ${code}` : ''}）`);
}

export async function refreshWorkBuddyToken(product, credential, { fetchImpl = globalThis.fetch, timeoutMs = 30000, nowMs = Date.now() } = {}) {
  const refreshToken = String(credential?.refresh_token || '').trim();
  if (!refreshToken) throw new WorkBuddyError('WORKBUDDY_NO_REFRESH', '账号缺少刷新令牌，无法续期，请重新登录');
  const headers = {
    ...clientHeaders(product),
    'X-Domain': credential.domain || product.apiDomain,
    'X-Refresh-Token': refreshToken,
    'X-Auth-Refresh-Source': 'plugin',
  };
  if (credential.enterprise_id) {
    headers['X-Enterprise-Id'] = String(credential.enterprise_id);
    headers['X-Tenant-Id'] = String(credential.enterprise_id);
  }
  let res;
  try {
    res = await callLoginJson(fetchImpl, `${product.endpoint}${WORKBUDDY_ENDPOINTS.tokenRefresh}`, {
      method: 'POST', headers, body: {}, timeoutMs,
    });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_NETWORK', `令牌续期请求失败：${error?.message || error}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new WorkBuddyError('WORKBUDDY_AUTH', `刷新令牌已失效（HTTP ${res.status}），请重新登录`);
  }
  if (!res.ok) {
    throw new WorkBuddyError('WORKBUDDY_HTTP', `令牌续期失败（HTTP ${res.status}）：${safeSnippet(res.text, 120)}`);
  }
  const code = Number(res.json?.code ?? 0);
  if (code !== 0) {
    const errCode = code === 1001 || code === 10001 ? 'WORKBUDDY_AUTH' : 'WORKBUDDY_API';
    throw new WorkBuddyError(errCode, String(res.json?.msg || res.json?.message || `刷新令牌失败（code ${code}）`), { apiCode: code });
  }
  const data = unwrapData(res.json || {});
  const token = normalizeTokenBundle(data && typeof data === 'object' ? data : {}, nowMs);
  if (!token.accessToken) throw new WorkBuddyError('WORKBUDDY_BAD_RESPONSE', '刷新令牌响应缺少 accessToken');
  if (!token.refreshToken) token.refreshToken = refreshToken;
  return token;
}

function normalizeLoginAccount(obj) {
  const src = obj && typeof obj === 'object' ? obj : {};
  return {
    userId: String(pickField(src, 'userId', 'user_id', 'uid') || ''),
    enterpriseId: String(pickField(src, 'enterpriseId', 'enterprise_id', 'tenantId', 'tenant_id') || ''),
    enterpriseName: String(pickField(src, 'enterpriseName', 'enterprise_name', 'tenantName', 'tenant_name') || ''),
    nickname: String(pickField(src, 'nickname', 'name', 'userName', 'user_name') || ''),
    accountType: String(pickField(src, 'type', 'accountType', 'account_type') || ''),
    phoneNumber: String(pickField(src, 'phoneNumber', 'phone_number', 'phone') || ''),
    avatarUrl: String(pickField(src, 'avatarUrl', 'avatar_url', 'avatar') || ''),
    uin: String(pickField(src, 'uin') || ''),
    lastLogin: readBool(src, 'lastLogin', 'last_login'),
  };
}

export async function fetchWorkBuddyAccounts(product, credential, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  let res;
  try {
    res = await callLoginJson(fetchImpl, `${product.endpoint}${WORKBUDDY_ENDPOINTS.accounts}`, {
      headers: workbuddyHeaders(credential, product), timeoutMs,
    });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_NETWORK', `查询账号列表失败：${error?.message || error}`);
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new WorkBuddyError('WORKBUDDY_AUTH', `登录已失效（HTTP ${res.status}）`);
    throw new WorkBuddyError('WORKBUDDY_HTTP', `查询账号列表失败（HTTP ${res.status}）`);
  }
  const data = unwrapData(res.json || {});
  const list = Array.isArray(data?.accounts) ? data.accounts
    : (Array.isArray(data?.Accounts) ? data.Accounts : (Array.isArray(data) ? data : []));
  return list.map(normalizeLoginAccount);
}

export async function fetchWorkBuddyLoginAccount(product, state, token, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const url = `${product.endpoint}${WORKBUDDY_ENDPOINTS.loginAccount}?state=${encodeURIComponent(state)}`;
  let res;
  try {
    res = await callLoginJson(fetchImpl, url, {
      headers: {
        ...clientHeaders(product),
        'X-Domain': token.domain || product.apiDomain,
        Authorization: `Bearer ${token.accessToken}`,
        'X-No-User-Id': 'true',
        'X-No-Enterprise-Id': 'true',
      },
      timeoutMs,
    });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_LOGIN_NETWORK', `查询登录账号失败：${error?.message || error}`);
  }
  const code = Number(res.json?.code ?? res.json?.errorCode);
  if (!res.ok) {
    if (code === WORKBUDDY_CODES.accountNotReady) return { status: 'pending' };
    return { status: 'ready', account: {} };
  }
  if (res.json && code === WORKBUDDY_CODES.accountNotReady) return { status: 'pending' };
  const data = unwrapData(res.json || {});
  const obj = data?.account || data?.user || data || {};
  let account = normalizeLoginAccount(obj);
  // 登录信息缺字段时用 /v2/plugin/accounts 补齐企业、账号类型、手机号、头像与最后登录时间。
  if (!account.accountType || !account.nickname || !account.avatarUrl) {
    try {
      const list = await fetchWorkBuddyAccounts(product, {
        access_token: token.accessToken,
        domain: token.domain || '',
        user_id: account.userId,
        enterprise_id: account.enterpriseId,
      }, { fetchImpl, timeoutMs });
      const mine = list.find((a) => account.userId && a.userId === account.userId && a.lastLogin)
        || list.find((a) => account.userId && a.userId === account.userId)
        || list.find((a) => a.lastLogin)
        || list[0];
      if (mine) account = { ...mine, ...Object.fromEntries(Object.entries(account).filter(([, v]) => v !== '' && v !== false)) };
    } catch { /* 账号列表仅作补全，不阻塞登录 */ }
  }
  return { status: 'ready', account };
}

export function productForAccount(account) {
  return productForRegion(account?.region);
}
