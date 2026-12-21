#!/usr/bin/env node
// 轻量密钥泄漏扫描：对入库文本文件跑高置信度正则规则。
// 不依赖外部服务、不使用付费/私有集成；示例/占位行会被忽略，避免误报。
// 规则集合由 test/secret-scan.test.mjs 覆盖。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SCAN_RULES = [
  { id: 'aws-access-key', description: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'github-token', description: 'GitHub personal / installation token', regex: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: 'slack-token', description: 'Slack API token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'openai-key', description: 'OpenAI secret key', regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { id: 'anthropic-key', description: 'Anthropic API key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'google-api-key', description: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'stripe-live-key', description: 'Stripe live secret key', regex: /\bsk_live_[A-Za-z0-9]{24,}\b/ },
  { id: 'private-key', description: 'PEM / OpenSSH private key block', regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |)PRIVATE KEY-----/ },
];

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.idea', '.vscode', '.turbo', 'tmp']);
const SKIP_FILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']);

const TEXT_EXT = new Set([
  '.mjs', '.js', '.cjs', '.mts', '.ts', '.json', '.md', '.markdown',
  '.html', '.htm', '.yml', '.yaml', '.toml', '.py', '.sh', '.bash',
  '.txt', '.example', '.env', '.ini', '.cfg', '.csv',
]);

const BINARY_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.zip',
  '.tar', '.gz', '.woff', '.woff2', '.ttf', '.eot', '.pdf', '.so',
  '.dll', '.dylib', '.bin', '.lock',
]);

const PLACEHOLDER_MARKERS = [
  'example', 'placeholder', 'your-', 'your_', '<token', '<key', '<secret',
  'mock', 'dummy', 'redact', 'xxx', 'sample', 'faker', 'changeme',
];

function isPlaceholderLine(line) {
  const lower = line.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker));
}

function maskSecret(secret) {
  if (secret.length <= 8) return '***';
  return `${secret.slice(0, 4)}…${secret.slice(-3)}`;
}

export function detectSecrets(text) {
  const findings = [];
  const lines = String(text).split(/\r?\n/);
  for (const rule of SCAN_RULES) {
    lines.forEach((line, i) => {
      if (isPlaceholderLine(line)) return;
      rule.regex.lastIndex = 0;
      const match = rule.regex.exec(line);
      if (match) {
        findings.push({
          rule: rule.id,
          description: rule.description,
          line: i + 1,
          match: maskSecret(match[0]),
          excerpt: line.trim().slice(0, 160),
        });
      }
    });
  }
  return findings;
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(abs, out);
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_EXT.has(ext)) continue;
      if (!TEXT_EXT.has(ext)) continue;
      out.push(abs);
    }
  }
}

export function scanRepository(repoRoot = root) {
  const files = [];
  walk(repoRoot, files);
  const findings = [];
  for (const file of files) {
    let content;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const finding of detectSecrets(content)) {
      findings.push({ file: path.relative(repoRoot, file), ...finding });
    }
  }
  return findings;
}

function main() {
  const findings = scanRepository(root);
  if (findings.length) {
    for (const f of findings) {
      console.error(`${f.file}:${f.line}: [${f.rule}] ${f.description}: ${f.match}`);
    }
    console.error(`\nsecret-scan: ${findings.length} potential secret(s) found. ` +
      '若为真实凭据，请先撤销并轮换，再从仓库移除。');
    process.exit(1);
  }
  console.log('secret-scan: clean (no high-confidence secret patterns)');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
