// 活动中心页面：聚合展示各平台限时活动/邀请活动，按活动契约渲染，不包含平台专属分支。
// 交互只做通用能力：刷新全部、筛选平台、搜索账号/邀请码、导出 CSV、复制邀请码、按平台声明的动作触发服务端操作。
import { $, $$, esc, icon, copyText, toast, state } from '../core/shared.js';
import { confirmAction, promptAction } from '../core/dialog.js';
import { api } from '../core/api.js';
import { Alert, EmptyState } from '../components/ui/index.js';
import { renderEventCard, formatEventTime } from '../components/events/event-card.js';
import { buildEventsCsv, exportFileName, filterEventAccountGroups } from '../components/events/export.js';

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

function renderToolbar(data, filter = 'all', query = '') {
  const providers = Array.isArray(data.providers) ? data.providers : [];
  const chips = [
    `<button class="events-filter-chip${filter === 'all' ? ' active' : ''}" type="button" data-events-filter="all" aria-pressed="${filter === 'all' ? 'true' : 'false'}">全部平台<span>${data.events.length}</span></button>`,
    ...providers.map((provider) => {
      const active = filter === provider.id;
      return `<button class="events-filter-chip${active ? ' active' : ''}" type="button" data-events-filter="${esc(provider.id)}" aria-pressed="${active ? 'true' : 'false'}">${esc(provider.name || provider.title || provider.provider_name || provider.id)}<span>${provider.event_count}</span></button>`;
    }),
  ].join('');
  return `<div class="events-toolbar" data-events-toolbar>
    <div class="events-filter" role="group" aria-label="按平台筛选活动">${chips}</div>
    <div class="events-tools">
      <label class="events-search">${icon('search', 'sm')}<input type="search" data-events-search value="${esc(query)}" placeholder="搜索账号或邀请码" aria-label="搜索账号或邀请码" autocomplete="off"></label>
      <button class="btn sm" type="button" data-events-export>${icon('download', 'sm')}导出 CSV</button>
      <button class="btn sm" type="button" data-events-refresh>${icon('refresh', 'sm')}刷新全部</button>
    </div>
  </div>`;
}

function renderEventsList(data, filter = 'all') {
  const events = Array.isArray(data.events) ? data.events : [];
  if (!events.length) return `<div class="card">${EmptyState({ text: '暂无可用的活动数据。请确认对应签到平台已启用并配置账号。' })}</div>`;
  const hidden = filter !== 'all';
  return `<div class="events-list" data-events-list>${events.map((event) => renderEventCard(event, { hidden: hidden && event.provider !== filter })).join('')}</div>
    <div class="card hidden" data-events-no-match>${EmptyState({ text: '没有匹配的账号或邀请码，请调整搜索词或平台筛选。' })}</div>`;
}

function renderPageShell(data, filter = 'all', query = '') {
  const providers = Array.isArray(data.providers) ? data.providers.filter((provider) => provider.enabled !== false) : [];
  const usable = { ...data, providers };
  return `${renderStatCards(usable)}
    ${renderToolbar(usable, filter, query)}
    ${renderEventsList(usable, filter)}`;
}

// 平台筛选与关键词搜索统一作用于已渲染卡片：搜索只隐藏不匹配的账号行，
// 没有匹配账号的活动卡片与空态提示同步更新，避免平台专属逻辑侵入页面。
function applyEventVisibility(host, filterRef, searchRef) {
  const filter = filterRef.value || 'all';
  const needle = String(searchRef.value || '').trim().toLowerCase();
  let visibleCards = 0;
  $$('[data-event-card]', host).forEach((card) => {
    const providerMatch = filter === 'all' || card.dataset.eventProvider === filter;
    const rows = $$('[data-event-account]', card);
    let matchedRows = 0;
    rows.forEach((row) => {
      const hit = !needle || row.textContent.toLowerCase().includes(needle);
      row.classList.toggle('hidden', !hit);
      if (hit) matchedRows += 1;
    });
    const show = providerMatch && (!needle || matchedRows > 0);
    card.classList.toggle('hidden', !show);
    if (show) visibleCards += 1;
  });
  const empty = $('[data-events-no-match]', host);
  if (empty) empty.classList.toggle('hidden', visibleCards > 0);
}

function bindEventsPage(host, data, filterRef, searchRef, load) {
  const refreshVisibility = () => applyEventVisibility(host, filterRef, searchRef);
  $$('[data-events-filter]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      filterRef.value = btn.dataset.eventsFilter || 'all';
      $$('[data-events-filter]', host).forEach((chip) => {
        const active = (chip.dataset.eventsFilter || 'all') === filterRef.value;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      refreshVisibility();
    });
  });
  const searchInput = $('[data-events-search]', host);
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      searchRef.value = searchInput.value;
      refreshVisibility();
    });
  }
  const exportBtn = $('[data-events-export]', host);
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      const events = Array.isArray(state.events?.events) ? state.events.events : [];
      const opts = { provider: filterRef.value || 'all', query: searchRef.value };
      const rows = filterEventAccountGroups(events, opts).reduce((sum, group) => sum + group.accounts.length, 0);
      const blob = new Blob([buildEventsCsv(events, opts)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName();
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`已导出 ${rows} 条活动账号数据`);
    });
  }
  const refreshBtn = $('[data-events-refresh]', host);
  if (refreshBtn) refreshBtn.addEventListener('click', () => load(true));
  refreshVisibility();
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
      let inputValue;
      if (btn.dataset.actionInput === '1') {
        const value = await promptAction({
          title: btn.dataset.actionLabel || '填写内容',
          label: btn.dataset.inputLabel || '输入内容',
          placeholder: btn.dataset.inputPlaceholder || '',
          message: btn.dataset.inputMessage || '',
          confirmText: '确认提交',
          maxLength: Number(btn.dataset.inputMaxLength) || 120,
        });
        if (value === null) return;
        inputValue = String(value).trim();
        if (!inputValue) {
          toast('请输入内容后再提交');
          return;
        }
      }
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
            ...(inputValue !== undefined ? { input: inputValue } : {}),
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
  const searchRef = { value: '' };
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
      box.innerHTML = renderPageShell(data, filterRef.value, searchRef.value);
      bindEventsPage(box, data, filterRef, searchRef, load);
    } catch (err) {
      host.innerHTML = `<div class="stack events-page" data-events-page><div class="card">${Alert({ tone: 'danger', html: `活动数据加载失败：${esc(String(err?.message || err))} <button class="btn sm" type="button" data-events-retry>重试</button>` })}</div></div>`;
      const retry = $('[data-events-retry]', host);
      if (retry) retry.addEventListener('click', () => renderEvents(host));
    }
  };
  await load(false);
}
