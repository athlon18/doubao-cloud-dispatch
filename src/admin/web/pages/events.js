// 活动中心页面：聚合展示各平台限时活动/邀请活动，按活动契约渲染，不包含平台专属分支。
// 交互只做通用能力：刷新全部、筛选平台、复制邀请码、按平台声明的动作触发服务端操作。
import { $, $$, esc, icon, copyText, toast, state } from '../core/shared.js';
import { confirmAction } from '../core/dialog.js';
import { api } from '../core/api.js';
import { Alert, EmptyState } from '../components/ui/index.js';
import { renderEventCard, formatEventTime } from '../components/events/event-card.js';

function renderStatCards(data) {
  const events = Array.isArray(data.events) ? data.events : [];
  const providers = Array.isArray(data.providers) ? data.providers : [];
  const activeEvents = events.filter((event) => event.status === 'active').length;
  const accounts = events.flatMap((event) => Array.isArray(event.accounts) ? event.accounts : []);
  const enabled = accounts.filter((account) => !account.disabled).length;
  const codes = accounts.filter((account) => account.code && !account.disabled).length;
  return `<div class="grid stats events-stats" data-events-stats>
    <div class="card stat-card">
      <div class="stat-top"><span class="label">进行中活动</span><span class="stat-icon green">${icon('gift')}</span></div>
      <div><div class="value ${activeEvents > 0 ? 'ok' : ''}">${activeEvents}<span class="muted" style="font-size:14px;font-weight:500"> / ${events.length}</span></div><div class="hint">共 ${events.length} 个活动 · ${providers.length} 个平台</div></div>
    </div>
    <div class="card stat-card">
      <div class="stat-top"><span class="label">已连接账号</span><span class="stat-icon slate">${icon('accounts')}</span></div>
      <div><div class="value">${accounts.length}<span class="muted" style="font-size:14px;font-weight:500"> 个</span></div><div class="hint">启用 ${enabled} · 停用 ${accounts.length - enabled}</div></div>
    </div>
    <div class="card stat-card">
      <div class="stat-top"><span class="label">可用邀请码</span><span class="stat-icon green">${icon('copy')}</span></div>
      <div><div class="value ${codes > 0 ? 'ok' : ''}">${codes}</div><div class="hint">已生成且启用账号 · 可一键复制</div></div>
    </div>
    <div class="card stat-card">
      <div class="stat-top"><span class="label">最近刷新</span><span class="stat-icon slate">${icon('clock')}</span></div>
      <div><div class="value text">${escTime(data.updated_at)}</div><div class="hint">${data.from_cache ? '当前为缓存数据' : '本次为实时读取'} · 每 60 秒缓存</div></div>
    </div>
  </div>`;
}

function escTime(value) {
  return formatEventTime(value) || '-';
}

function renderToolbar(data) {
  const providers = Array.isArray(data.providers) ? data.providers : [];
  const chips = [
    `<button class="events-filter-chip active" type="button" data-events-filter="all" aria-pressed="true">全部平台<span>${data.events.length}</span></button>`,
    ...providers.map((provider) => `<button class="events-filter-chip" type="button" data-events-filter="${provider.id}" aria-pressed="false">${esc(provider.name || provider.title || provider.provider_name || provider.id)}<span>${provider.event_count}</span></button>`),
  ].join('');
  return `<div class="events-toolbar" data-events-toolbar>
    <div class="events-filter" role="group" aria-label="按平台筛选活动">${chips}</div>
    <button class="btn sm" type="button" data-events-refresh>${icon('refresh', 'sm')}刷新全部</button>
  </div>`;
}

function renderEventsList(data, filter = 'all') {
  const events = Array.isArray(data.events) ? data.events : [];
  if (!events.length) return `<div class="card">${EmptyState({ text: '暂无可用的活动数据。请确认对应签到平台已启用并配置账号。' })}</div>`;
  return `<div class="events-list" data-events-list>${events.map((event) => renderEventCard(event, { hidden: filter !== 'all' && event.provider !== filter })).join('')}</div>`;
}

