import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareVersions, isNewerVersion, parseVersion } from '../src/official/version.mjs';
import {
  deriveNpmPrefix, derivePackageDir, loadOfficialConfig, normalizeAccount, selectAccounts,
  LOCAL_CONFIG_FILE, resolveConfigPath, defaultLogFile,
} from '../src/official/config.mjs';
import {
  acquireUpdateLock, buildAccountCommand, checkOnline, findBusyTasks, findServiceWorker,
  needsUpdate, parseProcessTable, parseServiceStatus, updateAccount,
} from '../src/official/manager.mjs';
import { createGuardState, evaluateGuard } from '../src/official/guard.mjs';
import { parseOfficialArgs } from '../src/official/cli.mjs';

function tempDir(prefix = 'dcd-official-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makePackage(prefix, version) {
  const packageDir = path.join(prefix, 'lib', 'node_modules', '@bytedance', 'doubao-cli');
  fs.mkdirSync(path.join(packageDir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(prefix, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: '@bytedance/doubao-cli', version }));
  fs.writeFileSync(path.join(packageDir, 'scripts', 'run.cjs'), '#!/usr/bin/env node\n');
  const cli = path.join(prefix, 'bin', 'doubao');
  fs.symlinkSync('../lib/node_modules/@bytedance/doubao-cli/scripts/run.cjs', cli);
  return { packageDir, cli };
}

test('official version comparison handles semver and prerelease', () => {
  assert.equal(parseVersion('2.41.1').main[2], 1n);
  assert.equal(compareVersions('2.41.1', '2.40.2'), 1);
  assert.equal(compareVersions('2.41.1', '2.41.1'), 0);
  assert.equal(compareVersions('2.41.1-beta.1', '2.41.1'), -1);
  assert.equal(compareVersions('2.41.1-beta.2', '2.41.1-beta.1'), 1);
  assert.equal(isNewerVersion('2.41.1', '2.40.2'), true);
  assert.equal(isNewerVersion('2.40.2', '2.41.1'), false);
});

test('derivePackageDir / deriveNpmPrefix work from npm global symlink', () => {
  const root = tempDir();
  const prefix = path.join(root, 'node');
  const { packageDir, cli } = makePackage(prefix, '2.41.1');
  assert.equal(derivePackageDir(cli), packageDir);
  assert.equal(deriveNpmPrefix(packageDir), prefix);
});

test('loadOfficialConfig normalizes multi-account runtime paths', () => {
  const root = tempDir();
  const prefix = path.join(root, 'prefix');
  const { cli } = makePackage(prefix, '2.41.1');
  const file = path.join(root, 'official-cli.json');
  fs.writeFileSync(file, JSON.stringify({
    nodeBin: prefix + '/bin',
    accounts: [{
      name: 'main', user: 'root', home: root, cli, service: 'doubao-work.service',
    }],
  }));
  const config = loadOfficialConfig({ file, env: {} });
  assert.equal(config.package, '@bytedance/doubao-cli');
  assert.equal(config.accounts.length, 1);
  const acc = config.accounts[0];
  assert.equal(acc.packageDir, path.join(prefix, 'lib', 'node_modules', '@bytedance', 'doubao-cli'));
  assert.equal(acc.npmPrefix, prefix);
  assert.equal(acc.runtimeManifest, path.join(root, '.local', 'share', 'doubao_cli', 'app', 'current', 'manifest.json'));
  assert.equal(acc.onlineCheck.type, 'none');
  assert.equal(acc.logFile, defaultLogFile('main'));
  assert.equal(resolveConfigPath({ env: {} }), LOCAL_CONFIG_FILE);
  assert.equal(resolveConfigPath({ env: { DCD_OFFICIAL_CONFIG: '/tmp/custom-official.json' } }), '/tmp/custom-official.json');
  assert.throws(() => selectAccounts(config, { account: 'missing' }), /unknown official-cli account/);
  assert.deepEqual(selectAccounts(config, { account: 'main' }).map((a) => a.name), ['main']);
});

