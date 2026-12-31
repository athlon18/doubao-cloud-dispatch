#!/usr/bin/env node
// 命令行迁移入口：把 Mac 上旧版 qoder-checkin 数据导入 DCD 配置目录。
// 用法：node scripts/import-qoder-legacy.mjs --source /root/qoder-mac-import [--config-dir <data>] [--dry-run] [--chown 10001:10001]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importLegacyQoderData, verifyLegacyQoderImport } from '../src/qoder/legacy-import.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const opts = {
    source: '',
    configDir: process.env.DCD_CONFIG_DIR || path.join(repoRoot, 'data'),
    dryRun: false,
    verifyOnly: false,
    chown: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--source' || arg === '-s') opts.source = argv[++i] || '';
    else if (arg === '--config-dir' || arg === '-c') opts.configDir = argv[++i] || '';
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--verify-only') opts.verifyOnly = true;
    else if (arg === '--chown') opts.chown = argv[++i] || '';
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return opts;
}

function chownTree(target, uid, gid) {
  if (!fs.existsSync(target)) return;
  const st = fs.lstatSync(target);
  if (st.isDirectory()) {
    for (const entry of fs.readdirSync(target)) chownTree(path.join(target, entry), uid, gid);
  }
  fs.chownSync(target, uid, gid);
}

function parseChown(spec) {
  const m = String(spec || '').match(/^(\d+):(\d+)$/);
  if (!m) throw new Error('--chown 需要 uid:gid 格式，如 10001:10001');
  return { uid: Number(m[1]), gid: Number(m[2]) };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('用法：node scripts/import-qoder-legacy.mjs --source <旧版项目目录> [--config-dir <DCD data 目录>] [--dry-run] [--verify-only] [--chown uid:gid]');
    return 0;
  }
  if (opts.verifyOnly) {
    console.log(JSON.stringify(verifyLegacyQoderImport({ configDir: opts.configDir }), null, 2));
    return 0;
  }
  if (!opts.source) throw new Error('缺少 --source <旧版项目目录>');
  const result = importLegacyQoderData({ legacyRoot: opts.source, configDir: opts.configDir, dryRun: opts.dryRun });
  if (!opts.dryRun) {
    if (opts.chown) {
      const { uid, gid } = parseChown(opts.chown);
      chownTree(path.join(opts.configDir, 'qoder'), uid, gid);
    }
    result.summary.verify = verifyLegacyQoderImport({ configDir: opts.configDir });
  }
  console.log(JSON.stringify(result.summary, null, 2));
  return 0;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(`导入失败：${err?.message || err}`);
  process.exitCode = 1;
}
