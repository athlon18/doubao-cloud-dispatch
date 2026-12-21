#!/usr/bin/env node
// 测试用子进程：验证冷却台账跨进程锁。
import { markProfileRateLimited, withRateLimitLock } from '../../src/cloud/rate-limit-lock.mjs';

const [mode, file, arg, extra] = process.argv.slice(2);
if (mode === 'hold') {
  const holdMs = Number(arg) || 300;
  withRateLimitLock(file, () => {
    process.stdout.write('LOCKED\n');
    const sab = new SharedArrayBuffer(4);
    Atomics.wait(new Int32Array(sab), 0, 0, holdMs);
  });
  process.stdout.write('RELEASED\n');
} else if (mode === 'mark') {
  markProfileRateLimited(arg, { code: 710022002, kind: 'rate_limit', message: 'rate limited' }, {
    file,
    now: Number(extra) || 1000000,
    cooldownMs: 60000,
  });
  process.stdout.write('MARKED\n');
} else {
  console.error('unknown mode');
  process.exit(2);
}