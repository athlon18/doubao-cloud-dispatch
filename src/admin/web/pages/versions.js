// 版本中心页：显式挂载桌面适配器、当前版本、客户端画像包与版本巡检面板组件。
import { icon } from '../core/shared.js';
import { mountDesktopVersionPanels } from '../panels/desktop-adapters-ui.js';
import { mountVersionMonitorPanel } from '../panels/version-monitor-ui.js';

export async function renderVersions(c) {
  c.innerHTML = `
    <div class="versions-hero card">
      <div class="card-head">
        <div>
          <h2>客户端版本中心</h2>
          <div class="desc">统一管理桌面适配器、跨端版本态势、版本巡检与客户端画像包；新增版本画像热加载生效，历史版本可回滚，全部变更留痕可追溯。</div>
        </div>
        <div class="row">
          <button class="btn sm" type="button" data-goto-tab="overview">${icon('overview', 'sm')}返回概览</button>
          <button class="btn sm" type="button" data-goto-tab="accounts">${icon('accounts', 'sm')}账号池</button>
        </div>
      </div>
    </div>
    <div data-version-center="1" class="version-center-host stack"></div>`;
  const host = c.querySelector('[data-version-center]');
  if (!host) return;
  // 面板按固定顺序挂载：适配器矩阵 → 当前版本 → 画像包 → 版本巡检。
  await mountDesktopVersionPanels(host);
  await mountVersionMonitorPanel(host);
}
