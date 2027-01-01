// 前端签到提供方契约：所有页签描述、能力声明与标准状态视图都在这里校验，新增平台只实现同一套接口。
const CAPABILITY_KEYS = Object.freeze([
  'accounts', 'manual_token', 'oauth_login', 'run', 'run_account', 'dry_run',
  'logs', 'toggle', 'rename', 'delete', 'copy_logs',
]);

export function normalizeCheckinCapabilities(raw = {}) {
  const out = {};
  for (const key of CAPABILITY_KEYS) out[key] = raw?.[key] === true;
  return Object.freeze(out);
}

const UI_TEXT_FIELDS = ['brand', 'account_label', 'account_description', 'account_empty_text', 'login_title', 'login_help', 'manual_title', 'logs_description'];
const UI_TONES = new Set(['', 'ok', 'warn', 'danger', 'info']);
const DETAIL_SECTIONS = new Set(['facts', 'activity', 'balance', 'token']);

// 前端界面描述契约：与后端 normalizeCheckinUi 保持同一 schema v1，只在字段完整时严格校验。
export function normalizeCheckinUi(raw, { strict = true } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (strict) throw new Error('签到界面描述必须是对象');
    return {};
  }
  if (raw.schema_version !== 1) {
    if (strict) throw new Error('签到界面描述 schema_version 必须是 1');
    return raw;
  }
  const out = { ...raw, schema_version: 1 };
  for (const field of UI_TEXT_FIELDS) {
    const value = String(raw[field] || '').trim();
    if (!value) {
      if (strict) throw new Error(`签到界面描述缺少 ${field}`);
      continue;
    }
    out[field] = value;
  }
  out.icon = String(raw.icon || 'check').trim() || 'check';
  const regions = Array.isArray(raw.regions) ? raw.regions : [];
  if (strict && !regions.length) throw new Error('签到界面描述缺少 regions');
  out.regions = regions.filter((r) => r && typeof r === 'object' && String(r.id || '').trim() && String(r.name || '').trim());
  if (Array.isArray(raw.form_fields)) out.form_fields = raw.form_fields.map((x) => String(x || '').trim()).filter(Boolean);
  if (Array.isArray(raw.detail_sections)) {
    for (const sec of raw.detail_sections) {
      if (!DETAIL_SECTIONS.has(sec)) throw new Error(`签到界面描述含未知详情区块：${sec}`);
    }
    out.detail_sections = [...new Set(raw.detail_sections)];
  } else if (strict) {
    throw new Error('签到界面描述缺少 detail_sections');
  }
  out.reward_unit = String(raw.reward_unit || '').trim();
  if (strict && !out.reward_unit) throw new Error('签到界面描述缺少 reward_unit');
  const statusMeta = raw.status_meta && typeof raw.status_meta === 'object' ? raw.status_meta : {};
  out.status_meta = {};
  for (const [code, value] of Object.entries(statusMeta)) {
    if (!value || typeof value !== 'object') continue;
    const label = String(value.label || '').trim();
    const tone = String(value.tone || '').trim();
    if (!label) { if (strict) throw new Error(`签到界面描述 status_meta.${code} 缺少 label`); continue; }
    if (!UI_TONES.has(tone)) throw new Error(`签到界面描述 status_meta.${code}.tone 非法：${tone}`);
    out.status_meta[code] = { label, tone };
  }
  if (raw.capabilities) out.capabilities = normalizeCheckinCapabilities(raw.capabilities);
  return out;
}

