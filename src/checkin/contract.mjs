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
    ...(src.cron ? { cron: String(src.cron).trim().slice(0, 80) } : {}),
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

const UI_SCHEMA_VERSION = 1;
const STATUS_TONES = new Set(['', 'ok', 'warn', 'danger', 'info']);
const DETAIL_SECTIONS = new Set(['facts', 'activity', 'balance', 'token']);
const UI_TEXT_FIELDS = [
  'brand', 'account_label', 'account_description', 'account_empty_text',
  'login_title', 'login_help', 'manual_title', 'logs_description',
];

// 界面描述契约：每个提供方用同一份 ui 元数据声明品牌、文案、区域、表单字段、详情区与奖励单位。
// 前端通用视图只消费这份描述，不再按 provider id 写平台专属页面。
export function normalizeCheckinUi(raw, opts = {}) {
  const providerId = String(opts.id || opts.provider || '').trim();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`checkin provider ${providerId} 缺少 ui 界面描述`);
  }
  if (raw.schema_version !== UI_SCHEMA_VERSION) {
    throw new Error(`checkin provider ${providerId} ui.schema_version 必须是 ${UI_SCHEMA_VERSION}`);
  }
  const out = { schema_version: UI_SCHEMA_VERSION };
  for (const field of UI_TEXT_FIELDS) {
    const value = String(raw[field] || opts[field === 'brand' ? 'short_title' : ''] || '').trim();
    if (!value) throw new Error(`checkin provider ${providerId} ui 缺少 ${field}`);
    out[field] = value;
  }
  out.icon = String(raw.icon || opts.icon || 'check').trim() || 'check';
  const regions = Array.isArray(raw.regions) ? raw.regions : [];
  out.regions = Object.freeze(regions.map((r, i) => {
    if (!r || typeof r !== 'object') throw new Error(`checkin provider ${providerId} ui.regions[${i}] 不是对象`);
    const id = String(r.id || '').trim();
    const name = String(r.name || '').trim();
    if (!id || !name) throw new Error(`checkin provider ${providerId} ui.regions[${i}] 缺少 id/name`);
    return Object.freeze({ ...r, id, name });
  }));
  if (!out.regions.length) throw new Error(`checkin provider ${providerId} ui 缺少 regions`);
  const formFields = Array.isArray(raw.form_fields) ? raw.form_fields : null;
  if (!formFields) throw new Error(`checkin provider ${providerId} ui 缺少 form_fields 数组`);
  out.form_fields = Object.freeze(formFields.map((x) => String(x || '').trim()).filter(Boolean));
  const detailSections = Array.isArray(raw.detail_sections) ? raw.detail_sections : null;
  if (!detailSections || !detailSections.length) throw new Error(`checkin provider ${providerId} ui 缺少 detail_sections 数组`);
  for (const sec of detailSections) {
    if (!DETAIL_SECTIONS.has(sec)) throw new Error(`checkin provider ${providerId} ui.detail_sections 含未知区块：${sec}`);
  }
  out.detail_sections = Object.freeze([...new Set(detailSections)]);
  const rewardUnit = String(raw.reward_unit || '').trim();
  if (!rewardUnit) throw new Error(`checkin provider ${providerId} ui 缺少 reward_unit`);
  out.reward_unit = rewardUnit;
  const rawMeta = raw.status_meta && typeof raw.status_meta === 'object' && !Array.isArray(raw.status_meta) ? raw.status_meta : {};
  const statusMeta = {};
  for (const [code, value] of Object.entries(rawMeta)) {
    if (!code || !value || typeof value !== 'object') continue;
    const label = String(value.label || '').trim();
    const tone = String(value.tone || '').trim();
    if (!label) throw new Error(`checkin provider ${providerId} ui.status_meta.${code} 缺少 label`);
    if (!STATUS_TONES.has(tone)) throw new Error(`checkin provider ${providerId} ui.status_meta.${code}.tone 非法：${tone}`);
    statusMeta[code] = Object.freeze({ label, tone });
  }
  out.status_meta = Object.freeze(statusMeta);
  out.capabilities = opts.capabilities ? normalizeCheckinCapabilities(opts.capabilities, providerId) : normalizeCheckinCapabilities(raw.capabilities, providerId);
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
  const icon = String(def.icon || 'check').trim() || 'check';
  const shortTitle = String(def.short_title || title).trim();
  const ui = normalizeCheckinUi(def.ui, { id, title, short_title: shortTitle, description, icon, capabilities });
  return {
    id,
    title,
    short_title: shortTitle,
    description,
    icon,
    env_disable: String(def.env_disable || '').trim(),
    capabilities,
    schedule: normalizeCheckinSchedule(def.schedule, id),
    ui,
    createService: def.createService,
    ...(typeof def.createEvents === 'function' ? { createEvents: def.createEvents } : {}),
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
const REQUIRED_ACCOUNT_STRINGS = [
  'id', 'name', 'region', 'region_name', 'channel', 'source_name', 'credential',
  'status_code', 'status_label', 'status_tone', 'status_message', 'last_attempt',
  'next_attempt_at', 'reward_unit', 'quota_text',
];
const REQUIRED_ACCOUNT_NUMBERS = ['total_success', 'consecutive_failures'];

export function validateCheckinAccountView(account, providerId = '', index = 0) {
  const where = `checkin provider ${providerId} accounts[${index}]`;
  if (!account || typeof account !== 'object') throw new Error(`${where} 不是对象`);
  const id = String(account.id || account.name || '').trim();
  if (!id) throw new Error(`${where} 缺少 id/name`);
  if (typeof account.disabled !== 'boolean') throw new Error(`${where} 缺少 disabled 布尔值`);
  if (typeof account.enabled !== 'boolean') throw new Error(`${where} 缺少 enabled 布尔值`);
  if (account.enabled === account.disabled) throw new Error(`${where} enabled 与 disabled 必须互斥`);
  if (typeof account.today_done !== 'boolean') throw new Error(`${where} 缺少 today_done 布尔值`);
  for (const field of REQUIRED_ACCOUNT_STRINGS) {
    if (typeof account[field] !== 'string') throw new Error(`${where} 缺少 ${field} 字符串字段`);
  }
  if (!account.id.trim() || !account.name.trim()) throw new Error(`${where} id/name 不能为空`);
  if (!account.region.trim() || !account.region_name.trim()) throw new Error(`${where} 缺少 region/region_name`);
  if (!account.source_name.trim()) throw new Error(`${where} 缺少 source_name`);
  if (!account.status_code.trim()) throw new Error(`${where} 缺少 status_code`);
  if (!account.status_label.trim()) throw new Error(`${where} 缺少 status_label`);
  if (!STATUS_TONES.has(account.status_tone)) throw new Error(`${where} status_tone 非法：${JSON.stringify(account.status_tone)}`);
  if (!account.reward_unit.trim()) throw new Error(`${where} 缺少 reward_unit`);
  for (const field of ['last_reward', 'streak_days', 'balance']) {
    if (account[field] !== null && (typeof account[field] !== 'number' || !Number.isFinite(account[field]))) {
      throw new Error(`${where} ${field} 必须是数字或 null`);
    }
  }
  for (const field of REQUIRED_ACCOUNT_NUMBERS) {
    if (typeof account[field] !== 'number' || !Number.isFinite(account[field]) || account[field] < 0) {
      throw new Error(`${where} ${field} 必须是非负数字`);
    }
  }
  if (!Array.isArray(account.facts)) throw new Error(`${where} 缺少 facts 数组`);
  account.facts.forEach((f, i) => {
    if (!f || typeof f !== 'object' || typeof f.label !== 'string' || !f.label.trim() || f.value === undefined || f.value === null || f.value === '') {
      throw new Error(`${where}.facts[${i}] 缺少 label/value`);
    }
  });
  if (!Array.isArray(account.actions)) throw new Error(`${where} 缺少 actions 数组`);
  for (const field of ['activity', 'balance_detail', 'token']) {
    if (account[field] !== null && (typeof account[field] !== 'object' || Array.isArray(account[field]))) {
      throw new Error(`${where} ${field} 必须是对象或 null`);
    }
  }
  if (!account.state || typeof account.state !== 'object' || Array.isArray(account.state)) throw new Error(`${where} 缺少 state 对象`);
  return true;
}

export function validateCheckinResultView(result, providerId = '', index = 0) {
  const where = `checkin provider ${providerId} results[${index}]`;
  if (!result || typeof result !== 'object') throw new Error(`${where} 不是对象`);
  if (!String(result.account || '').trim()) throw new Error(`${where} 缺少 account`);
  if (typeof result.status_code !== 'string' || !result.status_code.trim()) throw new Error(`${where} 缺少 status_code`);
  if (typeof result.status_label !== 'string' || !result.status_label.trim()) throw new Error(`${where} 缺少 status_label`);
  if (!STATUS_TONES.has(result.status_tone)) throw new Error(`${where} status_tone 非法`);
  if (typeof result.message !== 'string') throw new Error(`${where} 缺少 message`);
  if (typeof result.reward !== 'number' || !Number.isFinite(result.reward)) throw new Error(`${where} reward 必须是数字`);
  if (typeof result.reward_unit !== 'string' || !result.reward_unit.trim()) throw new Error(`${where} 缺少 reward_unit`);
  if (result.balance !== null && (typeof result.balance !== 'number' || !Number.isFinite(result.balance))) throw new Error(`${where} balance 必须是数字或 null`);
  if (typeof result.at !== 'string') throw new Error(`${where} 缺少 at`);
  if (typeof result.refreshed !== 'boolean') throw new Error(`${where} 缺少 refreshed 布尔值`);
  return true;
}

function validateRoundView(round, providerId, field) {
  if (round === null || round === undefined) return true;
  if (typeof round !== 'object' || Array.isArray(round)) throw new Error(`checkin provider ${providerId} statusView.${field} 必须是对象或 null`);
  if (typeof round.at !== 'string' || !round.at.trim()) throw new Error(`checkin provider ${providerId} statusView.${field}.at 必须是非空字符串`);
  if (round.results !== undefined) {
    if (!Array.isArray(round.results)) throw new Error(`checkin provider ${providerId} statusView.${field}.results 必须是数组`);
    round.results.forEach((r, i) => validateCheckinResultView(r, providerId, i));
  }
  return true;
}

// 标准状态视图：所有提供方返回同一份 schema v1 视图，hub 每次返回前强校验。
export function validateCheckinStatusView(view, providerId = '') {
  if (!view || typeof view !== 'object' || Array.isArray(view)) throw new Error(`checkin provider ${providerId} statusView 必须返回对象`);
  if (view.schema_version !== UI_SCHEMA_VERSION) throw new Error(`checkin provider ${providerId} statusView.schema_version 必须是 ${UI_SCHEMA_VERSION}`);
  if (String(view.provider || '') !== String(providerId)) throw new Error(`checkin provider ${providerId} statusView.provider=${JSON.stringify(view.provider)} 不匹配`);
  for (const field of ['title', 'short_title', 'brand', 'description', 'icon', 'today', 'now', 'timezone']) {
    if (typeof view[field] !== 'string' || !view[field].trim()) throw new Error(`checkin provider ${providerId} statusView 缺少 ${field}`);
  }
  if (!view.schedule || typeof view.schedule !== 'object') throw new Error(`checkin provider ${providerId} statusView 缺少 schedule`);
  normalizeCheckinSchedule(view.schedule, providerId);
  if (typeof view.running !== 'boolean') throw new Error(`checkin provider ${providerId} statusView.running 必须是布尔值`);
  const capabilities = normalizeCheckinCapabilities(view.capabilities, providerId);
  normalizeCheckinUi(view.ui, {
    id: providerId, title: view.title, short_title: view.short_title, description: view.description,
    icon: view.icon, capabilities,
  });
  if (JSON.stringify(view.ui.capabilities) !== JSON.stringify(capabilities)) {
    throw new Error(`checkin provider ${providerId} statusView.ui.capabilities 必须与 statusView.capabilities 一致`);
  }
  if (!view.stats || typeof view.stats !== 'object' || Array.isArray(view.stats)) throw new Error(`checkin provider ${providerId} statusView 缺少 stats 对象`);
  if (!Array.isArray(view.accounts)) throw new Error(`checkin provider ${providerId} statusView.accounts 必须是数组`);
  if (!Array.isArray(view.results)) throw new Error(`checkin provider ${providerId} statusView.results 必须是数组`);
  view.accounts.forEach((a, i) => validateCheckinAccountView(a, providerId, i));
  view.results.forEach((r, i) => validateCheckinResultView(r, providerId, i));
  validateRoundView(view.last_manual, providerId, 'last_manual');
  validateRoundView(view.last_scheduled, providerId, 'last_scheduled');
  const stdStats = ['total', 'enabled', 'disabled', 'today_done', 'pending', 'needs_login', 'failed'];
  for (const key of stdStats) {
    if (typeof view.stats[key] !== 'number' || !Number.isFinite(view.stats[key]) || view.stats[key] < 0) {
      throw new Error(`checkin provider ${providerId} statusView.stats.${key} 必须是非负数字`);
    }
  }
  const enabled = view.accounts.filter((a) => !a.disabled).length;
  if (view.stats.total !== view.accounts.length) throw new Error(`checkin provider ${providerId} stats.total 与 accounts 数量不一致`);
  if (view.stats.enabled !== enabled || view.stats.disabled !== view.accounts.length - enabled) {
    throw new Error(`checkin provider ${providerId} stats.enabled/disabled 与 accounts 不一致`);
  }
  const done = view.accounts.filter((a) => !a.disabled && a.today_done).length;
  if (view.stats.today_done !== done) throw new Error(`checkin provider ${providerId} stats.today_done 与 accounts 不一致`);
  if (view.stats.pending !== Math.max(0, enabled - done)) throw new Error(`checkin provider ${providerId} stats.pending 与 accounts 不一致`);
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
    ui: def.ui,
  };
}
