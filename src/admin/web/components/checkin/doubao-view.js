// 豆包签到视图适配层：与 Qoder / WorkBuddy 共用通用签到页骨架，豆包只声明品牌、能力与默认文案。
import {
  renderCheckinProviderPage, renderProviderAccountRows, renderProviderResultRows, formatCheckinTime,
} from './generic-checkin-view.js';

const DOUBAO_DEFAULT_CAPS = Object.freeze({
  accounts: true, manual_token: false, oauth_login: false, run: true, run_account: true,
  dry_run: false, logs: true, toggle: false, rename: false, delete: false, copy_logs: false,
});

export function renderDoubaoAccountRows(accounts = [], capabilities = DOUBAO_DEFAULT_CAPS, ui = {}) {
  return renderProviderAccountRows(accounts, 'doubao', capabilities, ui);
}

export function renderDoubaoResultRows(results = []) {
  return renderProviderResultRows(results);
}

export function renderDoubaoManualResults(lastManual = null) {
  const results = Array.isArray(lastManual?.results) ? lastManual.results : [];
  return results.length ? renderDoubaoResultRows(results) : '';
}

export function renderDoubaoPage({ status = {}, logs = [] } = {}) {
  const withDefaults = {
    provider: 'doubao',
    title: '豆包签到',
    short_title: '豆包',
    brand: '豆包',
    description: '豆包账号池每日签到状态总览与手动触发（复用既有账号池签到调度）',
    icon: 'doubao',
    capabilities: DOUBAO_DEFAULT_CAPS,
    ...status,
    ui: {
      schema_version: 1,
      brand: '豆包',
      icon: 'doubao',
      account_label: '豆包账号',
      account_description: '豆包账号池每日签到状态总览与手动触发（复用账号池既有签到调度）。',
      account_empty_text: '还没有豆包账号。请先在「账号池」添加或扫码登录豆包账号。',
      reward_unit: '积分',
      ...(status.ui || {}),
    },
  };
  return renderCheckinProviderPage({ status: withDefaults, logs, prefix: 'doubao', pageLabel: '豆包' });
}
