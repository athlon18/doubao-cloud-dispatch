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
