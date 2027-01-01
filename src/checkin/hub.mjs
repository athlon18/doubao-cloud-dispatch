// 签到提供方枢纽：统一管理多平台（Qoder、豆包、未来 WorkBuddy 等）的生命周期、调度元数据、管理接口与 CLI 分发。
// DCD 网关/HTTP 只依赖 hub.list()/get()/start()/stop()，新增平台不需要改核心调用点。
import { normalizeCheckinProvider, validateCheckinService, validateCheckinStatusView, checkinProviderMetadata } from './contract.mjs';
import { qoderCheckinProvider } from './providers/qoder.mjs';
import { doubaoCheckinProvider } from './providers/doubao.mjs';
import { workbuddyCheckinProvider } from './providers/workbuddy.mjs';
import { createHubScheduler } from './scheduler.mjs';
import { validateEventList } from './events/contract.mjs';

export const BUILTIN_CHECKIN_PROVIDERS = Object.freeze([qoderCheckinProvider, doubaoCheckinProvider, workbuddyCheckinProvider]);

export function createCheckinHub({
  configDir = null, logger = console, fetchImpl = globalThis.fetch,
  providers = null, overrides = {}, context = {}, now = Date.now, eventCacheMs = 60_000,
} = {}) {
  const clockNow = typeof context.now === 'function' ? context.now : now;
  const defs = (providers || BUILTIN_CHECKIN_PROVIDERS).map(normalizeCheckinProvider);
  const hasOverrides = overrides && Object.keys(overrides).length > 0;
  if (!configDir && !hasOverrides) throw new Error('createCheckinHub: configDir is required');
  const entries = new Map();
  for (const def of defs) {
    const override = overrides?.[def.id];
    const service = override || def.service || (typeof def.createService === 'function'
      ? def.createService({ configDir, logger, fetchImpl, ...context })
      : null);
    if (!service) throw new Error(`checkin provider ${def.id} 缺少 service`);
    validateCheckinService(service, def.id, def.capabilities);
    // 活动中心是签到提供方的可选扩展：声明 createEvents 的平台自动挂载，核心路由/前端不感知平台差异。
    if (!service.events && typeof def.createEvents === 'function') {
      const events = def.createEvents({ configDir, logger, fetchImpl, ...context, now: clockNow, service });
      if (events && typeof events.list === 'function') service.events = events;
    }
    // 运行时同样校验标准状态视图，防止提供方悄悄漂移；每次返回前校验，失败即抛出明确契约错误。
    const rawStatusView = service.statusView.bind(service);
    service.statusView = () => {
      const view = rawStatusView();
      validateCheckinStatusView(view, def.id);
      return view;
    };
    entries.set(def.id, { ...def, service });
  }
  const api = {
    entries,
    get(id) { return entries.get(String(id || '').trim().toLowerCase()) || null; },
    has(id) { return Boolean(this.get(id)); },
    getService(id) { return this.get(id)?.service || null; },
    list() {
      return [...entries.values()].map((e) => ({
        ...checkinProviderMetadata(e), enabled: true,
      }));
    },
    start() {
      const started = [];
      for (const e of entries.values()) {
        if (e.env_disable && process.env[e.env_disable] === '0') {
          logger?.log?.(`[checkin:${e.id}] scheduler disabled (${e.env_disable}=0)`);
          continue;
        }
        e.service.start?.();
        started.push(e.id);
      }
      scheduler.start();
      return started;
    },
    stop() {
      scheduler.stop();
      for (const e of entries.values()) e.service.stop?.();
    },
    close() {
      scheduler.stop();
      for (const e of entries.values()) e.service.close?.();
    },
    // 活动中心聚合：汇总所有声明 events 的签到提供方，统一按 schema v1 校验后返回；结果短时缓存，支持手动刷新。
    async events({ refresh = false } = {}) {
      const t = clockNow();
      if (!refresh && eventsCache.data && t - eventsCache.at < eventCacheMs) {
        return { ...eventsCache.data, from_cache: true };
      }
      const updatedAt = new Date(t).toISOString();
      const views = [];
      const providersMeta = [...entries.values()].map((e) => ({
        id: e.id, title: e.short_title || e.title, icon: e.icon || '', event_count: 0, account_count: 0,
      }));
      for (const e of entries.values()) {
        if (typeof e.service.events?.list !== 'function') continue;
        const meta = providersMeta.find((p) => p.id === e.id);
        let list;
        try {
          list = validateEventList(await e.service.events.list({ refresh }));
        } catch (err) {
          const message = String(err?.message || err).slice(0, 160);
          logger?.warn?.(`[checkin:events:${e.id}] 活动读取失败：${message}`);
          list = validateEventList([{
            schema_version: 1, id: 'events-unavailable', provider: e.id,
            provider_name: e.short_title || e.title, brand: e.short_title || e.title, icon: e.icon || '',
            kind: 'campaign', title: `${e.short_title || e.title} 活动`, subtitle: '活动数据暂时不可用',
            description: '活动适配器读取失败，稍后刷新重试。', status: 'unknown', status_label: '暂不可用',
            status_tone: 'danger', window_text: '', reward_text: '', metrics: [], rules: [],
            notice: message, link: null, accounts: [], actions: [], empty_text: '稍后刷新重试',
            updated_at: updatedAt, source: '活动中心',
          }]);
        }
        for (const view of list) {
          views.push(view);
          if (meta) {
            meta.event_count += 1;
            meta.account_count += view.accounts.length;
          }
        }
      }
      const data = {
        schema_version: 1,
        events: views,
        providers: providersMeta.filter((p) => p.event_count > 0 || entries.get(p.id)?.service?.events),
        updated_at: updatedAt,
        from_cache: false,
      };
      eventsCache = { at: t, data };
      return data;
    },
    // 活动动作分发：生成邀请码等平台动作统一走这里；执行后立即失效活动缓存，保证回到页面看到最新状态。
    async eventAction(payload = {}) {
      const providerId = String(payload.provider || '').trim().toLowerCase();
      const entry = api.get(providerId);
      if (!entry) throw Object.assign(new Error(`未知签到提供方：${providerId}`), { statusCode: 404 });
      if (typeof entry.service.events?.action !== 'function') {
        throw Object.assign(new Error(`该平台不支持活动动作：${providerId}`), { statusCode: 400 });
      }
      const result = await entry.service.events.action(payload);
      eventsCache = { at: 0, data: null };
      return { ...result, ok: true, provider: providerId };
    },
  };
  let eventsCache = { at: 0, data: null };
  const scheduler = createHubScheduler({ hub: api, configDir: configDir || '', logger });
  api.scheduler = scheduler;
  return api;
}
