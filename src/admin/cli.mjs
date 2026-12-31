// `dcd` 管理类子命令：一键初始化、账号池、API 密钥、网关配置、诊断。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createAdminStore, generateAdminToken, generateApiKey } from './store.mjs';
import { fetchModelCatalog } from '../cloud/model-catalog.mjs';
import { loadRateLimitState, clearProfileCooldowns, clearCooldownEntry, getRiskOverview, saveRiskPolicy, clearRiskBlocks } from '../cloud/failover.mjs';
import { redactSensitiveText, safeErrorSnippet } from '../cloud/redact.mjs';
import { createQoderService } from '../qoder/index.mjs';

const PACKAGE = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

const HELP = `dcd — Doubao Cloud Dispatch CLI

Usage:
  dcd setup [options]                 initialize config, admin token, API key and account pool
  dcd doctor [--offline]              check local setup and model access
  dcd accounts list
  dcd accounts add [--label <name>] [--cookie <value> | --cookie-file <path>] [--primary] [--disabled] [--priority <n>] [--profile <inherit|auto|desktop|mac|ios|android>]
  dcd accounts update <id|label> [--label <name>] [--priority <n>] [--profile <inherit|auto|desktop|mac|ios|android>] [--enable|--disable] [--primary]
  dcd accounts reorder <id,id,...>
  dcd accounts remove|enable|disable|primary <id|label>
  dcd accounts test <id|label>
  dcd keys list [--show]
  dcd keys add [--label <name>] [--active]
  dcd keys enable|disable|remove <id|label>
  dcd keys rename <id|label> <new label>
  dcd config show [--json]
  dcd config set [--host <host>] [--port <port>] [--default-model <id>] [--fallback-models <csv>] [--profile <auto|desktop|mac|ios|android>] [--fallback-profiles <csv>] [--timeout <seconds>]
                 [--stream-enabled <bool>] [--non-stream-enabled <bool>] [--stream-keepalive-ms <ms>] [--first-byte-timeout-sec <sec>] [--stream-idle-timeout-sec <sec>] [--chat-stream-include-usage <bool>]
                 [--routing-strategy <round_robin|priority|balanced>] [--failover-enabled <bool>] [--session-sticky-enabled <bool>] [--context-reuse-enabled <bool>] [--max-account-attempts <n>] [--zero-quota-weight <n>] [--cooldown-sec <sec>] [--account-min-interval-ms <ms>]
                 [--enable-responses <bool>] [--enable-chat-completions <bool>] [--enable-anthropic <bool>] [--max-body-mb <mb>]
  dcd admin status
  dcd admin reset-token
  dcd admin url
  dcd cooldown list
  dcd cooldown clear <key|all>
  dcd risk status [--json]            inspect dynamic risk policy, channel blocks and recent events
  dcd risk policy [--json]            show dynamic risk policy
  dcd risk policy-set '<json>'        patch dynamic risk policy (stored in SQLite)
  dcd risk clear <key|all|channel|account>
  dcd qoder status [--json]          show Qoder daily-checkin accounts and scheduler state
  dcd qoder add --name <name> (--pat <pat> | --token <token> [--refresh-token <token>]) [--realm cn|intl]
  dcd qoder remove|enable|disable <name>
  dcd qoder run [--account <name>] [--dry-run]
  dcd qoder logs

Existing commands:
  dcd ask <prompt> | devices | sessions

Environment fallbacks:
  DCD_CONFIG_DIR   override config directory (default ~/.config/doubao-cloud-dispatch)
`;

class ArgError extends Error {}

export function parseFlags(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') { positional.push(...argv.slice(i + 1)); break; }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > 0) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const name = token.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) { flags[name] = next; i += 1; }
        else flags[name] = true;
      }
    } else if (token.startsWith('-') && token.length > 1) {
      flags[token.slice(1)] = true;
    } else positional.push(token);
  }
  return { flags, positional };
}

function resolveAccountOrThrow(store, ref) {
  if (!ref) throw new ArgError('account id or label is required');
  const account = store.resolveAccountRef(ref);
  if (!account) throw new ArgError(`account not found: ${ref}`);
  return account;
}

function resolveKeyOrThrow(store, ref) {
  if (!ref) throw new ArgError('key id or label is required');
  const data = store.listKeys();
  const entry = data.keys.find((k) => k.id === ref) || data.keys.find((k) => k.label === ref);
  if (!entry) throw new ArgError(`key not found: ${ref}`);
  return entry;
}

function mask(key) {
  const s = String(key || '');
  if (s.length <= 14) return '••••';
  return `${s.slice(0, 10)}…${s.slice(-4)}`;
}

function readStdinText() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data.trim()));
    process.stdin.on('error', reject);
  });
}

