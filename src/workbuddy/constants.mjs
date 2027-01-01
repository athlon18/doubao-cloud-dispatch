// Tencent WorkBuddy / CodeBuddy 签到领域常量：国内版（copilot.tencent.com）与国际版（workbuddy.ai）分池。
// 协议参考 dsh-checkin-all 的 buddy.js / buddy-login.js 与 workbuddy2api 的每日签到实现；
// 两个产品线的 X-Domain / X-Product-Code / User-Agent 严格隔离，不共用登录态。
export const WORKBUDDY_TIMEZONE = 'Asia/Shanghai';

export const WORKBUDDY_REGIONS = Object.freeze({
  cn: Object.freeze({
    id: 'cn',
    provider_id: 'buddy',
    name: 'WorkBuddy 国内版',
    short_name: '国内版',
    endpoint: 'https://copilot.tencent.com',
    api_domain: 'copilot.tencent.com',
    product_code: 'codebuddy',
    platform: 'ide',
    user_agent: 'CodeBuddyIDE/1.106.1',
    plugin_version: '1.106.1',
    append_session_params: true,
  }),
  intl: Object.freeze({
    id: 'intl',
    provider_id: 'buddy-intl',
    name: 'WorkBuddy 国际版',
    short_name: '国际版',
    endpoint: 'https://www.workbuddy.ai',
    api_domain: 'www.workbuddy.ai',
    product_code: 'workbuddy',
    platform: 'ide',
    user_agent: 'WorkBuddy/5.5.2 WorkBuddy AI/5.5.2 CLI/5.5.2',
    plugin_version: '5.5.2',
    append_session_params: true,
  }),
});

export const WORKBUDDY_PRODUCTS = Object.freeze({
  cn: Object.freeze({
    id: 'codebuddy',
    providerId: 'buddy',
    name: 'WorkBuddy 国内版',
    short: 'WorkBuddy',
    label: 'WorkBuddy（国内版）',
    endpoint: 'https://copilot.tencent.com',
    apiDomain: 'copilot.tencent.com',
    productCode: 'codebuddy',
    platform: 'ide',
    userAgent: 'CodeBuddyIDE/1.106.1',
    pluginVersion: '1.106.1',
    appendSessionParams: true,
  }),
  intl: Object.freeze({
    id: 'workbuddy',
    providerId: 'buddy-intl',
    name: 'WorkBuddy 国际版',
    short: 'WorkBuddy 国际',
    label: 'WorkBuddy（国际版）',
    endpoint: 'https://www.workbuddy.ai',
    apiDomain: 'www.workbuddy.ai',
    productCode: 'workbuddy',
    platform: 'ide',
    userAgent: 'WorkBuddy/5.5.2 WorkBuddy AI/5.5.2 CLI/5.5.2',
    pluginVersion: '5.5.2',
    appendSessionParams: true,
  }),
});

export const WORKBUDDY_ENDPOINTS = Object.freeze({
  checkinStatus: '/v2/billing/meter/checkin-activity-status',
  dailyCheckin: '/v2/billing/meter/daily-checkin',
  userResource: '/v2/billing/meter/get-user-resource',
  authState: '/v2/plugin/auth/state',
  authToken: '/v2/plugin/auth/token',
  loginAccount: '/v2/plugin/login/account',
});

export const WORKBUDDY_CODES = Object.freeze({
  alreadyClaimed: 10001,
  alreadyClaimedAlt: 1001,
  noQualification: 1002,
  activityEnded: 1003,
  tokenNotReady: 11217,
  accountNotReady: 12151,
});

export const WORKBUDDY_STATUS = Object.freeze({
  CLAIMED: 'CLAIMED',
  ALREADY_CLAIMED: 'ALREADY_CLAIMED',
  NO_ACTIVITY: 'NO_ACTIVITY',
  NEEDS_LOGIN: 'NEEDS_LOGIN',
  FAILED: 'FAILED',
  DRY_RUN: 'DRY_RUN',
});

export const WORKBUDDY_SOURCE_NAMES = Object.freeze({
  oauth: '网页授权',
  manual: '手动令牌',
  import: '导入',
});

export const WORKBUDDY_DEFAULT_CONFIG = Object.freeze({
  timezone: WORKBUDDY_TIMEZONE,
  timeout_seconds: 30,
  account_gap_seconds: 5,
});

export const WORKBUDDY_SCHEDULE = Object.freeze({
  timezone: WORKBUDDY_TIMEZONE,
  reset_at: '00:00',
  run_at: '00:05',
  catch_up: true,
  driver: 'hub',
  jitter_seconds: 30,
  account_gap_seconds: 5,
  note: '北京时间 00:00 换日，00:05 后由通用签到调度器执行；失败按 1/2/4/8/16/32 分钟退避',
});

export function normalizeRegion(value) {
  const text = String(value || '').trim().toLowerCase();
  return text === 'intl' || text === 'global' ? 'intl' : 'cn';
}

export function regionInfo(value) {
  return WORKBUDDY_REGIONS[normalizeRegion(value)];
}

export function productForRegion(value) {
  return WORKBUDDY_PRODUCTS[normalizeRegion(value)];
}
