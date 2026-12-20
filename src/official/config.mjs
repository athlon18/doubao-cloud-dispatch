// 官方豆包 CLI 多账号治理配置：路径推导、账号校验与配置加载。
// 本机配置默认放在仓库内 config/official-cli.json（已 gitignore），
// 可用 --config 或 DCD_OFFICIAL_CONFIG 覆盖；仓库只提交脱敏示例。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OFFICIAL_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(OFFICIAL_DIR, '../..');
export const LOCAL_CONFIG_FILE = path.join(REPO_ROOT, 'config', 'official-cli.json');
export const LOCAL_VAR_DIR = path.join(REPO_ROOT, 'var');
export const DEFAULT_LOCK_FILE = path.join(LOCAL_VAR_DIR, 'run', 'official-cli-update.lock');

export const DEFAULT_PACKAGE = '@bytedance/doubao-cli';
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/';

export function defaultLogFile(accountName) {
  return path.join(LOCAL_VAR_DIR, 'log', `official-cli-${accountName}.log`);
}

export function resolveConfigPath({ file, env = process.env } = {}) {
  if (file) return path.resolve(file);
  if (env.DCD_OFFICIAL_CONFIG) return path.resolve(env.DCD_OFFICIAL_CONFIG);
  return LOCAL_CONFIG_FILE;
}

export function resolveRealPath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    try {
      const target = fs.readlinkSync(file);
      return path.resolve(path.dirname(file), target);
    } catch {
      return path.resolve(file);
    }
  }
}

/** 从 <cli> 的真实路径推导 npm 包目录：.../node_modules/@scope/pkg/scripts/run.cjs -> .../pkg */
export function derivePackageDir(cliPath) {
  const real = resolveRealPath(cliPath);
  const scriptsDir = path.dirname(real);
  if (path.basename(scriptsDir) !== 'scripts') return null;
  const packageDir = path.dirname(scriptsDir);
  const scopeDir = path.dirname(packageDir);
  const nodeModulesDir = path.dirname(scopeDir);
  if (path.basename(nodeModulesDir) !== 'node_modules') return null;
  return packageDir;
}

/** 从包目录推导 npm 全局 prefix：<prefix>/lib/node_modules/@scope/pkg -> <prefix> */
export function deriveNpmPrefix(packageDir) {
  if (!packageDir) return null;
  const scopeDir = path.dirname(packageDir);
  const nodeModulesDir = path.dirname(scopeDir);
  const libDir = path.dirname(nodeModulesDir);
  if (path.basename(nodeModulesDir) !== 'node_modules' || path.basename(libDir) !== 'lib') return null;
  return path.dirname(libDir);
}

function normalizeOnlineCheck(raw, name, { configHome, dataRoot }) {
  if (!raw) return { type: 'none' };
  const type = String(raw.type || 'none');
  if (type === 'none') return { type };
  if (type === 'headless-device') {
    const sessionFile = raw.sessionFile
      ? path.resolve(String(raw.sessionFile))
      : path.join(configHome, 'doubao-cli', 'headless', 'session.json');
    const deviceId = raw.deviceId === undefined || raw.deviceId === null ? '' : String(raw.deviceId).trim();
    const deviceName = raw.deviceName ? String(raw.deviceName).trim() : '';
    if (!deviceId && !deviceName) {
      throw new Error(`official-cli account "${name}": onlineCheck.headless-device requires deviceId or deviceName`);
    }
    return {
      type,
      sessionFile,
      deviceId,
      deviceName,
      aid: String(raw.aid || '1044603'),
      timeoutMs: Number(raw.timeoutMs ?? 20000),
    };
  }
  if (type === 'log-heartbeat') {
    return {
      type,
      logPattern: String(raw.logPattern || path.join(dataRoot, 'logs', 'native', 'doubao-YYYYMMDD.log')),
      event: String(raw.event || 'cli_dispatch_authorization'),
      status: Number(raw.status ?? 200),
      maxAgeSec: Number(raw.maxAgeSec ?? 60),
      maxBytes: Number(raw.maxBytes ?? 8 * 1024 * 1024),
    };
  }
  throw new Error(`official-cli account "${name}": unsupported onlineCheck.type ${type}`);
}

