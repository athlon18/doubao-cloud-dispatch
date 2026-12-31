// 签到提供方契约：DCD 核心只认识 Provider 描述，不直接依赖任何具体平台（Qoder / WorkBuddy 等）。
// 新增平台 = 实现一个满足该契约的 provider 模块并注册到 hub 的 providers 列表，无需改网关/HTTP/前端主壳。
const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;

export function normalizeCheckinProvider(def) {
  if (!def || typeof def !== 'object') throw new Error('checkin provider 必须是对象');
  const id = String(def.id || '').trim().toLowerCase();
  if (!ID_RE.test(id)) throw new Error(`checkin provider id 非法：${JSON.stringify(def.id)}`);
  const title = String(def.title || '').trim();
  if (!title) throw new Error(`checkin provider ${id} 缺少 title`);
  return {
    id,
    title,
    short_title: String(def.short_title || title).trim(),
    description: String(def.description || '').trim(),
    icon: String(def.icon || 'check'),
    env_disable: String(def.env_disable || '').trim(),
    createService: def.createService,
    service: def.service,
    admin: def.admin || null,
    cli: def.cli || null,
  };
}
