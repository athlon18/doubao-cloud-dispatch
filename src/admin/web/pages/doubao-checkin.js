// 豆包签到页（薄适配层）：不单独实现页面与取数逻辑，直接复用通用签到控制器（只读账号池，无添加/登录弹窗）。
import { renderDoubaoPage } from '../components/checkin/doubao-view.js';
import { createCheckinProviderController } from './checkin-provider-controller.js';

const renderDoubao = createCheckinProviderController({
  providerId: 'doubao',
  prefix: 'doubao',
  base: '/checkin/doubao',
  renderPage: renderDoubaoPage,
});

export { renderDoubao };
