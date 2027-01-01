// WorkBuddy 签到页（薄适配层）：通用页面控制器负责取数/动作，WorkBuddy 只注入视图与授权/令牌弹窗。
import { renderWorkBuddyPage } from '../components/workbuddy/workbuddy-view.js';
import { openWorkBuddyAccountDialog, openWorkBuddyLoginDialog } from '../components/workbuddy/workbuddy-dialogs.js';
import { createCheckinProviderController } from './checkin-provider-controller.js';

const renderWorkBuddy = createCheckinProviderController({
  providerId: 'workbuddy',
  prefix: 'workbuddy',
  base: '/checkin/workbuddy',
  renderPage: renderWorkBuddyPage,
  openAccountDialog: openWorkBuddyAccountDialog,
  openLoginDialog: openWorkBuddyLoginDialog,
});

export { renderWorkBuddy };
