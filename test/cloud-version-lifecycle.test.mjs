import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { getClientVersionOverview } from '../src/cloud/client-versions.mjs';
import { dispatch } from '../src/cloud/dispatch.mjs';
import {
  CANDIDATE_UNVERIFIED,
  RESOURCE_INSPECTED,
  LIVE_VERIFIED,
  ROLLED_BACK,
  checkVersionAdmission,
  getRecord,
  inspectVersion,
  loadLedger,
  promoteVersion,
  registerCandidate,
  resolveLedgerPath,
  rollbackVersion,
  saveLedger,
  validateEvidence,
  verifyVersion,
} from '../src/cloud/version-lifecycle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts', 'version-upgrade.mjs');

function tempDir(prefix = 'dcd-lifecycle-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function envFor(dir, appsRoot) {
  return { HOME: dir, USERPROFILE: dir, DCD_CONFIG_DIR: dir, DCD_MAC_APP_DIR: appsRoot || path.join(dir, 'no-apps'), LOCALAPPDATA: path.join(dir, 'no-local') };
}

function macFixture(dir, { appVersion = '2.41.17', runtime = '3.50.8', chromium = '147.0.7727.150' } = {}) {
  const appsRoot = path.join(dir, 'Applications');
  const appDir = path.join(appsRoot, 'Doubao 2.app');
  writeFile(path.join(appDir, 'Contents', 'Resources', 'manifest.json'), JSON.stringify({ version: appVersion, commitId: 'abc123' }));
  writeFile(path.join(appDir, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${appVersion}</string><key>CFBundleVersion</key><string>${appVersion}</string></dict></plist>`);
  const entryDir = path.join(
    appDir, 'Contents', 'Helpers', 'Doubao Browser.app', 'Contents', 'Frameworks',
    'Doubao Browser Framework.framework', 'Versions', chromium, 'Resources', 'local_webcontents', 'apps', 'entry-main',
  );
  writeFile(path.join(entryDir, 'main.js'), `const x={web_package_version:"${runtime}",runtime_version:()=>"${runtime}"};`);
  const geckoDir = path.join(dir, 'Library', 'Application Support', 'Doubao', 'gecko_cache', 'h', 'desktop2_web_resource', '1_unzip', 'cn', 'apps', 'entry-main');
  writeFile(path.join(geckoDir, 'main.js'), `const x={web_package_version:"${runtime}",runtime_version:()=>"${runtime}"};`);
  return { appsRoot, appDir };
}

const GOOD_EVIDENCE = {
  ok: true,
  surface: 'mac-client',
  appVersion: '2.41.17',
  runtimeVersion: '3.50.8',
  source: 'live',
  note: '真机线上验收通过',
  verifiedAt: '2026-12-22T08:00:00.000Z',
};

test('状态机：candidate_unverified → resource-inspected → live-verified 合法迁移并留事件', () => {
  const dir = tempDir();
  const env = envFor(dir);
  const snap = { surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', chromiumVersion: '147.0.7727.150', signerProfile: 'samantha' };
  const rec = registerCandidate(snap, { env, source: 'test' });
  assert.equal(rec.state, CANDIDATE_UNVERIFIED);
  assert.equal(rec.events.length, 1);

  const inspected = inspectVersion({ surface: 'mac-client', appVersion: '2.41.17', env });
  assert.equal(inspected.state, RESOURCE_INSPECTED);
  assert.ok(inspected.events.some((e) => e.type === `transition:${RESOURCE_INSPECTED}`));

  const verified = verifyVersion({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', evidence: GOOD_EVIDENCE, env });
  assert.equal(verified.state, LIVE_VERIFIED);
  assert.equal(verified.verifiedAt, '2026-12-22T08:00:00.000Z');
  assert.equal(verified.evidence.source, 'live');

  const promoted = promoteVersion({ surface: 'mac-client', appVersion: '2.41.17', env, detail: '切换同步清单' });
  assert.equal(promoted.state, LIVE_VERIFIED);
  assert.ok(promoted.promotedAt);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('状态机：非法迁移被拒绝（candidate 不能直接 live-verified；live-verified 不能回 inspect）', () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({ surface: 'android', appVersion: '16.2.1' }, { env });
  assert.throws(() => verifyVersion({ surface: 'android', appVersion: '16.2.1', evidence: GOOD_EVIDENCE, env }), /verify rejected|transition rejected/);
  const inspected = inspectVersion({ surface: 'android', appVersion: '16.2.1', env });
  assert.equal(inspected.state, RESOURCE_INSPECTED);
  verifyVersion({ surface: 'android', appVersion: '16.2.1', evidence: { ...GOOD_EVIDENCE, surface: 'android', appVersion: '16.2.1', runtimeVersion: '' }, env });
  assert.throws(() => inspectVersion({ surface: 'android', appVersion: '16.2.1', env }), /transition rejected/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('verify：缺证据 / ok=false / 端不一致 / 版本不一致 / runtime 不一致 全部拒绝，不会冒充 live-verified', () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' }, { env });
  inspectVersion({ surface: 'mac-client', appVersion: '2.41.17', env });

  const cases = [
    { evidence: null, reason: 'evidence-missing' },
    { evidence: { ok: false }, reason: 'evidence-ok-false' },
    { evidence: { ...GOOD_EVIDENCE, surface: 'windows-client' }, reason: 'evidence-surface-mismatch' },
    { evidence: { ...GOOD_EVIDENCE, appVersion: '2.41.18' }, reason: 'evidence-app-version-mismatch' },
    { evidence: { ...GOOD_EVIDENCE, runtimeVersion: '3.50.9' }, reason: 'evidence-runtime-mismatch' },
  ];
  for (const c of cases) {
    const check = validateEvidence(c.evidence, { surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' });
    assert.equal(check.ok, false, c.reason);
    assert.equal(check.reason, c.reason);
    assert.throws(() => verifyVersion({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', evidence: c.evidence, env }), /verify rejected/);
  }
  // 真机实发验收结果 JSON 的字段别名（pcVersion / samanthaRuntimeVersion）同样被接受
  const aliasOk = validateEvidence(
    { ok: true, surface: 'mac-client', pcVersion: '2.41.17', samanthaRuntimeVersion: '3.50.8' },
    { surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' },
  );
  assert.equal(aliasOk.ok, true);
  assert.equal(aliasOk.evidence.appVersion, '2.41.17');
  assert.equal(aliasOk.evidence.runtimeVersion, '3.50.8');
  const aliasMismatch = validateEvidence(
    { ok: true, surface: 'mac-client', pcVersion: '2.41.18', samanthaRuntimeVersion: '3.50.8' },
    { surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' },
  );
  assert.equal(aliasMismatch.ok, false);
  assert.equal(aliasMismatch.reason, 'evidence-app-version-mismatch');
  const rec = getRecord({ surface: 'mac-client', appVersion: '2.41.17', env });
  assert.equal(rec.state, RESOURCE_INSPECTED);
  assert.equal(rec.evidence, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('promote：未达 live-verified 拒绝；已验证才允许标记晋升', () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({ surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.0' }, { env });
  assert.throws(() => promoteVersion({ surface: 'windows-client', appVersion: '2.40.21', env }), /requires live-verified/);
  inspectVersion({ surface: 'windows-client', appVersion: '2.40.21', env });
  assert.throws(() => promoteVersion({ surface: 'windows-client', appVersion: '2.40.21', env }), /requires live-verified/);
  verifyVersion({ surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.0', evidence: { ...GOOD_EVIDENCE, surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.0' }, env });
  const promoted = promoteVersion({ surface: 'windows-client', appVersion: '2.40.21', env });
  assert.ok(promoted.promotedAt);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rollback：标记 rolled_back，rolled_back 可重新登记为 candidate', () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' }, { env });
  inspectVersion({ surface: 'mac-client', appVersion: '2.41.17', env });
  verifyVersion({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', evidence: GOOD_EVIDENCE, env });
  const rolled = rollbackVersion({ surface: 'mac-client', appVersion: '2.41.17', env, detail: '回滚到旧清单' });
  assert.equal(rolled.state, ROLLED_BACK);
  assert.ok(rolled.rolledBackAt);

  const revived = registerCandidate({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' }, { env, source: 'retry' });
  assert.equal(revived.state, CANDIDATE_UNVERIFIED);
  assert.equal(revived.rolledBackAt, '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('准入：无账本 / 未知版本放行；未验证状态拒绝；live-verified 放行；开关关闭放行', () => {
  const dir = tempDir();
  const env = envFor(dir);
  // 无账本
  assert.equal(checkVersionAdmission({ surface: 'mac-client', appVersion: '2.41.14', env }).allowed, true);

  registerCandidate({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' }, { env });
  let admission = checkVersionAdmission({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', env });
  assert.equal(admission.allowed, false);
  assert.equal(admission.code, 'version_not_verified');
  assert.equal(admission.state, CANDIDATE_UNVERIFIED);

  inspectVersion({ surface: 'mac-client', appVersion: '2.41.17', env });
  admission = checkVersionAdmission({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', env });
  assert.equal(admission.allowed, false);
  assert.equal(admission.state, RESOURCE_INSPECTED);

  // 未知历史版本：账本存在但无记录 → 放行
  admission = checkVersionAdmission({ surface: 'mac-client', appVersion: '2.41.14', env });
  assert.equal(admission.allowed, true);
  assert.equal(admission.reason, 'record-unknown');

  verifyVersion({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', evidence: GOOD_EVIDENCE, env });
  admission = checkVersionAdmission({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8', env });
  assert.equal(admission.allowed, true);
  assert.equal(admission.state, LIVE_VERIFIED);

  // 开关关闭：即使候选也放行
  const offEnv = { ...env, DCD_VERSION_ADMISSION: 'off' };
  registerCandidate({ surface: 'android', appVersion: '16.2.2' }, { env: offEnv });
  assert.equal(checkVersionAdmission({ surface: 'android', appVersion: '16.2.2', env: offEnv }).allowed, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('准入：账本记录 runtime 与请求 runtime 不一致时拒绝', () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({ surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.0' }, { env });
  inspectVersion({ surface: 'windows-client', appVersion: '2.40.21', env });
  verifyVersion({ surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.0', evidence: { ...GOOD_EVIDENCE, surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.0' }, env });
  const admission = checkVersionAdmission({ surface: 'windows-client', appVersion: '2.40.21', runtimeVersion: '3.51.9', env });
  assert.equal(admission.allowed, false);
  assert.equal(admission.reason, 'runtime-mismatch');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('采集器自动登记：overview 探测到漂移新版本时写入 candidate 记录与事件', () => {
  const dir = tempDir();
  const { appsRoot } = macFixture(dir, { appVersion: '2.41.17', runtime: '3.50.8' });
  const env = envFor(dir, appsRoot);
  clearSamanthaRuntimeCache();
  const overview = getClientVersionOverview({ env, surfaces: ['mac-client'] });
  const snap = overview.surfaces[0];
  assert.equal(snap.appVersion, '2.41.17');
  assert.equal(snap.compatibility, CANDIDATE_UNVERIFIED);

  const rec = getRecord({ surface: 'mac-client', appVersion: '2.41.17', env });
  assert.ok(rec);
  assert.equal(rec.state, CANDIDATE_UNVERIFIED);
  assert.ok(rec.events.some((e) => e.type === 'registered'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('账本损坏容错：JSON 损坏按空账本处理，准入放行且不抛错', () => {
  const dir = tempDir();
  const env = envFor(dir);
  writeFile(resolveLedgerPath(env), '{ not-json ');
  assert.doesNotThrow(() => loadLedger(env));
  assert.deepEqual(loadLedger(env).records, {});
  assert.equal(checkVersionAdmission({ surface: 'mac-client', appVersion: '2.41.17', env }).allowed, true);
  // 损坏后可正常写回新账本
  registerCandidate({ surface: 'ios', appVersion: '16.2.2' }, { env });
  assert.ok(fs.existsSync(resolveLedgerPath(env)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('账本只存公开元数据：不含 Cookie / device_id / iid / fp / 本机路径', () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({
    surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8',
    signerProfile: 'samantha', cookie: 'sessionid=SECRET', deviceId: 'SECRET-DEVICE', iid: 'SECRET-IID', fp: 'SECRET-FP',
  }, { env });
  const text = JSON.stringify(loadLedger(env));
  assert.ok(!text.includes('SECRET'));
  assert.ok(!text.includes('sessionid'));
  assert.ok(!text.includes(dir));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI：status --json 退出 0；verify 缺证据退出 1；promote 未验收退出 1', () => {
  const dir = tempDir();
  const env = { ...process.env, ...envFor(dir) };
  let res = spawnSync(process.execPath, [script, 'status', '--json'], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(JSON.parse(res.stdout).ok);

  res = spawnSync(process.execPath, [script, 'verify', '--surface', 'mac-client', '--app-version', '2.41.17'], { env, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /--evidence/);

  res = spawnSync(process.execPath, [script, 'promote', '--surface', 'mac-client', '--app-version', '2.41.17', '--json'], { env, encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.ok(['record-not-found', 'not-live-verified'].includes(JSON.parse(res.stdout).reason));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI：detect → inspect → verify(证据) → promote 全链路；rollback 恢复最新备份', () => {
  const dir = tempDir();
  const { appsRoot } = macFixture(dir, { appVersion: '2.41.17', runtime: '3.50.8' });
  const env = { ...process.env, ...envFor(dir, appsRoot) };

  let res = spawnSync(process.execPath, [script, 'detect', '--surface', 'mac-client', '--json'], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).registered[0].appVersion, '2.41.17');

  res = spawnSync(process.execPath, [script, 'inspect', '--surface', 'mac-client', '--app-version', '2.41.17', '--json'], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).record.state, RESOURCE_INSPECTED);

  const evidencePath = path.join(dir, 'evidence.json');
  writeFile(evidencePath, JSON.stringify(GOOD_EVIDENCE));
  res = spawnSync(process.execPath, [script, 'verify', '--surface', 'mac-client', '--app-version', '2.41.17', '--runtime-version', '3.50.8', '--evidence', evidencePath, '--json'], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).record.state, LIVE_VERIFIED);

  res = spawnSync(process.execPath, [script, 'promote', '--surface', 'mac-client', '--app-version', '2.41.17', '--runtime-version', '3.50.8', '--json'], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(JSON.parse(res.stdout).record.promotedAt);

  // 旧清单 + 备份，rollback 应把备份内容恢复到清单
  const manifest = path.join(dir, 'samantha-hotupdate-mac.json');
  writeFile(manifest, JSON.stringify({ pc_version: '2.41.17', runtime_version: '3.50.8' }));
  const backup = path.join(dir, 'samantha-hotupdate-mac.json.bak-20261221120000');
  writeFile(backup, JSON.stringify({ pc_version: '2.41.14', runtime_version: '3.50.6' }));
  res = spawnSync(process.execPath, [script, 'rollback', '--surface', 'mac-client', '--app-version', '2.41.17', '--json'], { env, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const restored = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.equal(restored.pc_version, '2.41.14');
  const ledger = getRecord({ surface: 'mac-client', appVersion: '2.41.17', env });
  assert.equal(ledger.state, ROLLED_BACK);
  fs.rmSync(dir, { recursive: true, force: true });
});

function samanthaFrame(eventType, eventData) {
  return `data: ${JSON.stringify({ event_id: String(Date.now()), event_type: eventType, event_data: JSON.stringify(eventData) })}\n\n`;
}

test('dispatch 准入：未验证版本抛 version_not_verified；未知历史版本放行到 fetch', async () => {
  const dir = tempDir();
  const env = envFor(dir);
  registerCandidate({ surface: 'mac-client', appVersion: '2.41.17', runtimeVersion: '3.50.8' }, { env });

  const blocked = dispatch({
    text: '你好', cookies: 'sessionid=abc', useSamanthaChat: true,
    accountIdentity: { surface: 'mac-client', platform: 'macos', profile: 'mac', pcVersion: '2.41.17', runtimeVersion: '3.50.8' },
    env,
  }).then(() => ({ ok: true })).catch((err) => err);
  const blockedResult = await blocked;
  assert.ok(blockedResult instanceof Error);
  assert.equal(blockedResult.code, 'version_not_verified');
  assert.equal(blockedResult.versionLifecycle.allowed, false);

  // 未知历史版本（2.41.14）无账本记录 → 向后兼容，正常走 fetch
  const raw = [
    samanthaFrame(2002, { conversation_id: '0', local_conversation_id: 'lc1', local_message_id: 'lm1', section_id: '0' }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 4, message: { id: 'm1', content: JSON.stringify({ text: '正常' }) } }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 1, is_finish: true, tts_content: '正常', message: { id: 'm1', content: '{}' } }),
    samanthaFrame(2003, {}),
  ].join('');
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(raw)); } });
  const fetchImpl = async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const res = await dispatch({
    text: '你好', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000, useSamanthaChat: true,
    accountIdentity: { surface: 'mac-client', platform: 'macos', profile: 'mac', pcVersion: '2.41.14' },
    env,
  });
  assert.equal(res.ok, true);
  assert.equal(res.text, '正常');
  fs.rmSync(dir, { recursive: true, force: true });
});
