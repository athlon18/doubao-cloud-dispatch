// Qoder 模块本地持久化：config.json / accounts.json / state.json / checkin.log。
// 文件落在 DCD 配置目录下的 qoder/ 子目录，账号与状态文件固定 0600，不写回 DCD 既有账号库。
import fs from 'node:fs';
import path from 'node:path';
import { defaultQoderConfig, QODER_MODE_NAMES, QODER_SITES } from './constants.mjs';
import { maskCredential, safeSnippet } from './redact.mjs';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, override) {
  if (!isPlainObject(override)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(base?.[key])) out[key] = deepMerge(base[key], value);
    else out[key] = value;
  }
  return out;
}

export function qoderPaths(configDir) {
  const dir = path.join(configDir, 'qoder');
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

export function loadQoderConfig(file) {
  const cfg = defaultQoderConfig();
  if (!file || !fs.existsSync(file)) return normalizeQoderConfig(cfg);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return normalizeQoderConfig(deepMerge(cfg, raw));
}

export function normalizeQoderConfig(raw) {
  const cfg = deepMerge(defaultQoderConfig(), raw || {});
  cfg.timezone = String(cfg.timezone || 'Asia/Shanghai').trim() || 'Asia/Shanghai';
  cfg.api_base = String(cfg.api_base || 'https://openapi.qoder.com.cn').trim().replace(/\/+$/, '');
  cfg.client_type = String(cfg.client_type ?? '10').trim() || '10';
  cfg.cosy_version = String(cfg.cosy_version ?? '0.6.1').trim() || '0.6.1';
  const sch = { ...cfg.schedule };
  sch.cron = String(sch.cron || '0 10 * * *').trim();
  for (const key of ['jitter_seconds', 'account_gap_seconds', 'campaign_window_minutes']) {
    const n = Number(sch[key]);
    sch[key] = Number.isFinite(n) && n >= 0 ? n : defaultQoderConfig().schedule[key];
  }
  sch.retry_intervals = Array.isArray(sch.retry_intervals) ? sch.retry_intervals.map((x) => String(x).trim()).filter(Boolean) : [...defaultQoderConfig().schedule.retry_intervals];
  sch.run_on_start = sch.run_on_start !== false;
  sch.catch_up = sch.catch_up !== false;
  cfg.schedule = sch;
  const http = { ...cfg.http };
  const timeout = Number(http.timeout_seconds);
  http.timeout_seconds = Number.isFinite(timeout) && timeout > 0 ? timeout : 20;
  http.user_agent = String(http.user_agent || 'Qoder');
  cfg.http = http;
  cfg.device = { cn_openapi: '', cn_website: '', intl_openapi: '', intl_website: '', ...(cfg.device || {}) };
  for (const key of Object.keys(cfg.device)) cfg.device[key] = String(cfg.device[key] || '').trim().replace(/\/+$/, '');
  cfg.intl = { machine: { machine_token: '', machine_code: '', machine_type: '', machine_id: '', machine_os: '', ...(cfg.intl?.machine || {}) } };
  cfg.notify = { enabled: false, kind: 'generic', webhook: '', on_skip: false, ...(cfg.notify || {}) };
  cfg.notify.webhook = String(cfg.notify.webhook || '').trim();
  cfg.notify.enabled = cfg.notify.enabled === true && Boolean(cfg.notify.webhook);
  return cfg;
}

export function parseDurationSeconds(text) {
  const value = String(text || '').trim();
  if (!value) return 0;
  let total = 0;
  const re = /(\d+(?:\.\d+)?)\s*(ms|s|m|h)?/gi;
  let matched = false;
  let consumed = '';
  for (const m of value.matchAll(re)) {
    matched = true;
    consumed += m[0];
    const n = Number(m[1]);
    const unit = String(m[2] || 's').toLowerCase();
    if (!Number.isFinite(n)) return 0;
    total += unit === 'h' ? n * 3600 : unit === 'm' ? n * 60 : unit === 'ms' ? n / 1000 : n;
  }
  if (!matched || consumed.replace(/\s+/g, '').length !== value.replace(/\s+/g, '').length) return 0;
  return total > 0 ? Math.round(total * 1000) : 0;
}

export function normalizeRealm(v) {
  const s = String(v || '').trim().toLowerCase();
  return s === 'intl' || s === 'global' ? 'intl' : 'cn';
}

export function findCaseHeader(headers, name) {
  if (!headers) return '';
  const target = String(name).toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (String(k).toLowerCase() === target) return Array.isArray(v) ? v.join('; ') : String(v ?? '');
  return '';
}

export function accountMode(acc) {
  if (String(acc?.pat || '').trim()) return 'pat';
  if (isDeviceAccount(acc) && String(acc?.token || '').trim()) return 'device';
  if (String(acc?.token || '').trim()) return 'token';
  if (acc?.request && typeof acc.request === 'object' && Object.keys(acc.request).length) return 'request';
  return 'none';
}

export function isDeviceAccount(acc) {
  const kind = String(acc?.token_kind || '').trim().toLowerCase();
  if (kind === 'device') return true;
  return String(acc?.token || '').trim().startsWith('dt-') || String(acc?.refresh_token || '').trim().startsWith('drt-');
}

export function normalizeAccount(raw) {
  const acc = { ...(raw || {}) };
  acc.name = String(acc.name || '').trim();
  acc.pat = String(acc.pat || '').trim();
  acc.token = String(acc.token || '').trim();
  acc.refresh_token = String(acc.refresh_token || '').trim();
  acc.realm = normalizeRealm(acc.realm);
  acc.api_base = String(acc.api_base || '').trim().replace(/\/+$/, '');
  acc.source = String(acc.source || (acc.pat ? 'pat' : acc.token ? 'manual' : '')).trim();
  acc.token_kind = String(acc.token_kind || '').trim();
  acc.uid = String(acc.uid || '').trim();
  acc.nickname = String(acc.nickname || '').trim();
  acc.disabled = acc.disabled === true;
  if (acc.pat && acc.source === 'manual') acc.source = 'pat';
  if ((acc.token.startsWith('dt-') || acc.refresh_token.startsWith('drt-')) && !acc.token_kind) acc.token_kind = 'device';
  if (acc.request && typeof acc.request === 'object') {
    const tmpl = { ...acc.request };
    if (tmpl.headers && typeof tmpl.headers === 'object') tmpl.headers = { ...tmpl.headers };
    acc.request = tmpl;
  } else if ('request' in acc) delete acc.request;
  return acc;
}

export class QoderRegistry {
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
        this.logger?.warn?.(`[qoder] 读取账号文件失败：${safeSnippet(err?.message || err, 160)}`);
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

  views() {
    return this.accounts.map((acc) => {
      const realm = normalizeRealm(acc.realm);
      const mode = accountMode(acc);
      let credential = acc.pat || acc.token || '';
      if (!credential && acc.request) credential = findCaseHeader(acc.request.headers, 'authorization');
      return {
        name: acc.name,
        nickname: acc.nickname || '',
        realm,
        realm_name: QODER_SITES[realm].name,
        mode,
        mode_name: QODER_MODE_NAMES[mode] || mode,
        source: acc.source || '',
        credential: maskCredential(credential),
        uid: acc.uid || '',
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
    if (accountMode(acc) === 'none') throw new Error('请填写 PAT 或访问令牌');
    if (acc.pat) acc.source = 'pat';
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
    let acc = auth.uid ? this.accounts.find((a) => a.uid && a.uid === auth.uid) : null;
    if (acc) {
      acc.token = auth.token;
      acc.refresh_token = auth.refresh_token || '';
      acc.token_kind = 'device';
      acc.realm = normalizeRealm(auth.realm);
      acc.uid = auth.uid || acc.uid || '';
      acc.nickname = auth.nickname || acc.nickname || '';
      acc.source = 'oauth';
      acc.api_base = auth.api_base || acc.api_base || QODER_SITES[acc.realm].openapi;
      acc.pat = '';
      this.save();
      return acc.name;
    }
    const base = String(auth.name || '').trim() || 'Qoder账号';
    let name = base;
    for (let i = 2; this.find(name); i += 1) name = `${base}-${i}`;
    const realm = normalizeRealm(auth.realm);
    this.accounts.push(normalizeAccount({
      name, token: auth.token, refresh_token: auth.refresh_token || '', token_kind: 'device',
      realm, uid: auth.uid || '', nickname: auth.nickname || '', source: 'oauth',
      api_base: auth.api_base || QODER_SITES[realm].openapi,
    }));
    this.save();
    return name;
  }
}

export class QoderStateStore {
  constructor(file, logger = null) {
    this.file = file;
    this.logger = logger;
    this.data = { accounts: {} };
    if (file && fs.existsSync(file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw && typeof raw === 'object' && raw.accounts && typeof raw.accounts === 'object') this.data = raw;
      } catch (err) {
        this.logger?.warn?.(`[qoder] 读取状态文件失败：${safeSnippet(err?.message || err, 160)}`);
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

  save() {
    atomicWrite(this.file, `${JSON.stringify(this.data, null, 2)}\n`, 0o600);
  }
}

export class QoderLogSink {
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
      if (level === 'error') target.error?.(`[qoder] ${safeSnippet(message, 500)}`);
      else if (level === 'warn') target.warn?.(`[qoder] ${safeSnippet(message, 500)}`);
      else target.log?.(`[qoder] ${safeSnippet(message, 500)}`);
    } catch { /* ignore */ }
  }

  info(message) { this.write('info', message); }
  warn(message) { this.write('warn', message); }
  error(message) { this.write('error', message); }

  tail(limit = 150) {
    return this.lines.slice(-limit).join('\n');
  }
}