async function askHidden() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await new Promise((resolve) => rl.question('粘贴豆包 Cookie（含 sessionid，回车确认）: ', (ans) => resolve(String(ans || '').trim())));
  } finally { rl.close(); }
}

async function resolveCookieInput(flags) {
  if (typeof flags.cookie === 'string' && flags.cookie.trim()) return flags.cookie.trim();
  if (typeof flags['cookie-file'] === 'string') {
    const file = path.resolve(flags['cookie-file']);
    if (!fs.existsSync(file)) throw new ArgError(`cookie file not found: ${file}`);
    return fs.readFileSync(file, 'utf8').trim();
  }
  if (!process.stdin.isTTY) {
    const text = await readStdinText();
    if (text) return text;
  } else {
    const text = await askHidden();
    if (text) return text;
  }
  throw new ArgError('cookie is required: pass --cookie, --cookie-file, or pipe/enter it on stdin');
}

function defaultLegacyCookieFile(env = process.env) {
  return env.DCD_COOKIE_FILE || path.join(env.DCD_CONFIG_DIR ? path.resolve(env.DCD_CONFIG_DIR) : path.join(env.HOME || process.env.HOME || '', '.config', 'doubao-cloud-dispatch'), 'cookies.json');
}

const CONFIG_FLAG_MAP = {
  'fallback-models': ['fallbackModels', 'string'],
  'stream-enabled': ['streamEnabled', 'bool'],
  'non-stream-enabled': ['nonStreamEnabled', 'bool'],
  'stream-keepalive-ms': ['streamKeepaliveMs', 'number'],
  'first-byte-timeout-sec': ['firstByteTimeoutSec', 'number'],
  'stream-idle-timeout-sec': ['streamIdleTimeoutSec', 'number'],
  'chat-stream-include-usage': ['chatStreamIncludeUsage', 'bool'],
  'routing-strategy': ['routingStrategy', 'string'],
  'failover-enabled': ['failoverEnabled', 'bool'],
  'session-sticky-enabled': ['sessionStickyEnabled', 'bool'],
  'context-reuse-enabled': ['contextReuseEnabled', 'bool'],
  'max-account-attempts': ['maxAccountAttempts', 'number'],
  'zero-quota-weight': ['zeroQuotaWeight', 'number'],
  'cooldown-sec': ['cooldownSec', 'number'],
  'account-min-interval-ms': ['accountMinIntervalMs', 'number'],
  'enable-responses': ['enableResponses', 'bool'],
  'enable-chat-completions': ['enableChatCompletions', 'bool'],
  'enable-anthropic': ['enableAnthropic', 'bool'],
  'max-body-mb': ['maxBodyMb', 'number'],
};

function configFlagsToPatch(flags) {
  const patch = {};
  for (const [flag, [key, type]] of Object.entries(CONFIG_FLAG_MAP)) {
    if (flags[flag] === undefined) continue;
    const value = flags[flag];
    if (type === 'number' && (value === true || String(value).trim() === '')) throw new ArgError(`--${flag} requires a numeric value`);
    if (type === 'bool' && value === true) { patch[key] = true; continue; }
    patch[key] = type === 'number' ? Number(value) : value;
  }
  return patch;
}

function validateAccountProfileFlag(value) {
  if (value === undefined) return undefined;
  const p = String(value || '').trim().toLowerCase();
  if (!p || p === 'inherit' || p === 'global' || p === 'follow') return '';
  return p;
}

function adminUrlFromConfig(cfg) {
  const port = Number(cfg.port) || 18787;
  let host = String(cfg.host || '127.0.0.1');
  if (host === '0.0.0.0' || host === '::') host = '127.0.0.1';
  if (host.includes(':') && !host.startsWith('[')) host = `[${host}]`;
  return `http://${host}:${port}/admin`;
}

function formatCooldown(rec, key, now = Date.now()) {
  const manual = rec?.requiresManualVerification === true;
  const until = Number(rec?.blockedUntil) || 0;
  const remaining = manual ? null : Math.max(0, until - now);
  return {
    key, active: manual || remaining > 0,
    requiresManualVerification: manual,
    remainingMs: remaining,
    scope: rec?.scope || '',
    channel: rec?.channel || '',
    code: rec?.code ?? null,
    subtype: rec?.subtype || '',
    reason: rec?.reason ? redactSensitiveText(String(rec.reason)).slice(0, 120) : '',
  };
}

