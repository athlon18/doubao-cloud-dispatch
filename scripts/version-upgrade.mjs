#!/usr/bin/env node
// P3 版本升级闭环 CLI：状态机 / 证据验收 / 晋升 / 回滚。
//
// 用法：
//   node scripts/version-upgrade.mjs status [--surface S] [--json]
//   node scripts/version-upgrade.mjs detect [--surface S] [--json]
//   node scripts/version-upgrade.mjs inspect --surface S [--app-version V] [--json]
//   node scripts/version-upgrade.mjs verify --surface S --app-version V [--runtime-version R] --evidence FILE [--json]
//   node scripts/version-upgrade.mjs promote --surface S --app-version V [--runtime-version R] [--write] [--json]
//   node scripts/version-upgrade.mjs rollback --surface S --app-version V [--backup FILE] [--json]
//   node scripts/version-upgrade.mjs backups [--surface S] [--json]
//
// 安全边界：只读写公开版本元数据；不接触 Cookie / device_id / iid / fp。
// verify 必须携带真实验收证据，缺证据或版本不一致一律拒绝（非零退出）。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { getClientVersionOverview, normalizeVersionSurface } from '../src/cloud/client-versions.mjs';
import {
  CANDIDATE_UNVERIFIED,
  RESOURCE_INSPECTED,
  LIVE_VERIFIED,
  ROLLED_BACK,
  checkVersionAdmission,
  getRecord,
  inspectVersion,
  listRecords,
  promoteVersion,
  registerCandidate,
  resolveConfigDir,
  rollbackVersion,
  validateEvidence,
  verifyVersion,
} from '../src/cloud/version-lifecycle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

const DESKTOP_SURFACES = ['mac-client', 'windows-client'];
const ALL_SURFACES = ['mac-client', 'windows-client', 'android', 'ios'];

function usage(message = '') {
  if (message) console.error(`error: ${message}`);
  console.error('usage: node scripts/version-upgrade.mjs <status|detect|inspect|verify|promote|rollback|backups> [options]');
  console.error('  --surface S          mac-client | windows-client | android | ios');
  console.error('  --app-version V      目标客户端版本');
  console.error('  --runtime-version R  目标 runtime / 签名版本（verify/promote 可选，证据一致才放行）');
  console.error('  --evidence FILE      真机验收结果 JSON（verify 必填）');
  console.error('  --backup FILE        rollback 指定的同步清单备份（缺省取最新备份）');
  console.error('  --write              promote 时真正写入同步清单（缺省 dry-run）');
  console.error('  --json               机器可读输出');
  process.exit(2);
}