export function normalizeAccount(raw, { index = 0 } = {}) {
  if (!raw || typeof raw !== 'object') throw new Error(`official-cli account[${index}] must be an object`);
  const name = String(raw.name || '').trim();
  if (!/^[A-Za-z0-9._-]+$/u.test(name)) {
    throw new Error(`official-cli account[${index}] has invalid name: ${JSON.stringify(raw.name)}`);
  }
  const home = String(raw.home || '').trim();
  const cli = String(raw.cli || '').trim();
  if (!home || !path.isAbsolute(home)) throw new Error(`official-cli account "${name}": home must be an absolute path`);
  if (!cli || !path.isAbsolute(cli)) throw new Error(`official-cli account "${name}": cli must be an absolute path`);

  const packageDir = raw.packageDir ? path.resolve(String(raw.packageDir)) : derivePackageDir(cli);
  if (!packageDir) {
    throw new Error(`official-cli account "${name}": cannot derive packageDir from ${cli}; set packageDir explicitly`);
  }
  const npmPrefix = raw.npmPrefix ? path.resolve(String(raw.npmPrefix)) : deriveNpmPrefix(packageDir);
  if (!npmPrefix) {
    throw new Error(`official-cli account "${name}": cannot derive npmPrefix from ${packageDir}; set npmPrefix explicitly`);
  }
  const dataHome = raw.dataHome ? path.resolve(String(raw.dataHome)) : path.join(home, '.local', 'share');
  const configHome = raw.configHome ? path.resolve(String(raw.configHome)) : path.join(home, '.config');
  const dataRoot = path.join(dataHome, 'doubao_cli');
  const runtimeDir = path.join(dataRoot, 'app');
  const onlineCheck = normalizeOnlineCheck(raw.onlineCheck, name, { configHome, dataRoot });

  return {
    name,
    user: String(raw.user || 'root'),
    home,
    cli: path.resolve(cli),
    packageDir,
    npmPrefix,
    dataHome,
    configHome,
    dataRoot,
    runtimeDir,
    runtimeBinary: path.join(runtimeDir, 'current', 'doubao'),
    runtimeManifest: path.join(runtimeDir, 'current', 'manifest.json'),
    service: raw.service ? String(raw.service) : null,
    logFile: raw.logFile ? path.resolve(String(raw.logFile)) : defaultLogFile(name),
    onlineCheck,
    checkIntervalSec: Number(raw.checkIntervalSec ?? 30),
    restartCooldownSec: Number(raw.restartCooldownSec ?? 60),
    offlineThreshold: Number(raw.offlineThreshold ?? 2),
    unknownThreshold: Number(raw.unknownThreshold ?? 6),
  };
}

export function loadOfficialConfig({ file, env = process.env } = {}) {
  const configFile = resolveConfigPath({ file, env });
  if (!fs.existsSync(configFile)) {
    throw new Error(`official-cli config not found: ${configFile}\n` +
      '请从 config/official-cli.example.json 复制一份到仓库内 config/official-cli.json，按本机账号修改路径。');
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  } catch (error) {
    throw new Error(`official-cli config parse failed: ${configFile}: ${error.message}`);
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.accounts) || !raw.accounts.length) {
    throw new Error(`official-cli config has no accounts: ${configFile}`);
  }
  const accounts = raw.accounts.map((account, index) => normalizeAccount(account, { index }));
  const names = new Set();
  for (const account of accounts) {
    if (names.has(account.name)) throw new Error(`official-cli config has duplicate account: ${account.name}`);
    names.add(account.name);
  }
  return {
    configFile,
    package: String(raw.package || DEFAULT_PACKAGE),
    registry: String(raw.registry || DEFAULT_REGISTRY),
    nodeBin: raw.nodeBin ? path.resolve(String(raw.nodeBin)) : path.dirname(process.execPath),
    accounts,
  };
}

export function selectAccounts(config, { account, all = false, defaultAll = true } = {}) {
  if (account) {
    const found = config.accounts.find((item) => item.name === account);
    if (!found) {
      throw new Error(`unknown official-cli account: ${account} (available: ${config.accounts.map((a) => a.name).join(', ')})`);
    }
    return [found];
  }
  if (!defaultAll && !all) {
    throw new Error('specify --account <name> or --all');
  }
  return config.accounts;
}