export async function runAdminCli(argv, { env = process.env, stdout = console.log, stderr = console.error } = {}) {
  const { flags, positional } = parseFlags(argv);
  if (flags.help || flags.h || positional[0] === 'help' || !positional.length) {
    stdout(HELP);
    return positional.length ? 0 : 2;
  }
  const cmd = positional[0];
  const sub = positional[1] || '';
  const store = createAdminStore({ configDir: undefined, env });

  if (cmd === 'setup') {
    const notes = [];
    let config = store.getGatewayConfig();
    const patch = {};
    for (const key of ['host', 'port', 'default-model', 'profile', 'fallback-profiles', 'timeout']) {
      if (flags[key] !== undefined && flags[key] !== true) patch[key] = flags[key];
    }
    const mapped = {};
    if (patch.host !== undefined) mapped.host = patch.host;
    if (patch.port !== undefined) mapped.port = Number(patch.port);
    if (patch['default-model'] !== undefined) mapped.defaultModel = patch['default-model'];
    if (patch.profile !== undefined) mapped.profile = patch.profile;
    if (patch['fallback-profiles'] !== undefined) mapped.fallbackProfiles = patch['fallback-profiles'];
    if (patch.timeout !== undefined) mapped.timeoutSec = Number(patch.timeout);
    Object.assign(mapped, configFlagsToPatch(flags));
    if (Object.keys(mapped).length) config = store.saveGatewayConfig(mapped);

    let adminToken = null;
    if (!store.adminConfigured() || flags['reset-admin-token']) {
      adminToken = typeof flags['admin-token'] === 'string' ? flags['admin-token'] : generateAdminToken();
      store.setAdminToken(adminToken);
      notes.push('已生成管理员登录令牌');
    } else {
      notes.push('管理员令牌已存在（未重置，如需重置运行 dcd admin reset-token）');
    }

    let newKey = null;
    if (!store.listKeys().keys.length) {
      newKey = store.addKey({ label: typeof flags['api-key-label'] === 'string' ? flags['api-key-label'] : 'default' });
      notes.push('已生成默认网关 API 密钥');
    } else {
      notes.push(`已有 ${store.listKeys().keys.length} 个网关 API 密钥（未改动）`);
    }

    let importedAccount = null;
    if (!store.listAccounts().length) {
      const cookieFile = typeof flags['cookie-file'] === 'string' ? path.resolve(flags['cookie-file']) : defaultLegacyCookieFile(env);
      const cookieText = typeof flags.cookie === 'string' && flags.cookie.trim()
        ? flags.cookie.trim()
        : (fs.existsSync(cookieFile) ? fs.readFileSync(cookieFile, 'utf8').trim() : '');
      if (cookieText) {
        try {
          importedAccount = store.addAccount({ label: typeof flags['account-label'] === 'string' ? flags['account-label'] : '主账号', cookie: cookieText, enabled: true, primary: true });
          notes.push(`已导入豆包账号「${importedAccount.label}」`);
        } catch (err) {
          notes.push(`旧 Cookie 文件无法导入：${err.message}`);
        }
      } else {
        notes.push('未发现豆包 Cookie：可稍后在后台页面添加，或运行 dcd accounts add --label 主账号');
      }
    } else {
      notes.push(`已有 ${store.listAccounts().length} 个豆包账号（未改动）`);
    }

    stdout(`Doubao Cloud Dispatch v${PACKAGE.version} — 初始化完成`);
    stdout(`配置目录: ${store.configDir}`);
    stdout(`管理后台: ${adminUrlFromConfig(config)}`);
    for (const n of notes) stdout(`- ${n}`);
    if (adminToken) stdout(`\n管理员登录令牌（只显示这一次，请妥善保存）:\n  ${adminToken}`);
    if (newKey) stdout(`\n默认 API 密钥（只显示这一次，也可在后台或 dcd keys list --show 查看）:\n  ${newKey.key}`);
    stdout('\n下一步：重启网关服务使配置生效；打开管理后台用管理员令牌登录。');
    if (importedAccount) stdout('账号已导入；可用 dcd doctor 检查模型目录连通性。');
    return 0;
  }

  if (cmd === 'doctor') {
    let failures = 0;
    const line = (ok, label, detail = '') => {
      stdout(`${ok === true ? '✓' : ok === 'warn' ? '!' : '✗'} ${label}${detail ? ': ' + detail : ''}`);
      if (ok === false) failures += 1;
    };
    line('✓', 'version', `v${PACKAGE.version}`);
    line(store.hasStoredConfig() ? '✓' : '!', 'config', store.hasStoredConfig() ? store.paths.config : 'not initialized; run dcd setup');
    line(store.adminConfigured() ? '✓' : '!', 'admin', store.adminConfigured() ? 'token configured' : 'not initialized; run dcd setup');
    const cfg = store.getGatewayConfig();
    line('✓', 'gateway', `${cfg.host}:${cfg.port} profile=${cfg.profile} timeout=${cfg.timeoutSec}s defaultModel=${cfg.defaultModel || '(catalog first)'}`);
    line('✓', 'admin url', adminUrlFromConfig(cfg));
    const accounts = store.listAccounts();
    const enabledAccounts = accounts.filter((a) => a.enabled);
    line(enabledAccounts.length ? '✓' : 'warn', 'accounts', `${enabledAccounts.length} enabled / ${accounts.length} total`);
    for (const a of accounts) line(a.hasSession ? '✓' : 'warn', `account ${a.label}`, `${a.id} cookieFields=${a.cookieCount}${a.primary ? ' primary' : ''}`);
    const keys = store.listKeys();
    const enabledKeys = keys.keys.filter((k) => k.enabled);
    line(enabledKeys.length ? '✓' : 'warn', 'api keys', `${enabledKeys.length} enabled / ${keys.keys.length} total`);
    const legacyKey = env.DOUBAO_GATEWAY_API_KEY_FILE || env.DOUBAO_GATEWAY_API_KEY;
    if (legacyKey) line('warn', 'legacy api key', 'still configured; can be removed after migrating clients to keys.json');
    const cooldowns = Object.entries(loadRateLimitState(store.paths.rateLimit).profiles || {})
      .map(([key, rec]) => formatCooldown(rec, key)).filter((x) => x.active);
    line(cooldowns.length ? 'warn' : '✓', 'cooldowns', cooldowns.length ? `${cooldowns.length} active` : 'none active');

    if (!flags.offline) {
      try {
        const account = store.getEnabledAccounts()[0];
        const catalog = await fetchModelCatalog({ ...(account ? { cookies: account.cookieHeader } : {}), timeoutMs: 20000 });
        line('✓', 'model catalog', `${catalog.models.length} models${account ? ` via account ${account.label}` : ' via legacy cookie'}`);
      } catch (err) {
        line('✗', 'model catalog', safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 200));
      }
    } else {
      stdout('! network checks skipped (--offline)');
    }
    stdout(failures ? `\n诊断完成：${failures} 项失败。` : '\n诊断完成：全部正常。');
    return failures ? 1 : 0;
  }

  if (cmd === 'accounts' || cmd === 'account') {
    const action = sub || 'list';
    if (action === 'list' || action === 'ls') {
      const accounts = store.listAccounts();
      const stats = {};
      const rawStatsPath = env.DCD_STATS_FILE;
      void rawStatsPath;
      if (!accounts.length) { stdout('没有账号。使用 dcd accounts add --label 主账号 添加。'); return 0; }
      for (const a of accounts) {
        stdout(`${a.id}  ${a.label}${a.primary ? ' [primary]' : ''}  ${a.enabled ? 'enabled' : 'disabled'}  rank=${a.priority}  profile=${a.profile || 'inherit'}  cookieFields=${a.cookieCount}  session=${a.hasSession ? 'yes' : 'no'}  updated=${a.updatedAt}`);
      }
      void stats;
      return 0;
    }
    if (action === 'add' || action === 'create') {
      const cookie = await resolveCookieInput(flags);
      const account = store.addAccount({
        label: typeof flags.label === 'string' ? flags.label : undefined,
        cookie,
        enabled: flags.disabled ? false : true,
        primary: Boolean(flags.primary),
        priority: flags.priority === undefined || flags.priority === true ? undefined : Number(flags.priority),
        profile: validateAccountProfileFlag(flags.profile),
      });
      stdout(`已添加账号: ${account.id}  ${account.label}${account.primary ? ' [primary]' : ''}  cookieFields=${account.cookieCount}`);
      stdout('Cookie 已写入本机 0600 文件，任何接口都不会返回明文。');
      return 0;
    }
    if (['remove', 'rm', 'delete'].includes(action)) {
      const account = resolveAccountOrThrow(store, positional[2]);
      if (!store.removeAccount(account.id)) throw new ArgError('remove failed');
      stdout(`已删除账号: ${account.id} ${account.label}`);
      return 0;
    }
    if (['enable', 'disable'].includes(action)) {
      const account = resolveAccountOrThrow(store, positional[2]);
      const updated = store.updateAccount(account.id, { enabled: action === 'enable' });
      stdout(`账号 ${updated.label} 已${updated.enabled ? '启用' : '停用'}`);
      return 0;
    }
    if (action === 'primary') {
      const account = resolveAccountOrThrow(store, positional[2]);
      const updated = store.updateAccount(account.id, { primary: true });
      stdout(`账号 ${updated.label} 已设为主账号`);
      return 0;
    }
    if (action === 'update' || action === 'set') {
      const account = resolveAccountOrThrow(store, positional[2]);
      const patch = {};
      if (flags.label !== undefined) {
        if (flags.label === true) throw new ArgError('--label requires a value');
        patch.label = String(flags.label);
      }
      if (flags.priority !== undefined) {
        if (flags.priority === true || !Number.isFinite(Number(flags.priority))) throw new ArgError('--priority requires a number');
        patch.priority = Number(flags.priority);
      }
      if (flags.profile !== undefined) patch.profile = validateAccountProfileFlag(flags.profile);
      if (flags.enable) patch.enabled = true;
      if (flags.disable) patch.enabled = false;
      if (flags.primary) patch.primary = true;
      if (!Object.keys(patch).length) throw new ArgError('nothing to update');
      const updated = store.updateAccount(account.id, patch);
      stdout(`账号已更新: ${updated.id}  ${updated.label}  ${updated.enabled ? 'enabled' : 'disabled'}  rank=${updated.priority}  profile=${updated.profile || 'inherit'}${updated.primary ? ' [primary]' : ''}`);
      return 0;
    }
    if (action === 'reorder') {
      const raw = positional.slice(2).join(',');
      const ids = raw.split(',').map((x) => x.trim()).filter(Boolean);
      if (!ids.length) throw new ArgError('accounts reorder requires a comma-separated id list');
      const expanded = ids.map((ref) => resolveAccountOrThrow(store, ref).id);
      const result = store.reorderAccounts(expanded);
      stdout('账号顺序已更新:');
      for (const a of result.accounts) stdout(`  ${a.priority}. ${a.id}  ${a.label}${a.primary ? ' [primary]' : ''}`);
      return 0;
    }
    if (action === 'set-cookie' || action === 'login') {
      const account = resolveAccountOrThrow(store, positional[2]);
      const cookie = await resolveCookieInput(flags);
      const updated = store.updateAccount(account.id, { cookie });
      stdout(`账号 ${updated.label} 登录态已更新；cookieFields=${updated.cookieCount}`);
      return 0;
    }
    if (action === 'test') {
      const account = resolveAccountOrThrow(store, positional[2]);
      try {
        const catalog = await fetchModelCatalog({ cookies: account.cookieHeader, timeoutMs: 20000 });
        stdout(`✓ ${account.label} 连通成功，读取到 ${catalog.models.length} 个模型`);
        return 0;
      } catch (err) {
        stdout(`✗ ${account.label} 不可用: ${safeErrorSnippet(redactSensitiveText(String(err?.message || err)), 300)}`);
        return 1;
      }
    }
    throw new ArgError(`unknown accounts action: ${action}`);
  }

  if (cmd === 'keys' || cmd === 'key') {
    const action = sub || 'list';
    if (action === 'list' || action === 'ls') {
      const data = store.listKeys();
      if (!data.keys.length) { stdout('没有 API 密钥。使用 dcd keys add --label default 生成。'); return 0; }
      for (const k of data.keys) {
        const shown = flags.show ? k.key : mask(k.key);
        stdout(`${k.id}  ${k.label}${k.id === data.activeKeyId ? ' [current]' : ''}  ${k.enabled ? 'enabled' : 'disabled'}  ${shown}`);
      }
      return 0;
    }
    if (action === 'add' || action === 'create') {
      const entry = store.addKey({
        label: typeof flags.label === 'string' ? flags.label : undefined,
        key: typeof flags.key === 'string' ? flags.key : generateApiKey(),
        active: flags.active !== false,
      });
      stdout(`已生成 API 密钥: ${entry.id}  ${entry.label}`);
      stdout(`密钥（请立即保存，之后可用 dcd keys list --show 查看）:\n  ${entry.key}`);
      return 0;
    }
    if (['enable', 'disable'].includes(action)) {
      const entry = resolveKeyOrThrow(store, positional[2]);
      const result = store.updateKey(entry.id, { enabled: action === 'enable' });
      stdout(`密钥 ${result.key.label} 已${result.key.enabled ? '启用' : '停用'}`);
      return 0;
    }
    if (['remove', 'rm', 'delete'].includes(action)) {
      const entry = resolveKeyOrThrow(store, positional[2]);
      store.removeKey(entry.id);
      stdout(`已删除密钥: ${entry.id} ${entry.label}`);
      return 0;
    }
    if (action === 'rename') {
      const entry = resolveKeyOrThrow(store, positional[2]);
      const label = positional.slice(3).join(' ').trim();
      if (!label) throw new ArgError('new label is required');
      const result = store.updateKey(entry.id, { label });
      stdout(`密钥已重命名: ${result.key.label}`);
      return 0;
    }
    if (action === 'active') {
      const entry = resolveKeyOrThrow(store, positional[2]);
      const result = store.updateKey(entry.id, { active: true });
      if (result.activeKeyId !== entry.id) throw new ArgError('cannot set active: key is disabled');
      stdout(`当前密钥: ${result.key.id} ${result.key.label}`);
      return 0;
    }
    throw new ArgError(`unknown keys action: ${action}`);
  }

  if (cmd === 'config') {
    const action = sub || 'show';
    if (action === 'show' || action === 'get' || action === 'list') {
      const cfg = store.getGatewayConfig();
      if (flags.json) stdout(JSON.stringify(cfg, null, 2));
      else {
        stdout(`host: ${cfg.host}`);
        stdout(`port: ${cfg.port}`);
        stdout(`defaultModel: ${cfg.defaultModel || '(catalog first)'}`);
        stdout(`fallbackModels: ${(cfg.fallbackModels || []).join(',') || '(disabled)'}`);
        stdout(`profile: ${cfg.profile}`);
        stdout(`fallbackProfiles: ${(cfg.fallbackProfiles || []).join(',') || '(default chain)'}`);
        stdout(`timeoutSec: ${cfg.timeoutSec}`);
        stdout(`firstByteTimeoutSec: ${cfg.firstByteTimeoutSec}  streamIdleTimeoutSec: ${cfg.streamIdleTimeoutSec}`);
        stdout(`streamEnabled: ${cfg.streamEnabled !== false}  nonStreamEnabled: ${cfg.nonStreamEnabled !== false}  streamKeepaliveMs: ${cfg.streamKeepaliveMs}  chatStreamIncludeUsage: ${cfg.chatStreamIncludeUsage === true}`);
        stdout(`routingStrategy: ${cfg.routingStrategy}  zeroQuotaWeight: ${cfg.zeroQuotaWeight}  sessionSticky: ${cfg.sessionStickyEnabled !== false}  contextReuse: ${cfg.contextReuseEnabled !== false}  failoverEnabled: ${cfg.failoverEnabled !== false}  maxAccountAttempts: ${cfg.maxAccountAttempts}  cooldownSec: ${cfg.cooldownSec}  accountMinIntervalMs: ${cfg.accountMinIntervalMs}`);
        stdout(`protocols: responses=${cfg.enableResponses !== false} chat=${cfg.enableChatCompletions !== false} anthropic=${cfg.enableAnthropic !== false}`);
        stdout(`maxBodyMb: ${cfg.maxBodyMb}`);
      }
      return 0;
    }
    if (action === 'set') {
      const patch = {};
      if (flags.host !== undefined) patch.host = flags.host;
      if (flags.port !== undefined) patch.port = Number(flags.port);
      if (flags['default-model'] !== undefined) patch.defaultModel = flags['default-model'];
      else if (flags.model !== undefined) patch.defaultModel = flags.model;
      if (flags['fallback-models'] !== undefined) patch.fallbackModels = flags['fallback-models'];
      if (flags.profile !== undefined) patch.profile = flags.profile;
      if (flags['fallback-profiles'] !== undefined) patch.fallbackProfiles = flags['fallback-profiles'];
      if (flags.timeout !== undefined) patch.timeoutSec = Number(flags.timeout);
      Object.assign(patch, configFlagsToPatch(flags));
      if (!Object.keys(patch).length) throw new ArgError('nothing to set');
      const saved = store.saveGatewayConfig(patch);
      stdout(`已保存配置到 ${store.paths.config}`);
      stdout(`host=${saved.host} port=${saved.port} defaultModel=${saved.defaultModel || '(catalog first)'} fallbackModels=${(saved.fallbackModels || []).join(',') || '(disabled)'} profile=${saved.profile} fallback=${(saved.fallbackProfiles || []).join(',') || '(default)'}`);
      stdout(`timeout=${saved.timeoutSec}s firstByteTimeout=${saved.firstByteTimeoutSec}s streamIdleTimeout=${saved.streamIdleTimeoutSec}s`);
      stdout(`stream=${saved.streamEnabled !== false}/${saved.nonStreamEnabled !== false} keepalive=${saved.streamKeepaliveMs}ms chatUsage=${saved.chatStreamIncludeUsage === true} routing=${saved.routingStrategy} zeroQuotaWeight=${saved.zeroQuotaWeight}`);
      stdout(`failover=${saved.failoverEnabled !== false} maxAttempts=${saved.maxAccountAttempts} sessionSticky=${saved.sessionStickyEnabled !== false} contextReuse=${saved.contextReuseEnabled !== false} cooldown=${saved.cooldownSec}s minInterval=${saved.accountMinIntervalMs}ms`);
      stdout(`protocols: responses=${saved.enableResponses !== false} chat=${saved.enableChatCompletions !== false} anthropic=${saved.enableAnthropic !== false} maxBodyMb=${saved.maxBodyMb}`);
      stdout('提示：host/port 需要重启网关进程生效；其它配置热生效。');
      return 0;
    }
    throw new ArgError(`unknown config action: ${action}`);
  }

  if (cmd === 'admin') {
    const action = sub || 'status';
    if (action === 'status') {
      const cfg = store.getGatewayConfig();
      stdout(`configDir: ${store.configDir}`);
      stdout(`adminConfigured: ${store.adminConfigured() ? 'yes' : 'no'}`);
      stdout(`adminUrl: ${adminUrlFromConfig(cfg)}`);
      stdout(`accounts: ${store.listAccounts().length}`);
      stdout(`keys: ${store.listKeys().keys.length}`);
      return 0;
    }
    if (action === 'reset-token') {
      const token = typeof flags.token === 'string' ? flags.token : generateAdminToken();
      store.setAdminToken(token);
      stdout('管理员令牌已重置。旧令牌和现有登录会话立即失效。');
      stdout(`新令牌（只显示这一次，请妥善保存）:\n  ${token}`);
      return 0;
    }
    if (action === 'url') {
      stdout(adminUrlFromConfig(store.getGatewayConfig()));
      return 0;
    }
    throw new ArgError(`unknown admin action: ${action}`);
  }

  if (cmd === 'cooldown' || cmd === 'cooldowns') {
    const action = sub || 'list';
    const state = loadRateLimitState(store.paths.rateLimit);
    if (action === 'list' || action === 'ls') {
      const entries = Object.entries(state.profiles || {}).map(([key, rec]) => formatCooldown(rec, key));
      if (!entries.length) { stdout('没有冷却记录。'); return 0; }
      for (const e of entries) {
        const st = e.requiresManualVerification ? `manual-verify${e.subtype ? '(' + e.subtype + ')' : ''}` : (e.active ? (e.scope === 'channel' ? 'channel-cooldown ' : 'active ') + Math.ceil(e.remainingMs / 1000) + 's' : 'expired');
        stdout(`${e.key}\t${st}\t${e.code ?? ''}\t${e.reason}`);
      }
      return 0;
    }
    if (action === 'clear') {
      const target = positional[2] || '';
      if (!target) throw new ArgError('cooldown clear requires <key|all>');
      if (target === 'all') {
        const result = clearProfileCooldowns({ target: 'all', file: store.paths.rateLimit });
        stdout(`已清除 ${result.cleared.length} 条冷却记录`);
      } else {
        const ok = clearCooldownEntry(target, { file: store.paths.rateLimit });
        stdout(ok ? `已清除冷却: ${target}` : `未找到冷却条目: ${target}`);
        if (!ok) return 1;
      }
      return 0;
    }
    throw new ArgError(`unknown cooldown action: ${action}`);
  }

  if (cmd === 'risk') {
    const action = sub || 'status';
    if (action === 'status' || action === 'show' || action === 'ls') {
      const ov = getRiskOverview({ file: store.paths.rateLimit, now: Date.now(), limit: 50 });
      if (flags.json) { stdout(JSON.stringify(ov, null, 2)); return 0; }
      stdout(`policy: ${ov.policy.enabled !== false ? 'enabled' : 'disabled'} scopes=${JSON.stringify(ov.policy.codeScopes)} channelConcurrency=${ov.policy.maxConcurrentPerChannel} channelGapMs=${ov.policy.channelMinIntervalMs}`);
      stdout(`blocks: ${Object.keys(ov.blocks || {}).length} · channels: ${(ov.channels || []).length} · events: ${(ov.events || []).length}`);
      for (const b of Object.values(ov.blocks || {})) {
        const st = b.requiresManualVerification ? 'manual' : (b.blockedUntil > Date.now() ? Math.ceil((b.blockedUntil - Date.now()) / 1000) + 's' : 'expired');
        stdout(`  ${b.key}\t${b.scope}\t${st}\t${b.code ?? ''}\t${b.channel || ''}`);
      }
      for (const ch of (ov.channels || []).slice(0, 12)) {
        stdout(`channel ${ch.channel}: total=${ch.total} ok=${ch.successes} fail=${ch.failures} rl=${ch.rateLimited} avg=${ch.avgLatencyMs ?? '-'}ms/${ch.avgResponseBytes ?? '-'}B${ch.block?.active ? ' BLOCKED' : ''}`);
      }
      return 0;
    }
    if (action === 'policy') {
      const policy = getRiskOverview({ file: store.paths.rateLimit, limit: 1 }).policy;
      stdout(flags.json ? JSON.stringify(policy, null, 2) : JSON.stringify(policy, null, 2));
      return 0;
    }
    if (action === 'policy-set' || action === 'set-policy') {
      const raw = positional[2];
      if (!raw) throw new ArgError('risk policy-set requires a JSON object');
      let patch;
      try { patch = JSON.parse(raw); } catch { throw new ArgError('risk policy-set requires valid JSON'); }
      const policy = saveRiskPolicy(patch, { file: store.paths.rateLimit });
      stdout(flags.json ? JSON.stringify(policy, null, 2) : 'risk policy updated');
      return 0;
    }
    if (action === 'clear') {
      const target = positional[2] || '';
      if (!target) throw new ArgError('risk clear requires <key|all|channel|account>');
      const args = target === 'all' ? { all: true } : (target === 'channel' || target === 'account' ? { scope: target } : { key: target });
      const cleared = clearRiskBlocks({ file: store.paths.rateLimit, ...args });
      stdout(`cleared ${cleared} risk block(s)`);
      return 0;
    }
    throw new ArgError(`unknown risk action: ${action}`);
  }

  if (cmd === 'qoder') {
    const action = sub || 'status';
    const quiet = { info() {}, warn() {}, error() {} };
    const service = createQoderService({ configDir: store.configDir, logger: quiet });
    try {
      if (action === 'status') {
        const view = service.statusView();
        if (flags.json) {
          stdout(JSON.stringify(view, null, 2));
        } else {
          stdout(`Qoder 签到 ${view.today} (${view.timezone})  cron=${view.cron}  running=${view.running ? 'yes' : 'no'}`);
          if (!view.accounts.length) stdout('  (尚无账号，使用 dcd qoder add 添加 PAT，或在管理后台扫码登录)');
          for (const a of view.accounts) {
            const st = a.state || {};
            const flagsText = [a.disabled ? 'disabled' : 'enabled', a.today_done ? 'today:done' : 'today:pending'].join(' ');
            stdout(`  ${a.name}  ${a.realm}  ${a.mode_name} [${flagsText}]  last=${st.last_status || '-'}  ${st.last_message || ''}`);
          }
        }
        return 0;
      }
      if (action === 'add') {
        const name = flags.name && flags.name !== true ? String(flags.name) : '';
        const pat = flags.pat && flags.pat !== true ? String(flags.pat) : '';
        const token = flags.token && flags.token !== true ? String(flags.token) : '';
        const refreshToken = flags['refresh-token'] && flags['refresh-token'] !== true ? String(flags['refresh-token'])
          : (flags.refresh_token && flags.refresh_token !== true ? String(flags.refresh_token) : '');
        const realm = flags.realm && flags.realm !== true ? String(flags.realm) : 'cn';
        const res = service.addAccount({ name, pat, token, refresh_token: refreshToken, realm });
        stdout(`${res.message}: ${res.name}`);
        return 0;
      }
      if (['remove', 'delete', 'enable', 'disable', 'rename'].includes(action)) {
        const name = positional[2] || '';
        if (!name) throw new ArgError(`qoder ${action} requires <name>`);
        if (action === 'remove' || action === 'delete') service.deleteAccount(name);
        else if (action === 'enable') service.toggleAccount(name, false);
        else if (action === 'disable') service.toggleAccount(name, true);
        else {
          const newName = positional[3] || (flags['new-name'] && flags['new-name'] !== true ? String(flags['new-name']) : '');
          if (!newName) throw new ArgError('qoder rename requires <name> <new-name>');
          service.renameAccount(name, newName);
        }
        stdout(`qoder ${action} ok: ${name}`);
        return 0;
      }
      if (action === 'run') {
        const account = flags.account && flags.account !== true ? String(flags.account) : '';
        const res = await service.runNow({ account, force: flags.force === true, dryRun: flags['dry-run'] === true, wait: true });
        for (const r of res.results || []) {
          stdout(`${r.account}\t${r.status}\t${r.credits > 0 ? `+${r.credits} ` : ''}${r.message}${r.quota ? ` | ${r.quota}` : ''}`);
        }
        return 0;
      }
      if (action === 'logs') {
        stdout(String(service.logs() || '暂无日志'));
        return 0;
      }
      throw new ArgError(`unknown qoder action: ${action}`);
    } finally {
      service.close();
    }
  }

  if (cmd === 'help') { stdout(HELP); return 0; }
  throw new ArgError(`unknown command: ${cmd}`);
}

export function isAdminCliCommand(cmd) {
  return ['setup', 'doctor', 'accounts', 'account', 'keys', 'key', 'config', 'admin', 'cooldown', 'cooldowns', 'risk', 'qoder', 'help'].includes(cmd);
}

export { HELP as ADMIN_CLI_HELP };