test('normalizeAccount validates missing anchors and supports log heartbeat defaults', () => {
  const root = tempDir();
  const account = normalizeAccount({
    name: 'second', user: 'db2', home: root, cli: '/bin/true',
    packageDir: '/tmp/pkg/node_modules/@bytedance/doubao-cli', npmPrefix: '/tmp/pkg',
    onlineCheck: { type: 'log-heartbeat' },
  });
  assert.equal(account.onlineCheck.event, 'cli_dispatch_authorization');
  assert.equal(account.onlineCheck.maxAgeSec, 60);
  assert.match(account.onlineCheck.logPattern, /doubao-YYYYMMDD\.log$/);
  assert.throws(() => normalizeAccount({ name: 'a b', home: '/tmp', cli: '/bin/true' }), /invalid name/);
  assert.throws(() => normalizeAccount({ name: 'x', home: 'relative', cli: '/bin/true' }), /absolute path/);
});

test('needsUpdate checks both package and runtime versions', () => {
  assert.equal(needsUpdate({ packageVersion: '2.41.1', runtimeVersion: '2.41.1' }, '2.41.1'), false);
  assert.equal(needsUpdate({ packageVersion: '2.40.2', runtimeVersion: '2.41.1' }, '2.41.1'), true);
  assert.equal(needsUpdate({ packageVersion: '2.41.1', runtimeVersion: '2.40.2' }, '2.41.1'), true);
  assert.equal(needsUpdate({ packageVersion: null, runtimeVersion: '2.41.1' }, '2.41.1'), true);
  assert.equal(needsUpdate({ packageVersion: '2.42.0', runtimeVersion: '2.42.0' }, '2.41.1'), false);
});

test('process parsing identifies service worker and busy tasks without service-daemon', () => {
  const runtime = '/data/acc/.local/share/doubao_cli/app/current/doubao';
  const rows = parseProcessTable([
    `1 0 db2 ${runtime} --type=service`,
    `2 1 db2 ${runtime} --type=service-daemon`,
    `3 1 db2 ${runtime} -C /tmp/work`,
    `4 1 db2 node /x/app.mjs`,
    `5 1 root ${runtime} --type=service`,
  ].join('\n'));
  const account = { user: 'db2', runtimeBinary: runtime };
  assert.equal(findServiceWorker(account, rows)?.pid, 1);
  assert.deepEqual(findBusyTasks(account, rows).map((r) => r.pid), [3]);
  assert.deepEqual(parseServiceStatus('服务任务状态：已开启（运行中）\n服务任务进程号：2822875'), {
    running: true, daemonPid: 2822875, raw: '服务任务状态：已开启（运行中）\n服务任务进程号：2822875',
  });
});

test('log-heartbeat online check parses timestamp, stale age and missing line', async () => {
  const root = tempDir();
  const dataHome = path.join(root, '.local', 'share');
  const logDir = path.join(dataHome, 'doubao_cli', 'logs', 'native');
  fs.mkdirSync(logDir, { recursive: true });
  const now = new Date(2026, 11, 20, 20, 9, 30);
  const logFile = path.join(logDir, 'doubao-20261220.log');
  const runtimeBinary = path.join(dataHome, 'doubao_cli', 'app', 'current', 'doubao');
  const line = '[4242:9664:1220/200851.642238:INFO] [JS worker=x] [info] [cli-chat] ' +
    '{"level":"info","eventName":"cli_dispatch_authorization","meta":{"stage":"query","code":0,"duration":155,"status":200}}';
  fs.writeFileSync(logFile, line + '\n');
  const config = { nodeBin: path.dirname(process.execPath) };
  const account = normalizeAccount({
    name: 'db2', user: 'db2', home: root, cli: '/bin/true',
    packageDir: '/tmp/pkg/node_modules/@bytedance/doubao-cli', npmPrefix: '/tmp/pkg',
    onlineCheck: { type: 'log-heartbeat', logPattern: logFile, maxAgeSec: 60 },
  });
  account.runtimeBinary = runtimeBinary;
  const rows = [{ pid: 4242, ppid: 1, user: 'db2', args: `${runtimeBinary} --type=service` }];
  assert.equal((await checkOnline(account, config, { rows, now })).status, 'ONLINE');
  assert.equal((await checkOnline(account, config, { rows, now })).ageSec, 39);
  const stale = await checkOnline(account, config, { rows, now: new Date(2026, 11, 20, 20, 10, 30) });
  assert.equal(stale.status, 'OFFLINE');
  assert.equal((await checkOnline(account, config, { rows: [], now })).status, 'UNKNOWN');
  fs.writeFileSync(logFile, 'no heartbeat here\n');
  assert.equal((await checkOnline(account, config, { rows, now })).status, 'UNKNOWN');
});

