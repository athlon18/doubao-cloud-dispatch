// 前端签到提供方注册表：每个提供方声明自己的页签元信息与渲染控制器（如 Qoder、后续 WorkBuddy）。
// 新增平台时只新增一个 provider 描述 + 对应视图组件，不改签到中心页面与主导航。
import { renderQoder } from '../../pages/qoder.js';

export const CHECKIN_PROVIDER_VIEWS = Object.freeze([
  Object.freeze({
    id: 'qoder',
    title: 'Qoder 签到',
    short_title: 'Qoder',
    description: '每日 Credits / QBot 活动自动领取与多账号令牌管理',
    icon: 'qoder',
    render: renderQoder,
  }),
]);

export function resolveCheckinProvider(id) {
  return CHECKIN_PROVIDER_VIEWS.find((p) => p.id === id) || CHECKIN_PROVIDER_VIEWS[0];
}
