// 官方豆包 CLI 多账号治理命令行：status / check / update / restart / guard。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOfficialConfig, selectAccounts } from './config.mjs';
import {
  accountStatus, fetchLatestVersion, formatAccountStatusRows, needsUpdate,
  readAccountVersions, restartAccountService, updateAccount, updateSummaryRows,
} from './manager.mjs';
import { runGuard } from './guard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_JSON = path.resolve(__dirname, '../../package.json');

export const HELP = `doubao-official — 官方豆包 CLI 多账号治理（独立模块）

Usage:
  doubao-official status [--account <name>] [--json] [--no-latest] [--no-online]
  doubao-official check [--account <name>] [--json]
  doubao-official update [--account <name> | --all] [--dry-run] [--auto]
                         [--wait-idle <sec>] [--json]
  doubao-official restart [--account <name> | --all] [--json]
  doubao-official guard <account>

Options:
  --config <path>       账号配置文件（默认 /etc/doubao-cloud-dispatch/official-cli.json，
                        或 ~/.config/doubao-cloud-dispatch/official-cli.json）
  --account <name>      只操作指定账号
  --all                 操作全部账号
  --json                JSON 输出
  --no-latest           status 不查询 npm 最新版本
  --no-online           status 不做在线检测
  --dry-run             update 只显示升级计划，不改动
  --auto                update 定时任务模式：忙碌账号跳过，不中断任务
  --wait-idle <sec>     update 前最多等待空闲的秒数（默认 0）
  --help, -h            显示帮助
  --version             显示版本

Guard:
  由 systemd 调用：doubao-official guard <account>
  根据账号配置守护官方 CLI 服务并检测在线心跳；有任务时避免强杀。

Environment:
  DCD_OFFICIAL_CONFIG       账号配置文件路径
  DCD_OFFICIAL_LOCK_FILE    升级互斥锁（默认 /run/lock/doubao-official-update.lock）
`;

export function parseOfficialArgs(argv) {
  const opts = {
    command: '', account: null, accountPositional: null, all: false, json: false,
    dryRun: false, auto: false, waitIdleSec: 0, noLatest: false, noOnline: false,
    configFile: null, help: false, version: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') { opts.help = true; continue; }
    if (token === '--version' || token === '-v') { opts.version = true; continue; }
    if (token === '--json') { opts.json = true; continue; }
    if (token === '--all') { opts.all = true; continue; }
    if (token === '--dry-run') { opts.dryRun = true; continue; }
    if (token === '--auto') { opts.auto = true; continue; }
    if (token === '--no-latest') { opts.noLatest = true; continue; }
    if (token === '--no-online') { opts.noOnline = true; continue; }
    if (token === '--config') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) throw new Error('--config requires a path');
      opts.configFile = value; i += 1; continue;
    }
    if (token === '--account') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) throw new Error('--account requires a name');
      opts.account = value; i += 1; continue;
    }
    if (token === '--wait-idle') {
      const value = argv[i + 1];
      if (!value || !/^\d+$/u.test(value)) throw new Error('--wait-idle requires a non-negative integer');
      opts.waitIdleSec = Number(value); i += 1; continue;
    }
    if (token.startsWith('-')) throw new Error(`unsupported option: ${token}`);
    positional.push(token);
  }
  if (positional.length) opts.command = positional.shift();
  if (positional.length) opts.accountPositional = positional.shift();
  if (positional.length) throw new Error(`unexpected arguments: ${positional.join(' ')}`);
  if (!opts.command && !opts.help && !opts.version) opts.command = 'status';
  return opts;
}

function packageVersion() {
  try {
    return JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8')).version || '?';
  } catch {
    return '?';
  }
}

function writeJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printUpdateRows(results) {
  for (const row of updateSummaryRows(results)) {
    const from = row.from ? ` ${row.from}` : '';
    const to = row.to ? ` -> ${row.to}` : '';
    const reason = row.reason ? ` (${row.reason})` : '';
    console.log(`${row.account.padEnd(10)} ${row.status}${from}${to}${reason}`);
  }
}

