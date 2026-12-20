// 官方豆包 CLI 多账号治理核心：版本检查、服务状态、在线检测、安全升级与重启。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { compareVersions, isNewerVersion, normalizeVersion } from './version.mjs';

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function sleepSync(ms) {
  if (ms <= 0) return;
  const buffer = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(buffer), 0, 0, Math.max(1, Math.round(ms)));
}

export function execCommand(command, args, {
  timeoutMs = 30000,
  input = '',
  env = process.env,
  run,
} = {}) {
  const runner = run || spawnSync;
  const startedAt = Date.now();
  let result;
  try {
    result = runner(command, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      env,
      input,
      windowsHide: true,
    });
  } catch (error) {
    return {
      ok: false, code: -1, signal: null, stdout: '', stderr: String(error?.message || error),
      durationMs: Date.now() - startedAt,
    };
  }
  const stdout = typeof result?.stdout === 'string' ? result.stdout : String(result?.stdout || '');
  const rawStderr = typeof result?.stderr === 'string' ? result.stderr : String(result?.stderr || '');
  const timedOut = result?.error?.code === 'ETIMEDOUT';
  const spawnError = result?.error && !timedOut ? String(result.error.message || result.error) : '';
  const stderr = [rawStderr, spawnError, timedOut ? `command timed out after ${timeoutMs}ms` : '']
    .filter(Boolean).join('\n');
  const code = typeof result?.status === 'number' ? result.status : (timedOut ? 124 : -1);
  return {
    ok: code === 0 && !result?.error,
    code,
    signal: result?.signal ?? null,
    stdout,
    stderr,
    durationMs: Date.now() - startedAt,
  };
}

export function accountEnv(account, config, envExtra = {}) {
  const pathParts = [
    config.nodeBin,
    path.join(account.home, '.local', 'bin'),
    '/usr/local/bin', '/usr/bin', '/bin',
  ].filter(Boolean);
  return {
    HOME: account.home,
    XDG_DATA_HOME: account.dataHome,
    XDG_CONFIG_HOME: account.configHome,
    PATH: [...new Set(pathParts)].join(':'),
    ...envExtra,
  };
}

function currentUsername() {
  try { return os.userInfo().username; } catch { return process.env.USER || 'root'; }
}

/**
 * 构造以指定账号身份运行命令的 argv。
 * 通过 `env -u XDG_*` 避免继承调用方的桌面环境变量，再显式注入该账号的 HOME/XDG/PATH。
 */
export function buildAccountCommand(account, config, file, args, {
  tty = false,
  envExtra = {},
} = {}) {
  const overrides = accountEnv(account, config, envExtra);
  const envArgs = [
    'env', '-u', 'XDG_DATA_HOME', '-u', 'XDG_CONFIG_HOME',
    ...Object.entries(overrides).map(([key, value]) => `${key}=${value}`),
    file, ...args,
  ];
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const needRunuser = Boolean(account.user) && account.user !== currentUsername();
  if (needRunuser && uid !== 0) {
    throw new Error(`account "${account.name}" requires user ${account.user}, but current user is ${currentUsername()}`);
  }
  const argv = needRunuser
    ? ['runuser', '-u', account.user, '--', ...envArgs]
    : envArgs;
  if (tty) {
    return {
      command: 'script',
      args: ['-qefc', argv.map(shellQuote).join(' '), '/dev/null'],
      tty: true,
    };
  }
  return { command: argv[0], args: argv.slice(1), tty: false };
}

export function runAccount(account, config, file, args, {
  tty = false,
  envExtra = {},
  timeoutMs = 30000,
  input = '',
  run,
  outerEnv = process.env,
} = {}) {
  const spec = buildAccountCommand(account, config, file, args, { tty, envExtra });
  return execCommand(spec.command, spec.args, { timeoutMs, input, env: outerEnv, run });
}

export function runSystemctl(args, { timeoutMs = 20000, run } = {}) {
  return execCommand('systemctl', args, { timeoutMs, run });
}

export function readJsonVersion(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof data?.version === 'string' ? data.version : null;
  } catch {
    return null;
  }
}

