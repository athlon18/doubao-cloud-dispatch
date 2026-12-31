// 签到提供方契约：DCD 核心只认识 Provider 描述，不直接依赖任何具体平台（Qoder / 豆包 / WorkBuddy 等）。
// 新增平台 = 实现一个满足该契约的 provider 模块并注册到 hub 的 providers 列表，无需改网关/HTTP/前端主壳。
const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SCHEDULE_DRIVERS = new Set(['service', 'gateway', 'hub']);

function normalizeHHMM(value, field, providerId, fallback) {
  const raw = value === undefined || value === null || value === '' ? fallback : String(value).trim();
  if (!HHMM_RE.test(raw)) throw new Error(`checkin provider ${providerId} schedule.${field} 必须是 HH:MM：${JSON.stringify(value)}`);
  return raw;
}

function minutesOf(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function nonNegativeSeconds(value, field, providerId) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new Error(`checkin provider ${providerId} schedule.${field} 必须是非负数`);
  return Math.min(3600, Math.round(n));
}

export const DEFAULT_CHECKIN_SCHEDULE = Object.freeze({
  timezone: 'Asia/Shanghai',
  reset_at: '00:00',
  run_at: '00:05',
  catch_up: true,
  driver: 'service',
  jitter_seconds: 0,
  account_gap_seconds: 0,
  note: '',
});

// 调度元数据：描述「平台什么时候换日 / 默认什么时候跑 / 由谁驱动」。
// - reset_at：业务日切（可签窗口起点），Qoder 10:00，豆包/WorkBuddy 00:00（北京时间）；
// - run_at：默认首次尝试时刻，必须 >= reset_at；
// - driver：service=提供方自带调度器（Qoder）、gateway=宿主网关既有调度器（豆包）、hub=checkin 通用调度器（WorkBuddy 等新平台）。
export function normalizeCheckinSchedule(raw, providerId = '') {
  const src = raw === undefined || raw === null ? {} : raw;
  if (typeof src !== 'object' || Array.isArray(src)) throw new Error(`checkin provider ${providerId} schedule 必须是对象`);
  const timezone = String(src.timezone || DEFAULT_CHECKIN_SCHEDULE.timezone).trim();
  if (!timezone || timezone.length > 64) throw new Error(`checkin provider ${providerId} schedule.timezone 非法`);
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(0); } catch { throw new Error(`checkin provider ${providerId} schedule.timezone 非法：${JSON.stringify(timezone)}`); }
  const reset_at = normalizeHHMM(src.reset_at, 'reset_at', providerId, DEFAULT_CHECKIN_SCHEDULE.reset_at);
  const run_at = normalizeHHMM(src.run_at, 'run_at', providerId, DEFAULT_CHECKIN_SCHEDULE.run_at);
  if (minutesOf(run_at) < minutesOf(reset_at)) {
    throw new Error(`checkin provider ${providerId} schedule.run_at(${run_at}) 不能早于 reset_at(${reset_at})`);
  }
  const driver = String(src.driver || DEFAULT_CHECKIN_SCHEDULE.driver).trim().toLowerCase();
  if (!SCHEDULE_DRIVERS.has(driver)) throw new Error(`checkin provider ${providerId} schedule.driver 非法：${JSON.stringify(src.driver)}`);
  return Object.freeze({
    timezone,
    reset_at,
    run_at,
    catch_up: src.catch_up !== false,
    driver,
    jitter_seconds: nonNegativeSeconds(src.jitter_seconds, 'jitter_seconds', providerId),
    account_gap_seconds: nonNegativeSeconds(src.account_gap_seconds, 'account_gap_seconds', providerId),
    note: String(src.note || '').trim().slice(0, 200),
  });
}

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
    schedule: normalizeCheckinSchedule(def.schedule, id),
    createService: def.createService,
    service: def.service,
    admin: def.admin || null,
    cli: def.cli || null,
  };
}
