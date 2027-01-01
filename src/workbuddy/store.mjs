// WorkBuddy 模块本地持久化：accounts.json / state.json / config.json / checkin.log。
// 全部落在 DCD 配置目录下的 workbuddy/ 子目录，凭据与状态文件固定 0600，不写入豆包账号池或 Qoder 数据目录。
import fs from 'node:fs';
import path from 'node:path';
import {
  WORKBUDDY_DEFAULT_CONFIG, WORKBUDDY_SOURCE_NAMES,
  normalizeRegion, productForRegion,
} from './constants.mjs';
import { maskCredential, safeSnippet } from './redact.mjs';
import { localDateKey, localDateTimeString } from './time.mjs';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function workbuddyPaths(configDir) {
  const dir = path.join(configDir, 'workbuddy');
  return {
    dir,
    config: path.join(dir, 'config.json'),
    accounts: path.join(dir, 'accounts.json'),
    state: path.join(dir, 'state.json'),
    log: path.join(dir, 'checkin.log'),
  };
}

export function atomicWrite(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  fs.writeFileSync(tmp, data, { mode });
  try { fs.chmodSync(tmp, mode); } catch { /* 某些文件系统不支持 chmod */ }
  fs.renameSync(tmp, file);
}

export function defaultValueConfig() {
  return { ...WORKBUDDY_DEFAULT_CONFIG };
}

export function loadWorkBuddyConfig(file) {
  const cfg = defaultValueConfig();
  if (!file || !fs.existsSync(file)) return cfg;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isPlainObject(raw)) {
      const tz = String(raw.timezone || '').trim();
      if (tz) cfg.timezone = tz;
      for (const key of ['timeout_seconds', 'account_gap_seconds']) {
        const n = Number(raw[key]);
        if (Number.isFinite(n) && n > 0) cfg[key] = n;
      }
    }
  } catch { /* 配置损坏时回退默认值，不阻塞签到 */ }
  return cfg;
}

export function normalizeAccount(raw) {
  const acc = { ...(raw || {}) };
  acc.name = String(acc.name || '').trim();
  acc.region = normalizeRegion(acc.region);
  acc.access_token = String(acc.access_token || '').trim();
  acc.refresh_token = String(acc.refresh_token || '').trim();
  acc.access_expires_at = String(acc.access_expires_at || acc.expires_at || '').trim();
  acc.refresh_expires_at = String(acc.refresh_expires_at || '').trim();
  acc.domain = String(acc.domain || '').trim();
  acc.token_type = String(acc.token_type || '').trim();
  acc.user_id = String(acc.user_id || '').trim();
  acc.enterprise_id = String(acc.enterprise_id || '').trim();
  acc.enterprise_name = String(acc.enterprise_name || '').trim();
  acc.nickname = String(acc.nickname || '').trim();
  acc.account_type = String(acc.account_type || '').trim();
  acc.phone_masked = String(acc.phone_masked || acc.phone_number || '').trim();
  acc.avatar_url = String(acc.avatar_url || '').trim();
  acc.uin = String(acc.uin || '').trim();
  acc.last_login = acc.last_login === true;
  acc.last_refresh_at = String(acc.last_refresh_at || '').trim();
  acc.source = String(acc.source || 'manual').trim() || 'manual';
  acc.disabled = acc.disabled === true;
  return acc;
}

const ACCOUNT_TYPE_NAMES = Object.freeze({
  personal: '个人版',
  team: '团队版',
  enterprise: '企业版',
  education: '教育版',
  'education-public': '教育公益版',
});

export function accountTypeName(type) {
  const key = String(type || '').trim().toLowerCase();
  return ACCOUNT_TYPE_NAMES[key] || (key ? key : '未标注');
}

function tokenDeadlinePassed(iso, nowMs = Date.now()) {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms <= nowMs;
}

export function accountCredentialText(acc) {
  return acc?.access_token || '';
}

