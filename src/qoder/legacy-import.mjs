// 旧版 qoder-checkin（Go 项目）本地数据迁移：解析 accounts.yaml / config.yaml / state.json /
// checkin.log / data/profiles，转换成 DCD 的 config.json / accounts.json / state.json / checkin.log 与只读档案目录。
// 仅产出脱敏摘要，绝不把令牌或登录态写入日志/返回值。
import fs from 'node:fs';
import path from 'node:path';
import {
  QoderRegistry, QoderStateStore, atomicWrite, qoderPaths, normalizeQoderConfig,
  loadQoderConfig, normalizeAccount, normalizeRealm,
} from './store.mjs';
import { defaultQoderConfig } from './constants.mjs';
import { redactSecrets } from './redact.mjs';

// 解析旧版 YAML 子集：嵌套映射、对象列表、行内数组、引号字符串、布尔/数字、# 注释。
export function parseLegacyYaml(text) {
  const lines = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = stripYamlComment(raw);
    if (!line.trim()) continue;
    const indent = line.match(/^ */)[0].length;
    lines.push({ indent, content: line.slice(indent).trimEnd() });
  }
  if (!lines.length) return null;
  let idx = 0;

  const parseScalar = (rawValue) => {
    const v = String(rawValue ?? '').trim();
    if (!v) return '';
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      try { return JSON.parse(v); } catch { return v.slice(1, -1); }
    }
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
    if (v.startsWith('[') && v.endsWith(']')) {
      const inner = v.slice(1, -1);
      return splitInlineList(inner).map(parseScalar);
    }
    if (v === 'true') return true;
    if (v === 'false') return false;
    if (v === 'null' || v === '~') return null;
    if (/^-?\d+$/.test(v)) return Number(v);
    if (/^-?\d+\.\d+$/.test(v)) return Number(v);
    return v;
  };

  const splitKeyValue = (content) => {
    const m = content.match(/^([A-Za-z0-9_.-]+):(.*)$/);
    if (!m) return null;
    return { key: m[1], value: m[2].trim() };
  };

  const parseBlock = (indent) => {
    if (idx >= lines.length) return null;
    if (lines[idx].indent < indent) return null;
    if (lines[idx].content.startsWith('- ') || lines[idx].content === '-') return parseList(lines[idx].indent);
    return parseMap(lines[idx].indent);
  };

  const parseMap = (indent) => {
    const obj = {};
    while (idx < lines.length) {
      const ln = lines[idx];
      if (ln.indent < indent) break;
      if (ln.indent > indent) { idx += 1; continue; }
      if (ln.content.startsWith('- ')) break;
      const kv = splitKeyValue(ln.content);
      if (!kv) { idx += 1; continue; }
      idx += 1;
      if (kv.value !== '') obj[kv.key] = parseScalar(kv.value);
      else if (idx < lines.length && lines[idx].indent > indent) obj[kv.key] = parseBlock(lines[idx].indent);
      else obj[kv.key] = '';
    }
    return obj;
  };

  const parseList = (indent) => {
    const arr = [];
    while (idx < lines.length) {
      const ln = lines[idx];
      if (ln.indent !== indent || !(ln.content.startsWith('- ') || ln.content === '-')) break;
      const rest = ln.content === '-' ? '' : ln.content.slice(2).trim();
      idx += 1;
      if (!rest) {
        if (idx < lines.length && lines[idx].indent > indent) arr.push(parseBlock(lines[idx].indent));
        else arr.push('');
        continue;
      }
      const kv = splitKeyValue(rest);
      if (kv) {
        const item = {};
        if (kv.value !== '') item[kv.key] = parseScalar(kv.value);
        else if (idx < lines.length && lines[idx].indent > indent) item[kv.key] = parseBlock(lines[idx].indent);
        else item[kv.key] = '';
        if (idx < lines.length && lines[idx].indent > indent) {
          const extra = parseMap(lines[idx].indent);
          Object.assign(item, extra);
        }
        arr.push(item);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  };

  return parseBlock(lines[0].indent);
}

function stripYamlComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') { i += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function splitInlineList(inner) {
  const out = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"') { i += 1; cur += inner[i] || ''; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ',') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

function copyTree(src, dst, { fileMode = 0o600, dirMode = 0o700 } = {}) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true, mode: dirMode });
    try { fs.chmodSync(dst, dirMode); } catch { /* ignore */ }
    for (const entry of fs.readdirSync(src)) {
      if (entry.startsWith('._') || entry === '.DS_Store') continue;
      copyTree(path.join(src, entry), path.join(dst, entry), { fileMode, dirMode });
    }
    return;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true, mode: dirMode });
  fs.copyFileSync(src, dst);
  try { fs.chmodSync(dst, fileMode); } catch { /* ignore */ }
}

