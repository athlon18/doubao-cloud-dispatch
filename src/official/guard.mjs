// 官方豆包 CLI 守护循环：替代各账号单独的 shell guard，按统一账号配置运行。
import fs from 'node:fs';
import path from 'node:path';
import {
  checkOnline, findBusyTasks, getProcessTable, queryService, runAccount, sleepSync,
} from './manager.mjs';

export function createGuardState() {
  return { offline: 0, unknown: 0, lastRestart: 0 };
}

/** 纯函数决策，便于单测：根据服务/在线/忙闲状态给出下一动作。 */
export function evaluateGuard(account, {
  service,
  online,
  busyCount = 0,
  state = createGuardState(),
  now = Date.now(),
} = {}) {
  const next = { ...state };
  const cooldownMs = Number(account.restartCooldownSec ?? 60) * 1000;
  const offlineThreshold = Number(account.offlineThreshold ?? 2);
  const unknownThreshold = Number(account.unknownThreshold ?? 6);
  const serviceBad = !service?.statusOn || !service?.daemonAlive || !service?.workerAlive;

  if (serviceBad) {
    next.offline = 0;
    next.unknown = 0;
    if (busyCount > 0) {
      return { action: 'start', reason: `process/status missing while busy=${busyCount}; non-killing start`, state: next };
    }
    if (now - Number(next.lastRestart || 0) < cooldownMs) {
      return { action: 'none', reason: 'process/status missing but restart cooldown active', state: next };
    }
    next.lastRestart = now;
    return { action: 'restart', reason: 'process/status missing', state: next };
  }

  const status = online?.status || 'SKIPPED';
  if (status === 'ONLINE' || status === 'SKIPPED') {
    next.offline = 0;
    next.unknown = 0;
    return { action: 'none', reason: '', state: next };
  }

  const canRestart = () => {
    if (busyCount > 0) return { ok: false, reason: `busy_tasks=${busyCount}` };
    if (now - Number(next.lastRestart || 0) < cooldownMs) return { ok: false, reason: 'restart cooldown' };
    return { ok: true };
  };

  if (status === 'OFFLINE') {
    next.offline = Number(next.offline || 0) + 1;
    next.unknown = 0;
    if (next.offline < offlineThreshold) {
      return { action: 'none', reason: `offline check=${next.offline}/${offlineThreshold}`, state: next };
    }
    const gate = canRestart();
    const detail = online?.detail || 'offline';
    next.offline = 0;
    if (!gate.ok) return { action: 'defer', reason: `offline (${detail}) but ${gate.reason}`, state: next };
    next.lastRestart = now;
    return { action: 'restart', reason: `offline (${detail})`, state: next };
  }

  next.unknown = Number(next.unknown || 0) + 1;
  next.offline = 0;
  if (next.unknown < unknownThreshold) {
    return { action: 'none', reason: `online check unknown=${next.unknown}/${unknownThreshold}`, state: next };
  }
  const gate = canRestart();
  const detail = online?.detail || 'unknown';
  next.unknown = 0;
  if (!gate.ok) return { action: 'defer', reason: `online check unknown (${detail}) but ${gate.reason}`, state: next };
  next.lastRestart = now;
  return { action: 'restart', reason: `online check unknown (${detail})`, state: next };
}

function appendGuardLog(account, line, log) {
  if (typeof log === 'function') {
    log(line);
    return;
  }
  if (account.logFile) {
    try {
      fs.mkdirSync(path.dirname(account.logFile), { recursive: true });
      fs.appendFileSync(account.logFile, `${line}\n`, 'utf8');
      return;
    } catch {
      // 日志文件不可写时退回 stdout（systemd 会收进 journal）。
    }
  }
  console.log(line);
}

function timestamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function delay(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    }
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

export async function runGuard(account, config, {
  signal,
  log,
  deps = {},
} = {}) {
  const run = deps.run;
  const sleep = deps.sleep || sleepSync;
  const nowFn = deps.now || (() => Date.now());
  const intervalMs = Math.max(1000, Number(account.checkIntervalSec ?? 30) * 1000);
  const writeLog = (message) => appendGuardLog(account, `${timestamp()} ${message}`, log);
  const runCli = (args, options = {}) => runAccount(account, config, account.cli, args, {
    timeoutMs: 30000,
    run,
    ...options,
  });

  let service = queryService(account, config, { run });
  if (!service.statusOn || !service.daemonAlive || !service.workerAlive) {
    writeLog(`starting official CLI service for account=${account.name}`);
    await Promise.resolve(runCli(['--service-start'], { timeoutMs: 20000 }));
    await delay(2000, signal);
  }
  service = queryService(account, config, { run });
  if (!service.daemonPid || !service.workerAlive) {
    writeLog(`service not running for account=${account.name}; exiting for systemd restart`);
    return 1;
  }
  writeLog(`watching official CLI account=${account.name} daemon=${service.daemonPid} worker=${service.workerPid} onlineCheck=${account.onlineCheck.type}`);

  let state = createGuardState();
  while (!signal?.aborted) {
    const rows = getProcessTable({ run });
    service = queryService(account, config, { run, rows });
    const busy = findBusyTasks(account, rows);
    const online = await checkOnline(account, config, { rows, run, now: new Date(nowFn()) });
    const decision = evaluateGuard(account, {
      service,
      online,
      busyCount: busy.length,
      state,
      now: nowFn(),
    });
    state = decision.state;

    if (decision.action === 'start') {
      writeLog(decision.reason);
      await Promise.resolve(runCli(['--service-start'], { timeoutMs: 20000 }));
      await delay(2000, signal);
      continue;
    }
    if (decision.action === 'restart') {
      writeLog(`restarting official CLI service: ${decision.reason}`);
      const result = await Promise.resolve(runCli(['--service-restart', '--yes'], { timeoutMs: 40000 }));
      if (!result.ok) {
        writeLog(`restart command failed exit=${result.code}: ${String(result.stderr || result.stdout).trim().slice(0, 300)}`);
      }
      await delay(10000, signal);
      continue;
    }
    if (decision.action === 'defer') {
      writeLog(`restart deferred: ${decision.reason}`);
    } else if (decision.reason && online.status !== 'ONLINE') {
      writeLog(decision.reason);
    }
    await delay(intervalMs, signal);
  }
  writeLog(`guard stopped account=${account.name}`);
  return 0;
}