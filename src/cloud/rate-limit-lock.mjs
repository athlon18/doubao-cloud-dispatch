// 冷却台账跨进程锁与最小写入辅助。
// 独立成轻量模块，避免测试子进程/CLI 为了拿锁被动加载 signer→jsdom 重依赖（Windows 冷启动可达数秒）。
import fs from 'node:fs';
import path from 'node:path';
import { riskMarkBlock } from './risk-ledger.mjs';

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, Math.max(1, Math.round(ms)));
}

/**
 * 冷却台账跨进程互斥：加载/修改/临时文件+rename 必须串行，
 * 否则并发的 desktop / ios 限流会把对方刚写的 profile 覆盖掉。
 */
export function withRateLimitLock(file, fn, { timeoutMs = 5000, staleMs = 15000 } = {}) {
  const lockFile = `${file}.lock`;
  const started = Date.now();
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let fd = null;
  fs.mkdirSync(path.dirname(lockFile), { recursive: true, mode: 0o700 });
  for (;;) {
    try {
      fd = fs.openSync(lockFile, 'wx', 0o600);
      try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token })); } catch { /* ignore */ }
      break;
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
      try {
        const st = fs.statSync(lockFile);
        let stale = Date.now() - st.mtimeMs > staleMs;
        if (!stale) {
          try {
            const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
            if (raw?.pid && raw.pid !== process.pid) {
              try { process.kill(Number(raw.pid), 0); } catch (pe) {
                if (pe?.code === 'ESRCH') stale = true;
              }
            }
          } catch { /* 锁文件尚未写完或损坏，按 mtime 判断 */ }
        }
        if (stale) { try { fs.unlinkSync(lockFile); } catch { /* ignore */ } continue; }
      } catch { /* 锁刚被释放，重试 */ }
      if (Date.now() - started > timeoutMs) throw new Error(`rate-limit ledger lock timeout: ${lockFile}`);
      sleepSync(8 + Math.floor(Math.random() * 17));
    }
  }
  try {
    return fn();
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    try {
      const raw = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (raw?.token === token) fs.unlinkSync(lockFile);
    } catch { /* 锁已被陈旧回收，不误删新持有者的锁 */ }
  }
}

export function markProfileRateLimited(profile, info, {
  file, now = Date.now(), cooldownMs, accountId = '', env = process.env, cooldownSec = 0,
  scope = '', channel = '', key = '',
} = {}) {
  return withRateLimitLock(file, () => riskMarkBlock(file, {
    profile, info, now, cooldownMs, accountId, env, cooldownSec, scope, channel, key,
  }));
}