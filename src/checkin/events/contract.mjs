// 签到活动中心通用契约（schema v1）：限时活动、邀请码、奖励规则与账号动态状态统一走这一套结构。
// 各平台只提供数据适配器，不新增平台专属页面或字段；前端只按本契约渲染，新增活动类型不需要改核心路由。

export const EVENT_SCHEMA_VERSION = 1;

export const EVENT_STATUSES = Object.freeze(['active', 'upcoming', 'ended', 'paused', 'unknown']);
export const EVENT_TONES = Object.freeze(['', 'ok', 'warn', 'danger']);
export const EVENT_KINDS = Object.freeze(['invite', 'limited', 'campaign']);
export const EVENT_ACTION_KINDS = Object.freeze(['primary', 'default', 'danger']);

const MAX_ACCOUNTS = 100;
const MAX_METRICS = 12;
const MAX_RULES = 12;
const MAX_TEXT = 600;

function assertObject(value, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${where} 必须是对象`);
  }
  return value;
}

function cleanText(value, max = MAX_TEXT) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function readString(value, where, { required = false, max = MAX_TEXT } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new Error(`${where} 不能为空`);
    return '';
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error(`${where} 必须是字符串`);
  }
  const text = cleanText(value, max);
  if (required && !text) throw new Error(`${where} 不能为空`);
  return text;
}

function readEnum(value, allowed, where, fallback = '') {
  const text = value === undefined || value === null || value === '' ? fallback : String(value).trim();
  if (!allowed.includes(text)) throw new Error(`${where} 取值非法：${text}`);
  return text;
}

function readItems(value, where, maxItems) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${where} 必须是数组`);
  if (value.length > maxItems) throw new Error(`${where} 数量超过上限 ${maxItems}`);
  return value;
}

function normalizeKvList(list, where, { maxItems, allowTone = false } = {}) {
  return readItems(list, where, maxItems).map((raw, index) => {
    const item = assertObject(raw, `${where}[${index}]`);
    const out = {
      label: readString(item.label, `${where}[${index}].label`, { required: true, max: 80 }),
      value: readString(item.value, `${where}[${index}].value`, { required: true, max: 240 }),
    };
    if (allowTone && item.tone !== undefined && item.tone !== null && item.tone !== '') {
      out.tone = readEnum(item.tone, EVENT_TONES, `${where}[${index}].tone`);
    }
    return out;
  });
}

function normalizeActionInput(value, where) {
  if (value === undefined || value === null) return null;
  const obj = assertObject(value, where);
  const rawMax = Number(obj.maxLength ?? obj.max_length ?? 120);
  const maxLength = Number.isInteger(rawMax) && rawMax > 0 && rawMax <= 500 ? rawMax : 120;
  return {
    label: readString(obj.label, `${where}.label`, { required: true, max: 80 }),
    placeholder: readString(obj.placeholder, `${where}.placeholder`, { max: 160 }),
    message: readString(obj.message, `${where}.message`, { max: 240 }),
    maxLength,
  };
}

function normalizeActions(list, where) {
  return readItems(list, where, 8).map((raw, index) => {
    const item = assertObject(raw, `${where}[${index}]`);
    const out = {
      id: readString(item.id, `${where}[${index}].id`, { required: true, max: 64 }),
      label: readString(item.label, `${where}[${index}].label`, { required: true, max: 80 }),
      kind: readEnum(item.kind, EVENT_ACTION_KINDS, `${where}[${index}].kind`, 'default'),
    };
    const confirm = readString(item.confirm, `${where}[${index}].confirm`, { max: 240 });
    if (confirm) out.confirm = confirm;
    const input = normalizeActionInput(item.input, `${where}[${index}].input`);
    if (input) out.input = input;
    return out;
  });
}

