// WorkBuddy 签到领域常量：国内版（www.workbuddy.cn）与国际版（www.workbuddy.ai）分池存储。
// 协议基线对齐官方 WorkBuddy 5.14.2 桌面端（内置 CLI @genie/agent-cli 2.191.1）：
// 国内版 auth platform=workbuddy / authId=workbuddy-desktop，国际版 platform=workbuddy-ai / authId=workbuddy-desktop-ai；
// 两个区域使用独立站点域名、登录授权与账号池，绝不共用登录态或把国内版回退到 CodeBuddy 品牌页。
export const WORKBUDDY_TIMEZONE = 'Asia/Shanghai';
export const WORKBUDDY_APP_VERSION = '5.14.2';
export const WORKBUDDY_CLI_VERSION = '2.191.1';

const SHARED_CLIENT = Object.freeze({
  appName: 'WorkBuddy',
  appVersion: WORKBUDDY_APP_VERSION,
  cliVersion: WORKBUDDY_CLI_VERSION,
  pluginVersion: WORKBUDDY_APP_VERSION,
  productCode: 'workbuddy',
  userAgent: `WorkBuddy/${WORKBUDDY_APP_VERSION} WorkBuddy/${WORKBUDDY_APP_VERSION} CLI/${WORKBUDDY_CLI_VERSION}`,
  appendSessionParams: true,
});

const PRODUCTS = Object.freeze({
  cn: Object.freeze({
    ...SHARED_CLIENT,
    id: 'workbuddy',
    region: 'cn',
    providerId: 'workbuddy',
    name: 'WorkBuddy 国内版',
    short: 'WorkBuddy',
    short_name: '国内版',
    label: 'WorkBuddy（国内版）',
    endpoint: 'https://www.workbuddy.cn',
    apiDomain: 'www.workbuddy.cn',
    platform: 'workbuddy',
    authId: 'workbuddy-desktop',
  }),
  intl: Object.freeze({
    ...SHARED_CLIENT,
    id: 'workbuddy-ai',
    region: 'intl',
    providerId: 'workbuddy',
    name: 'WorkBuddy 国际版',
    short: 'WorkBuddy AI',
    short_name: '国际版',
    label: 'WorkBuddy（国际版）',
    endpoint: 'https://www.workbuddy.ai',
    apiDomain: 'www.workbuddy.ai',
    platform: 'workbuddy-ai',
    authId: 'workbuddy-desktop-ai',
  }),
});

export const WORKBUDDY_PRODUCTS = PRODUCTS;

export const WORKBUDDY_REGIONS = Object.freeze(Object.fromEntries(
  Object.entries(PRODUCTS).map(([region, p]) => [region, Object.freeze({
    id: region,
    provider_id: p.providerId,
    name: p.name,
    short_name: p.short_name,
    endpoint: p.endpoint,
    api_domain: p.apiDomain,
    product_code: p.productCode,
    platform: p.platform,
    auth_id: p.authId,
    user_agent: p.userAgent,
    plugin_version: p.pluginVersion,
    cli_version: p.cliVersion,
    app_version: p.appVersion,
    append_session_params: p.appendSessionParams,
  })]),
));

export const WORKBUDDY_ENDPOINTS = Object.freeze({
  checkinStatus: '/v2/billing/meter/checkin-activity-status',
  dailyCheckin: '/v2/billing/meter/daily-checkin',
  userResource: '/v2/billing/meter/get-user-resource',
  authState: '/v2/plugin/auth/state',
  authToken: '/v2/plugin/auth/token',
  tokenRefresh: '/v2/plugin/auth/token/refresh',
  loginAccount: '/v2/plugin/login/account',
  accounts: '/v2/plugin/accounts',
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
  return text === 'intl' || text === 'global' || text === 'workbuddy-ai' ? 'intl' : 'cn';
}

export function regionInfo(value) {
  return WORKBUDDY_REGIONS[normalizeRegion(value)];
}

export function productForRegion(value) {
  return WORKBUDDY_PRODUCTS[normalizeRegion(value)];
}
