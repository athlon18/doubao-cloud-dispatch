// 签到中心提供方页签纯渲染：后端新增 WorkBuddy 等提供方后，前端只需在 provider-registry 注册描述即可出现页签。
import { esc, icon } from '../../core/shared.js';

export function renderCheckinTabs(providers, activeId) {
  return `<div class="checkin-provider-tabs" role="tablist" aria-label="签到提供方">
    ${providers.map((p) => {
      const active = p.id === activeId;
      return `<button class="checkin-provider-tab${active ? ' active' : ''}" type="button" role="tab" aria-selected="${active ? 'true' : 'false'}" data-checkin-provider="${esc(p.id)}">${icon(p.icon || 'check', 'sm')}<span>${esc(p.title)}</span></button>`;
    }).join('')}
  </div>`;
}
