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

export const WORKBUDDY_CHECKIN_CAPABILITIES = Object.freeze({
  accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
  dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
});

export const WORKBUDDY_CHECKIN_STATUS_META = Object.freeze({
  CLAIMED: Object.freeze({ label: '已领取', tone: 'ok' }),
  ALREADY_CLAIMED: Object.freeze({ label: '今日已签', tone: 'ok' }),
  NO_ACTIVITY: Object.freeze({ label: '无活动', tone: 'warn' }),
  NEEDS_LOGIN: Object.freeze({ label: '需重新登录', tone: 'danger' }),
  FAILED: Object.freeze({ label: '失败', tone: 'danger' }),
  DRY_RUN: Object.freeze({ label: '预演', tone: '' }),
});

const WORKBUDDY_CHECKIN_REGIONS = Object.freeze(Object.values(WORKBUDDY_PRODUCTS).map((p) => Object.freeze({
  id: p.region,
  name: `${p.name}（${p.apiDomain}）`,
  endpoint: p.endpoint,
  platform: p.platform,
  app_version: p.appVersion,
  cli_version: p.cliVersion,
})));

// 通用签到中心界面描述：与 Qoder / 豆包使用同一套 schema，前端只按本描述渲染。
export const WORKBUDDY_CHECKIN_UI = Object.freeze({
  schema_version: 1,
  brand: 'WorkBuddy',
  icon: 'workbuddy',
  account_label: 'WorkBuddy 账号',
  account_description: '腾讯 WorkBuddy 每日签到（国内版 www.workbuddy.cn / 国际版 www.workbuddy.ai）：每日 00:05 自动领取；凭证只保存在服务端 workbuddy/accounts.json（0600），页面仅显示脱敏值。',
  account_empty_text: '还没有 WorkBuddy 账号。点击右上角「网页登录添加」授权，或「手动添加令牌」粘贴访问令牌开始。',
  login_title: '网页登录添加 WorkBuddy 账号',
  login_help: '用浏览器打开授权链接或用 WorkBuddy App 扫码；登录页显示 WorkBuddy 官方品牌。授权完成后会自动读取账号信息、企业与令牌有效期并保存。',
  manual_title: '手动添加 WorkBuddy 令牌',
  logs_description: '最近 150 行 WorkBuddy 签到日志，访问令牌与刷新令牌已自动脱敏。',
  regions: WORKBUDDY_CHECKIN_REGIONS,
  form_fields: Object.freeze(['name', 'region', 'access_token', 'refresh_token', 'user_id', 'enterprise_id']),
  detail_sections: Object.freeze(['activity', 'balance', 'token', 'facts']),
  reward_unit: '积分',
  status_meta: WORKBUDDY_CHECKIN_STATUS_META,
});
