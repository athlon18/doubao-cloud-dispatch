#!/usr/bin/env node
// 用法：npm run check:version 或 node scripts/check-version-drift.mjs [--json] [--accounts <path>] [--client-only]
// 版本态势覆盖 macOS / Windows / Android / iOS；--client-only 时跳过账号文件，仅检查四端客户端画像。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectVersionDrift } from '../src/cloud/version-drift.mjs';
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { recordOverviewEvents } from '../src/cloud/client-version-history.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const clientOnly = args.includes('--client-only');
let accountsPath = '';
const ai = args.indexOf('--accounts');
if (ai >= 0 && args[ai + 1]) accountsPath = args[ai + 1];

const configDir = process.env.DCD_CONFIG_DIR || path.join(process.env.HOME || os.homedir(), '.config', 'doubao-cloud-dispatch');
accountsPath = accountsPath || path.join(configDir, 'accounts.json');
let accounts = [];
if (!clientOnly) {
  try {
    const raw = JSON.parse(fs.readFileSync(accountsPath, 'utf8'));
    accounts = Array.isArray(raw?.accounts) ? raw.accounts : [];
  } catch (err) {
    console.error(`无法读取账号配置 ${accountsPath}: ${err?.message || err}`);
    console.error('如只检查本机四端客户端版本，请加 --client-only');
    process.exit(2);
  }
}
clearSamanthaRuntimeCache();
const result = detectVersionDrift({ accounts, env: process.env });
// 采集后把四端版本事件并入本地时间线（幂等），供后台态势面板/history 查询。
recordOverviewEvents(result.clientVersions, { env: process.env });
if (jsonMode) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`runtime_version=${result.runtime.version} source=${result.runtime.source}`);
  console.log(`accounts_checked=${result.accountsChecked} drifts=${result.drifts.length}`);
  const summary = result.clientVersions?.summary || {};
  console.log(`client_versions=${result.clientVersions?.schema || '-'} total=${summary.total ?? 0} detected=${summary.detected ?? 0} verified=${summary.verified ?? 0} candidate_unverified=${summary.candidateUnverified ?? 0} baseline=${summary.baselineOnly ?? 0} drifted=${summary.drifted ?? 0}`);
  for (const s of result.clientVersions?.surfaces || []) {
    const state = s.compatibility === 'verified' ? 'verified' : (s.compatibility === 'candidate_unverified' ? 'candidate_unverified' : 'baseline');
    console.log(`CLIENT ${s.surface} app=${s.appVersion} detected=${s.detected} source=${s.source} runtime=${s.runtimeVersion || '-'} signer=${s.signerVersion || '-'} status=${state} verification=${s.verification}${s.verifiedAt ? `@${s.verifiedAt}` : ''}`);
  }
  for (const d of result.drifts) {
    console.log(`DRIFT ${d.accountId || '-'} ${d.surface || '-'} ${d.field}: expected=${d.expected} actual=${d.actual}`);
  }
}
process.exit(result.ok ? 0 : 1);