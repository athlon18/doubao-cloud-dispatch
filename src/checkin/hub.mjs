// 签到提供方枢纽：统一管理多平台（Qoder、豆包、未来 WorkBuddy 等）的生命周期、调度元数据、管理接口与 CLI 分发。
// DCD 网关/HTTP 只依赖 hub.list()/get()/start()/stop()，新增平台不需要改核心调用点。
import { normalizeCheckinProvider, validateCheckinService, validateCheckinStatusView, checkinProviderMetadata } from './contract.mjs';
import { qoderCheckinProvider } from './providers/qoder.mjs';
import { doubaoCheckinProvider } from './providers/doubao.mjs';
import { workbuddyCheckinProvider } from './providers/workbuddy.mjs';
import { createHubScheduler } from './scheduler.mjs';

export const BUILTIN_CHECKIN_PROVIDERS = Object.freeze([qoderCheckinProvider, doubaoCheckinProvider, workbuddyCheckinProvider]);

export function createCheckinHub({
  configDir = null, logger = console, fetchImpl = globalThis.fetch,
  providers = null, overrides = {}, context = {},
} = {}) {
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
  };
  const scheduler = createHubScheduler({ hub: api, configDir: configDir || '', logger });
  api.scheduler = scheduler;
  return api;
}
