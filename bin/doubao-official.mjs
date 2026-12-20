#!/usr/bin/env node
import { runOfficialCli } from '../src/official/cli.mjs';

runOfficialCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code ?? 0;
}).catch((error) => {
  console.error(`doubao-official: ${error.message}`);
  process.exitCode = 1;
});