export function defineCheckinProvider(def) {
  if (!def || typeof def !== 'object') throw new Error('签到提供方描述必须是对象');
  for (const field of ['id', 'title', 'short_title', 'description', 'icon']) {
    if (!String(def[field] || '').trim()) throw new Error(`签到提供方缺少 ${field}`);
  }
  if (typeof def.render !== 'function') throw new Error(`签到提供方 ${def.id} 缺少 render()`);
  if (!def.capabilities || typeof def.capabilities !== 'object' || Array.isArray(def.capabilities)) {
    throw new Error(`签到提供方 ${def.id} 缺少 capabilities 能力声明`);
  }
  const capabilities = normalizeCheckinCapabilities(def.capabilities);
  if (!capabilities.run) throw new Error(`签到提供方 ${def.id} 必须声明 capabilities.run=true`);
  const ui = def.ui ? normalizeCheckinUi(def.ui) : undefined;
  return Object.freeze({ ...def, ...(ui ? { ui } : {}), capabilities });
}

// 标准状态视图归一：后端产出的标准账号字段是唯一数据源，前端不再按平台名写分支。
export function normalizeCheckinStatus(status = {}) {
  const ui = normalizeCheckinUi(status.ui, { strict: false });
  const accounts = Array.isArray(status.accounts) ? status.accounts.map((a) => {
    const code = a.status_code || a.state?.last_status || a.state || '';
    const meta = checkinStatusMeta({ status_code: code, status_label: a.status_label || a.message, status_tone: a.status_tone });
    return {
      ...a,
      id: a.id || a.name || a.label || '',
      name: a.name || a.label || a.id || '',
      status_code: code,
      status_label: a.status_label || a.message || meta.label || '待签到',
      status_tone: a.status_tone || meta.tone || '',
      facts: Array.isArray(a.facts) ? a.facts.filter((f) => f && f.label && f.value !== undefined && f.value !== '') : [],
    };
  }) : [];
  const enabled = accounts.filter((a) => !a.disabled);
  const done = enabled.filter((a) => a.today_done === true).length;
  const needsLogin = enabled.filter((a) => ['NEEDS_LOGIN', 'auth_invalid'].includes(a.status_code)).length;
  const failed = enabled.filter((a) => ['FAILED', 'failed', 'claim_rejected'].includes(a.status_code)).length;
  const gatewayDisabled = accounts.filter((a) => a.gateway_disabled === true).length;
  const lastAttempt = accounts.map((a) => a.last_attempt || a.state?.last_attempt || '').filter(Boolean).sort().pop() || '';
  return {
    provider: status.provider || '',
    title: status.title || ui.brand || '签到',
    brand: ui.brand || status.brand || status.title || '',
    icon: ui.icon || status.icon || 'check',
    ui,
    capabilities: normalizeCheckinCapabilities(status.capabilities || ui.capabilities),
    schedule: status.schedule || {},
    accounts,
    results: Array.isArray(status.results) ? status.results : [],
    summary: {
      accounts, total: accounts.length, enabled: enabled.length, disabled: accounts.length - enabled.length, gatewayDisabled,
      done, needsLogin, failed, pending: Math.max(0, enabled.length - done), lastAttempt,
    },
  };
}

const COMMON_STATUS_LABELS = Object.freeze({
  CLAIMED: ['已领取', 'ok'],
  ALREADY_CLAIMED: ['今日已签', 'ok'],
  NO_ACTIVITY: ['无活动', 'warn'],
  NEEDS_LOGIN: ['需重新登录', 'danger'],
  FAILED: ['失败', 'danger'],
  DRY_RUN: ['预演', ''],
  signed: ['今日已签', 'ok'],
  already: ['今日已签', 'ok'],
  claim_capped: ['今日已签', 'ok'],
  no_activity: ['无活动', ''],
  auth_invalid: ['登录失效', 'danger'],
  claim_rejected: ['领取被拒', 'danger'],
  failed: ['失败', 'danger'],
  pending: ['待签到', 'warn'],
});

export function checkinStatusMeta(row = {}) {
  const code = String(row.status_code || row.status || row.state || '');
  const common = COMMON_STATUS_LABELS[code];
  const label = row.status_label || (common ? common[0] : (code || '未执行'));
  const tone = row.status_tone || (common ? common[1] : '');
  return { label, tone };
}
