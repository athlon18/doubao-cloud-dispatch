#!/usr/bin/env node
// 按端生成/写入桌面客户端 Samantha 同步清单：默认只做 dry-run，不写任何文件。
// 用法：
//   node scripts/desktop-sync-manifest.mjs --surface windows-client
//   node scripts/desktop-sync-manifest.mjs --surface mac-client --write
//   node scripts/desktop-sync-manifest.mjs --surface windows-client --pc-version 2.40.20 --runtime-version 3.50.3 --write
// 安全边界：只输出公开版本元数据，不读写 Cookie/device_id/iid/fp，不输出本机资源绝对路径。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLIENT_SURFACES } from '../src/cloud/identity.mjs';
import { samanthaUserAgentFor } from '../src/cloud/signer.mjs';
import { clearSamanthaRuntimeCache, discoverDesktopBuildInfo } from '../src/cloud/samantha-runtime.mjs';

const VERSION_RE = /^\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;
const SURFACES = ['windows-client', 'mac-client'];

function usage(message = '') {
  if (message) console.error(`error: ${message}`);
  console.error('usage: node scripts/desktop-sync-manifest.mjs --surface windows-client|mac-client [--write] [--pc-version X] [--runtime-version Y] [--chromium-version Z] [--channel C] [--user-agent UA] [--config-dir DIR]');
  process.exit(2);
}

function parseArgs(argv) {
  const out = { write: false, surface: '', configDir: '', overrides: {} };
  const valueFlags = new Set(['--surface', '--pc-version', '--runtime-version', '--chromium-version', '--channel', '--user-agent', '--config-dir']);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--write') { out.write = true; continue; }
    if (arg === '--help' || arg === '-h') usage();
    if (!valueFlags.has(arg)) usage(`unknown argument: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) usage(`missing value for ${arg}`);
    i += 1;
    if (arg === '--surface') out.surface = String(value).trim().toLowerCase();
    else if (arg === '--config-dir') out.configDir = String(value).trim();
    else if (arg === '--pc-version') out.overrides.pc_version = String(value).trim();
    else if (arg === '--runtime-version') out.overrides.runtime_version = String(value).trim();
    else if (arg === '--chromium-version') out.overrides.chromium_version = String(value).trim();
    else if (arg === '--channel') out.overrides.channel = String(value).trim();
    else if (arg === '--user-agent') out.overrides.user_agent = String(value).trim();
  }
  if (!SURFACES.includes(out.surface)) usage('--surface is required and must be windows-client or mac-client');
  return out;
}

function validateVersion(value, name) {
  if (!VERSION_RE.test(value)) usage(`invalid ${name}: ${value}`);
  return value;
}

function configDirOf(arg, env) {
  if (arg) return path.resolve(arg);
  if (env.DCD_CONFIG_DIR) return path.resolve(env.DCD_CONFIG_DIR);
  return path.join(env.HOME || env.USERPROFILE || os.homedir(), '.config', 'doubao-cloud-dispatch');
}

function readExisting(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

function atomicWritePrivate(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows 无 POSIX 权限位 */ }
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* 同上 */ }
}

const args = parseArgs(process.argv.slice(2));
const meta = CLIENT_SURFACES[args.surface];
const env = process.env;
clearSamanthaRuntimeCache();
const local = discoverDesktopBuildInfo(env, args.surface);
const surfaceToken = args.surface === 'windows-client' ? 'windows' : 'mac';
const file = path.join(configDirOf(args.configDir, env), `samantha-hotupdate-${surfaceToken}.json`);
const existing = readExisting(file);

const runtimeVersion = validateVersion(
  args.overrides.runtime_version || local.hotUpdateRuntimeVersion || local.bundledRuntimeVersion || '',
  'runtime_version',
);
const pcVersion = validateVersion(args.overrides.pc_version || local.pcVersion || '', 'pc_version');
const chromiumVersion = validateVersion(
  args.overrides.chromium_version || local.chromiumVersion || existing?.chromium_version || meta.chromiumVersion,
  'chromium_version',
);
const channel = String(args.overrides.channel || existing?.channel || meta.channel || '').trim();
const existingUa = String(existing?.user_agent || '').trim();
const chromiumMajor = (chromiumVersion.match(/^(\d+)/) || [])[1] || '147';
let userAgent = String(args.overrides.user_agent || '').trim();
if (!userAgent && existingUa && /SamanthaDoubao\//.test(existingUa)) {
  // 已有同步清单的 UA 可能还是旧 PC 版本；随版本/内核号同步刷新，避免 pc_version 新、UA 旧的撕裂。
  userAgent = existingUa
    .replace(/SamanthaDoubao\/[0-9.]+/, `SamanthaDoubao/${pcVersion}`)
    .replace(/Chrome\/\d+\.0\.0\.0/, `Chrome/${chromiumMajor}.0.0.0`);
}
if (!userAgent && existingUa) userAgent = existingUa;
if (!userAgent) userAgent = samanthaUserAgentFor(args.surface, { pcVersion, chromiumVersion });
if (!channel) usage('channel is empty');
if (!userAgent) usage('user_agent is empty');

const sourceDetail = args.overrides.runtime_version || args.overrides.pc_version
  ? 'cli-override'
  : (local.hotUpdateRuntimeVersion ? 'local-hot-update' : 'local-app-bundled');

const manifest = {
  surface: args.surface,
  runtime_version: runtimeVersion,
  pc_version: pcVersion,
  chromium_version: chromiumVersion,
  channel,
  user_agent: userAgent,
  source: 'desktop-sync-manifest',
  source_detail: sourceDetail,
  generated_at: new Date().toISOString(),
};

const comparable = (m) => (m ? JSON.stringify({
  surface: m.surface || '',
  runtime_version: m.runtime_version || '',
  pc_version: m.pc_version || '',
  chromium_version: m.chromium_version || '',
  channel: m.channel || '',
  user_agent: m.user_agent || '',
}) : '');
const changed = comparable(existing) !== comparable(manifest);
let written = false;
let backupCreated = false;

if (args.write && changed) {
  if (existing) {
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
    const backup = `${file}.bak-${stamp}`;
    fs.copyFileSync(file, backup);
    try { fs.chmodSync(backup, 0o600); } catch { /* 非 POSIX */ }
    backupCreated = true;
  }
  atomicWritePrivate(file, JSON.stringify(manifest, null, 2) + '\n');
  written = true;
}

const report = {
  ok: true,
  surface: args.surface,
  dryRun: !args.write,
  changed,
  written,
  backupCreated,
  manifestFile: path.basename(file),
  localBuildFound: Boolean(local.pcVersion || local.hotUpdateRuntimeVersion || local.bundledRuntimeVersion),
  manifest,
};
console.log(JSON.stringify(report, null, 2));