function readProfiles(profilesRoot) {
  const out = [];
  if (!profilesRoot || !fs.existsSync(profilesRoot)) return out;
  for (const name of fs.readdirSync(profilesRoot)) {
    if (name.startsWith('.') || name.startsWith('._')) continue;
    const dir = path.join(profilesRoot, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    let manifest = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { manifest = {}; }
    let files = 0;
    const walk = (d) => {
      for (const entry of fs.readdirSync(d)) {
        if (entry.startsWith('._') || entry === '.DS_Store') continue;
        const full = path.join(d, entry);
        if (fs.statSync(full).isDirectory()) walk(full);
        else files += 1;
      }
    };
    walk(dir);
    out.push({
      dirName: name,
      sourceDir: dir,
      id: String(manifest.id || name),
      account: String(manifest.account || ''),
      note: String(manifest.note || ''),
      saved_at: String(manifest.saved_at || ''),
      fileCount: files,
    });
  }
  return out.sort((a, b) => a.dirName.localeCompare(b.dirName));
}

function legacyLayout(legacyRoot) {
  return {
    accounts: path.join(legacyRoot, 'accounts.yaml'),
    config: path.join(legacyRoot, 'config.yaml'),
    state: path.join(legacyRoot, 'data', 'state.json'),
    log: path.join(legacyRoot, 'data', 'checkin.log'),
    profiles: path.join(legacyRoot, 'data', 'profiles'),
  };
}

function buildConfig(legacyConfig) {
  const defaults = defaultQoderConfig();
  const raw = {};
  const lc = legacyConfig && typeof legacyConfig === 'object' ? legacyConfig : {};
  for (const key of ['timezone', 'api_base', 'client_type', 'cosy_version']) {
    if (lc[key] !== undefined && lc[key] !== '') raw[key] = lc[key];
  }
  if (lc.schedule && typeof lc.schedule === 'object') {
    raw.schedule = {};
    for (const key of ['cron', 'jitter_seconds', 'account_gap_seconds', 'run_on_start', 'catch_up', 'retry_intervals']) {
      if (lc.schedule[key] !== undefined) raw.schedule[key] = lc.schedule[key];
    }
  }
  if (lc.http && typeof lc.http === 'object') {
    raw.http = {};
    for (const key of ['timeout_seconds', 'user_agent']) {
      if (lc.http[key] !== undefined) raw.http[key] = lc.http[key];
    }
  }
  if (lc.notify && typeof lc.notify === 'object') {
    raw.notify = {};
    for (const key of ['enabled', 'kind', 'webhook', 'on_skip']) {
      if (lc.notify[key] !== undefined) raw.notify[key] = lc.notify[key];
    }
  }
  if (lc.device && typeof lc.device === 'object') raw.device = { ...lc.device };
  if (lc.intl && typeof lc.intl === 'object') raw.intl = { ...lc.intl };
  // panel 是旧项目自带的本地 Web 面板配置，DCD 已统一纳管，直接丢弃。
  const normalized = normalizeQoderConfig({ ...defaults, ...raw });
  return normalized;
}

// 读取并转换旧版数据（不落盘、不打印敏感内容）。
export function planLegacyQoderImport({ legacyRoot, now = Date.now() } = {}) {
  if (!legacyRoot) throw new Error('planLegacyQoderImport: legacyRoot is required');
  const layout = legacyLayout(legacyRoot);
  if (!fs.existsSync(layout.accounts)) throw new Error(`未找到旧版账号文件：${layout.accounts}`);
  const accountsRaw = parseLegacyYaml(fs.readFileSync(layout.accounts, 'utf8'));
  if (!Array.isArray(accountsRaw) || !accountsRaw.length) throw new Error('旧版 accounts.yaml 为空或格式无法解析');
  const legacyConfig = fs.existsSync(layout.config) ? parseLegacyYaml(fs.readFileSync(layout.config, 'utf8')) : {};
  const legacyStateRaw = fs.existsSync(layout.state) ? JSON.parse(fs.readFileSync(layout.state, 'utf8')) : { accounts: {} };
  const legacyAccountsState = legacyStateRaw && typeof legacyStateRaw === 'object' && legacyStateRaw.accounts && typeof legacyStateRaw.accounts === 'object'
    ? legacyStateRaw.accounts : {};

  const accounts = [];
  const state = { accounts: {} };
  let overwrittenTokens = 0;
  for (const raw of accountsRaw) {
    if (!raw || typeof raw !== 'object') continue;
    const name = String(raw.name || '').trim();
    if (!name) continue;
    let acc = normalizeAccount({ ...raw, realm: normalizeRealm(raw.realm) });
    const prev = legacyAccountsState[name];
    if (prev && typeof prev === 'object') {
      const token = prev.token && typeof prev.token === 'object' ? prev.token : null;
      if (token && token.access) {
        if (token.access !== acc.token || (token.refresh && token.refresh !== acc.refresh_token)) overwrittenTokens += 1;
        acc = normalizeAccount({ ...acc, token: token.access, refresh_token: token.refresh || acc.refresh_token });
      }
      const nextState = { ...prev };
      if (token && token.access) {
        nextState.token = {
          access: String(token.access),
          refresh: String(token.refresh || ''),
          expires_at: Number(token.expires_at || 0),
        };
      }
      state.accounts[acc.name] = nextState;
    }
    accounts.push(acc);
  }
  if (!accounts.length) throw new Error('旧版 accounts.yaml 中没有有效账号');
  const kept = new Set(accounts.map((a) => a.name));
  const droppedStateAccounts = Object.keys(legacyAccountsState).filter((n) => !kept.has(n));

  let logText = '';
  let logLines = 0;
  let logTruncated = 0;
  if (fs.existsSync(layout.log)) {
    const rawLines = fs.readFileSync(layout.log, 'utf8').split(/\r?\n/).filter(Boolean);
    const tail = rawLines.slice(-240);
    logTruncated = Math.max(0, rawLines.length - tail.length);
    logLines = tail.length;
    logText = tail.map((line) => redactSecrets(line)).join('\n') + (tail.length ? '\n' : '');
  }
  const profiles = readProfiles(layout.profiles);
  const config = buildConfig(legacyConfig);

  return {
    sourceLayout: layout,
    accounts,
    state,
    config,
    logText,
    profiles,
    summary: {
      source: legacyRoot,
      accounts: {
        total: accounts.length,
        names: accounts.map((a) => a.name),
        overwrittenTokens,
        withState: Object.keys(state.accounts).length,
        droppedStateAccounts,
      },
      config: {
        timezone: config.timezone,
        api_base: config.api_base,
        client_type: config.client_type,
        cosy_version: config.cosy_version,
        schedule: {
          cron: config.schedule.cron,
          jitter_seconds: config.schedule.jitter_seconds,
          account_gap_seconds: config.schedule.account_gap_seconds,
          run_on_start: config.schedule.run_on_start,
          catch_up: config.schedule.catch_up,
          retry_intervals: cfgRetry(config),
        },
        http: { timeout_seconds: config.http.timeout_seconds, user_agent: config.http.user_agent },
        notify: { enabled: config.notify.enabled, kind: config.notify.kind },
        droppedPanel: Boolean(legacyConfig && legacyConfig.panel),
      },
      log: { lines: logLines, truncated: logTruncated, sanitized: true },
      profiles: profiles.map((p) => ({ id: p.id, account: p.account, saved_at: p.saved_at, files: p.fileCount })),
      generatedAt: new Date(Number(now) || Date.now()).toISOString(),
    },
  };
}

function cfgRetry(config) {
  return Array.isArray(config?.schedule?.retry_intervals) ? [...config.schedule.retry_intervals] : [];
}

// 执行迁移：先备份旧目标文件，再原子写入新数据；dryRun 只返回计划摘要。
export function importLegacyQoderData({ legacyRoot, configDir, dryRun = false, now = Date.now, logger = null } = {}) {
  if (!configDir) throw new Error('importLegacyQoderData: configDir is required');
  const plan = planLegacyQoderImport({ legacyRoot, now });
  const paths = qoderPaths(configDir);
  const stamp = new Date(Number(now) || Date.now()).toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(paths.dir, 'backups', `pre-import-${stamp}`);
  const summary = {
    ...plan.summary,
    dryRun: Boolean(dryRun),
    target: paths.dir,
    backupDir: '',
    written: [],
  };
  if (dryRun) return { summary, plan };

  fs.mkdirSync(path.dirname(paths.dir), { recursive: true });
  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(paths.dir, 0o700); } catch { /* ignore */ }

  const existing = [paths.config, paths.accounts, paths.state, paths.log].filter((f) => fs.existsSync(f));
  const profilesTarget = path.join(paths.dir, 'profiles');
  const hasProfilesTarget = fs.existsSync(profilesTarget);
  if (existing.length || hasProfilesTarget) {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    for (const f of existing) copyTree(f, path.join(backupDir, path.basename(f)));
    if (hasProfilesTarget) copyTree(profilesTarget, path.join(backupDir, 'profiles'));
    summary.backupDir = backupDir;
  }

  atomicWrite(paths.config, `${JSON.stringify(plan.config, null, 2)}\n`, 0o600);
  atomicWrite(paths.accounts, `${JSON.stringify(plan.accounts, null, 2)}\n`, 0o600);
  atomicWrite(paths.state, `${JSON.stringify(plan.state, null, 2)}\n`, 0o600);
  atomicWrite(paths.log, plan.logText, 0o600);
  summary.written.push('config.json', 'accounts.json', 'state.json', 'checkin.log');

  if (hasProfilesTarget) fs.rmSync(profilesTarget, { recursive: true, force: true });
  if (plan.profiles.length) {
    fs.mkdirSync(profilesTarget, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(profilesTarget, 0o700); } catch { /* ignore */ }
    for (const p of plan.profiles) {
      const dst = path.join(profilesTarget, p.dirName);
      copyTree(p.sourceDir, dst, { fileMode: 0o600, dirMode: 0o700 });
      summary.written.push(`profiles/${p.dirName}`);
    }
  }
  logger?.log?.(`[qoder-import] 导入完成：${plan.accounts.length} 账号 / ${plan.profiles.length} 桌面档案 / 日志 ${plan.summary.log.lines} 行`);
  return { summary, plan };
}