export function readAccountVersions(account) {
  return {
    packageVersion: readJsonVersion(path.join(account.packageDir, 'package.json')),
    runtimeVersion: readJsonVersion(account.runtimeManifest),
  };
}

export function needsUpdate(versions, latest) {
  if (!normalizeVersion(latest)) throw new Error(`invalid latest version: ${latest}`);
  const checks = [versions?.packageVersion, versions?.runtimeVersion];
  return checks.some((installed) => !installed || isNewerVersion(latest, installed));
}

export function parseProcessTable(text) {
  const rows = [];
  for (const line of String(text || '').split(/\r?\n/u)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/u.exec(line);
    if (!match) continue;
    rows.push({ pid: Number(match[1]), ppid: Number(match[2]), user: match[3], args: match[4].trim() });
  }
  return rows;
}

export function getProcessTable({ run } = {}) {
  const result = execCommand('ps', ['-eo', 'pid=,ppid=,user=,args='], { timeoutMs: 10000, run });
  return result.ok ? parseProcessTable(result.stdout) : [];
}

export function findServiceWorker(account, rows) {
  const binary = account.runtimeBinary;
  const candidates = rows.filter((row) => row.user === account.user &&
    row.args.includes(binary) && /(?:^|\s)--type=service(?:\s|$)/u.test(row.args));
  return candidates.find((row) => row.ppid === 1) || candidates[0] || null;
}

export function findBusyTasks(account, rows) {
  const marker = `${account.runtimeBinary} -C`;
  return rows.filter((row) => row.user === account.user &&
    row.args.includes(marker) && !row.args.includes('--type='));
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== 'ESRCH';
  }
}

export function parseServiceStatus(text) {
  const raw = String(text || '');
  const pidMatch = /进程号[：:]\s*(\d+)/u.exec(raw);
  return {
    running: /已开启/u.test(raw),
    daemonPid: pidMatch ? Number(pidMatch[1]) : null,
    raw: raw.trim(),
  };
}

export function queryService(account, config, { run, rows } = {}) {
  const statusResult = runAccount(account, config, account.cli, ['--service-status'], {
    timeoutMs: 20000, run,
  });
  const parsed = parseServiceStatus(`${statusResult.stdout}\n${statusResult.stderr}`);
  const table = rows || getProcessTable({ run });
  const worker = findServiceWorker(account, table);
  let unitActive = null;
  if (account.service) {
    const active = runSystemctl(['is-active', account.service], { timeoutMs: 10000, run });
    unitActive = active.stdout.trim() || 'unknown';
  }
  return {
    statusOn: parsed.running,
    daemonPid: parsed.daemonPid,
    daemonAlive: isPidAlive(parsed.daemonPid),
    workerPid: worker?.pid || null,
    workerAlive: Boolean(worker),
    unitActive,
    unitActiveOk: unitActive === 'active',
    raw: parsed.raw,
    statusCode: statusResult.code,
    rows: table,
  };
}

export function resolveNpmCli(config) {
  const candidates = [
    config?.nodeBin ? path.resolve(config.nodeBin, '../lib/node_modules/npm/bin/npm-cli.js') : null,
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return fs.realpathSync(candidate);
    } catch { /* try next */ }
  }
  return null;
}

export function resolveNodeBinary(config) {
  if (config?.nodeBin) {
    const candidate = path.join(config.nodeBin, 'node');
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch { /* fallback */ }
  }
  return process.execPath;
}

