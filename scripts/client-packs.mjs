#!/usr/bin/env node
// 客户端画像包（Client Profile Pack）CLI：多版本目录、能力/指纹查看、active 切换与回滚。
//   node scripts/client-packs.mjs list [--json] [--surface <surface>]
//   node scripts/client-packs.mjs show [packId] [--json] [--surface <surface>] [--require-capability <name>] [--capability-value <value>]
//   node scripts/client-packs.mjs activate <packId> [--surface <surface>] [--json] [--allow-deprecated]
//   node scripts/client-packs.mjs canary <packId> --percent <0-100> [--surface <surface>] [--json]
//   node scripts/client-packs.mjs rollback --surface <surface> [--json]
// 仅操作公开版本画像，不读取/输出 Cookie、device_id、iid、fp 等账号凭据。
import {
  getClientProfileCatalog,
  listClientProfilePacks,
  resolveClientProfilePack,
  activateClientProfilePack,
  rollbackClientProfilePack,
  setClientProfileCanary,
} from '../src/cloud/client-profile-pack.mjs';
import { normalizeVersionSurface } from '../src/cloud/client-version-baselines.mjs';

const argv = process.argv.slice(2);
const jsonMode = argv.includes('--json');
const flagValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '';
};
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    if (['--surface', '--require-capability', '--capability-value', '--percent'].includes(a)) i++;
    continue;
  }
  positional.push(a);
}
const sub = positional.shift() || 'list';
const surfaceArg = flagValue('--surface');
const capability = flagValue('--require-capability');
const capabilityValue = flagValue('--capability-value');
const percent = flagValue('--percent');

function printCatalog(catalog) {
  console.log(`schema=${catalog.schema} total=${catalog.summary.total} supported=${catalog.summary.supported} deprecated=${catalog.summary.deprecated} blocked=${catalog.summary.blocked} warnings=${catalog.summary.warnings}`);
  for (const s of catalog.surfaces) {
    const fp = s.activeFingerprint || {};
    console.log(`${s.surface}: active=${s.activePackId || '-'} source=${s.activeSource}${s.activeFallbackReason ? ` fallback=${s.activeFallbackReason}` : ''}${s.activeRequestedPackId ? ` requested=${s.activeRequestedPackId}` : ''} fingerprint=${fp.id || '-'}`);
    for (const p of s.packs || []) {
      const caps = Object.entries(p.capabilities || {}).map(([k, v]) => {
        if (v === true) return k;
        if (v && typeof v === 'object') {
          if (v.supported === false || v.enabled === false) return `${k}=off`;
          return Array.isArray(v.options) ? `${k}(${v.options.join('/')})` : k;
        }
        return '';
      }).filter(Boolean).join(',');
      const mark = p.id === s.activePackId ? '*' : ' ';
      console.log(`  ${mark} ${p.id} [${p.state}] fp=${p.fingerprintId || '-'} source=${p.source || '-'}${p.stateReason ? ` reason=${p.stateReason}` : ''}${caps ? ` caps=${caps}` : ''}`);
    }
  }
  for (const w of catalog.warnings || []) console.log(`  WARN ${w.code} ${w.ref || ''}: ${w.message || ''}`);
}

function runList() {
  if (surfaceArg && !normalizeVersionSurface(surfaceArg)) {
    console.error(`unsupported surface: ${surfaceArg}`);
    process.exit(2);
  }
  if (jsonMode) {
    console.log(JSON.stringify(surfaceArg ? listClientProfilePacks({ env: process.env, surface: surfaceArg }) : getClientProfileCatalog({ env: process.env }), null, 2));
    return;
  }
  if (surfaceArg) {
    const packs = listClientProfilePacks({ env: process.env, surface: surfaceArg });
    for (const p of packs) console.log(`${p.id} state=${p.state} fp=${p.fingerprint.id} source=${p.source}`);
    return;
  }
  printCatalog(getClientProfileCatalog({ env: process.env }));
}

function runShow() {
  const packId = positional[0] || '';
  const surface = surfaceArg || (packId.includes('@') ? packId.split('@')[0] : '');
  if (!surface) {
    console.error('usage: client-packs.mjs show [packId] --surface <surface> [--require-capability <name>]');
    process.exit(2);
  }
  const result = resolveClientProfilePack({
    env: process.env, surface, packId,
    capability, capabilityValue,
  });
  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exit(1);
    return;
  }
  if (!result.ok) {
    console.error(`${result.code}: ${result.reason || ''}${result.requestedPackId ? ` (${result.requestedPackId})` : ''}`);
    process.exit(1);
  }
  const p = result.pack;
  console.log(`pack=${p.id} state=${p.state} source=${p.source} selection=${result.selection.mode}${result.selection.fallbackReason ? ` fallback=${result.selection.fallbackReason}` : ''}`);
  console.log(`fingerprint=${p.fingerprint.id} algorithm=${p.fingerprint.algorithm}`);
  console.log(`version: app=${p.appVersion} build=${p.build || '-'} runtime=${p.runtimeVersion || '-'} chromium=${p.chromiumVersion || '-'} channel=${p.channel || '-'} signer=${p.signerProfile || '-'}@${p.signerVersion || '-'}`);
  console.log(`protocol: ${p.protocol.profile} ${p.protocol.transport} ${p.protocol.endpoint} signing=${p.protocol.signing}`);
  console.log(`capabilities=${JSON.stringify(p.capabilities)} requires=${JSON.stringify(p.requires)}`);
}

function runActivate() {
  const packId = positional[0] || '';
  if (!packId) {
    console.error('usage: client-packs.mjs activate <surface>@<version> [--surface <surface>] [--allow-deprecated]');
    process.exit(2);
  }
  const result = activateClientProfilePack({
    env: process.env, surface: surfaceArg, packId, allowDeprecated: argv.includes('--allow-deprecated'),
  });
  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`activated ${result.surface} -> ${result.activePackId} (previous=${result.previousPackId || '-'}) fingerprint=${result.fingerprint.id}`);
}

function runCanary() {
  const packId = positional[0] || '';
  if (!packId && !surfaceArg) {
    console.error('usage: client-packs.mjs canary <surface>@<version> --percent <0-100> [--surface <surface>]');
    process.exit(2);
  }
  const result = setClientProfileCanary({
    env: process.env, surface: surfaceArg, packId, percent: percent === '' ? 0 : Number(percent),
  });
  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (result.cleared) console.log(`cleared canary for ${result.surface}`);
  else console.log(`canary ${result.surface} -> ${result.canary.packId} ${result.canary.percent}% fingerprint=${result.fingerprint.id}`);
}

function runRollback() {
  if (!surfaceArg) {
    console.error('usage: client-packs.mjs rollback --surface <surface>');
    process.exit(2);
  }
  const result = rollbackClientProfilePack({ env: process.env, surface: surfaceArg });
  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`rolled back ${result.surface} -> ${result.activePackId} (previous=${result.previousPackId || '-'}) fingerprint=${result.fingerprint.id}`);
}

try {
  if (sub === 'list' || sub === 'status') runList();
  else if (sub === 'show') runShow();
  else if (sub === 'activate') runActivate();
  else if (sub === 'canary') runCanary();
  else if (sub === 'rollback') runRollback();
  else {
    console.error('usage: client-packs.mjs <list|show|activate|rollback> ...');
    process.exit(2);
  }
} catch (err) {
  console.error(`${err?.code ? `${err.code}: ` : ''}${err?.message || err}`);
  process.exit(1);
}