export class WorkBuddyRegistry {
  constructor({ file, accounts = null, onChange = null, logger = null }) {
    this.file = file;
    this.logger = logger;
    this.onChange = onChange;
    this.accounts = [];
    if (Array.isArray(accounts)) {
      this.accounts = accounts.map(normalizeAccount);
    } else if (file && fs.existsSync(file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.accounts = Array.isArray(raw) ? raw.map(normalizeAccount) : [];
      } catch (err) {
        this.logger?.warn?.(`[workbuddy] 读取账号文件失败：${safeSnippet(err?.message || err, 160)}`);
        this.accounts = [];
      }
    }
  }

  list() {
    return this.accounts.map((acc) => ({ ...acc }));
  }

  find(name) {
    return this.accounts.find((acc) => acc.name.toLowerCase() === String(name || '').toLowerCase()) || null;
  }

  findByNameOrUser(name, userId, region) {
    const byName = this.find(name);
    if (byName) return byName;
    if (userId) {
      const r = normalizeRegion(region);
      return this.accounts.find((acc) => acc.user_id && acc.user_id === userId && normalizeRegion(acc.region) === r) || null;
    }
    return null;
  }

  views(nowMs = Date.now()) {
    return this.accounts.map((acc) => {
      const region = normalizeRegion(acc.region);
      const product = productForRegion(region);
      const refreshExpired = tokenDeadlinePassed(acc.refresh_expires_at, nowMs);
      return {
        name: acc.name,
        region,
        region_name: product.name,
        endpoint: product.endpoint,
        platform: product.platform,
        nickname: acc.nickname || '',
        user_id: acc.user_id || '',
        enterprise_id: acc.enterprise_id || '',
        enterprise_name: acc.enterprise_name || '',
        account_type: acc.account_type || '',
        account_type_name: accountTypeName(acc.account_type),
        phone_masked: acc.phone_masked || '',
        avatar_url: acc.avatar_url || '',
        uin: acc.uin || '',
        domain: acc.domain || product.apiDomain,
        token_type: acc.token_type || '',
        access_expires_at: acc.access_expires_at || '',
        refresh_expires_at: acc.refresh_expires_at || '',
        last_refresh_at: acc.last_refresh_at || '',
        token_expired: tokenDeadlinePassed(acc.access_expires_at, nowMs),
        refreshable: Boolean(acc.refresh_token) && !refreshExpired,
        last_login: acc.last_login === true,
        source: acc.source || 'manual',
        source_name: WORKBUDDY_SOURCE_NAMES[acc.source] || '手动令牌',
        credential: maskCredential(accountCredentialText(acc)),
        disabled: acc.disabled === true,
      };
    });
  }

  save() {
    atomicWrite(this.file, `${JSON.stringify(this.accounts, null, 2)}\n`, 0o600);
    if (typeof this.onChange === 'function') this.onChange(this.list());
  }

  upsert(raw) {
    const acc = normalizeAccount(raw);
    if (!acc.name) throw new Error('账号名不能为空');
    if (!acc.access_token) throw new Error('请填写访问令牌 access_token');
    const i = this.accounts.findIndex((a) => a.name.toLowerCase() === acc.name.toLowerCase());
    if (i >= 0) this.accounts[i] = acc; else this.accounts.push(acc);
    this.save();
    return acc;
  }

  update(mutator) {
    const result = mutator(this.accounts);
    this.save();
    return result;
  }

  delete(name) {
    const i = this.accounts.findIndex((a) => a.name.toLowerCase() === String(name || '').toLowerCase());
    if (i < 0) throw new Error(`账号 ${JSON.stringify(String(name || ''))} 不存在`);
    this.accounts.splice(i, 1);
    this.save();
  }

  setDisabled(name, disabled) {
    const acc = this._require(name);
    acc.disabled = disabled === true;
    this.save();
  }

