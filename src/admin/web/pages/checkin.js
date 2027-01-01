// 签到中心页面（通用编排层）：渲染提供方页签，把内容区委托给当前提供方的渲染控制器。
import { api, state, loadTab } from '../core/shared.js';
import { CHECKIN_PROVIDER_VIEWS, resolveCheckinProvider } from '../components/checkin/provider-registry.js';
import { renderCheckinTabs } from '../components/checkin/checkin-tabs.js';

async function renderCheckin(c) {
  const active = resolveCheckinProvider(state.checkinProvider);
  state.checkinProvider = active.id;
  let providers = CHECKIN_PROVIDER_VIEWS;
  try {
    const meta = await api('/checkin');
    const byId = new Map((meta?.providers || []).map((p) => [p.id, p]));
    providers = CHECKIN_PROVIDER_VIEWS.map((view) => {
      const meta = byId.get(view.id) || {};
      return {
        ...view,
        title: meta.title || view.title,
        short_title: meta.short_title || view.short_title,
        description: meta.description || view.description,
        icon: meta.icon || view.icon,
        capabilities: meta.capabilities || view.capabilities,
        schedule: meta.schedule || view.schedule || null,
        ui: meta.ui || view.ui || null,
      };
    });
  } catch { /* 元数据读取失败时页签仍可渲染，调度提示缺省隐藏 */ }
  c.innerHTML = `<div class="stack checkin-hub" data-checkin-hub>
    ${renderCheckinTabs(providers, active.id)}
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
  const activeMeta = providers.find((p) => p.id === active.id) || active;
  await active.render(body, {
    reload: () => loadTab('checkin', true),
    isActive: () => state.tab === 'checkin' && state.checkinProvider === active.id,
    providerMeta: activeMeta,
  });
}

export { renderCheckin };
