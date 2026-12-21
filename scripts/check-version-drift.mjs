#!/usr/bin/env node
// 用法：npm run check:version 或 node scripts/check-version-drift.mjs [--json] [--accounts <path>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectVersionDrift } from '../src/cloud/version-drift.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
let accountsPath = '';
const ai = args.indexOf('--accounts');
if (ai >= 0 && args[ai + 1]) accountsPath = args[ai + 1];

const configDir = process.env.DCD_CONFIG_DIR || path.join(process.env.HOME || os.homedir(), '.config', 'doubao-cloud-dispatch');
accountsPath = accountsPath || path.join(configDir, 'accounts.json');
let accounts = [];
try {
  const raw = JSON.parse(fs.readFileSync(accountsPath, 'utf8'));
  accounts = Array.isArray(raw?.accounts) ? raw.accounts : [];
} catch (err) {
  console.error(`无法读取账号配置 ${accountsPath}: ${err?.message || err}`);
  process.exit(2);
}
const result = detectVersionDrift({ accounts, env: process.env });
if (jsonMode) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`runtime_version=${result.runtime.version} source=${result.runtime.source}${result.runtime.path ? ` path=${result.runtime.path}` : ''}`);
  console.log(`accounts_checked=${result.accountsChecked} drifts=${result.drifts.length}`);
  for (const d of result.drifts) {
    console.log(`DRIFT ${d.accountId || '-'} ${d.surface || '-'} ${d.field}: expected=${d.expected} actual=${d.actual}`);
  }
}
process.exit(result.ok ? 0 : 1);