  rename(name, newName) {
    const clean = String(newName || '').trim();
    if (!clean) throw new Error('新名称不能为空');
    const acc = this._require(name);
    const dup = this.accounts.find((a) => a !== acc && a.name.toLowerCase() === clean.toLowerCase());
    if (dup) throw new Error(`账号 ${JSON.stringify(clean)} 已存在`);
    acc.name = clean;
    this.save();
  }

  _require(name) {
    const acc = this.find(name);
    if (!acc) throw new Error(`账号 ${JSON.stringify(String(name || ''))} 不存在`);
    return acc;
  }

  grant(auth) {
    const region = normalizeRegion(auth.region);
    const product = productForRegion(region);
    const cleanName = String(auth.name || '').trim();
    // OAuth 登录只在同区域内复用账号：先按 user_id+enterprise+region，再按同区域同名，避免国内/国际版或企业/个人串区。
    let acc = null;
    if (auth.user_id) {
      acc = this.accounts.find((a) => a.user_id && a.user_id === auth.user_id
        && normalizeRegion(a.region) === region
        && String(a.enterprise_id || '') === String(auth.enterprise_id || '')) || null;
    }
    if (!acc && cleanName) {
      const byName = this.find(cleanName);
      if (byName && normalizeRegion(byName.region) === region) acc = byName;
    }
    const applyAuth = (target) => {
      target.access_token = String(auth.access_token || '').trim();
      if (auth.refresh_token !== undefined) target.refresh_token = String(auth.refresh_token || '').trim();
      target.region = region;
      target.access_expires_at = String(auth.access_expires_at || '').trim();
      target.refresh_expires_at = String(auth.refresh_expires_at || '').trim();
      if (auth.domain) target.domain = String(auth.domain).trim();
      if (auth.token_type) target.token_type = String(auth.token_type).trim();
      target.user_id = String(auth.user_id || target.user_id || '').trim();
      target.enterprise_id = String(auth.enterprise_id || target.enterprise_id || '').trim();
      if (auth.enterprise_name !== undefined) target.enterprise_name = String(auth.enterprise_name || '').trim();
      target.nickname = String(auth.nickname || target.nickname || '').trim();
      if (auth.account_type) target.account_type = String(auth.account_type).trim();
      if (auth.phone_masked) target.phone_masked = String(auth.phone_masked).trim();
      if (auth.avatar_url) target.avatar_url = String(auth.avatar_url).trim();
      if (auth.uin) target.uin = String(auth.uin).trim();
      target.last_login = auth.last_login === true || target.last_login === true;
      target.last_refresh_at = new Date().toISOString();
      target.source = 'oauth';
    };
    if (acc) {
      applyAuth(acc);
      this.save();
      return acc.name;
    }
    const base = cleanName || String(auth.nickname || '').trim() || `${product.short}账号`;
    let name = base;
    for (let i = 2; this.find(name); i += 1) name = `${base}-${i}`;
    const created = normalizeAccount({ name, region, source: 'oauth' });
    applyAuth(created);
    this.accounts.push(created);
    this.save();
    return name;
  }

  updateProfile(name, profile = {}) {
    const acc = this._require(name);
    const map = {
      nickname: 'nickname', enterprise_name: 'enterprise_name', enterprise_id: 'enterprise_id',
      account_type: 'account_type', phone_masked: 'phone_masked', avatar_url: 'avatar_url',
      uin: 'uin', last_login: 'last_login', user_id: 'user_id',
    };
    for (const [src, dst] of Object.entries(map)) {
      if (profile[src] !== undefined && profile[src] !== '' && profile[src] !== null) acc[dst] = profile[src];
    }
    this.save();
    return acc;
  }

  updateTokens(name, tokenBundle, refreshedAt = new Date().toISOString()) {
    const acc = this._require(name);
    if (tokenBundle.accessToken) acc.access_token = String(tokenBundle.accessToken).trim();
    if (tokenBundle.refreshToken) acc.refresh_token = String(tokenBundle.refreshToken).trim();
    if (tokenBundle.expiresAt) acc.access_expires_at = String(tokenBundle.expiresAt);
    if (tokenBundle.refreshExpiresAt) acc.refresh_expires_at = String(tokenBundle.refreshExpiresAt);
    if (tokenBundle.domain) acc.domain = String(tokenBundle.domain);
    if (tokenBundle.tokenType) acc.token_type = String(tokenBundle.tokenType);
    acc.last_refresh_at = refreshedAt;
    this.save();
    return acc;
  }
}

