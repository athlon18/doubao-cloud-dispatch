#!/usr/bin/env node
// 本机官方桌面客户端盘点：只读取版本与资源类别，不输出 Cookie / device_id / 设备路径。
// 用法：node scripts/desktop-client-inventory.mjs [--surface windows-client|mac-client]
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { getDesktopAdapterOverview } from '../src/cloud/desktop-adapters.mjs';

function optionValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? String(argv[i + 1]).trim().toLowerCase() : '';
}

const requested = optionValue(process.argv.slice(2), '--surface');
if (requested && !['windows-client', 'mac-client'].includes(requested)) {
  console.error('usage: node scripts/desktop-client-inventory.mjs [--surface windows-client|mac-client]');
  process.exit(2);
}

clearSamanthaRuntimeCache();
const overview = getDesktopAdapterOverview({ env: process.env });
const adapters = overview.adapters.filter((a) => !requested || a.surface === requested);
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
};
console.log(JSON.stringify(report, null, 2));
