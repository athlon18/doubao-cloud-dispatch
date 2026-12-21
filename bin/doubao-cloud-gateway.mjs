#!/usr/bin/env node
import fs from 'node:fs';
import { startGateway } from '../src/gateway/server.mjs';
import { gatewayConfig } from '../src/gateway/cloud.mjs';
import { createAdminStore } from '../src/admin/store.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`doubao-cloud-gateway — OpenAI Responses API gateway backed by the Doubao cloud runtime

Usage:
  doubao-cloud-gateway [--help] [--version]

Endpoints (default http://127.0.0.1:18787):
  GET  /health
  GET  /admin                    built-in admin console (accounts, keys, config, status, test)
  GET  /v1/models
  POST /v1/responses             OpenAI Responses API (stream or non-stream)
  POST /v1/chat/completions      OpenAI Chat Completions API (stream or non-stream)
  POST /v1/messages              Anthropic Messages API (stream or non-stream)

First run:
  dcd setup                      generate local config, admin token and optional files

Configuration:
  ~/.config/doubao-cloud-dispatch/config.json    gateway + admin settings (or DCD_CONFIG_DIR)
  ~/.config/doubao-cloud-dispatch/accounts.json  Doubao account cookie pool
  ~/.config/doubao-cloud-dispatch/keys.json      gateway API keys
  Legacy DOUBAO_GATEWAY_* / DCD_* environment variables remain supported as fallbacks.`);
  process.exit(0);
}
if (argv.includes('--version') || argv.includes('-v')) {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}

const adminStore = createAdminStore({ env: process.env });
const envCfg = gatewayConfig(process.env);
const cfg = adminStore.hasStoredConfig()
  ? { ...envCfg, ...adminStore.getGatewayConfig() }
  : envCfg;
let server;
try {
  server = await startGateway({ cfg, adminStore });
} catch (err) {
  console.error(`doubao-cloud-gateway: ${err?.message || err}`);
  process.exit(1);
}

async function shutdown(signal) {
  console.error(`doubao-cloud-gateway: received ${signal}, shutting down`);
  server.stopAutoCheckin?.();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
