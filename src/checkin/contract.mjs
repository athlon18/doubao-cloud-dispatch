// 签到提供方强契约：DCD 核心与前端只认识统一 Provider 描述、能力声明、服务必需方法与标准状态视图。
// 新增平台 = 实现满足本契约的 provider 模块并注册到 hub，不改网关/HTTP/前端签到主壳。
const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SCHEDULE_DRIVERS = new Set(['service', 'gateway', 'hub']);
const CAPABILITY_KEYS = Object.freeze([
  'accounts', 'manual_token', 'oauth_login', 'run', 'run_account', 'dry_run',
  'logs', 'toggle', 'rename', 'delete', 'copy_logs',
]);
const REQUIRED_SERVICE_METHODS = Object.freeze(['start', 'stop', 'close', 'statusView', 'logs']);
const LOGIN_METHODS = Object.freeze(['loginSites', 'loginStart', 'loginStatus', 'loginCancel', 'loginQr']);
const ACCOUNT_METHODS = Object.freeze(['addAccount', 'deleteAccount', 'toggleAccount', 'renameAccount']);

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

// 能力声明：前端按钮、管理路由与契约测试都由同一份能力表驱动，禁止用平台名硬编码分支。
export function normalizeCheckinCapabilities(raw, providerId = '') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`checkin provider ${providerId} 缺少 capabilities 能力声明`);
  }
  const out = {};
  for (const key of Object.keys(raw)) {
    if (!CAPABILITY_KEYS.includes(key)) throw new Error(`checkin provider ${providerId} capabilities 含未知能力：${key}`);
  }
  for (const key of CAPABILITY_KEYS) out[key] = raw[key] === true;
  if (!out.run) throw new Error(`checkin provider ${providerId} 必须声明 capabilities.run=true`);
  return Object.freeze(out);
}

export function normalizeCheckinProvider(def) {
  if (!def || typeof def !== 'object') throw new Error('checkin provider 必须是对象');
  const id = String(def.id || '').trim().toLowerCase();
  if (!ID_RE.test(id)) throw new Error(`checkin provider id 非法：${JSON.stringify(def.id)}`);
  const title = String(def.title || '').trim();
  if (!title) throw new Error(`checkin provider ${id} 缺少 title`);
  const description = String(def.description || '').trim();
  if (!description) throw new Error(`checkin provider ${id} 缺少 description`);
  const capabilities = normalizeCheckinCapabilities(def.capabilities, id);
  if (typeof def.createService !== 'function' && !(def.service && typeof def.service === 'object')) {
    throw new Error(`checkin provider ${id} 缺少 createService 或 service`);
  }
  if (!def.admin || typeof def.admin.handle !== 'function') throw new Error(`checkin provider ${id} 缺少 admin.handle`);
  if (!def.cli || typeof def.cli.run !== 'function') throw new Error(`checkin provider ${id} 缺少 cli.run`);
  return {
    id,
    title,
    short_title: String(def.short_title || title).trim(),
    description,
    icon: String(def.icon || 'check').trim() || 'check',
    env_disable: String(def.env_disable || '').trim(),
    capabilities,
    schedule: normalizeCheckinSchedule(def.schedule, id),
    createService: def.createService,
    service: def.service,
    admin: def.admin,
    cli: def.cli,
  };
}

// 服务运行时契约：生命周期 + 标准视图 + 日志是硬门槛；能力声明对应的管理/登录方法也必须存在。
export function validateCheckinService(service, providerId, capabilities = {}) {
  if (!service || typeof service !== 'object') throw new Error(`checkin provider ${providerId} 的 service 不是对象`);
  for (const name of REQUIRED_SERVICE_METHODS) {
    if (typeof service[name] !== 'function') throw new Error(`checkin provider ${providerId} 的 service 缺少方法 ${name}()`);
  }
  if (capabilities.run && typeof service.runNow !== 'function') {
    throw new Error(`checkin provider ${providerId} 声明了 run 但缺少 runNow()`);
  }
  if (capabilities.oauth_login) {
    for (const name of LOGIN_METHODS) {
      if (typeof service[name] !== 'function') throw new Error(`checkin provider ${providerId} 声明了 oauth_login 但缺少 ${name}()`);
    }
  }
  if (capabilities.manual_token || capabilities.toggle || capabilities.rename || capabilities.delete) {
    for (const name of ACCOUNT_METHODS) {
      if (typeof service[name] !== 'function') throw new Error(`checkin provider ${providerId} 声明了账号管理能力但缺少 ${name}()`);
    }
  }
  return true;
}

// 标准账号视图：所有提供方都必须产出同一组字段，前端通用页面只读这组字段与 facts/activity/balance_detail。
export function validateCheckinAccountView(account, providerId = '', index = 0) {
  const where = `checkin provider ${providerId} accounts[${index}]`;
  if (!account || typeof account !== 'object') throw new Error(`${where} 不是对象`);
  const id = String(account.id || account.name || '').trim();
  if (!id) throw new Error(`${where} 缺少 id/name`);
  if (typeof account.disabled !== 'boolean') throw new Error(`${where} 缺少 disabled 布尔值`);
  if (typeof account.today_done !== 'boolean') throw new Error(`${where} 缺少 today_done 布尔值`);
  if (!String(account.status_label || '').trim()) throw new Error(`${where} 缺少 status_label`);
  if (!Array.isArray(account.facts)) throw new Error(`${where} 缺少 facts 数组`);
  return true;
}

// 标准状态视图：provider/title/today/timezone/schedule/running/stats/accounts 必须齐全，账号满足标准账号契约。
export function validateCheckinStatusView(view, providerId = '') {
  if (!view || typeof view !== 'object' || Array.isArray(view)) throw new Error(`checkin provider ${providerId} statusView 必须返回对象`);
  if (String(view.provider || '') !== String(providerId)) throw new Error(`checkin provider ${providerId} statusView.provider=${JSON.stringify(view.provider)} 不匹配`);
  if (!String(view.title || '').trim()) throw new Error(`checkin provider ${providerId} statusView 缺少 title`);
  if (!String(view.today || '').trim()) throw new Error(`checkin provider ${providerId} statusView 缺少 today`);
  if (!String(view.timezone || '').trim()) throw new Error(`checkin provider ${providerId} statusView 缺少 timezone`);
  if (!view.schedule || typeof view.schedule !== 'object') throw new Error(`checkin provider ${providerId} statusView 缺少 schedule`);
  if (typeof view.running !== 'boolean') throw new Error(`checkin provider ${providerId} statusView.running 必须是布尔值`);
  if (!view.stats || typeof view.stats !== 'object' || Array.isArray(view.stats)) throw new Error(`checkin provider ${providerId} statusView 缺少 stats 对象`);
  if (!Array.isArray(view.accounts)) throw new Error(`checkin provider ${providerId} statusView.accounts 必须是数组`);
  if (view.results !== undefined && !Array.isArray(view.results)) throw new Error(`checkin provider ${providerId} statusView.results 必须是数组`);
  view.accounts.forEach((a, i) => validateCheckinAccountView(a, providerId, i));
  return true;
}

export function checkinProviderMetadata(def) {
  return {
    id: def.id,
    title: def.title,
    short_title: def.short_title,
    description: def.description,
    icon: def.icon,
    capabilities: def.capabilities,
    schedule: def.schedule,
  };
}