test('headless-device online check uses built-in request and session cookies', async () => {
  const root = tempDir();
  const sessionFile = path.join(root, '.config', 'doubao-cli', 'headless', 'session.json');
  fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
  fs.writeFileSync(sessionFile, JSON.stringify({
    cookies: [
      { name: 'sessionid', value: 'abc123', domain: 'www.doubao.com' },
      { name: 'expired', value: 'x', domain: 'doubao.com', expires: 1 },
    ],
    device: { web_id: '111', device_id: '222' },
  }));
  const account = normalizeAccount({
    name: 'main', user: 'root', home: root, cli: '/bin/true',
    packageDir: '/tmp/pkg/node_modules/@bytedance/doubao-cli', npmPrefix: '/tmp/pkg',
    onlineCheck: { type: 'headless-device', deviceId: '999', deviceName: 'Jarvis' },
  });
  assert.equal(account.onlineCheck.sessionFile, sessionFile);
  const config = { nodeBin: path.dirname(process.execPath) };
  const makeFetch = (payload, status = 200) => async (url, init) => {
    makeFetch.calls.push({ url, init });
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
  makeFetch.calls = [];
  const online = await checkOnline(account, config, {
    fetchImpl: makeFetch({ data: { devices: [{ device_id: '999', device_name: 'Jarvis', is_online: true }] } }),
  });
  assert.equal(online.status, 'ONLINE');
  assert.match(makeFetch.calls[0].url, /\/alice\/dispatch\/all_devices\?/);
  assert.match(makeFetch.calls[0].url, /device_platform=web/);
  assert.match(makeFetch.calls[0].init.headers.cookie, /sessionid=abc123/);
  assert.doesNotMatch(makeFetch.calls[0].init.headers.cookie, /expired=/);
  const offline = await checkOnline(account, config, {
    fetchImpl: makeFetch({ data: { devices: [{ device_id: '999', is_online: false }] } }),
  });
  assert.equal(offline.status, 'OFFLINE');
  const missing = await checkOnline(account, config, { fetchImpl: makeFetch({ data: { devices: [] } }) });
  assert.equal(missing.status, 'UNKNOWN');
  const rejected = await checkOnline(account, config, { fetchImpl: makeFetch({}, 401) });
  assert.equal(rejected.status, 'UNKNOWN');
  assert.match(rejected.detail, /session rejected/);
});

test('evaluateGuard respects busy defer, offline threshold and restart cooldown', () => {
  const account = { restartCooldownSec: 60, offlineThreshold: 2, unknownThreshold: 6 };
  const healthy = { statusOn: true, daemonAlive: true, workerAlive: true };
  const bad = { statusOn: true, daemonAlive: false, workerAlive: true };
  let state = createGuardState();
  let d = evaluateGuard(account, { service: bad, online: { status: 'ONLINE' }, busyCount: 1, state, now: 100000 });
  assert.equal(d.action, 'start');
  d = evaluateGuard(account, { service: bad, online: { status: 'ONLINE' }, busyCount: 0, state, now: 100000 });
  assert.equal(d.action, 'restart');
  assert.equal(d.state.lastRestart, 100000);
  d = evaluateGuard(account, { service: bad, online: { status: 'ONLINE' }, busyCount: 0, state: d.state, now: 130000 });
  assert.equal(d.action, 'none');

  state = createGuardState();
  d = evaluateGuard(account, { service: healthy, online: { status: 'OFFLINE' }, state, now: 1000000 });
  assert.equal(d.action, 'none');
  d = evaluateGuard(account, { service: healthy, online: { status: 'OFFLINE' }, state: d.state, now: 1000000 });
  assert.equal(d.action, 'restart');

  state = createGuardState();
  d = evaluateGuard(account, { service: healthy, online: { status: 'OFFLINE' }, busyCount: 2, state, now: 1000000 });
  assert.equal(d.action, 'none');
  d = evaluateGuard(account, { service: healthy, online: { status: 'OFFLINE' }, busyCount: 2, state: d.state, now: 1000000 });
  assert.equal(d.action, 'defer');

  state = createGuardState();
  for (let i = 0; i < 5; i += 1) {
    d = evaluateGuard(account, { service: healthy, online: { status: 'UNKNOWN' }, state, now: 1000000 });
    assert.equal(d.action, 'none');
    state = d.state;
  }
  d = evaluateGuard(account, { service: healthy, online: { status: 'UNKNOWN' }, state, now: 1000000 });
  assert.equal(d.action, 'restart');
});

test('buildAccountCommand sets account env and wraps tty with script', () => {
  const me = os.userInfo().username;
  const account = { name: 'demo', user: me, home: '/home/demo', dataHome: '/home/demo/.local/share', configHome: '/home/demo/.config' };
  const config = { nodeBin: '/opt/node/bin' };
  const cmd = buildAccountCommand(account, config, '/usr/local/bin/doubao', ['--service-status']);
  assert.equal(cmd.command, 'env');
  assert.ok(cmd.args.includes('HOME=/home/demo'));
  assert.ok(cmd.args.includes('XDG_DATA_HOME=/home/demo/.local/share'));
  assert.ok(cmd.args.some((arg) => arg.startsWith('PATH=/opt/node/bin:')));
  assert.equal(cmd.args.at(-2), '/usr/local/bin/doubao');
  assert.equal(cmd.args.at(-1), '--service-status');
  const tty = buildAccountCommand(account, config, '/usr/local/bin/doubao', ['update', '--yes'], { tty: true });
  assert.equal(tty.command, 'script');
  assert.equal(tty.args[0], '-qefc');
  assert.deepEqual(tty.args.slice(2), ['/dev/null']);
  if (process.getuid?.() === 0) {
    const other = { ...account, name: 'account2', user: 'account2', home: '/home/account2' };
    const otherCmd = buildAccountCommand(other, config, '/home/account2/.local/bin/doubao', ['--service-status']);
    assert.equal(otherCmd.command, 'runuser');
    assert.deepEqual(otherCmd.args.slice(0, 3), ['-u', 'account2', '--']);
  }
});

test('update lock blocks concurrent holder and reclaims dead pid lock', () => {
  const root = tempDir();
  const lock = path.join(root, 'update.lock');
  const release = acquireUpdateLock(lock);
  assert.throws(() => acquireUpdateLock(lock, { timeoutMs: 0 }), /update lock busy/);
  release();
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, at: Date.now(), token: 'dead' }));
  const release2 = acquireUpdateLock(lock, { timeoutMs: 0 });
  release2();
});

