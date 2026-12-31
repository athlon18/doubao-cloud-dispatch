// 签到中心页面（通用编排层）：渲染提供方页签，把内容区委托给当前提供方的渲染控制器。
import { state, loadTab } from '../core/shared.js';
import { CHECKIN_PROVIDER_VIEWS, resolveCheckinProvider } from '../components/checkin/provider-registry.js';
import { renderCheckinTabs } from '../components/checkin/checkin-tabs.js';

async function renderCheckin(c) {
  const active = resolveCheckinProvider(state.checkinProvider);
  state.checkinProvider = active.id;
  c.innerHTML = `<div class="stack checkin-hub" data-checkin-hub>
    ${renderCheckinTabs(CHECKIN_PROVIDER_VIEWS, active.id)}
    <div data-checkin-provider-body></div>
  </div>`;
  c.querySelectorAll('[data-checkin-provider]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.checkinProvider;
      if (!id || id === state.checkinProvider) return;
      state.checkinProvider = id;
      loadTab('checkin', true);
    });
  });
  const body = c.querySelector('[data-checkin-provider-body]');
  await active.render(body, {
    reload: () => loadTab('checkin', true),
    isActive: () => state.tab === 'checkin' && state.checkinProvider === active.id,
  });
}

export { renderCheckin };
