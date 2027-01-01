// WorkBuddy HTTP 客户端：签到状态/领取/余额与插件授权登录流程。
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

function readBool(src, key) {
  return src && src[key] === true;
}

function readNum(src, key) {
  const n = Number(src?.[key]);
  return Number.isFinite(n) ? n : 0;
}

export function workbuddyHeaders(credential, product) {
  const headers = {
    Authorization: `Bearer ${credential.access_token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Domain': product.apiDomain,
    'X-Product': 'SaaS',
    'X-Product-Code': product.productCode,
    'User-Agent': product.userAgent,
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
    'X-Domain': product.apiDomain,
    'X-No-Authorization': 'true',
    'X-No-User-Id': 'true',
    'X-No-Enterprise-Id': 'true',
    'X-No-Department-Info': 'true',
    'User-Agent': product.userAgent,
    ...extra,
  };
}

async function postJson(product, credential, pathname, body = {}, { fetchImpl = globalThis.fetch, timeoutMs = 30000 } = {}) {
  const signal = timeoutSignal(timeoutMs);
  let response;
  try {
    response = await fetchImpl(`${product.endpoint}${pathname}`, {
      method: 'POST',
      headers: workbuddyHeaders(credential, product),
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    throw new WorkBuddyError('WORKBUDDY_NETWORK', `连不上 ${product.apiDomain}：${error?.message || error}`);
  }
  const text = typeof response.text === 'function' ? await response.text() : '';
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new WorkBuddyError('WORKBUDDY_AUTH', `登录已失效（HTTP ${response.status}），请重新登录或更新访问令牌`);
    }
    throw new WorkBuddyError('WORKBUDDY_HTTP', `HTTP ${response.status}：${safeSnippet(text, 120)}`);
  }
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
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
      streakDays: 0, dailyCredit: 0, todayCredit: 0, totalCredits: 0,
      activityName: '', message: String(json.msg || json.message || '当前无签到活动'),
    };
  }
  if (code !== 0) {
    throw new WorkBuddyError('WORKBUDDY_API', String(json.msg || json.message || `查询签到状态失败（code ${code}）`), { apiCode: code });
  }
  const data = unwrapData(json);
  const obj = data && typeof data === 'object' ? data : {};
  return {
    active: readBool(obj, 'active'),
    todayCheckedIn: readBool(obj, 'today_checked_in'),
    streakDays: readNum(obj, 'streak_days'),
    dailyCredit: readNum(obj, 'daily_credit'),
    todayCredit: readNum(obj, 'today_credit'),
    totalCredits: readNum(obj, 'total_credits'),
    activityName: typeof obj.activity_name === 'string' ? obj.activity_name : '',
  };
}

export async function fetchWorkBuddyBalance(product, credential, opts = {}) {
  const json = await postJson(product, credential, WORKBUDDY_ENDPOINTS.userResource, {}, opts);
  const code = Number(json.code);
  if (code !== 0) {
    throw new WorkBuddyError('WORKBUDDY_API', String(json.msg || json.message || `查询余额失败（code ${code}）`), { apiCode: code });
  }
  const data = unwrapData(json);
  const obj = data && typeof data === 'object' ? data : {};
  const packages = Array.isArray(obj.packages) ? obj.packages
    : (Array.isArray(obj.PackageList) ? obj.PackageList : []);
  let remaining = 0;
  for (const pkg of packages) {
    const v = Number(pkg?.CycleCapacityRemain ?? pkg?.cycleCapacityRemain ?? pkg?.remaining ?? 0);
    if (Number.isFinite(v)) remaining += v;
  }
  return { remaining, count: packages.length };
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
    credit: readNum(obj, 'credit') || readNum(obj, 'today_credit'),
    streakDays: readNum(obj, 'streak_days'),
  };
}

async function callLoginJson(fetchImpl, url, { method = 'GET', headers, timeoutMs = 20000 } = {}) {
  const signal = timeoutSignal(timeoutMs);
  try {
    const response = await fetchImpl(url, { method, headers, ...(signal ? { signal } : {}) });
    const text = typeof response.text === 'function' ? await response.text() : '';
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
    return { ok: Boolean(response.ok), status: Number(response.status), json, text };
  } catch (error) {
    return { ok: false, status: 0, json: null, text: '', networkError: String(error?.message || error) };
  }
}

export async function requestWorkBuddyAuthState(product, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const url = `${product.endpoint}${WORKBUDDY_ENDPOINTS.authState}?platform=${encodeURIComponent(product.platform || 'ide')}`;
  const res = await callLoginJson(fetchImpl, url, { method: 'POST', headers: anonWorkbuddyHeaders(product), timeoutMs });
  if (res.networkError) {
    throw new WorkBuddyError('WORKBUDDY_LOGIN_NETWORK', `连不上 ${product.apiDomain}：${res.networkError}`);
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
    if (product.pluginVersion) url.searchParams.set('version', product.pluginVersion);
    url.searchParams.set('loginSessionId', crypto.randomUUID());
    return url.toString();
  } catch {
    return authUrl;
  }
}

export async function pollWorkBuddyToken(product, state, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const url = `${product.endpoint}${WORKBUDDY_ENDPOINTS.authToken}?state=${encodeURIComponent(state)}`;
  const res = await callLoginJson(fetchImpl, url, {
    headers: { 'X-No-Authorization': 'true', 'User-Agent': product.userAgent },
    timeoutMs,
  });
  if (res.networkError) {
    throw new WorkBuddyError('WORKBUDDY_LOGIN_NETWORK', `连接授权服务失败：${res.networkError}`);
  }
  if (res.ok && res.json) {
    const data = unwrapData(res.json);
    const token = String(pickField(data, 'accessToken', 'access_token') || '');
    if (token) {
      return {
        status: 'ready',
        token: {
          accessToken: token,
          refreshToken: String(pickField(data, 'refreshToken', 'refresh_token') || ''),
          domain: String(pickField(data, 'domain') || ''),
          expiresAt: pickField(data, 'expiresAt', 'expires_at') || '',
        },
      };
    }
    const code = Number(res.json.code ?? res.json.errorCode);
    if (code === WORKBUDDY_CODES.tokenNotReady || code === 0) return { status: 'pending' };
    throw new WorkBuddyError('WORKBUDDY_LOGIN_TOKEN', `取令牌失败（code ${code}）：${safeSnippet(res.json.msg || res.json.message || '', 120)}`);
  }
  const code = Number(res.json?.code ?? res.json?.errorCode);
  if (code === WORKBUDDY_CODES.tokenNotReady) return { status: 'pending' };
  throw new WorkBuddyError('WORKBUDDY_LOGIN_TOKEN', `取令牌失败（HTTP ${res.status}${Number.isFinite(code) && code ? ` code ${code}` : ''}）`);
}

export async function fetchWorkBuddyLoginAccount(product, state, token, { fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const url = `${product.endpoint}${WORKBUDDY_ENDPOINTS.loginAccount}?state=${encodeURIComponent(state)}`;
  const res = await callLoginJson(fetchImpl, url, {
    headers: {
      'X-Domain': token.domain || product.apiDomain,
      Authorization: `Bearer ${token.accessToken}`,
      'X-No-User-Id': 'true',
      'X-No-Enterprise-Id': 'true',
      'User-Agent': product.userAgent,
    },
    timeoutMs,
  });
  if (res.networkError) {
    throw new WorkBuddyError('WORKBUDDY_LOGIN_NETWORK', `查询登录账号失败：${res.networkError}`);
  }
  const code = Number(res.json?.code ?? res.json?.errorCode);
  if (!res.ok) {
    if (code === WORKBUDDY_CODES.accountNotReady) return { status: 'pending' };
    return { status: 'ready', account: {} };
  }
  if (res.json && code === WORKBUDDY_CODES.accountNotReady) return { status: 'pending' };
  const data = unwrapData(res.json || {});
  const obj = data && typeof data === 'object' ? data : {};
  return {
    status: 'ready',
    account: {
      userId: String(pickField(obj, 'userId', 'user_id', 'uid') || ''),
      enterpriseId: String(pickField(obj, 'enterpriseId', 'enterprise_id', 'tenantId') || ''),
      nickname: String(pickField(obj, 'nickname', 'name', 'userName') || ''),
    },
  };
}

export function productForAccount(account) {
  return productForRegion(account?.region);
}
