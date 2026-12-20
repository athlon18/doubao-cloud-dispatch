#!/usr/bin/env node

import { runExt } from '../src/ext.mjs';

runExt(process.argv.slice(2)).catch((error) => {
  console.error(`doubao-ext: ${error.message}`);
  process.exitCode = 1;
});
