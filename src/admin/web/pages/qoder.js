// Qoder 签到页（薄适配层）：取数、动作绑定与通用签到视图全部交给通用控制器，仅注入 Qoder 的账号/登录弹窗。
import { renderQoderPage } from '../components/qoder/qoder-view.js';
import { openQoderAccountDialog, openQoderLoginDialog } from '../components/qoder/qoder-dialogs.js';
import { createCheckinProviderController } from './checkin-provider-controller.js';

const renderQoder = createCheckinProviderController({
  providerId: 'qoder',
  prefix: 'qoder',
  base: '/checkin/qoder',
  renderPage: renderQoderPage,
  openAccountDialog: openQoderAccountDialog,
  openLoginDialog: openQoderLoginDialog,
});

export { renderQoder };
