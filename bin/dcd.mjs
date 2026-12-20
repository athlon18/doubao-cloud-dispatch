#!/usr/bin/env node
// Legacy `dcd` compatibility alias: all cloud dispatch logic lives in doubao-ext.
import { runExt } from '../src/ext.mjs';

function translate(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'sessions') return ['--runtime', 'cloud', '--list-sessions', ...rest];
  if (cmd === 'devices') return ['--runtime', 'cloud', '--list-devices', ...rest];
  if (cmd !== 'ask') return null;
  const out = ['--runtime', 'cloud'];
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token === '-c' || token === '--conversation') {
      const value = rest[i + 1];
      i += 1;
      if (value && value !== 'last') out.push('--resume', value);
      continue;
    }
    // Legacy manual cursors are obsolete: CLI state handles them automatically.
    if (token === '--section' || token === '--last-index') { i += 1; continue; }
    if (token === '--raw' || token === '--quiet') continue;
    out.push(token);
  }
  return out;
}

const translated = translate(process.argv.slice(2));
if (!translated) {
  console.error('dcd 已并入 doubao-ext。请使用: doubao-ext --runtime cloud [--new|--resume <id>] [--json] "prompt"');
  process.exitCode = 2;
} else {
  runExt(translated).catch((error) => {
    console.error(`dcd: ${error.message}`);
    process.exitCode = 1;
  });
}