import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'desktop-sync-manifest.mjs');

function tmpDir(prefix = 'dcd-desktop-sync-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function run(args, env) {
  const res = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function isolatedEnv(dir, extra = {}) {
  const env = {
    ...process.env,
    HOME: dir,
    USERPROFILE: dir,
    LOCALAPPDATA: path.join(dir, 'AppData', 'Local'),
    APPDATA: path.join(dir, 'AppData', 'Roaming'),
    DCD_CONFIG_DIR: path.join(dir, 'cfg'),
    DCD_MAC_APP_DIR: path.join(dir, 'no-apps'),
    ...extra,
  };
  delete env.DCD_SAMANTHA_RUNTIME_VERSION;
  delete env.DCD_SAMANTHA_HOTUPDATE_MANIFEST;
  delete env.DCD_DESKTOP_PLATFORM;
  return env;
}

test('desktop:sync 默认 dry-run：从本机 Windows 资源生成清单且不写文件、不泄露路径', () => {
  const dir = tmpDir();
  const local = path.join(dir, 'AppData', 'Local');
  const geckoEntry = path.join(local, 'Doubao', 'User Data', 'gecko_cache', 'h', 'desktop2_web_resource', '1_unzip', 'cn', 'apps', 'entry-main');
  fs.mkdirSync(geckoEntry, { recursive: true });
  fs.writeFileSync(path.join(geckoEntry, 'main.js'), 'const x={web_package_version:"3.51.2",runtime_version:()=>"3.51.2"};');
  const appRoot = path.join(local, 'Doubao', 'Application', 'app');
  fs.mkdirSync(appRoot, { recursive: true });
  fs.writeFileSync(path.join(appRoot, 'manifest.json'), JSON.stringify({ version: '2.40.25' }));
  const cfg = path.join(dir, 'cfg');
  const env = isolatedEnv(dir, { LOCALAPPDATA: local });

  const res = run(['--surface', 'windows-client'], env);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.dryRun, true);
  assert.equal(out.changed, true);
  assert.equal(out.written, false);
  assert.equal(out.manifestFile, 'samantha-hotupdate-windows.json');
  assert.equal(out.manifest.surface, 'windows-client');
  assert.equal(out.manifest.runtime_version, '3.51.2');
  assert.equal(out.manifest.pc_version, '2.40.25');
  assert.equal(out.manifest.channel, 'win');
  assert.equal(out.manifest.source_detail, 'local-hot-update');
  assert.ok(!res.stdout.includes(dir), 'must not print absolute local paths');
  assert.equal(fs.existsSync(path.join(cfg, 'samantha-hotupdate-windows.json')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('desktop:sync --write：原子写入 0600 清单，变更前备份旧清单，重复写入保持幂等', () => {
  const dir = tmpDir();
  const cfg = path.join(dir, 'cfg');
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'samantha-hotupdate-mac.json'), JSON.stringify({
    surface: 'mac-client', runtime_version: '3.50.6', pc_version: '2.41.14',
    chromium_version: '147.0.7727.149', channel: 'mac_official',
    user_agent: 'UA-MAC-CAPTURED',
  }), { mode: 0o600 });
  const env = isolatedEnv(dir);

  const first = run([
    '--surface', 'mac-client', '--pc-version', '2.41.16', '--runtime-version', '3.50.9', '--write',
  ], env);
  assert.equal(first.status, 0, first.stderr);
  const out1 = JSON.parse(first.stdout);
  assert.equal(out1.written, true);
  assert.equal(out1.backupCreated, true);
  assert.equal(out1.manifest.channel, 'mac_official');
  assert.equal(out1.manifest.user_agent, 'UA-MAC-CAPTURED');
  assert.equal(out1.manifest.source_detail, 'cli-override');
  const target = path.join(cfg, 'samantha-hotupdate-mac.json');
  const saved = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.equal(saved.surface, 'mac-client');
  assert.equal(saved.runtime_version, '3.50.9');
  assert.equal(saved.pc_version, '2.41.16');
  const backups = fs.readdirSync(cfg).filter((n) => n.startsWith('samantha-hotupdate-mac.json.bak-'));
  assert.equal(backups.length, 1);
  const backup = JSON.parse(fs.readFileSync(path.join(cfg, backups[0]), 'utf8'));
  assert.equal(backup.runtime_version, '3.50.6');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(target).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(cfg, backups[0])).mode & 0o777, 0o600);
  }

  const second = run([
    '--surface', 'mac-client', '--pc-version', '2.41.16', '--runtime-version', '3.50.9', '--write',
  ], env);
  assert.equal(second.status, 0, second.stderr);
  const out2 = JSON.parse(second.stdout);
  assert.equal(out2.changed, false);
  assert.equal(out2.written, false);
  assert.equal(out2.backupCreated, false);
  assert.equal(fs.readdirSync(cfg).filter((n) => n.startsWith('samantha-hotupdate-mac.json.bak-')).length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('desktop:sync 拒绝缺失/非法版本号并返回用法错误', () => {
  const dir = tmpDir();
  const env = isolatedEnv(dir);
  const badSurface = run(['--surface', 'ios'], env);
  assert.equal(badSurface.status, 2);
  assert.match(badSurface.stderr, /invalid|usage/);
  const badVersion = run(['--surface', 'windows-client', '--pc-version', '2.40.20', '--runtime-version', '3.x'], env);
  assert.equal(badVersion.status, 2);
  assert.match(badVersion.stderr, /invalid runtime_version/);
  const missingLocal = run(['--surface', 'windows-client'], env);
  assert.equal(missingLocal.status, 2);
  assert.match(missingLocal.stderr, /invalid runtime_version/);
  fs.rmSync(dir, { recursive: true, force: true });
});