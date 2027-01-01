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
  acc.user_id = String(acc.user_id || '').trim();
  acc.enterprise_id = String(acc.enterprise_id || '').trim();
  acc.nickname = String(acc.nickname || '').trim();
  acc.source = String(acc.source || 'manual').trim() || 'manual';
  acc.disabled = acc.disabled === true;
  return acc;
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

  views() {
    return this.accounts.map((acc) => {
      const region = normalizeRegion(acc.region);
      const product = productForRegion(region);
      return {
        name: acc.name,
        region,
        region_name: product.name,
        nickname: acc.nickname || '',
        user_id: acc.user_id || '',
        enterprise_id: acc.enterprise_id || '',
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
    // OAuth 登录只在同区域内复用账号：先按 user_id+region，再按同区域同名，避免国内/国际版串区。
    let acc = null;
    if (auth.user_id) {
      acc = this.accounts.find((a) => a.user_id && a.user_id === auth.user_id && normalizeRegion(a.region) === region) || null;
    }
    if (!acc && cleanName) {
      const byName = this.find(cleanName);
      if (byName && normalizeRegion(byName.region) === region) acc = byName;
    }
    if (acc) {
      acc.access_token = String(auth.access_token || '').trim();
      if (auth.refresh_token !== undefined) acc.refresh_token = String(auth.refresh_token || '').trim();
      acc.region = region;
      acc.user_id = String(auth.user_id || acc.user_id || '').trim();
      acc.enterprise_id = String(auth.enterprise_id || acc.enterprise_id || '').trim();
      acc.nickname = String(auth.nickname || acc.nickname || '').trim();
      acc.source = 'oauth';
      this.save();
      return acc.name;
    }
    const base = cleanName || String(auth.nickname || '').trim() || `${product.short}账号`;
    let name = base;
    for (let i = 2; this.find(name); i += 1) name = `${base}-${i}`;
    this.accounts.push(normalizeAccount({
      name,
      region,
      access_token: auth.access_token,
      refresh_token: auth.refresh_token || '',
      user_id: auth.user_id || '',
      enterprise_id: auth.enterprise_id || '',
      nickname: auth.nickname || '',
      source: 'oauth',
    }));
    this.save();
    return name;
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
