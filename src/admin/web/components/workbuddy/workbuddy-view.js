// WorkBuddy 签到视图适配层：页面骨架/账号表/详情/结果/日志统一复用通用签到视图，仅保留 WorkBuddy 数据属性与兼容导出。
import {
  renderCheckinProviderPage, renderProviderAccountRows, renderProviderResultRows, formatCheckinTime,
} from '../checkin/generic-checkin-view.js';

export function renderWorkBuddyAccountRows(accounts = [], capabilities = {}) {
  return renderProviderAccountRows(accounts, 'workbuddy', capabilities);
}

export function renderWorkBuddyResultRows(results = []) {
  return renderProviderResultRows(results);
}

export function renderWorkBuddyPage({ status = {}, logs = [] } = {}) {
  // 后端标准视图自带 title/brand/ui；这里补默认仅用于离线单测或早前后端版本缺字段时稳健降级。
  const withDefaults = {
    title: 'WorkBuddy 签到',
    brand: 'WorkBuddy',
    provider: 'workbuddy',
    capabilities: {
      accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
      dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
    },
    ...status,
    ui: {
      brand: 'WorkBuddy',
      account_label: 'WorkBuddy 账号',
      account_empty_text: '还没有 WorkBuddy 账号。',
      ...(status.ui || {}),
    },
  };
  return renderCheckinProviderPage({ status: withDefaults, logs, prefix: 'workbuddy', pageLabel: 'WorkBuddy' });
}

export function workbuddyExpiresText(iso) {
  return formatCheckinTime(iso);
}