export class WorkBuddyStateStore {
  constructor(file, logger = null) {
    this.file = file;
    this.logger = logger;
    this.data = { accounts: {} };
    if (file && fs.existsSync(file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw && typeof raw === 'object' && raw.accounts && typeof raw.accounts === 'object') this.data = raw;
      } catch (err) {
        this.logger?.warn?.(`[workbuddy] 读取状态文件失败：${safeSnippet(err?.message || err, 160)}`);
      }
    }
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.data));
  }

  get(name) {
    return this.data.accounts[name] || null;
  }

  update(name, mutator) {
    const next = mutator({ ...(this.data.accounts[name] || {}) });
    this.data.accounts[name] = next;
    this.save();
    return next;
  }

  rename(oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;
    if (!this.data.accounts[oldName]) return;
    if (!this.data.accounts[newName]) this.data.accounts[newName] = this.data.accounts[oldName];
    delete this.data.accounts[oldName];
    this.save();
  }

  delete(name) {
    if (!this.data.accounts[name]) return;
    delete this.data.accounts[name];
    this.save();
  }

  save() {
    atomicWrite(this.file, `${JSON.stringify(this.data, null, 2)}\n`, 0o600);
  }
}

export class WorkBuddyLogSink {
  constructor({ file = '', logger = null, maxLines = 200 } = {}) {
    this.file = file;
    this.logger = logger;
    this.maxLines = maxLines;
    this.lines = [];
    if (file && fs.existsSync(file)) {
      try {
        const raw = fs.readFileSync(file, 'utf8');
        this.lines = raw.split(/\r?\n/).filter(Boolean).slice(-maxLines);
      } catch { /* 忽略损坏日志 */ }
    }
  }

  write(level, message) {
    const line = `${new Date().toISOString()} ${String(level || 'INFO').toUpperCase()} ${safeSnippet(message, 1000)}`;
    this.lines.push(line);
    if (this.lines.length > this.maxLines) this.lines = this.lines.slice(-this.maxLines);
    if (this.file) {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o755 });
        fs.appendFileSync(this.file, `${line}\n`, { mode: 0o600 });
      } catch { /* 日志失败不影响签到 */ }
    }
    const target = this.logger || console;
    try {
      if (level === 'error') target.error?.(`[workbuddy] ${safeSnippet(message, 500)}`);
      else if (level === 'warn') target.warn?.(`[workbuddy] ${safeSnippet(message, 500)}`);
      else target.log?.(`[workbuddy] ${safeSnippet(message, 500)}`);
    } catch { /* ignore */ }
  }

  info(message) { this.write('info', message); }
  warn(message) { this.write('warn', message); }
  error(message) { this.write('error', message); }

  tail(limit = 150) {
    return this.lines.slice(-limit).join('\n');
  }
}

export function publicAccountState(st) {
  if (!st || typeof st !== 'object') return {};
  return {
    last_success_date: st.last_success_date || '',
    last_attempt: st.last_attempt || '',
    last_status: st.last_status || '',
    last_message: st.last_message || '',
    last_reward: st.last_reward ?? null,
    streak_days: st.streak_days ?? null,
    last_balance: st.last_balance ?? null,
    last_balance_detail: st.last_balance_detail || null,
    last_activity: st.last_activity || null,
    total_success: Number(st.total_success || 0),
    consecutive_failures: Number(st.consecutive_failures || 0),
  };
}

export function todayKey(nowMs, timezone) {
  return localDateKey(nowMs, timezone);
}

export function nowStamp(nowMs, timezone) {
  return localDateTimeString(nowMs, timezone);
}