export async function runOfficialCli(argv, deps = {}) {
  const opts = parseOfficialArgs(argv);
  const out = deps.stdout || console.log;
  const err = deps.stderr || console.error;

  if (opts.help) { out(HELP.trimEnd()); return 0; }
  if (opts.version) { out(`doubao-official ${packageVersion()}`); return 0; }

  const config = loadOfficialConfig({ file: opts.configFile });

  if (opts.command === 'guard') {
    const accountName = opts.account || opts.accountPositional;
    if (!accountName) throw new Error('guard requires an account name: doubao-official guard <account>');
    const [account] = selectAccounts(config, { account: accountName });
    if (deps.runGuard) return await deps.runGuard(account, config, opts);
    const controller = new AbortController();
    const onSignal = () => controller.abort();
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try {
      const code = await runGuard(account, config, { signal: controller.signal });
      return code ?? 0;
    } finally {
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
    }
  }

  if (opts.command === 'status' || opts.command === 'check') {
    const accounts = selectAccounts(config, { account: opts.account });
    const includeOnline = opts.command === 'status' && !opts.noOnline;
    const includeLatest = opts.command === 'status' ? !opts.noLatest : true;
    let latest = null;
    let latestError = null;
    if (includeLatest) {
      try { latest = fetchLatestVersion(config, { run: deps.run }); }
      catch (error) { latestError = error.message; }
    }
    const rows = [];
    for (const account of accounts) {
      if (opts.command === 'check') {
        const versions = readAccountVersions(account);
        rows.push({
          name: account.name,
          packageVersion: versions.packageVersion,
          runtimeVersion: versions.runtimeVersion,
          latestVersion: latest,
          action: latest ? (needsUpdate(versions, latest) ? 'update-available' : 'current') : 'unknown',
        });
      } else {
        rows.push(accountStatus(account, config, {
          latest: latest || undefined,
          includeOnline,
          includeLatest: false,
          run: deps.run,
        }));
        if (!latest && latestError && rows[rows.length - 1]) rows[rows.length - 1].latestError = latestError;
      }
    }
    if (opts.json) writeJson({ config: config.configFile, latestVersion: latest, latestError, accounts: rows });
    else if (opts.command === 'check') {
      for (const row of rows) {
        out(`${row.name.padEnd(10)} pkg/runtime=${row.packageVersion || '?'} / ${row.runtimeVersion || '?'} latest=${row.latestVersion || '?'} action=${row.action}`);
      }
    } else {
      out(formatAccountStatusRows(rows));
    }
    return 0;
  }

  if (opts.command === 'update') {
    const accounts = selectAccounts(config, { account: opts.account, all: opts.all, defaultAll: true });
    let latest;
    try {
      latest = fetchLatestVersion(config, { run: deps.run });
    } catch (error) {
      throw new Error(`cannot resolve latest official CLI version: ${error.message}`);
    }
    const results = [];
    let failed = false;
    for (const account of accounts) {
      try {
        const result = updateAccount(account, config, {
          latest,
          dryRun: opts.dryRun,
          auto: opts.auto,
          waitIdleSec: opts.waitIdleSec,
          run: deps.run,
        });
        results.push(result);
      } catch (error) {
        failed = true;
        results.push({ account: account.name, status: 'error', error: error.message });
      }
    }
    if (opts.json) writeJson({ latestVersion: latest, accounts: results });
    else printUpdateRows(results);
    return failed ? 1 : 0;
  }

  if (opts.command === 'restart') {
    const accounts = selectAccounts(config, { account: opts.account, all: opts.all, defaultAll: false });
    const results = [];
    let failed = false;
    for (const account of accounts) {
      try {
        results.push(restartAccountService(account, config, { run: deps.run }));
      } catch (error) {
        failed = true;
        results.push({ account: account.name, status: 'error', error: error.message });
      }
    }
    if (opts.json) writeJson({ accounts: results });
    else {
      for (const row of results) {
        out(row.status === 'error'
          ? `${row.account.padEnd(10)} error: ${row.error}`
          : `${row.account.padEnd(10)} ${row.status} service=${row.service?.active || '?'} daemon=${row.service?.daemonPid || '?'} worker=${row.service?.workerPid || '?'}`);
      }
    }
    return failed ? 1 : 0;
  }

  throw new Error(`unknown official-cli command: ${opts.command}`);
}