test('updateAccount skips busy accounts and supports dry-run plan', () => {
  const root = tempDir();
  const packageDir = path.join(root, 'lib', 'node_modules', '@bytedance', 'doubao-cli');
  const runtimeDir = path.join(root, '.local', 'share', 'doubao_cli', 'app', 'current');
  fs.mkdirSync(packageDir, { recursive: true });
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ version: '2.40.2' }));
  fs.writeFileSync(path.join(runtimeDir, 'manifest.json'), JSON.stringify({ version: '2.40.2' }));
  const account = normalizeAccount({
    name: 'acc', user: 'root', home: root, cli: '/bin/true', packageDir,
    npmPrefix: path.join(root, 'prefix'),
  });
  const config = { package: '@bytedance/doubao-cli', registry: 'https://registry.npmjs.org/', nodeBin: path.dirname(process.execPath) };
  assert.equal(updateAccount(account, config, { latest: '2.40.2', run: () => ({ status: 0, stdout: '', stderr: '' }) }).status, 'current');
  const dry = updateAccount(account, config, { latest: '2.41.1', dryRun: true, run: () => ({ status: 0, stdout: '', stderr: '' }) });
  assert.equal(dry.status, 'would-update');
  const busyRun = (command) => {
    if (command === 'ps') return { status: 0, stdout: `9 1 root ${account.runtimeBinary} -C /tmp/work\n`, stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  const busy = updateAccount(account, config, { latest: '2.41.1', dryRun: false, run: busyRun });
  assert.equal(busy.status, 'deferred');
  assert.equal(busy.reason, 'busy');
});

