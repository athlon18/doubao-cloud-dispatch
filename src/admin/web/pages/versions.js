// 版本中心页：挂载桌面适配器、跨端版本态势、版本巡检与客户端画像包面板。
import { icon } from '../core/shared.js';

export function renderVersions(c) {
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
    <div data-version-center="1" class="version-center-host"></div>`;
}
