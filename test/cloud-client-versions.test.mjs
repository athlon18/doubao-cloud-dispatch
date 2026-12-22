import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import {
  CLIENT_VERSION_BASELINES,
  diffClientVersions,
  getClientVersion,
  getClientVersionOverview,
} from '../src/cloud/client-versions.mjs';
import { detectVersionDrift } from '../src/cloud/version-drift.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir(prefix = 'dcd-client-versions-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function macPlist(version = '2.41.16', build = '2.41.16', bundleId = 'com.bot.pc.doubao') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
</dict></plist>`;
}

function makeMacFixture(dir, {
  appVersion = '2.41.16',
  build = '2.41.16',
  bundledRuntime = '3.50.7',
  geckoRuntime = '3.51.0',
  chromium = '147.0.7727.149',
  withOldApp = true,
} = {}) {
  const appsRoot = path.join(dir, 'Applications');
  const appDir = path.join(appsRoot, 'Doubao 2.app');
  writeFile(path.join(appDir, 'Contents', 'Resources', 'manifest.json'), JSON.stringify({
    version: appVersion,
    updateChannel: 'release',
    stable: 'release',
    commitId: 'e6b3fe72ae0b1e5f8537dcb9085043917e6181ac',
  }));
  writeFile(path.join(appDir, 'Contents', 'Info.plist'), macPlist(appVersion, build));
  const entryDir = path.join(
    appDir, 'Contents', 'Helpers', 'Doubao Browser.app', 'Contents', 'Frameworks',
    'Doubao Browser Framework.framework', 'Versions', chromium, 'Resources', 'local_webcontents', 'apps', 'entry-main',
  );
  writeFile(path.join(entryDir, 'main.js'), `const x={web_package_version:"${bundledRuntime}",runtime_version:()=>"${bundledRuntime}"};`);
  const geckoDir = path.join(
    dir, 'Library', 'Application Support', 'Doubao', 'gecko_cache', 'hash1', 'desktop2_web_resource', '1_unzip', 'cn', 'apps', 'entry-main',
  );
  if (geckoRuntime) {
    writeFile(path.join(geckoDir, 'main.js'), `const x={web_package_version:"${geckoRuntime}",runtime_version:()=>"${geckoRuntime}"};`);
  }
  if (withOldApp) {
    const oldDir = path.join(appsRoot, 'Doubao.app');
    writeFile(path.join(oldDir, 'Contents', 'Resources', 'manifest.json'), JSON.stringify({ version: '2.38.30' }));
    writeFile(path.join(oldDir, 'Contents', 'Info.plist'), macPlist('2.38.30', '23830', 'com.bot.neotix.doubao'));
  }
  return {
    appsRoot,
    appDir,
    env: {
      HOME: dir,
      USERPROFILE: dir,
      DCD_MAC_APP_DIR: appsRoot,
      DCD_CONFIG_DIR: path.join(dir, 'cfg'),
      LOCALAPPDATA: path.join(dir, 'no-local'),
    },
  };
}

test('版本采集 macOS：更新清空 hot_fix 后仍从 manifest.json 读到 2.41.16，并叠加 gecko runtime 3.51.0', () => {
  const dir = tempDir();
  const { env } = makeMacFixture(dir, { appVersion: '2.41.16', build: '2.41.16', bundledRuntime: '3.50.7', geckoRuntime: '3.51.0' });
  clearSamanthaRuntimeCache();
  const s = getClientVersion('mac-client', { env, nowMs: Date.parse('2026-12-22T07:00:00Z') });
  assert.equal(s.schema, 'dcd.client-version/v1');
  assert.equal(s.detected, true);
  assert.equal(s.source, 'app-manifest');
  assert.equal(s.appVersion, '2.41.16');
  assert.equal(s.build, '2.41.16');
  assert.equal(s.bundledRuntimeVersion, '3.50.7');
  assert.equal(s.hotUpdateRuntimeVersion, '3.51.0');
  assert.equal(s.runtimeVersion, '3.51.0');
  assert.equal(s.runtimeSource, 'hot-update');
  assert.equal(s.chromiumVersion, '147.0.7727.149');
  assert.equal(s.drift.isDrifted, false);
  // 2.41.16 已于 2026-12-22 用真实客户端登录态完成线上实发验收（3.50.7 与热更新 3.51.0 均通过）。
  assert.equal(s.verification, 'live-verified');
  assert.equal(s.lastVerifiedVersion, '2.41.16');
  assert.equal(s.compatibility, 'verified');
  assert.ok(!JSON.stringify(s).includes(dir));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本采集 macOS：无 gecko/hot_fix 热更新时回退安装包内置 runtime；Info.plist 可兜底版本', () => {
  const dir = tempDir();
  const { env, appDir } = makeMacFixture(dir, { appVersion: '2.41.18', bundledRuntime: '3.50.9', geckoRuntime: '', chromium: '148.0.1000.1' });
  fs.rmSync(path.join(appDir, 'Contents', 'Resources', 'manifest.json'));
  clearSamanthaRuntimeCache();
  const s = getClientVersion('mac-client', { env });
  assert.equal(s.detected, true);
  assert.equal(s.source, 'info-plist');
  assert.equal(s.appVersion, '2.41.18');
  assert.equal(s.bundledRuntimeVersion, '3.50.9');
  assert.equal(s.runtimeVersion, '3.50.9');
  assert.equal(s.runtimeSource, 'bundled');
  assert.equal(s.chromiumVersion, '148.0.1000.1');
  assert.equal(s.drift.isDrifted, true);
  const fields = new Set(s.drift.fields.map((f) => f.field));
  assert.equal(fields.has('appVersion'), true);
  assert.equal(fields.has('runtimeVersion'), true);
  assert.equal(fields.has('chromiumVersion'), true);
  assert.equal(s.compatibility, 'candidate_unverified');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本态势：移动端本机版本与已验证基线一致时 compatibility 为 verified（verified-live 也视为已验证）', () => {
  const dir = tempDir();
  const { env } = makeMacFixture(dir, {});
  const androidManifest = path.join(dir, 'private', 'android-profile.json');
  writeFile(androidManifest, JSON.stringify({
    schema: 'dcd.android-dynamic-profile/v1',
    app: { package: 'com.larus.nova', versionName: '16.2.0', versionCode: 16020040, abi: 'armeabi-v7a' },
    library: { path: 'private/libmetasec_ml.so', sha256: 'b'.repeat(64) },
  }));
  const iosProfile = path.join(dir, 'private', 'mobile-ios.json');
  writeFile(iosProfile, JSON.stringify({
    version: 1,
    profile: 'ios',
    url: 'https://api-normal.doubao.com/chat/completion?version_name=16.2.1&version_code=16.2.1&build_number=16020101',
    headers: {},
  }));
  const envAll = { ...env, DCD_ANDROID_DYNAMIC_MANIFEST: androidManifest, DCD_IOS_OFFLINE_PROFILE: iosProfile };
  clearSamanthaRuntimeCache();
  const android = getClientVersion('android', { env: envAll, nowMs: Date.parse('2026-12-22T07:00:00Z') });
  const ios = getClientVersion('ios', { env: envAll, nowMs: Date.parse('2026-12-22T07:00:00Z') });
  assert.equal(android.detected, true);
  assert.equal(android.drift.isDrifted, false);
  assert.equal(android.compatibility, 'verified');
  assert.equal(ios.detected, true);
  assert.equal(ios.drift.isDrifted, false);
  assert.equal(ios.compatibility, 'verified');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本态势：四端统一 schema，Android manifest / iOS 会话包版本可采集且不泄露凭据或路径', () => {
  const dir = tempDir();
  const { env } = makeMacFixture(dir, {});
  const androidManifest = path.join(dir, 'private', 'android-profile.json');
  writeFile(androidManifest, JSON.stringify({
    schema: 'dcd.android-dynamic-profile/v1',
    app: { package: 'com.larus.nova', versionName: '16.2.1', versionCode: 16020050, abi: 'armeabi-v7a' },
    library: { path: 'private/libmetasec_ml.so', sha256: 'a'.repeat(64) },
  }));
  const iosProfile = path.join(dir, 'private', 'mobile-ios.json');
  writeFile(iosProfile, JSON.stringify({
    version: 1,
    profile: 'ios',
    url: 'https://api-normal.doubao.com/chat/completion?version_name=16.2.2&version_code=16020201&build_number=16020205&flow_build_branch=flow/release/16.2.2&flow_git_commit_id=abc123',
    headers: { Cookie: 'sessionid=SECRET-IOS-COOKIE', 'x-Tt-Token': 'SECRET-TICKET' },
    identity: { uid: 'SECRET-UID', deviceId: 'SECRET-DEVICE' },
  }));
  const envAll = { ...env, DCD_ANDROID_DYNAMIC_MANIFEST: androidManifest, DCD_IOS_OFFLINE_PROFILE: iosProfile };
  clearSamanthaRuntimeCache();
  const overview = getClientVersionOverview({ env: envAll, nowMs: Date.parse('2026-12-22T07:00:00Z') });
  assert.equal(overview.schema, 'dcd.client-versions/v1');
  assert.deepEqual(overview.surfaces.map((s) => s.surface), ['mac-client', 'windows-client', 'android', 'ios']);
  assert.equal(overview.summary.total, 4);
  assert.equal(overview.summary.detected, 3); // mac + android + ios；windows 本机无客户端
  assert.equal(overview.summary.drifted, 2); // android/ios 检测到新版本

  const android = overview.surfaces.find((s) => s.surface === 'android');
  assert.equal(android.detected, true);
  assert.equal(android.source, 'android-manifest');
  assert.equal(android.appVersion, '16.2.1');
  assert.equal(android.versionCode, '16020050');
  assert.equal(android.packageName, 'com.larus.nova');
  assert.equal(android.signerProfile, 'dcd.android-dynamic-profile/v1');
  assert.ok(android.drift.fields.some((f) => f.field === 'appVersion'));
  assert.ok(android.drift.fields.some((f) => f.field === 'versionCode'));

  const ios = overview.surfaces.find((s) => s.surface === 'ios');
  assert.equal(ios.detected, true);
  assert.equal(ios.source, 'mobile-bundle');
  assert.equal(ios.appVersion, '16.2.2');
  assert.equal(ios.versionCode, '16020201');
  assert.equal(ios.build, '16020205');
  assert.equal(ios.signerProfile, 'ios-grace');
  assert.equal(ios.signerVersion, '16.2.1');
  assert.ok(ios.drift.fields.some((f) => f.field === 'appVersion'));

  const text = JSON.stringify(overview);
  assert.ok(!text.includes('SECRET-IOS-COOKIE'));
  assert.ok(!text.includes('SECRET-TICKET'));
  assert.ok(!text.includes('SECRET-UID'));
  assert.ok(!text.includes('SECRET-DEVICE'));
  assert.ok(!text.includes(dir), 'overview must not leak local absolute paths');
  assert.equal(CLIENT_VERSION_BASELINES.android.appVersion, '16.2.0');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本采集 Windows：manifest + chromium manifest + gecko runtime 统一输出，新版本触发漂移', () => {
  const dir = tempDir();
  const local = path.join(dir, 'AppData', 'Local');
  const appRoot = path.join(local, 'Doubao', 'Application', 'app');
  writeFile(path.join(appRoot, 'manifest.json'), JSON.stringify({ version: '2.40.21' }));
  writeFile(path.join(appRoot, '147.0.7727.150.manifest'), '');
  writeFile(path.join(appRoot, 'local_webcontents', 'apps', 'entry-main', 'main.js'), 'const x={web_package_version:"3.49.20",runtime_version:()=>"3.49.20"};');
  const geckoEntry = path.join(local, 'Doubao', 'User Data', 'gecko_cache', 'h', 'desktop2_web_resource', '1_unzip', 'cn', 'apps', 'entry-main');
  writeFile(path.join(geckoEntry, 'main.js'), 'const x={web_package_version:"3.51.0",runtime_version:()=>"3.51.0"};');
  const env = {
    HOME: dir, USERPROFILE: dir, LOCALAPPDATA: local,
    DCD_MAC_APP_DIR: path.join(dir, 'no-apps'), DCD_CONFIG_DIR: path.join(dir, 'cfg'),
  };
  clearSamanthaRuntimeCache();
  const s = getClientVersion('windows-client', { env });
  assert.equal(s.detected, true);
  assert.equal(s.source, 'app-manifest');
  assert.equal(s.appVersion, '2.40.21');
  assert.equal(s.runtimeVersion, '3.51.0');
  assert.equal(s.runtimeSource, 'hot-update');
  assert.equal(s.bundledRuntimeVersion, '3.49.20');
  assert.equal(s.chromiumVersion, '147.0.7727.150');
  assert.equal(s.compatibility, 'candidate_unverified');
  assert.equal(s.drift.fields.some((f) => f.field === 'appVersion'), true);
  assert.equal(s.drift.fields.some((f) => f.field === 'runtimeVersion'), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本漂移：本机新版本/旧同步清单都会进入 detectVersionDrift 的 client 级漂移', () => {
  const dir = tempDir();
  const { env, appDir } = makeMacFixture(dir, { appVersion: '2.41.16', geckoRuntime: '3.51.0' });
  // 1) 同步清单还是旧版 2.41.14 / 3.50.6
  writeFile(path.join(env.DCD_CONFIG_DIR, 'samantha-hotupdate-mac.json'), JSON.stringify({
    surface: 'mac-client', runtime_version: '3.50.6', pc_version: '2.41.14',
    chromium_version: '147.0.7727.149', channel: 'mac_official',
    user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.14',
  }));
  clearSamanthaRuntimeCache();
  const drifts = detectVersionDrift({ accounts: [], env });
  assert.equal(drifts.ok, false);
  assert.equal(drifts.drifts.some((d) => d.scope === 'client' && d.field === 'configuredPcVersion'), true);
  assert.equal(drifts.drifts.some((d) => d.scope === 'client' && d.field === 'configuredRuntimeVersion'), true);
  assert.equal(drifts.clientVersions.summary.drifted, 1);

  // 2) 本机客户端升级到 2.41.17 / runtime 3.51.1，但基线仍是 2.41.16 / 3.51.0
  fs.rmSync(env.DCD_CONFIG_DIR, { recursive: true, force: true });
  writeFile(path.join(appDir, 'Contents', 'Resources', 'manifest.json'), JSON.stringify({ version: '2.41.17' }));
  const entryPath = path.join(
    appDir, 'Contents', 'Helpers', 'Doubao Browser.app', 'Contents', 'Frameworks',
    'Doubao Browser Framework.framework', 'Versions', '147.0.7727.149', 'Resources', 'local_webcontents', 'apps', 'entry-main', 'main.js',
  );
  writeFile(entryPath, 'const x={web_package_version:"3.51.1",runtime_version:()=>"3.51.1"};');
  const geckoPath = path.join(
    dir, 'Library', 'Application Support', 'Doubao', 'gecko_cache', 'hash1', 'desktop2_web_resource', '1_unzip', 'cn', 'apps', 'entry-main', 'main.js',
  );
  writeFile(geckoPath, 'const x={web_package_version:"3.51.1",runtime_version:()=>"3.51.1"};');
  clearSamanthaRuntimeCache();
  const after = detectVersionDrift({ accounts: [], env });
  assert.equal(after.ok, false);
  assert.equal(after.drifts.some((d) => d.scope === 'client' && d.field === 'appVersion' && d.expected === '2.41.16' && d.actual === '2.41.17'), true);
  assert.equal(after.drifts.some((d) => d.scope === 'client' && d.field === 'runtimeVersion' && d.expected === '3.51.0' && d.actual === '3.51.1'), true);
  assert.equal(after.clientVersions.summary.candidateUnverified, 1);
  assert.ok(!JSON.stringify(after).includes(dir));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本差异比较：字段变更输出影响等级，供后续态势面板/差异分析复用', () => {
  const before = { ...getClientVersion('mac-client', { env: { HOME: tempDir(), DCD_MAC_APP_DIR: '/nonexistent', DCD_CONFIG_DIR: '/nonexistent' } }) };
  const after = {
    ...before,
    appVersion: '2.41.17', runtimeVersion: '3.50.8', chromiumVersion: '147.0.7727.150',
    protocol: { ...before.protocol, endpoint: '/samantha/chat/completion' },
  };
  const diff = diffClientVersions(before, after);
  assert.equal(diff.changed, true);
  assert.equal(diff.impact, 'high');
  const fields = diff.changes.map((c) => c.field);
  assert.deepEqual(fields, ['appVersion', 'runtimeVersion', 'chromiumVersion']);
  const same = diffClientVersions(before, before);
  assert.equal(same.changed, false);
  assert.equal(same.impact, 'none');
});

test('desktop:sync 在 Mac 2.41.16 空 hot_fix 场景下自动生成新版本清单且 UA 同步到 2.41.16', () => {
  const dir = tempDir();
  const { env } = makeMacFixture(dir, { appVersion: '2.41.16', bundledRuntime: '3.50.7', geckoRuntime: '3.51.0' });
  const script = path.join(root, 'scripts', 'desktop-sync-manifest.mjs');
  const res = spawnSync(process.execPath, [script, '--surface', 'mac-client'], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.manifest.pc_version, '2.41.16');
  assert.equal(out.manifest.runtime_version, '3.51.0');
  assert.equal(out.manifest.chromium_version, '147.0.7727.149');
  assert.match(out.manifest.user_agent, /SamanthaDoubao\/2\.41\.16$/);
  assert.ok(!res.stdout.includes(dir));

  // 已有旧 UA 的同步清单时，pc_version 升级后 UA 也应刷新，不能 pc 新 / UA 旧。
  fs.mkdirSync(env.DCD_CONFIG_DIR, { recursive: true });
  writeFile(path.join(env.DCD_CONFIG_DIR, 'samantha-hotupdate-mac.json'), JSON.stringify({
    surface: 'mac-client', runtime_version: '3.50.6', pc_version: '2.41.14',
    chromium_version: '147.0.7727.149', channel: 'mac_official',
    user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.14',
  }));
  const res2 = spawnSync(process.execPath, [script, '--surface', 'mac-client'], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(res2.status, 0, res2.stderr);
  const out2 = JSON.parse(res2.stdout);
  assert.equal(out2.manifest.pc_version, '2.41.16');
  assert.match(out2.manifest.user_agent, /SamanthaDoubao\/2\.41\.16$/);
  fs.rmSync(dir, { recursive: true, force: true });
});