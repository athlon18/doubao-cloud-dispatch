#!/usr/bin/env node
// 把现有本机配置目录迁移到容器数据卷（例如 /data）：
//   - 保留所有状态文件与目录结构（config/accounts/keys/离线包/风控库/快照）
//   - accounts.json 中原本指向旧目录的 offlineFile 改为相对 DCD_CONFIG_DIR 的路径
//   - 默认 dry-run，只有显式 --apply 才落盘；目标非空时必须 --force
// 不在日志里打印 Cookie、Token 或文件内容。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function usage() {
  console.error(`Usage: node scripts/migrate-config.mjs --from <dir> --to <dir> [--apply] [--force]

  --from <dir>   源配置目录（默认 ~/.config/doubao-cloud-dispatch）
  --to <dir>     目标数据目录（容器内通常为 /data）
  --apply        实际复制；缺省只做 dry-run
  --force        目标目录已有文件时覆盖
`);
}

function parseArgs(argv) {
  const out = { apply: false, force: false, from: '', to: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { usage(); process.exit(0); }
    if (a === '--apply') { out.apply = true; continue; }
    if (a === '--force') { out.force = true; continue; }
    if (a === '--from' || a === '--to') {
      const v = argv[++i];
      if (!v) { usage(); throw new Error(`${a} requires a value`); }
      out[a.slice(2)] = v;
      continue;
    }
    throw new Error(`unknown argument: ${a}`);
  }
  if (!out.from) out.from = path.join(process.env.HOME || '', '.config', 'doubao-cloud-dispatch');
  out.from = path.resolve(out.from);
  if (!out.to) throw new Error('--to is required');
  out.to = path.resolve(out.to);
  return out;
}

function walk(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    const rel = path.relative(base, abs);
    if (ent.isDirectory()) walk(abs, base, out);
    else if (ent.isFile()) out.push({ abs, rel });
  }
  return out;
}

function rewriteValue(value, fromDir) {
  if (typeof value !== 'string') return value;
  const raw = value.trim();
  if (!raw) return value;
  const prefix = fromDir.endsWith(path.sep) ? fromDir : fromDir + path.sep;
  if (raw === fromDir) return value;
  if (!raw.startsWith(prefix)) return value;
  const rel = path.relative(fromDir, raw);
  return rel || value;
}

function countRewrites(value, fromDir, stats) {
  if (typeof value === 'string') {
    if (rewriteValue(value, fromDir) !== value) stats.offlinePaths += 1;
    return;
  }
  if (Array.isArray(value)) { for (const v of value) countRewrites(v, fromDir, stats); return; }
  if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) countRewrites(value[k], fromDir, stats);
  }
}

function rewriteTree(value, fromDir) {
  if (typeof value === 'string') return rewriteValue(value, fromDir);
  if (Array.isArray(value)) return value.map((v) => rewriteTree(v, fromDir));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = rewriteTree(value[k], fromDir);
    return out;
  }
  return value;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.from) || !fs.statSync(args.from).isDirectory()) throw new Error(`source directory not found: ${args.from}`);
  if (args.from === args.to) throw new Error('source and target are the same directory');
  if (fs.existsSync(args.to)) {
    const existing = fs.readdirSync(args.to);
    if (existing.length && !args.force) throw new Error(`target directory is not empty: ${args.to} (pass --force to overwrite)`);
  }
  const files = walk(args.from).filter((f) => !/\.(?:tmp|log)$/i.test(f.rel));
  const stats = { files: files.length, bytes: 0, offlinePaths: 0 };
  for (const f of files) stats.bytes += fs.statSync(f.abs).size;

  const accountsSrc = path.join(args.from, 'accounts.json');
  let accountsRewritten = null;
  if (fs.existsSync(accountsSrc)) {
    const parsed = JSON.parse(fs.readFileSync(accountsSrc, 'utf8'));
    countRewrites(parsed, args.from, stats);
    accountsRewritten = JSON.stringify(rewriteTree(parsed, args.from), null, 2) + '\n';
  }
  const summary = {
    mode: args.apply ? 'apply' : 'dry-run',
    from: args.from,
    to: args.to,
    files: stats.files,
    bytes: stats.bytes,
    offlinePathsRewritten: stats.offlinePaths,
  };
  if (!args.apply) {
    console.log(JSON.stringify(summary));
    return;
  }

  fs.mkdirSync(args.to, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(args.to, 0o700); } catch { /* ignore */ }
  for (const f of files) {
    const dest = path.join(args.to, f.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    if (f.rel === 'accounts.json' && accountsRewritten !== null) {
      fs.writeFileSync(dest, accountsRewritten, { mode: 0o600 });
    } else {
      fs.copyFileSync(f.abs, dest);
    }
    try { fs.chmodSync(dest, 0o600); } catch { /* ignore */ }
  }
  console.log(JSON.stringify({ ...summary, ok: true }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (err) {
    console.error(`migrate-config: ${err?.message || err}`);
    process.exit(1);
  }
}
