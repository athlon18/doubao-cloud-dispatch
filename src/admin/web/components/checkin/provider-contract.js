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

export function defineCheckinProvider(def) {
  if (!def || typeof def !== 'object') throw new Error('签到提供方描述必须是对象');
  for (const field of ['id', 'title', 'short_title', 'description', 'icon']) {
    if (!String(def[field] || '').trim()) throw new Error(`签到提供方缺少 ${field}`);
  }
  if (typeof def.render !== 'function') throw new Error(`签到提供方 ${def.id} 缺少 render()`);
  return Object.freeze({
    ...def,
    capabilities: normalizeCheckinCapabilities(def.capabilities),
  });
}

// 标准状态视图归一：后端产出的标准账号字段是唯一数据源，前端不再按平台名写分支。
export function normalizeCheckinStatus(status = {}) {
  const ui = status.ui && typeof status.ui === 'object' ? status.ui : {};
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
  const needsLogin = enabled.filter((a) => a.status_code === 'NEEDS_LOGIN').length;
  const failed = enabled.filter((a) => a.status_code === 'FAILED').length;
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
      accounts, total: accounts.length, enabled: enabled.length, disabled: accounts.length - enabled.length,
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
