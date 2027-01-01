// 前端签到提供方注册表：每个提供方声明自己的页签元信息与渲染控制器（Qoder、豆包、后续 WorkBuddy）。
// 新增平台时只新增一个 provider 描述 + 对应视图组件，不改签到中心页面与主导航。
import { renderQoder } from '../../pages/qoder.js';
import { renderDoubao } from '../../pages/doubao-checkin.js';
import { renderWorkBuddy } from '../../pages/workbuddy.js';

export const CHECKIN_PROVIDER_VIEWS = Object.freeze([
  Object.freeze({
    id: 'qoder',
    title: 'Qoder 签到',
    short_title: 'Qoder',
    description: '每日 Credits / QBot 活动自动领取与多账号令牌管理',
    icon: 'qoder',
    render: renderQoder,
  }),
  Object.freeze({
    id: 'doubao',
    title: '豆包签到',
    short_title: '豆包',
    description: '豆包账号池每日签到状态总览与手动触发',
    icon: 'checkin',
    render: renderDoubao,
  }),
  Object.freeze({
    id: 'workbuddy',
    title: 'WorkBuddy 签到',
    short_title: 'WorkBuddy',
    description: '腾讯 WorkBuddy 每日签到（国内版 / 国际版）：网页授权登录、令牌管理与自动领取',
    icon: 'workbuddy',
    render: renderWorkBuddy,
  }),
]);

export function resolveCheckinProvider(id) {
  return CHECKIN_PROVIDER_VIEWS.find((p) => p.id === id) || CHECKIN_PROVIDER_VIEWS[0];
}
