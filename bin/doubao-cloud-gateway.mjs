#!/usr/bin/env node
import fs from 'node:fs';
import { startGateway } from '../src/gateway/server.mjs';
import { gatewayConfig } from '../src/gateway/cloud.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`doubao-cloud-gateway — OpenAI Responses API gateway backed by the Doubao cloud runtime

Usage:
  doubao-cloud-gateway [--help] [--version]

Endpoints (default http://127.0.0.1:18787/v1):
  GET  /health
  GET  /v1/models
  POST /v1/responses      OpenAI Responses API (stream or non-stream)

Environment:
  HOST, PORT                     listen address (default 127.0.0.1:18787)
  DOUBAO_GATEWAY_API_KEY         bearer / x-api-key value; empty disables auth (localhost only)
  DOUBAO_GATEWAY_API_KEY_FILE    read the API key from a file instead
  DOUBAO_GATEWAY_MODEL / DCD_MODEL_KEY
                                 cloud model_item_key (default person-deepseek-v4-1-flash-261017)
  DOUBAO_GATEWAY_PROFILE         auto|desktop|mac|ios|android (default auto)
  DCD_FALLBACK_PROFILES          comma list used by auto profile
  DOUBAO_GATEWAY_TIMEOUT_SEC     upstream timeout seconds (default 600)
  DCD_COOKIE_FILE / DCD_COOKIE   cloud credentials (shared with dcd)
  DCD_STATE_FILE                 session state file (shared with dcd)
  DCD_DEVICE_ID / DCD_APP_ID     default work-task target device (not used for normal chat)
  DOUBAO_GATEWAY_DEBUG=1         log raw cloud replies
  DOUBAO_GATEWAY_DUMP_REQUEST=<path>
                                 dump the last incoming /v1/responses body (debug only)`);
  process.exit(0);
}
if (argv.includes('--version') || argv.includes('-v')) {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}

const cfg = gatewayConfig(process.env);
let server;
try {
  server = await startGateway({ cfg });
} catch (err) {
  console.error(`doubao-cloud-gateway: ${err?.message || err}`);
  process.exit(1);
}

async function shutdown(signal) {
  console.error(`doubao-cloud-gateway: received ${signal}, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
