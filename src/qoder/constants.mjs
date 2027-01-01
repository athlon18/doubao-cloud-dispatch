// Qoder 签到领域常量：与 DCD 网关、豆包账号池完全解耦。
// 值保持与 qoder-checkin v0.3.2 的对外契约一致（状态、站点、默认配置键名）。
export const QODER_STATUS = Object.freeze({
  CLAIMED: 'CLAIMED',
  ALREADY_CLAIMED: 'ALREADY_CLAIMED',
  NO_CAMPAIGN: 'NO_CAMPAIGN',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
  DRY_RUN: 'DRY_RUN',
  SKIPPED: 'SKIPPED',
});

export const QODER_MODE_NAMES = Object.freeze({
  pat: 'PAT 令牌',
  device: '网页登录',
  token: '短期令牌',
  request: '浏览器抓包',
  none: '未配置',
});

export const QODER_SITES = Object.freeze({
  cn: Object.freeze({
    id: 'cn',
    name: '国内版',
    realm: 'cn',
    website: 'https://qoder.com.cn',
    openapi: 'https://openapi.qoder.com.cn',
    clientId: '1c5e33e1-364d-4ce6-b02c-acaa81274a5c',
    redirectUri: 'qoder-work-cn://',
    userAgent: 'QoderWork/1.1.75',
    nonceDashed: true,
    sendRedirectUri: true,
  }),
  intl: Object.freeze({
    id: 'intl',
    name: '国际版',
    realm: 'intl',
    website: 'https://qoder.com',
    openapi: 'https://openapi.qoder.sh',
    clientId: 'e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb',
    redirectUri: '',
    userAgent: 'Qoder/1.1.75',
    nonceDashed: false,
    sendRedirectUri: false,
  }),
});

export const QODER_DEVICE_UA = 'QoderWork/1.1.75';

export const QODER_SCHEDULE_DEFAULTS = Object.freeze({
  cron: '0 10 * * *',
  jitter_seconds: 45,
  account_gap_seconds: 6,
  run_on_start: true,
  catch_up: true,
  retry_intervals: ['2m', '5m', '10m', '20m', '30m'],
  campaign_window_minutes: 60,
});

export function defaultQoderConfig() {
  return {
    timezone: 'Asia/Shanghai',
    api_base: 'https://openapi.qoder.com.cn',
    client_type: '10',
    cosy_version: '0.6.1',
    schedule: { ...QODER_SCHEDULE_DEFAULTS, retry_intervals: [...QODER_SCHEDULE_DEFAULTS.retry_intervals] },
    http: { timeout_seconds: 20, user_agent: 'Qoder' },
    notify: { enabled: false, kind: 'generic', webhook: '', on_skip: false },
    device: { cn_openapi: '', cn_website: '', intl_openapi: '', intl_website: '' },
    intl: { machine: { machine_token: '', machine_code: '', machine_type: '', machine_id: '', machine_os: '' } },
  };
}

export const QODER_CHECKIN_CAPABILITIES = Object.freeze({
  accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
  dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
});

export const QODER_CHECKIN_STATUS_META = Object.freeze({
  CLAIMED: Object.freeze({ label: '已领取', tone: 'ok' }),
  ALREADY_CLAIMED: Object.freeze({ label: '已领取', tone: 'ok' }),
  SKIPPED: Object.freeze({ label: '已跳过', tone: '' }),
  BLOCKED: Object.freeze({ label: '同设备已领', tone: 'warn' }),
  NO_CAMPAIGN: Object.freeze({ label: '待放出', tone: 'warn' }),
  FAILED: Object.freeze({ label: '失败', tone: 'danger' }),
  DRY_RUN: Object.freeze({ label: '预演', tone: '' }),
});

// 通用签到中心界面描述：与 WorkBuddy / 豆包使用同一套 schema，前端只按本描述渲染。
export const QODER_CHECKIN_UI = Object.freeze({
  schema_version: 1,
  brand: 'Qoder',
  icon: 'qoder',
  account_label: 'Qoder 账号',
  account_description: '每日 Credits / QBot 活动自动领取；支持 PAT、短期令牌与网页登录，凭证只保存在服务端并脱敏展示。',
  account_empty_text: '还没有 Qoder 账号。点击右上角「网页登录添加」扫码，或「手动添加令牌」粘贴 PAT / 令牌开始。',
  login_title: '网页登录添加 Qoder 账号',
  login_help: '用浏览器打开授权链接或使用 Qoder 客户端扫码；授权完成后自动保存登录态并回填账号信息。',
  manual_title: '手动添加 Qoder 账号',
  logs_description: '最近 150 行 Qoder 签到日志，访问令牌与刷新令牌已自动脱敏。',
  regions: Object.freeze([
    Object.freeze({ id: 'cn', name: '国内版 qoder.com.cn' }),
    Object.freeze({ id: 'intl', name: '国际版 qoder.com' }),
  ]),
  form_fields: Object.freeze(['name', 'region', 'pat', 'token', 'refresh_token']),
  detail_sections: Object.freeze(['facts', 'token']),
  reward_unit: 'Credits',
  status_meta: QODER_CHECKIN_STATUS_META,
});
