// Qoder 签到视图适配层：页面骨架、统计卡、账号表、详情、结果与日志统一复用通用签到视图。
import {
  renderCheckinProviderPage, renderProviderAccountRows, renderProviderResultRows, formatCheckinTime,
} from '../checkin/generic-checkin-view.js';

const QODER_DEFAULT_CAPS = Object.freeze({
  accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
  dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
});

export function renderQoderAccountRows(accounts = [], capabilities = QODER_DEFAULT_CAPS, ui = {}) {
  return renderProviderAccountRows(accounts, 'qoder', capabilities, ui);
}

export function renderQoderResultRows(results = []) {
  return renderProviderResultRows(results);
}

export function renderQoderPage({ status = {}, logs = [] } = {}) {
  const withDefaults = {
    provider: 'qoder',
    title: 'Qoder 签到',
    short_title: 'Qoder',
    brand: 'Qoder',
    description: '每日 Credits / QBot 活动自动领取与多账号令牌管理',
    icon: 'qoder',
    capabilities: QODER_DEFAULT_CAPS,
    ...status,
    ui: {
      schema_version: 1,
      brand: 'Qoder',
      icon: 'qoder',
      account_label: 'Qoder 账号',
      account_description: '每日 Credits / QBot 活动自动领取；支持 PAT、短期令牌与网页登录。',
      account_empty_text: '还没有 Qoder 账号。',
      reward_unit: 'Credits',
      ...(status.ui || {}),
    },
  };
  return renderCheckinProviderPage({ status: withDefaults, logs, prefix: 'qoder', pageLabel: 'Qoder' });
}

export function qoderExpiresText(iso) {
  return formatCheckinTime(iso);
}
