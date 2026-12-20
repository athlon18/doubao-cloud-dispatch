#!/usr/bin/env node
// `dcd` 兼容别名：云派单逻辑在 doubao-ext；official 子命令转到官方 CLI 治理模块。
import { runExt } from '../src/ext.mjs';
import { runOfficialCli } from '../src/official/cli.mjs';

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

if (process.argv[2] === 'official') {
  runOfficialCli(process.argv.slice(3)).then((code) => {
    process.exitCode = code ?? 0;
  }).catch((error) => {
    console.error(`dcd official: ${error.message}`);
    process.exitCode = 1;
  });
} else {
  const translated = translate(process.argv.slice(2));
  if (!translated) {
    console.error('dcd 用法: dcd ask ... | devices | sessions | official <status|check|update|restart|guard>');
    process.exitCode = 2;
  } else {
    runExt(translated).catch((error) => {
      console.error(`dcd: ${error.message}`);
      process.exitCode = 1;
    });
  }
}