function renderPageShell(data, filter = 'all') {
  const providers = Array.isArray(data.providers) ? data.providers.filter((provider) => provider.enabled !== false) : [];
  const usable = { ...data, providers };
  return `${renderStatCards(usable)}
    ${renderToolbar(usable)}
    ${renderEventsList(usable, filter)}`;
}

function bindEventsPage(host, data, filterRef, load) {
  const currentFilter = () => filterRef.value || 'all';
  $$('[data-events-filter]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      filterRef.value = btn.dataset.eventsFilter || 'all';
      $$('[data-events-filter]', host).forEach((chip) => {
        const active = (chip.dataset.eventsFilter || 'all') === filterRef.value;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      $$('[data-event-card]', host).forEach((card) => {
        card.classList.toggle('hidden', filterRef.value !== 'all' && card.dataset.eventProvider !== filterRef.value);
      });
    });
  });
  const refreshBtn = $('[data-events-refresh]', host);
  if (refreshBtn) refreshBtn.addEventListener('click', () => load(true));
  const copyBtn = (btn) => async () => {
    const code = btn.dataset.code || '';
    if (!code) return;
    try {
      await copyText(code);
    } catch {
      toast('复制失败，请手动选择邀请码');
    }
  };
  $$('[data-event-op="copy"]', host).forEach((btn) => btn.addEventListener('click', copyBtn(btn)));
  $$('[data-event-op="account-action"]', host).forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const confirmText = btn.dataset.confirm || '';
      if (confirmText) {
        const ok = await confirmAction({ title: '确认执行活动动作', message: confirmText, confirmText: '确认执行' });
        if (!ok) return;
      }
      const original = btn.textContent;
      btn.disabled = true;
      btn.textContent = '处理中…';
      try {
        const result = await api('/checkin/events/action', {
          method: 'POST',
          body: {
            provider: btn.dataset.provider,
            event_id: btn.dataset.eventId,
            action_id: btn.dataset.actionId,
            account_id: btn.dataset.accountId,
          },
        });
        toast(result?.message || '操作已提交，正在刷新活动数据');
        await load(true);
      } catch (err) {
        toast(String(err?.message || err));
        btn.disabled = false;
        btn.textContent = original;
      }
    });
  });
}

export async function renderEvents(host) {
  host.innerHTML = '<div class="stack events-page" data-events-page><div class="card"><div class="empty"><span class="spinner"></span> 正在汇总各平台活动数据…</div></div></div>';
  const filterRef = { value: 'all' };
  const load = async (refresh = false) => {
    const root = $('[data-events-page]', host) || host;
    if (refresh) {
      const btn = $('[data-events-refresh]', root);
      if (btn) {
        btn.disabled = true;
        btn.classList.add('is-loading');
      }
    }
    try {
      const data = await api('/checkin/events' + (refresh ? '?refresh=1' : ''));
      state.events = data;
      const box = $('[data-events-page]', host);
      const keepFilter = filterRef.value;
      const available = new Set((data.providers || []).map((provider) => provider.id));
      if (keepFilter !== 'all' && !available.has(keepFilter)) filterRef.value = 'all';
      if (!box) return;
      box.innerHTML = renderPageShell(data, filterRef.value);
      bindEventsPage(box, data, filterRef, load);
    } catch (err) {
      host.innerHTML = `<div class="stack events-page" data-events-page><div class="card">${Alert({ tone: 'danger', html: `活动数据加载失败：${esc(String(err?.message || err))} <button class="btn sm" type="button" data-events-retry>重试</button>` })}</div></div>`;
      const retry = $('[data-events-retry]', host);
      if (retry) retry.addEventListener('click', () => renderEvents(host));
    }
  };
  await load(false);
}
