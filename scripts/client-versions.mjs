#!/usr/bin/env node
// 跨端客户端版本态势（macOS / Windows / Android / iOS）：
//   node scripts/client-versions.mjs [status] [--json] [--surface mac-client|windows-client|android|ios]
//   node scripts/client-versions.mjs history [--json] [--surface ...]
//   node scripts/client-versions.mjs diff [--json] [--surface ...]
// 仅输出公开版本元数据与漂移/协议差异，不输出 Cookie/device_id/iid/fp/本机路径。
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import {
  CLIENT_VERSION_BASELINES,
  getClientVersion,
  getClientVersionOverview,
  normalizeVersionSurface,
  diffClientVersions,
} from '../src/cloud/client-versions.mjs';
import {
  getVersionTimeline,
  queryVersionHistory,
  recordOverviewEvents,
} from '../src/cloud/client-version-history.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const sub = args.find((a) => !a.startsWith('--')) || 'status';
let surface = '';
const si = args.indexOf('--surface');
if (si >= 0 && args[si + 1]) {
  surface = normalizeVersionSurface(args[si + 1]);
  if (!surface) {
    console.error('usage: node scripts/client-versions.mjs [status|history|diff] [--json] [--surface mac-client|windows-client|android|ios]');
    process.exit(2);
  }
}

clearSamanthaRuntimeCache();

function baselineSnapshot(surfaceName) {
  const b = CLIENT_VERSION_BASELINES[surfaceName];
  if (!b) return null;
  return {
    surface: surfaceName,
    appVersion: b.appVersion,
    build: b.build,
    versionCode: b.versionCode,
    runtimeVersion: b.runtimeVersion,
    chromiumVersion: b.chromiumVersion,
    channel: b.channel,
    signerProfile: b.signerProfile,
    signerVersion: b.signerVersion,
    protocol: {
      profile: b.protocolProfile,
      endpoint: b.endpoint,
      transport: b.transport,
      signing: b.signing,
    },
  };
}

function runStatus() {
  const overview = getClientVersionOverview({ env: process.env, surfaces: surface ? [surface] : undefined });
  // 采集后派生版本事件并落盘（幂等，同端同版本同类型不重复追加）。
  recordOverviewEvents(overview, { env: process.env });
  if (jsonMode) {
    console.log(JSON.stringify(overview, null, 2));
    return;
  }
  console.log(`schema=${overview.schema} surfaces=${overview.summary.total} detected=${overview.summary.detected} verified=${overview.summary.verified} candidate_unverified=${overview.summary.candidateUnverified} baseline=${overview.summary.baselineOnly} drifted=${overview.summary.drifted}`);
  for (const s of overview.surfaces) {
    const ver = s.compatibility === 'verified' ? 'verified'
      : (s.compatibility === 'candidate_unverified' ? 'candidate_unverified' : 'baseline');
    const runtime = s.surface === 'mac-client' || s.surface === 'windows-client'
      ? ` runtime=${s.runtimeVersion || '-'} (${s.runtimeSource || '-'})`
      : ` signer=${s.signerProfile || '-'}@${s.signerVersion || '-'}`;
    const packInfo = s.clientPack ? ` pack=${s.clientPack.id} fingerprint=${s.clientPack.fingerprint?.id || '-'} packSource=${s.clientPack.selection?.mode || '-'}` : '';
    console.log(`${s.surface}: app=${s.appVersion} detected=${s.detected} source=${s.source}${runtime} status=${ver} verification=${s.verification}${s.verifiedAt ? `@${s.verifiedAt}` : ''}${packInfo}`);
    for (const f of s.drift?.fields || []) {
      console.log(`  DRIFT ${f.field}: baseline=${f.expected} actual=${f.actual} severity=${f.severity || 'medium'}`);
    }
  }
  console.log(`client_drifts=${overview.drifts.length}`);
}

function runHistory() {
  const overview = getClientVersionOverview({ env: process.env, surfaces: surface ? [surface] : undefined });
  const timeline = getVersionTimeline({ env: process.env, accounts: [], snapshots: overview.surfaces });
  if (jsonMode) {
    console.log(JSON.stringify(timeline, null, 2));
    return;
  }
  for (const [name, t] of Object.entries(timeline.surfaces)) {
    console.log(`${name}: current=${t.currentVersion || '-'} candidate=${t.candidateVersion || '-'} accounts=${t.activeAccounts} adapt=${t.adaptationDuration || '—'} verification=${t.verification || '-'}`);
    for (const e of t.recentEvents.slice(0, 3)) {
      console.log(`  EVENT ${e.at} ${e.type} app=${e.appVersion || '-'}${e.note ? ` note=${e.note}` : ''}`);
    }
  }
}

function runDiff() {
  const surfaces = surface ? [surface] : Object.keys(CLIENT_VERSION_BASELINES);
  const report = surfaces.map((name) => {
    const prev = baselineSnapshot(name);
    const curr = getClientVersion(name, { env: process.env });
    const diff = diffClientVersions(prev, curr);
    return { surface: name, baseline: prev, current: curr, diff };
  });
  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  for (const r of report) {
    const d = r.diff;
    console.log(`${r.surface}: impact=${d.impact} changed=${d.changes.length > 0} protocolImpact=${d.protocol.impact} protocolFindings=${d.protocol.findings.length}`);
    for (const c of d.changes) {
      console.log(`  FIELD ${c.field}: ${c.from || '-'} -> ${c.to || '-'} severity=${c.severity}`);
    }
    for (const f of d.protocol.findings) {
      console.log(`  PROTO ${f.area}/${f.op} ${f.key}: ${f.from || '-'} -> ${f.to || '-'} severity=${f.severity}`);
    }
  }
}

if (sub === 'history') runHistory();
else if (sub === 'diff') runDiff();
else runStatus();
