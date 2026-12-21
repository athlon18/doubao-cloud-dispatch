import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  dispatchWithFallback, probeCloudProfiles, collectCloudStatus, markProfileRateLimited,
  loadRateLimitState, clearProfileBlock, CloudFailoverError, CLOUD_RECEIPT_SCHEMA_VERSION,
  normalizeCloudAttempts, withRateLimitLock,
} from '../src/cloud/failover.mjs';
import {
  saveMobileOfflineBundle, loadMobileOfflineBundle, dispatchMobileOffline, mobileBundleLifecycle,
  parseBundleDateMs,
} from '../src/cloud/mobile-offline.mjs';
import { redactSensitiveText, redactDeep, REDACTED } from '../src/cloud/redact.mjs';
import { buildBundleFromCapture } from '../scripts/import-mobile-offline.mjs';
import { parseExtArgs } from '../src/ext.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'rate-limit-child.mjs');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-p1-'));
}

function waitForLine(child, needle, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let buf = '';
    let err = '';
    const onErr = (chunk) => { err += chunk.toString(); };
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.stderr?.off('data', onErr);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timeout waiting for ${needle}: stdout=${JSON.stringify(buf)} stderr=${JSON.stringify(err.slice(-1000))}`));
    }, timeoutMs);
    const onData = (chunk) => {
      buf += chunk.toString();
      if (buf.includes(needle)) {
        cleanup();
        resolve(buf);
      }
    };
    child.stdout.on('data', onData);
    child.stderr?.on('data', onErr);
    child.once('error', (e) => { cleanup(); reject(e); });
  });
}

function runChild(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [FIXTURE, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, out, err }));
  });
}

test('rate-limit ledger：跨进程锁串行化读改写，并发 mark 不丢 profile', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'rate-limit.json');
  const holder = spawn(process.execPath, [FIXTURE, 'hold', file, '350'], { stdio: ['ignore', 'pipe', 'pipe'] });
  await waitForLine(holder, 'LOCKED\n');
  const started = Date.now();
  markProfileRateLimited('ios', { code: 710022002, kind: 'rate_limit', message: 'limited' }, { file, now: 1000000, cooldownMs: 60000 });
  const waited = Date.now() - started;
  assert.equal(waited >= 250, true, `mark should wait for external lock, waited=${waited}ms`);
  await new Promise((resolve, reject) => holder.once('close', (code) => code === 0 ? resolve() : reject(new Error(`holder exit ${code}`))));
  assert.equal(fs.existsSync(`${file}.lock`), false);

  const profiles = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'];
  const results = await Promise.all(profiles.map((p) => runChild(['mark', file, p, '2000000'])));
  for (const r of results) assert.equal(r.code, 0, r.err);
  const state = loadRateLimitState(file);
  for (const p of profiles) assert.equal(Boolean(state.profiles[p]), true, `missing ${p}`);
  assert.equal(state.profiles.ios.blockedUntil, 1060000);
  clearProfileBlock('ios', { file });
  assert.equal('ios' in loadRateLimitState(file).profiles, false);
});

test('bundle lifecycle：expiresAt 过期包拒绝加载与派发，status 提示年龄与 0600 权限', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'ios.json');
  const rl = path.join(dir, 'rate-limit.json');
  const now = 1797660000000;
  const base = {
    version: 1,
    profile: 'ios',
    headers: { Cookie: 'sessionid=fixture', 'X-Tt-Token': 'ticket-fixture' },
    ticketGuard: { hmacKeyB64: Buffer.alloc(32, 7).toString('base64'), tsSignRee: 'ts.1.' + 'a'.repeat(128) },
  };
  saveMobileOfflineBundle({
    ...base,
    capturedAt: new Date(now - 3 * 86400000).toISOString(),
    expiresAt: new Date(now - 1000).toISOString(),
  }, { file });
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777), 0o600);
  assert.throws(
    () => loadMobileOfflineBundle('ios', { file, now }),
    (e) => e.code === 'MOBILE_OFFLINE_PROFILE_EXPIRED' && /expiresAt/u.test(e.message),
  );
  await assert.rejects(
    dispatchMobileOffline('ios', { text: 'probe', file, now }),
    (e) => e.code === 'MOBILE_OFFLINE_PROFILE_EXPIRED',
  );
  const env = { ...process.env, DCD_IOS_OFFLINE_PROFILE: file };
  let status = collectCloudStatus({ clientProfile: 'ios', env, rateLimitFile: rl, now });
  assert.equal(status.schemaVersion, CLOUD_RECEIPT_SCHEMA_VERSION);
  let ios = status.profiles.find((p) => p.profile === 'ios');
  assert.equal(ios.ready, false);
  assert.equal(ios.availableNow, false);
  assert.deepEqual(ios.issues, ['MOBILE_OFFLINE_PROFILE_EXPIRED']);
  assert.equal(ios.checks.bundle.expired, true);
  if (process.platform !== 'win32') {
    assert.equal(ios.checks.bundle.mode, '600');
    assert.equal(ios.checks.bundle.permissionsOk, true);
  }
  assert.equal(ios.checks.bundle.ageDays, 3);

  // 有效包 + 权限过宽：仍可用但状态给出明确 warning
  saveMobileOfflineBundle({
    ...base,
    capturedAt: new Date(now - 2 * 86400000).toISOString(),
    expiresAt: new Date(now + 3600000).toISOString(),
  }, { file });
  fs.chmodSync(file, 0o644);
  status = collectCloudStatus({ clientProfile: 'ios', env, rateLimitFile: rl, now });
  ios = status.profiles.find((p) => p.profile === 'ios');
  assert.equal(ios.ready, true);
  assert.equal(ios.availableNow, true);
  if (process.platform !== 'win32') {
    assert.equal(ios.checks.bundle.mode, '644');
    assert.equal(ios.checks.bundle.permissionsOk, false);
    assert.equal(ios.warnings.includes('bundle_permissions_not_0600'), true);
  }
  assert.equal(ios.checks.bundle.ageDays, 2);

  // 超过 7 天的快照提示 stale，但未过期仍可用
  saveMobileOfflineBundle({
    ...base,
    capturedAt: new Date(now - 9 * 86400000).toISOString(),
  }, { file });
  fs.chmodSync(file, 0o600);
  status = collectCloudStatus({ clientProfile: 'ios', env, rateLimitFile: rl, now });
  ios = status.profiles.find((p) => p.profile === 'ios');
  assert.equal(ios.ready, true);
  assert.equal(ios.warnings.includes('bundle_snapshot_stale'), true);

  // 非法时间元数据：load 校验拒绝
  fs.writeFileSync(file, JSON.stringify({ ...base, capturedAt: 'not-a-date' }) + '\n', { mode: 0o600 });
  assert.throws(
    () => loadMobileOfflineBundle('ios', { file, now }),
    (e) => e.code === 'MOBILE_OFFLINE_PROFILE_INVALID',
  );
  fs.writeFileSync(file, JSON.stringify({ ...base, capturedAt: '2026-01-02T00:00:00Z', expiresAt: '2026-01-01T00:00:00Z' }) + '\n', { mode: 0o600 });
  assert.throws(
    () => loadMobileOfflineBundle('ios', { file, now }),
    (e) => e.code === 'MOBILE_OFFLINE_PROFILE_INVALID',
  );
  assert.equal(parseBundleDateMs('1797660000000'), 1797660000000);
  assert.equal(parseBundleDateMs('1797660000'), 1797660000000);
  const lc = mobileBundleLifecycle({ capturedAt: now - 1000, expiresAt: now + 1000 }, { now });
  assert.equal(lc.expired, false);
  assert.equal(lc.ageDays, 0);
});

test('import capture：默认写入 capturedAt，并支持 expiresAt / ttl-days 元数据', () => {
  const capture = {
    url: 'https://api-normal.doubao.com/chat/completion?uid=1&device_id=2&iid=3&klink_egdi=k&flow_process_id=4',
    headers: { Cookie: 'sessionid=x' },
  };
  const fixedNow = Date.parse('2026-12-19T12:00:00.000Z');
  const bundle = buildBundleFromCapture({ profile: 'android', capture, now: fixedNow, ttlDays: 2 });
  assert.equal(bundle.capturedAt, '2026-12-19T12:00:00.000Z');
  assert.equal(bundle.expiresAt, '2026-12-21T12:00:00.000Z');
  const explicit = buildBundleFromCapture({
    profile: 'android', capture,
    capturedAt: '2026-12-18T00:00:00.000Z', expiresAt: '2026-12-20T00:00:00.000Z',
  });
  assert.equal(explicit.expiresAt, '2026-12-20T00:00:00.000Z');
});

test('redaction：统一抹掉 Cookie / x-tt-token / ticket / sessionid，保留错误码', () => {
  const raw = 'body={"Cookie":"sessionid=abc; sid_tt=def","x-tt-token":"tok123","ticket":"tkt999","error_code":710022004}';
  const out = redactSensitiveText(raw);
  assert.equal(/abc|def|tok123|tkt999/u.test(out), false, out);
  assert.equal(out.includes(REDACTED), true);
  assert.equal(out.includes('710022004'), true);
  const header = redactSensitiveText('Cookie: sessionid=abc; sid_tt=def\nUser-Agent: x');
  assert.equal(header.includes('abc'), false);
  assert.equal(header.includes('User-Agent: x'), true);
  const url = redactSensitiveText('https://x/y?sessionid=abc&a=1&token=zzz');
  assert.equal(url.includes('abc') || url.includes('zzz'), false, url);
  assert.equal(url.includes('[REDACTED]]'), false, url);
  const deep = redactDeep({ Cookie: 'sessionid=abc', nested: { 'x-tt-token': 'tok' }, text: 'ticket=hey' });
  assert.equal(deep.Cookie, REDACTED);
  assert.equal(deep.nested['x-tt-token'], REDACTED);
  assert.equal(deep.text.includes('hey'), false);
});

test('error redaction + normalized attempts：失败回执脱敏且带耗时/摘要字段', async () => {
  const dir = tmpDir();
  const rateLimitFile = path.join(dir, 'rl.json');
  const secretErr = new Error('upstream failed body={"Cookie":"sessionid=super-secret","x-tt-token":"tok-secret","ticket":"tkt-secret"} code=710022004');
  await assert.rejects(
    dispatchWithFallback({
      text: 'probe', clientProfile: 'desktop', fallbackProfiles: undefined, env: {}, rateLimitFile,
      now: 5000000, timeoutSec: 10, noCooldown: true,
      dispatchImpl: async () => { throw secretErr; },
    }),
    (e) => {
      assert.equal(e instanceof CloudFailoverError, true);
      assert.equal(/super-secret|tok-secret|tkt-secret/u.test(e.message), false, e.message);
      assert.equal(/super-secret|tok-secret|tkt-secret/u.test(JSON.stringify(e.attempts)), false);
      assert.equal(e.attempts[0].status, 'failed');
      assert.equal(typeof e.attempts[0].durationMs, 'number');
      assert.equal(e.attempts[0].code, 710022004);
      assert.equal(e.attempts[0].error.includes(REDACTED), true);
      return true;
    },
  );
  const norm = normalizeCloudAttempts([{ profile: 'ios', status: 'failed', durationMs: 12.7, error: 'x-tt-token: leak' }]);
  assert.equal(norm[0].durationMs, 13);
  assert.equal(norm[0].error.includes('leak'), false);
});

test('probeCloudProfiles：显式逐通道探测、记录耗时与限流冷却，不因首个失败短路', async () => {
  const dir = tmpDir();
  const rateLimitFile = path.join(dir, 'rl.json');
  const env = { ...process.env, HOME: dir, DCD_RATE_LIMIT_FILE: rateLimitFile };
  delete env.DCD_IOS_OFFLINE_PROFILE; delete env.DCD_ANDROID_OFFLINE_PROFILE; delete env.DCD_MOBILE_OFFLINE_PROFILE;
  delete env.DCD_IOS_BRIDGE_CMD; delete env.DCD_ANDROID_BRIDGE_CMD; delete env.DCD_MOBILE_BRIDGE_CMD;
  let desktopCalls = 0;
  let iosCalls = 0;
  let androidCalls = 0;
  const first = await probeCloudProfiles({
    profiles: ['desktop', 'ios', 'android'], text: 'ping', timeoutSec: 5, env, rateLimitFile, now: 6000000,
    dispatchImpl: async () => {
      desktopCalls += 1;
      throw new Error('710022004 decision verify Cookie: sessionid=probe-secret');
    },
    offlineImpl: async (profile) => {
      if (profile === 'ios') { iosCalls += 1; return { ok: true, profile, text: 'offline-ok' }; }
      androidCalls += 1;
      const e = new Error('missing bundle'); e.code = 'MOBILE_OFFLINE_PROFILE_MISSING'; throw e;
    },
  });
  assert.equal(desktopCalls, 1);
  assert.equal(iosCalls, 1);
  assert.equal(androidCalls, 1);
  assert.deepEqual(first.map((r) => `${r.profile}:${r.status}`), ['desktop:failed', 'ios:ok', 'android:skipped']);
  for (const r of first) assert.equal(typeof r.durationMs, 'number');
  assert.equal(first[0].error.includes('probe-secret'), false);
  assert.equal(first[2].reason, 'offline_profile_missing');
  assert.equal('replyPreview' in first[1], true);
  assert.equal(first[1].replyPreview, 'offline-ok');
  assert.equal(Boolean(loadRateLimitState(rateLimitFile).profiles['channel:desktop:work']), true);

  // 同一 now 时间点再次 probe：desktop 冷却中直接 skipped，其余通道仍独立探测
  const second = await probeCloudProfiles({
    profiles: ['desktop', 'ios', 'android'], timeoutSec: 5, env, rateLimitFile, now: 6001000,
    dispatchImpl: async () => { desktopCalls += 1; throw new Error('should not call'); },
    offlineImpl: async (profile) => {
      if (profile === 'ios') { iosCalls += 1; return { ok: true, profile, text: 'offline-ok-2' }; }
      const e = new Error('missing bundle'); e.code = 'MOBILE_OFFLINE_PROFILE_MISSING'; throw e;
    },
  });
  assert.equal(desktopCalls, 1);
  assert.equal(second[0].status, 'skipped');
  assert.equal(second[0].reason, 'cooldown');
  assert.equal(second[0].durationMs, 0);
  assert.equal(second[1].status, 'ok');
  assert.equal(iosCalls, 2);
});

test('parseExtArgs：--probe 为显式 opt-in、不要求 prompt，且必须搭配 --runtime cloud', () => {
  const opts = parseExtArgs(['--runtime', 'cloud', '--probe', '--json']);
  assert.equal(opts.probe, true);
  assert.equal(opts.prompt, '');
  assert.equal(opts.timeoutExplicit, false);
  assert.throws(() => parseExtArgs(['--probe', 'ping']), /--probe requires --runtime cloud/u);
  const withPrompt = parseExtArgs(['--runtime', 'cloud', '--probe', '--timeout', '45', '只回复 OK']);
  assert.equal(withPrompt.prompt, '只回复 OK');
  assert.equal(withPrompt.timeoutExplicit, true);
  assert.equal(withPrompt.timeoutSec, 45);
});