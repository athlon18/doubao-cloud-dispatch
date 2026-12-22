#!/usr/bin/env node
// 跨端客户端版本态势（macOS / Windows / Android / iOS）：
//   node scripts/client-versions.mjs [--json] [--surface mac-client|windows-client|android|ios]
// 仅输出公开版本元数据与漂移状态，不输出 Cookie/device_id/本机路径。
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { getClientVersionOverview, normalizeVersionSurface } from '../src/cloud/client-versions.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
let surface = '';
const si = args.indexOf('--surface');
if (si >= 0 && args[si + 1]) {
  surface = normalizeVersionSurface(args[si + 1]);
  if (!surface) {
    console.error('usage: node scripts/client-versions.mjs [--json] [--surface mac-client|windows-client|android|ios]');
    process.exit(2);
  }
}

clearSamanthaRuntimeCache();
const overview = getClientVersionOverview({ env: process.env, surfaces: surface ? [surface] : undefined });

if (jsonMode) {
  console.log(JSON.stringify(overview, null, 2));
} else {
  console.log(`schema=${overview.schema} surfaces=${overview.summary.total} detected=${overview.summary.detected} verified=${overview.summary.verified} candidate_unverified=${overview.summary.candidateUnverified} baseline=${overview.summary.baselineOnly} drifted=${overview.summary.drifted}`);
  for (const s of overview.surfaces) {
    const ver = s.compatibility === 'verified' ? 'verified'
      : (s.compatibility === 'candidate_unverified' ? 'candidate_unverified' : 'baseline');
    const runtime = s.surface === 'mac-client' || s.surface === 'windows-client'
      ? ` runtime=${s.runtimeVersion || '-'} (${s.runtimeSource || '-'})`
      : ` signer=${s.signerProfile || '-'}@${s.signerVersion || '-'}`;
    console.log(`${s.surface}: app=${s.appVersion} detected=${s.detected} source=${s.source}${runtime} status=${ver} verification=${s.verification}${s.verifiedAt ? `@${s.verifiedAt}` : ''}`);
    for (const f of s.drift?.fields || []) {
      console.log(`  DRIFT ${f.field}: baseline=${f.expected} actual=${f.actual} severity=${f.severity || 'medium'}`);
    }
  }
  console.log(`client_drifts=${overview.drifts.length}`);
}