export function fetchLatestVersion(config, { run, timeoutMs = 30000 } = {}) {
  const npmCli = resolveNpmCli(config);
  const node = resolveNodeBinary(config);
  const args = [config.package + '@latest', 'version', '--json', '--prefer-online', `--registry=${config.registry}`];
  const result = npmCli
    ? execCommand(node, [npmCli, 'view', ...args], { timeoutMs, run })
    : execCommand('npm', ['view', ...args], { timeoutMs, run });
  if (!result.ok) {
    throw new Error(`npm view ${config.package} failed: ${(result.stderr || result.stdout).trim().slice(0, 400)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout.trim());
  } catch {
    throw new Error(`npm view returned invalid JSON: ${result.stdout.trim().slice(0, 200)}`);
  }
  const raw = Array.isArray(parsed) ? parsed[parsed.length - 1] : parsed;
  const version = normalizeVersion(typeof raw === 'string' ? raw : raw?.version);
  if (!version) throw new Error(`npm view returned invalid version: ${JSON.stringify(raw)}`);
  return version;
}

function formatLogDate(pattern, date) {
  const pad = (n) => String(n).padStart(2, '0');
  return String(pattern)
    .replace(/YYYY/gu, String(date.getFullYear()))
    .replace(/MM/gu, pad(date.getMonth() + 1))
    .replace(/DD/gu, pad(date.getDate()));
}

export function readFileTail(file, maxBytes = 8 * 1024 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, stat.size - length);
    return buffer.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

/** 解析官方客户端日志里的 cli_dispatch_authorization 心跳时间（date 前缀为 MMDD/HHMMSS）。 */
export function parseHeartbeatLog(tailText, {
  workerPid,
  event = 'cli_dispatch_authorization',
  status = 200,
  now = new Date(),
} = {}) {
  const lines = String(tailText || '').split(/\r?\n/u);
  const eventNeedle = `"eventName":"${event}"`;
  const statusNeedle = `"status":${Number(status)}`;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.includes(eventNeedle) || !line.includes(statusNeedle)) continue;
    const match = /^\[(\d+):\d+:(\d{2})(\d{2})\/(\d{2})(\d{2})(\d{2})(?:\.\d+)?/u.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    if (workerPid && pid !== Number(workerPid)) continue;
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    let year = now.getFullYear();
    // 跨年时日志月份可能比当前月份大（12 月 -> 1 月），回退一年。
    if (month > now.getMonth() + 1 + 1) year -= 1;
    const parsed = new Date(year, month - 1, day, hour, minute, second);
    if (Number.isNaN(parsed.getTime())) continue;
    const ageSec = Math.max(0, Math.round((now.getTime() - parsed.getTime()) / 1000));
    return { ageSec, pid, at: parsed.toISOString() };
  }
  return null;
}

export function heartbeatOnline(account, {
  rows,
  now = new Date(),
  readTail = readFileTail,
} = {}) {
  const worker = findServiceWorker(account, rows || []);
  if (!worker) return { status: 'UNKNOWN', detail: 'no service worker process' };
  const file = formatLogDate(account.onlineCheck.logPattern, now);
  const tail = readTail(file, account.onlineCheck.maxBytes);
  if (!tail) return { status: 'UNKNOWN', detail: `log not found: ${file}` };
  const heartbeat = parseHeartbeatLog(tail, {
    workerPid: worker.pid,
    event: account.onlineCheck.event,
    status: account.onlineCheck.status,
    now,
  });
  if (!heartbeat) return { status: 'UNKNOWN', detail: `no ${account.onlineCheck.event} status=${account.onlineCheck.status} line in ${file}` };
  const maxAgeSec = Number(account.onlineCheck.maxAgeSec) || 60;
  return {
    status: heartbeat.ageSec <= maxAgeSec ? 'ONLINE' : 'OFFLINE',
    ageSec: heartbeat.ageSec,
    detail: `heartbeat ${heartbeat.ageSec}s ago`,
  };
}

export function checkOnline(account, config, {
  rows,
  now = new Date(),
  run,
  readTail = readFileTail,
} = {}) {
  const check = account.onlineCheck || { type: 'none' };
  if (check.type === 'none') return { status: 'SKIPPED', detail: 'online check disabled' };
  if (check.type === 'log-heartbeat') return heartbeatOnline(account, { rows, now, readTail });

  if (check.type === 'command') {
    const command = [...check.command];
    if (command[0] === 'node') command[0] = resolveNodeBinary(config);
    const result = execCommand(command[0], command.slice(1), {
      timeoutMs: check.timeoutMs || 25000,
      run,
    });
    const line = `${result.stdout}\n${result.stderr}`.split(/\r?\n/u).map((x) => x.trim()).find(Boolean) || '';
    if (line.includes(check.passOutput || 'ONLINE')) {
      return { status: 'ONLINE', detail: line.slice(0, 240), code: result.code };
    }
    if (/OFFLINE/u.test(line)) return { status: 'OFFLINE', detail: line.slice(0, 240), code: result.code };
    return { status: 'UNKNOWN', detail: (line || `command exited ${result.code}`).slice(0, 240), code: result.code };
  }
  return { status: 'UNKNOWN', detail: `unsupported online check: ${check.type}` };
}

export function acquireUpdateLock(file, { timeoutMs = 0, staleMs = 60 * 60 * 1000 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const started = Date.now();
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  for (;;) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token })); } catch { /* ignore */ }
      fs.closeSync(fd);
      return () => {
        try {
          const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (raw?.token === token) fs.unlinkSync(file);
        } catch { /* ignore */ }
      };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      let stale = false;
      try {
        const stat = fs.statSync(file);
        if (Date.now() - stat.mtimeMs > staleMs) stale = true;
        if (!stale) {
          const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (raw?.pid && !isPidAlive(Number(raw.pid))) stale = true;
        }
      } catch {
        // 锁文件可能正在创建或损坏；按 mtime 判断。
        try {
          if (Date.now() - fs.statSync(file).mtimeMs > staleMs) stale = true;
        } catch { stale = true; }
      }
      if (stale) {
        try { fs.unlinkSync(file); } catch { /* ignore */ }
        continue;
      }
      if (Date.now() - started >= timeoutMs) throw new Error(`official-cli update lock busy: ${file}`);
      sleepSync(400);
    }
  }
}

export function accountStatus(account, config, {
  latest,
  includeOnline = true,
  includeLatest = true,
  run,
  now = new Date(),
} = {}) {
  const versions = readAccountVersions(account);
  let latestVersion = latest || null;
  let latestError = null;
  if (includeLatest && !latestVersion) {
    try { latestVersion = fetchLatestVersion(config, { run }); }
    catch (error) { latestError = error.message; }
  }
  const service = queryService(account, config, { run });
  const busyTasks = findBusyTasks(account, service.rows);
  const online = includeOnline
    ? checkOnline(account, config, { rows: service.rows, now, run })
    : { status: 'SKIPPED', detail: 'disabled by flag' };
  let action = 'unknown';
  if (latestVersion) action = needsUpdate(versions, latestVersion) ? 'update-available' : 'current';
  return {
    name: account.name,
    user: account.user,
    cli: account.cli,
    serviceUnit: account.service,
    packageVersion: versions.packageVersion,
    runtimeVersion: versions.runtimeVersion,
    latestVersion,
    latestError,
    packageDir: account.packageDir,
    npmPrefix: account.npmPrefix,
    serviceActive: service.unitActive,
    serviceActiveOk: service.unitActiveOk,
    serviceStatusOn: service.statusOn,
    daemonPid: service.daemonPid,
    daemonAlive: service.daemonAlive,
    workerPid: service.workerPid,
    workerAlive: service.workerAlive,
    busy: busyTasks.length > 0,
    busyTaskCount: busyTasks.length,
    online: online.status,
    onlineDetail: online.detail,
    action,
  };
}

function tailText(text, max = 800) {
  const trimmed = String(text || '').trim();
  return trimmed.length > max ? trimmed.slice(-max) : trimmed;
}

function waitForIdle(account, { waitIdleSec = 0, run, sleep = sleepSync } = {}) {
  const deadline = Date.now() + Math.max(0, Number(waitIdleSec) || 0) * 1000;
  for (;;) {
    const busy = findBusyTasks(account, getProcessTable({ run })).length > 0;
    if (!busy) return true;
    if (Date.now() >= deadline) return false;
    sleep(3000);
  }
}

function waitForServiceReady(account, config, {
  timeoutMs = 30000,
  run,
  sleep = sleepSync,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    last = queryService(account, config, { run });
    if (last.unitActiveOk && last.statusOn && last.daemonAlive && last.workerAlive) return last;
    if (Date.now() >= deadline) return last;
    sleep(2000);
  }
}

function waitForVersionConvergence(account, latest, {
  timeoutMs = 120000,
  run,
  sleep = sleepSync,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = readAccountVersions(account);
  while (needsUpdate(last, latest) && Date.now() < deadline) {
    sleep(2000);
    last = readAccountVersions(account);
  }
  return last;
}

function installNpmPackage(account, config, latest, { run, timeoutMs = 300000 } = {}) {
  const npmCli = resolveNpmCli(config);
  const node = resolveNodeBinary(config);
  const args = [
    '-g', `${config.package}@${latest}`,
    '--prefix', account.npmPrefix,
    `--registry=${config.registry}`,
    '--no-audit', '--no-fund',
  ];
  const envExtra = {
    DOUBAO_CLI_INSTALL_OPERATION: 'update',
    DOUBAO_CLI_WAIT_FOR_RUNTIME: '1',
  };
  if (npmCli) {
    return runAccount(account, config, node, [npmCli, 'install', ...args], { envExtra, timeoutMs, run });
  }
  return runAccount(account, config, 'npm', ['install', ...args], { envExtra, timeoutMs, run });
}

/**
 * 安全升级单个账号：
 * 1) 空闲检查（有任务则跳过/等待，不打断）；
 * 2) 停守护服务，释放更新窗口；
 * 3) 官方 CLI 自带 `update --yes`（在 PTY 内前台执行，自动退出旧实例并更新运行包）；
 * 4) 若仅 npm 包未跟上，用该账号 prefix 补装；
 * 5) 无论成功失败都重新拉起守护服务并等待就绪。
 */
export function updateAccount(account, config, {
  latest,
  dryRun = false,
  auto = false,
  waitIdleSec = 0,
  lockFile,
  run,
  sleep = sleepSync,
  updateTimeoutMs = 600000,
  serviceReadyTimeoutMs = 30000,
} = {}) {
  const before = readAccountVersions(account);
  if (!needsUpdate(before, latest)) {
    return { account: account.name, status: 'current', before, latest };
  }
  const idle = waitForIdle(account, { waitIdleSec, run, sleep });
  if (!idle) {
    return { account: account.name, status: 'deferred', reason: 'busy', before, latest };
  }
  if (dryRun) {
    return { account: account.name, status: 'would-update', before, latest };
  }

  const effectiveLock = lockFile || process.env.DCD_OFFICIAL_LOCK_FILE || '/run/lock/doubao-official-update.lock';
  const release = acquireUpdateLock(effectiveLock, { timeoutMs: 0 });
  let stopError = null;
  let serviceWasStopped = false;
  try {
    if (account.service) {
      const stopped = runSystemctl(['stop', account.service], { timeoutMs: 30000, run });
      serviceWasStopped = stopped.ok;
      if (!stopped.ok) stopError = `systemctl stop ${account.service} failed: ${tailText(stopped.stderr || stopped.stdout, 300)}`;
    }

    let updateResult = null;
    let fallbackResult = null;
    if (!stopError) {
      updateResult = runAccount(account, config, account.cli, ['update', '--yes'], {
        tty: true,
        timeoutMs: updateTimeoutMs,
        run,
      });
      let after = readAccountVersions(account);
      // 官方 update 在无 TTY 时会转后台；这里即使偶发转后台也等待版本收敛。
      if (!updateResult.ok && /已受理豆包 CLI 更新/u.test(`${updateResult.stdout}\n${updateResult.stderr}`)) {
        after = waitForVersionConvergence(account, latest, { run, sleep });
      } else if (updateResult.ok && needsUpdate(after, latest) && after.runtimeVersion === latest) {
        // 运行时已是最新、仅 npm 包落后：补装 wrapper 包。
        fallbackResult = installNpmPackage(account, config, latest, { run });
        if (!fallbackResult.ok) {
          throw new Error(`official CLI package update failed: ${tailText(fallbackResult.stderr || fallbackResult.stdout)}`);
        }
        after = readAccountVersions(account);
      } else if (updateResult.ok && needsUpdate(after, latest)) {
        after = waitForVersionConvergence(account, latest, { timeoutMs: 30000, run, sleep });
      }
      if (!updateResult.ok) {
        throw new Error(`official CLI update failed (exit ${updateResult.code}): ${tailText(updateResult.stderr || updateResult.stdout)}`);
      }
      if (needsUpdate(after, latest)) {
        throw new Error(`official CLI update did not converge: package=${after.packageVersion} runtime=${after.runtimeVersion} latest=${latest}`);
      }
      // 重启守护服务并等待新实例就绪。
      let service = null;
      if (account.service) {
        const started = runSystemctl(['start', account.service], { timeoutMs: 30000, run });
        if (!started.ok) {
          throw new Error(`systemctl start ${account.service} failed: ${tailText(started.stderr || started.stdout, 300)}`);
        }
        serviceWasStopped = false;
        service = waitForServiceReady(account, config, { timeoutMs: serviceReadyTimeoutMs, run, sleep });
      }
      return {
        account: account.name,
        status: 'updated',
        before,
        after,
        latest,
        auto: Boolean(auto),
        service: service ? {
          unit: account.service,
          active: service.unitActive,
          statusOn: service.statusOn,
          daemonPid: service.daemonPid,
          workerPid: service.workerPid,
        } : null,
        updateOutput: tailText(updateResult.stdout, 300),
      };
    }
    throw new Error(stopError);
  } finally {
    if (serviceWasStopped && account.service) {
      runSystemctl(['start', account.service], { timeoutMs: 30000, run });
    }
    release();
  }
}

export function restartAccountService(account, config, {
  run,
  sleep = sleepSync,
  readyTimeoutMs = 30000,
} = {}) {
  if (account.service) {
    const restarted = runSystemctl(['restart', account.service], { timeoutMs: 30000, run });
    if (!restarted.ok) {
      throw new Error(`systemctl restart ${account.service} failed: ${tailText(restarted.stderr || restarted.stdout, 400)}`);
    }
    const service = waitForServiceReady(account, config, { timeoutMs: readyTimeoutMs, run, sleep });
    return {
      account: account.name, status: 'restarted', service: {
        unit: account.service, active: service.unitActive, statusOn: service.statusOn,
        daemonPid: service.daemonPid, workerPid: service.workerPid,
      },
    };
  }
  const result = runAccount(account, config, account.cli, ['--service-restart', '--yes'], {
    timeoutMs: 40000, run,
  });
  if (!result.ok) throw new Error(`service restart failed: ${tailText(result.stderr || result.stdout, 400)}`);
  return { account: account.name, status: 'restarted', service: null };
}

export function updateSummaryRows(results) {
  return results.map((item) => ({
    account: item.account,
    status: item.status,
    from: item.before ? `${item.before.packageVersion || '?'}/${item.before.runtimeVersion || '?'}` : '',
    to: item.after ? `${item.after.packageVersion || '?'}/${item.after.runtimeVersion || '?'}` : (item.latest || ''),
    reason: item.reason || '',
  }));
}

export function formatAccountStatusRows(rows) {
  const lines = [];
  for (const row of rows) {
    const version = `${row.packageVersion || '?'} / ${row.runtimeVersion || '?'}`;
    const online = row.online === 'SKIPPED' ? '-' : row.online;
    lines.push(
      `${row.name.padEnd(10)} user=${row.user} pkg/runtime=${version} latest=${row.latestVersion || (row.latestError ? 'ERR' : '?')} ` +
      `service=${row.serviceActive || '?'}(${row.serviceActiveOk ? 'ok' : 'bad'}) ` +
      `daemon=${row.daemonAlive ? 'ok' : 'down'} worker=${row.workerAlive ? 'ok' : 'down'} ` +
      `online=${online} busy=${row.busy ? row.busyTaskCount : 0} action=${row.action}` +
      (row.latestError ? ` latestError=${row.latestError}` : '') +
      (row.onlineDetail ? ` (${row.onlineDetail})` : ''),
    );
  }
  return lines.join('\n');
}