function normalizeLink(value, where) {
  if (value === undefined || value === null) return null;
  const obj = assertObject(value, where);
  const url = readString(obj.url, `${where}.url`, { required: true, max: 600 });
  if (!/^https?:\/\//i.test(url)) throw new Error(`${where}.url 必须是 http(s) 地址`);
  return {
    label: readString(obj.label, `${where}.label`, { required: true, max: 80 }),
    url,
  };
}

function normalizeAccount(raw, index, eventProvider) {
  const where = `event.${eventProvider}.accounts[${index}]`;
  const item = assertObject(raw, where);
  return {
    id: readString(item.id, `${where}.id`, { required: true, max: 120 }),
    name: readString(item.name, `${where}.name`, { required: true, max: 160 }),
    label: readString(item.label, `${where}.label`, { max: 120 }),
    meta: readString(item.meta, `${where}.meta`, { max: 160 }),
    status: readString(item.status, `${where}.status`, { required: true, max: 40 }),
    status_label: readString(item.status_label, `${where}.status_label`, { required: true, max: 80 }),
    status_tone: readEnum(item.status_tone, EVENT_TONES, `${where}.status_tone`, ''),
    code: readString(item.code, `${where}.code`, { max: 120 }),
    code_label: readString(item.code_label, `${where}.code_label`, { max: 40 }) || '邀请码',
    code_expires_at: readString(item.code_expires_at, `${where}.code_expires_at`, { max: 80 }),
    link: normalizeLink(item.link, `${where}.link`),
    metrics: normalizeKvList(item.metrics, `${where}.metrics`, { maxItems: MAX_METRICS, allowTone: true }),
    note: readString(item.note, `${where}.note`, { max: 240 }),
    disabled: item.disabled === true,
    actions: normalizeActions(item.actions, `${where}.actions`),
  };
}

// 校验并规范化单个活动视图；任何平台适配器返回前都经过这里，避免字段漂移。
export function normalizeEventView(raw) {
  const item = assertObject(raw, 'event');
  const provider = readString(item.provider, 'event.provider', { required: true, max: 40 });
  const id = readString(item.id, 'event.id', { required: true, max: 80 });
  const where = `event.${provider}.${id}`;
  const accounts = readItems(item.accounts, `${where}.accounts`, MAX_ACCOUNTS)
    .map((account, index) => normalizeAccount(account, index, provider));
  return {
    schema_version: EVENT_SCHEMA_VERSION,
    id,
    provider,
    provider_name: readString(item.provider_name, `${where}.provider_name`, { required: true, max: 60 }),
    brand: readString(item.brand, `${where}.brand`, { required: true, max: 60 }),
    icon: readString(item.icon, `${where}.icon`, { max: 40 }),
    kind: readEnum(item.kind, EVENT_KINDS, `${where}.kind`, 'limited'),
    title: readString(item.title, `${where}.title`, { required: true, max: 120 }),
    subtitle: readString(item.subtitle, `${where}.subtitle`, { max: 200 }),
    description: readString(item.description, `${where}.description`, { max: 600 }),
    status: readEnum(item.status, EVENT_STATUSES, `${where}.status`, 'unknown'),
    status_label: readString(item.status_label, `${where}.status_label`, { required: true, max: 40 }),
    status_tone: readEnum(item.status_tone, EVENT_TONES, `${where}.status_tone`, ''),
    window_text: readString(item.window_text, `${where}.window_text`, { max: 160 }),
    reward_text: readString(item.reward_text, `${where}.reward_text`, { max: 240 }),
    metrics: normalizeKvList(item.metrics, `${where}.metrics`, { maxItems: MAX_METRICS, allowTone: true }),
    rules: normalizeKvList(item.rules, `${where}.rules`, { maxItems: MAX_RULES }),
    notice: readString(item.notice, `${where}.notice`, { max: 320 }),
    link: normalizeLink(item.link, `${where}.link`),
    accounts,
    actions: normalizeActions(item.actions, `${where}.actions`),
    empty_text: readString(item.empty_text, `${where}.empty_text`, { max: 240 }),
    updated_at: readString(item.updated_at, `${where}.updated_at`, { max: 80 }),
    source: readString(item.source, `${where}.source`, { max: 120 }),
  };
}

export function validateEventList(list) {
  if (!Array.isArray(list)) throw new Error('events 必须是数组');
  const seen = new Set();
  return list.map((event, index) => {
    const normalized = normalizeEventView(event);
    const key = `${normalized.provider}:${normalized.id}`;
    if (seen.has(key)) throw new Error(`activities 中存在重复活动：${key}`);
    seen.add(key);
    void index;
    return normalized;
  });
}