function parseArgs(argv) {
  const out = { json: false, write: false, surface: '', appVersion: '', runtimeVersion: '', evidence: '', backup: '' };
  const valueFlags = new Set(['--surface', '--app-version', '--runtime-version', '--evidence', '--backup', '--config-dir']);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') { out.json = true; continue; }
    if (arg === '--write') { out.write = true; continue; }
    if (arg === '--help' || arg === '-h') usage();
    if (!valueFlags.has(arg)) usage(`unknown argument: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) usage(`missing value for ${arg}`);
    i += 1;
    if (arg === '--surface') out.surface = normalizeVersionSurface(value);
    else if (arg === '--app-version') out.appVersion = String(value).trim();
    else if (arg === '--runtime-version') out.runtimeVersion = String(value).trim();
    else if (arg === '--evidence') out.evidence = String(value).trim();
    else if (arg === '--backup') out.backup = String(value).trim();
    else if (arg === '--config-dir') { /* 由 ledger 模块经 DCD_CONFIG_DIR 解析 */ }
  }
  return out;
}

let jsonMode = false;

function fail(result, code = 1) {
  if (jsonMode) console.log(JSON.stringify(result, null, 2));
  else console.error(`error: ${result.error || result.reason || 'rejected'}`);
  process.exit(code);
}

function readEvidenceFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return { __readError: err?.message || String(err) };
  }
}

function manifestToken(surface) {
  return surface === 'windows-client' ? 'windows' : 'mac';
}

function manifestFile(surface) {
  return path.join(resolveConfigDir(env), `samantha-hotupdate-${manifestToken(surface)}.json`);
}

function listBackups(surface) {
  const dir = resolveConfigDir(env);
  const token = manifestToken(surface);
  const prefix = `samantha-hotupdate-${token}.json.bak-`;
  let backups = [];
  try {
    backups = fs.readdirSync(dir)
      .filter((name) => name.startsWith(prefix))
      .map((name) => ({ name, file: path.join(dir, name), at: name.slice(prefix.length) }))
      .sort((a, b) => a.at.localeCompare(b.at));
  } catch { backups = []; }
  return backups;
}

function snapshotMap(surface) {
  clearSamanthaRuntimeCache();
  const overview = getClientVersionOverview({ env, surfaces: surface ? [surface] : ALL_SURFACES });
  return Object.fromEntries(overview.surfaces.map((s) => [s.surface, s]));
}

// --- 子命令实现 -------------------------------------------------------------

function cmdStatus(args) {
  const snapshots = snapshotMap(args.surface);
  const records = Object.fromEntries(listRecords({ env }).map((r) => [`${r.surface}:${r.appVersion}`, r]));
  const surfaces = args.surface ? [args.surface] : ALL_SURFACES;
  const items = surfaces.map((surface) => {
    const snap = snapshots[surface];
    const record = snap?.appVersion ? records[`${surface}:${snap.appVersion}`] : null;
    const admission = checkVersionAdmission({
      surface,
      appVersion: snap?.appVersion || '',
      runtimeVersion: snap?.runtimeVersion || '',
      env,
    });
    return {
      surface,
      detected: Boolean(snap?.detected),
      appVersion: snap?.appVersion || '',
      runtimeVersion: snap?.runtimeVersion || '',
      compatibility: snap?.compatibility || 'baseline',
      verification: snap?.verification || '',
      lifecycleState: record?.state || (admission.reason === 'record-unknown' ? 'unregistered' : admission.reason),
      routable: admission.allowed,
      admissionReason: admission.reason,
      record: record || null,
    };
  });
  return { ok: true, command: 'status', items };
}

function cmdDetect(args) {
  const snapshots = snapshotMap(args.surface);
  const surfaces = args.surface ? [args.surface] : ALL_SURFACES;
  const registered = [];
  for (const surface of surfaces) {
    const snap = snapshots[surface];
    if (!snap?.detected) continue;
    const before = getRecord({ surface, appVersion: snap.appVersion, env });
    const record = registerCandidate(snap, { env, source: 'cli-detect' });
    registered.push({
      surface,
      appVersion: snap.appVersion,
      runtimeVersion: snap.runtimeVersion,
      state: record?.state || '',
      alreadyRegistered: Boolean(before),
    });
  }
  return { ok: true, command: 'detect', registered };
}

function resolveTargetSurfaceVersion(args, snapshots) {
  const surface = args.surface || '';
  if (!surface) fail({ ok: false, error: '--surface is required' }, 2);
  let appVersion = args.appVersion;
  if (!appVersion) {
    const snap = snapshots[surface];
    if (snap?.detected) appVersion = snap.appVersion;
  }
  if (!appVersion) fail({ ok: false, error: '--app-version is required (no detected version on this surface)' }, 2);
  return { surface, appVersion };
}

function cmdInspect(args) {
  const snapshots = snapshotMap(args.surface);
  const { surface, appVersion } = resolveTargetSurfaceVersion(args, snapshots);
  const record = getRecord({ surface, appVersion, env });
  if (!record) fail({ ok: false, reason: 'record-not-found', error: `未登记候选版本 ${surface} ${appVersion}，先跑 detect` });
  if (record.state !== CANDIDATE_UNVERIFIED) {
    fail({ ok: false, reason: 'invalid-state', error: `inspect 仅接受 candidate_unverified，当前 ${record.state}` });
  }
  const updated = inspectVersion({ surface, appVersion, env, detail: 'cli inspect: resource check' });
  return { ok: true, command: 'inspect', record: updated };
}

function cmdVerify(args) {
  if (!args.surface) fail({ ok: false, error: '--surface is required' }, 2);
  if (!args.appVersion) fail({ ok: false, error: '--app-version is required' }, 2);
  if (!args.evidence) fail({ ok: false, error: '--evidence FILE is required: 验收必须携带真机证据' }, 2);
  const raw = readEvidenceFile(args.evidence);
  if (raw.__readError) fail({ ok: false, reason: 'evidence-read-failed', error: `读取证据失败: ${raw.__readError}` });
  const check = validateEvidence(raw, { surface: args.surface, appVersion: args.appVersion, runtimeVersion: args.runtimeVersion });
  if (!check.ok) fail({ ok: false, reason: check.reason, error: `证据校验拒绝: ${check.reason}` });
  const record = verifyVersion({
    surface: args.surface,
    appVersion: args.appVersion,
    runtimeVersion: args.runtimeVersion,
    evidence: check.evidence,
    env,
    detail: 'cli verify: live evidence',
  });
  return { ok: true, command: 'verify', record };
}

function runDesktopSync(surface, { appVersion, runtimeVersion, write }) {
  const script = path.join(root, 'scripts', 'desktop-sync-manifest.mjs');
  const cmd = [script, '--surface', surface];
  if (appVersion) cmd.push('--pc-version', appVersion);
  if (runtimeVersion) cmd.push('--runtime-version', runtimeVersion);
  if (write) cmd.push('--write');
  const res = spawnSync(process.execPath, cmd, { env: { ...process.env, ...env }, encoding: 'utf8' });
  let report = null;
  try { report = JSON.parse(res.stdout); } catch { /* 非 JSON 输出 */ }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, report };
}

function cmdPromote(args) {
  if (!args.surface) fail({ ok: false, error: '--surface is required' }, 2);
  if (!args.appVersion) fail({ ok: false, error: '--app-version is required' }, 2);
  const record = getRecord({ surface: args.surface, appVersion: args.appVersion, env });
  if (!record) fail({ ok: false, reason: 'record-not-found', error: '未登记该版本，无法晋升' });
  if (record.state !== LIVE_VERIFIED) {
    fail({ ok: false, reason: 'not-live-verified', error: `promote 仅允许 live-verified，当前 ${record.state}（先完成 verify 验收）` });
  }
  let sync = null;
  if (DESKTOP_SURFACES.includes(args.surface)) {
    sync = runDesktopSync(args.surface, { appVersion: args.appVersion, runtimeVersion: args.runtimeVersion || record.runtimeVersion, write: args.write });
    if (sync.status !== 0) fail({ ok: false, reason: 'sync-failed', error: `desktop:sync 失败: ${sync.stderr || sync.stdout}` });
  }
  const promoted = promoteVersion({
    surface: args.surface,
    appVersion: args.appVersion,
    env,
    detail: args.write ? 'promote: manifest written' : 'promote: dry-run',
  });
  return { ok: true, command: 'promote', write: args.write, sync, record: promoted };
}

function cmdRollback(args) {
  if (!args.surface) fail({ ok: false, error: '--surface is required' }, 2);
  if (!args.appVersion) fail({ ok: false, error: '--app-version is required' }, 2);
  if (!DESKTOP_SURFACES.includes(args.surface)) {
    // 移动端无同步清单备份；仅标记账本回滚。
    const record = rollbackVersion({ surface: args.surface, appVersion: args.appVersion, env, detail: 'cli rollback' });
    return { ok: true, command: 'rollback', restored: null, record };
  }
  const backups = listBackups(args.surface);
  if (!backups.length) fail({ ok: false, reason: 'no-backup', error: '没有可用的同步清单备份，无法回滚' });
  const backup = args.backup
    ? backups.find((b) => b.file === path.resolve(args.backup) || b.name === path.basename(args.backup))
    : backups[backups.length - 1];
  if (!backup) fail({ ok: false, reason: 'backup-not-found', error: `指定备份不存在: ${args.backup}` });
  const target = manifestFile(args.surface);
  fs.copyFileSync(backup.file, target);
  try { fs.chmodSync(target, 0o600); } catch { /* 非 POSIX */ }
  const record = rollbackVersion({ surface: args.surface, appVersion: args.appVersion, env, detail: `rollback to ${backup.name}` });
  return { ok: true, command: 'rollback', restored: { backup: backup.name, manifest: path.basename(target) }, record };
}

function cmdBackups(args) {
  const surfaces = args.surface ? [args.surface] : DESKTOP_SURFACES;
  const items = surfaces.map((surface) => ({ surface, backups: listBackups(surface) }));
  return { ok: true, command: 'backups', items };
}

const [command, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);
jsonMode = args.json;

let result;
try {
  switch (command) {
    case 'status': result = cmdStatus(args); break;
    case 'detect': result = cmdDetect(args); break;
    case 'inspect': result = cmdInspect(args); break;
    case 'verify': result = cmdVerify(args); break;
    case 'promote': result = cmdPromote(args); break;
    case 'rollback': result = cmdRollback(args); break;
    case 'backups': result = cmdBackups(args); break;
    case undefined: usage();
    default: usage(`unknown command: ${command}`);
  }
} catch (err) {
  fail({ ok: false, reason: 'exception', error: err?.message || String(err) });
}

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  if (command === 'status') {
    for (const item of result.items) {
      console.log(`${item.surface}: app=${item.appVersion || '-'} runtime=${item.runtimeVersion || '-'} state=${item.lifecycleState} routable=${item.routable}${item.record ? ` events=${item.record.events.length}` : ''}`);
    }
  } else if (command === 'backups') {
    for (const group of result.items) {
      for (const b of group.backups) console.log(`${group.surface}: ${b.name}`);
    }
    if (!result.items.some((g) => g.backups.length)) console.log('no backups');
  } else {
    const r = result.record;
    console.log(`${result.command}: ok=${result.ok} surface=${r?.surface || '-'} version=${r?.appVersion || '-'} state=${r?.state || '-'}`);
  }
}
