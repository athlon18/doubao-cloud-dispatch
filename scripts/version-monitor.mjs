#!/usr/bin/env node
// 版本巡检 CLI：npm run version:monitor:status [-- --json] / npm run version:monitor:check [-- --json]
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { summarizeAccountAvailability } from '../src/gateway/account-health.mjs';
import { getDesktopAdapterOverview } from '../src/cloud/desktop-adapters.mjs';
import { createVersionMonitor } from '../src/gateway/version-monitor.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage:
  npm run version:monitor:status [-- --json]
  npm run version:monitor:check [-- --json]

Environment:
  DCD_CONFIG_DIR                       config directory (default ~/.config/doubao-cloud-dispatch)
  DCD_VERSION_MONITOR_ENABLED          true/false (default true)
  DCD_VERSION_MONITOR_INTERVAL_SEC     default 1800
  DCD_VERSION_MONITOR_JITTER_SEC       default 30
  DCD_VERSION_MONITOR_COOLDOWN_SEC     default 1800
  DCD_VERSION_MONITOR_STARTUP_DELAY_SEC default 60
  DCD_VERSION_MONITOR_STATE_FILE       default <configDir>/version-monitor.json`);
  process.exit(0);
}

const jsonMode = argv.includes('--json');
const action = argv.find((a) => !a.startsWith('-')) || 'status';
if (!['status', 'check'].includes(action)) {
  console.error(`unknown action: ${action} (expected status or check)`);
  process.exit(2);
}

function buildLocalGatewayHealth(store) {
  const availability = summarizeAccountAvailability(store);
  const live = store.getGatewayConfig();
  const usable = availability.usable || 0;
  const total = availability.total || 0;
  const status = usable > 0 ? 'ok' : (total === 0 ? 'no_accounts' : 'all_accounts_unavailable');
  return {
    ok: usable > 0,
    status,
    model: live.defaultModel || '',
    profile: live.profile || 'auto',
    routingStrategy: live.routingStrategy || 'round_robin',
    protocols: ['openai-responses', 'openai-chat-completions', 'anthropic-messages'].filter((p) => {
      if (p === 'openai-responses') return live.enableResponses !== false;
      if (p === 'openai-chat-completions') return live.enableChatCompletions !== false;
      return live.enableAnthropic !== false;
    }),
  };
}

function printSummary(data) {
  const cfg = data.config || {};
  const last = data.lastCheck || {};
  const snap = data.snapshot || null;
  const accounts = snap?.accounts || null;
  console.log(`version-monitor: enabled=${cfg.enabled} interval=${cfg.intervalSec}s jitter=${cfg.jitterSec}s cooldown=${cfg.cooldownSec}s startupDelay=${cfg.startupDelaySec}s`);
  console.log(`lastCheck=${last.at || 'never'} reason=${last.reason || '-'} checks=${last.checkCount || 0} durationMs=${last.durationMs || 0}`);
  if (snap) {
    console.log(`gatewayVersion=${snap.gatewayVersion || '-'} health=${snap.gateway?.status || 'unknown'} accounts=${accounts ? `${accounts.usable}/${accounts.total}` : '-'}`);
  }
  const drifts = Array.isArray(data.drifts) ? data.drifts : [];
  const changes = Array.isArray(data.changes) ? data.changes : [];
  console.log(`drifts=${drifts.length} changes=${changes.length} alertsActive=${data.alerts ? (Array.isArray(data.alerts.active) ? data.alerts.active.length : 0) : 0}`);
  for (const d of drifts) console.log(`DRIFT ${d.key}: ${d.message}`);
  for (const c of changes) console.log(`CHANGE ${c.key}: ${c.from ?? '—'} -> ${c.to ?? '—'}`);
  if (Array.isArray(data.alerts)) {
    for (const a of data.alerts) console.log(`ALERT ${a.key}: ${a.message}`);
    if (data.suppressedAlerts) console.log(`suppressedAlerts=${data.suppressedAlerts}`);
  }
}

try {
  const env = process.env;
  const store = createAdminStore({ env });
  const configDir = store.configDir;
  const stateFile = store.paths?.versionMonitor || path.join(configDir, 'version-monitor.json');
  const monitor = createVersionMonitor({
    env,
    configDir,
    stateFile,
    logger: { warn: (m) => console.error(m), info: () => {}, error: (m) => console.error(m) },
    getGatewayHealth: () => buildLocalGatewayHealth(store),
    getAccountSummary: () => summarizeAccountAvailability(store),
    getAdapters: () => getDesktopAdapterOverview({ env }),
  });

  if (action === 'status') {
    const status = monitor.getStatus();
    if (jsonMode) console.log(JSON.stringify(status, null, 2));
    else printSummary(status);
  } else {
    const result = await monitor.checkNow('cli');
    if (jsonMode) console.log(JSON.stringify(result, null, 2));
    else printSummary(result);
  }
} catch (err) {
  console.error(`version-monitor: ${err?.message || err}`);
  process.exit(2);
}