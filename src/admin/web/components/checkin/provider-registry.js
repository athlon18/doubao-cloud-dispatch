// 前端签到提供方注册表：每个提供方用 defineCheckinProvider 声明元信息、能力与渲染控制器。
// 新增平台只注册一个契约描述 + 页面渲染器，不改签到中心页面与主导航。
import { defineCheckinProvider } from './provider-contract.js';
import { renderQoder } from '../../pages/qoder.js';
import { renderDoubao } from '../../pages/doubao-checkin.js';
import { renderWorkBuddy } from '../../pages/workbuddy.js';

const FULL_ACCOUNT_CAPS = {
  accounts: true, manual_token: true, oauth_login: true, run: true, run_account: true,
  dry_run: true, logs: true, toggle: true, rename: true, delete: true, copy_logs: true,
};

export const CHECKIN_PROVIDER_VIEWS = Object.freeze([
  defineCheckinProvider({
    id: 'qoder',
    title: 'Qoder 签到',
    short_title: 'Qoder',
    description: '每日 Credits / QBot 活动自动领取与多账号令牌管理',
    icon: 'qoder',
    capabilities: FULL_ACCOUNT_CAPS,
    render: renderQoder,
  }),
  defineCheckinProvider({
    id: 'doubao',
    title: '豆包签到',
    short_title: '豆包',
    description: '豆包账号池每日签到状态总览与手动触发（复用登录）',
    icon: 'doubao',
    capabilities: { ...FULL_ACCOUNT_CAPS, manual_token: false, oauth_login: false, dry_run: false, toggle: false, rename: false, delete: false, copy_logs: false },
    render: renderDoubao,
  }),
  defineCheckinProvider({
    id: 'workbuddy',
    title: 'WorkBuddy 签到',
    short_title: 'WorkBuddy',
    description: '腾讯 WorkBuddy 每日签到（国内版 www.workbuddy.cn / 国际版 www.workbuddy.ai）：网页授权登录、令牌续期与自动领取',
    icon: 'workbuddy',
    capabilities: FULL_ACCOUNT_CAPS,
    render: renderWorkBuddy,
  }),
]);

export function resolveCheckinProvider(id) {
  return CHECKIN_PROVIDER_VIEWS.find((p) => p.id === id) || CHECKIN_PROVIDER_VIEWS[0];
}