test('updateAccount performs stop/update/start flow and releases lock', () => {
  const root = tempDir();
  const prefix = path.join(root, 'prefix');
  const { packageDir, cli } = makePackage(prefix, '2.40.2');
  const runtimeDir = path.join(root, '.local', 'share', 'doubao_cli', 'app', 'current');
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.writeFileSync(path.join(runtimeDir, 'manifest.json'), JSON.stringify({ version: '2.40.2' }));
  const account = normalizeAccount({
    name: 'acc', user: 'root', home: root, cli, service: 'doubao-work.service',
  });
  const config = {
    package: '@bytedance/doubao-cli', registry: 'https://registry.npmjs.org/',
    nodeBin: path.dirname(process.execPath),
  };
  const calls = [];
  const runtimeBinary = account.runtimeBinary;
  const fakeRun = (command, args) => {
    calls.push([command, ...args]);
    const joined = [command, ...args].join(' ');
    if (command === 'ps') {
      return {
        status: 0,
        stdout: args.includes('pid=,ppid=,user=,args=')
          ? `100 1 root ${runtimeBinary} --type=service\n`
          : '',
        stderr: '',
      };
    }
    if (command === 'systemctl') return { status: 0, stdout: 'active\n', stderr: '' };
    if (command === 'script') {
      fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ version: '2.41.1' }));
      fs.writeFileSync(path.join(runtimeDir, 'manifest.json'), JSON.stringify({ version: '2.41.1' }));
      return { status: 0, stdout: '豆包 CLI 2.41.1 已安装。\n', stderr: '' };
    }
    if (joined.includes('--service-status')) {
      return { status: 0, stdout: `服务任务状态：已开启（运行中）\n服务任务进程号：${process.pid}\n`, stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  const lockFile = path.join(root, 'update.lock');
  const result = updateAccount(account, config, {
    latest: '2.41.1', run: fakeRun, lockFile, sleep: () => {},
    serviceReadyTimeoutMs: 6000,
  });
  assert.equal(result.status, 'updated');
  assert.equal(result.after.packageVersion, '2.41.1');
  assert.equal(result.after.runtimeVersion, '2.41.1');
  assert.ok(calls.some((row) => row[0] === 'systemctl' && row.includes('stop')));
  assert.ok(calls.some((row) => row[0] === 'systemctl' && row.includes('start')));
  assert.equal(fs.existsSync(lockFile), false);
});

test('official CLI argument parser supports nested commands and dcd routing flags', () => {
  const parsed = parseOfficialArgs(['update', '--all', '--dry-run', '--wait-idle', '30', '--json', '--config', '/tmp/a.json']);
  assert.equal(parsed.command, 'update');
  assert.equal(parsed.all, true);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.waitIdleSec, 30);
  assert.equal(parsed.json, true);
  assert.equal(parsed.configFile, '/tmp/a.json');
  assert.equal(parseOfficialArgs([]).command, 'status');
  assert.throws(() => parseOfficialArgs(['update', '--wait-idle', 'abc']), /non-negative integer/);
});