// 迁移结果自检：确认 DCD 现有加载器可读且账号数量/状态一致（不返回任何凭据）。
export function verifyLegacyQoderImport({ configDir } = {}) {
  const paths = qoderPaths(configDir);
  const cfg = loadQoderConfig(paths.config);
  const registry = new QoderRegistry({ file: paths.accounts });
  const state = new QoderStateStore(paths.state);
  const snap = state.snapshot();
  const accounts = registry.list();
  let logLines = 0;
  if (fs.existsSync(paths.log)) logLines = fs.readFileSync(paths.log, 'utf8').split(/\r?\n/).filter(Boolean).length;
  let profileCount = 0;
  const profilesDir = path.join(paths.dir, 'profiles');
  if (fs.existsSync(profilesDir)) profileCount = fs.readdirSync(profilesDir).filter((n) => !n.startsWith('.')).length;
  return {
    accounts: accounts.length,
    accountsWithState: accounts.filter((a) => Boolean(snap.accounts[a.name])).length,
    stateEntries: Object.keys(snap.accounts || {}).length,
    profiles: profileCount,
    logLines,
    config: { timezone: cfg.timezone, cron: cfg.schedule.cron, notifyEnabled: cfg.notify.enabled, cosyVersion: cfg.cosy_version },
  };
}
