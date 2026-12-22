#!/usr/bin/env node
// 本机官方客户端盘点：只读取版本与资源类别，不输出 Cookie / device_id / 设备路径。
// 用法：node scripts/desktop-client-inventory.mjs [--surface windows-client|mac-client|android|ios]
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { getDesktopAdapterOverview } from '../src/cloud/desktop-adapters.mjs';
import { getClientVersionOverview, normalizeVersionSurface } from '../src/cloud/client-versions.mjs';

function optionValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? String(argv[i + 1]).trim().toLowerCase() : '';
}

const requested = optionValue(process.argv.slice(2), '--surface');
const normalizedSurface = requested ? normalizeVersionSurface(requested) : '';
if (requested && !normalizedSurface) {
  console.error('usage: node scripts/desktop-client-inventory.mjs [--surface windows-client|mac-client|android|ios]');
  process.exit(2);
}

clearSamanthaRuntimeCache();
const overview = getDesktopAdapterOverview({ env: process.env });
const adapters = overview.adapters.filter((a) => !normalizedSurface || a.surface === normalizedSurface);
const clientVersions = getClientVersionOverview({
  env: process.env,
  surfaces: normalizedSurface ? [normalizedSurface] : undefined,
});
const report = {
  ok: true,
  generatedAt: new Date().toISOString(),
  hostPlatform: process.platform,
  adapters: adapters.map((a) => ({
    surface: a.surface,
    label: a.label,
    channel: a.channel,
    endpoint: a.endpoint,
    transport: a.transport,
    profile: a.profile,
    baseline: a.baseline,
    effective: a.effective,
    localBuild: a.localBuild,
    verification: a.verification,
  })),
  clientVersions: {
    schema: clientVersions.schema,
    summary: clientVersions.summary,
    drifts: clientVersions.drifts,
    surfaces: clientVersions.surfaces,
  },
};
console.log(JSON.stringify(report, null, 2));