import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIDECAR = path.join(ROOT, 'scripts', 'android-dynamic-signer-cli.py');
const PYTHON = process.env.PYTHON_EXE || (process.platform === 'win32' ? 'python' : 'python3');

function pythonAvailable() {
  const r = spawnSync(PYTHON, ['--version'], { encoding: 'utf8', windowsHide: true });
  return !r.error && r.status === 0;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makePrivateFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-android-dynamic-'));
  fs.mkdirSync(path.join(dir, 'private'), { recursive: true });
  const lib = Buffer.from('synthetic-library-for-manifest-validation');
  fs.writeFileSync(path.join(dir, 'private', 'libmetasec_ml.so'), lib);
  fs.writeFileSync(path.join(dir, 'private', 'classes37.dex'), Buffer.from('dex-a'));
  fs.writeFileSync(path.join(dir, 'private', 'classes15.dex'), Buffer.from('dex-b'));
  fs.writeFileSync(path.join(dir, 'private', 'msb_profile.json'), '{}');
  fs.writeFileSync(path.join(dir, 'private', 'msb_init_config.json'), '[]');
  fs.writeFileSync(path.join(dir, 'private', 'golem_doubao'), '');
  const manifest = {
    schema: 'dcd.android-dynamic-profile/v1',
    app: { package: 'com.larus.nova', versionName: '16.2.0', versionCode: 16020040, abi: 'armeabi-v7a' },
    library: { path: 'private/libmetasec_ml.so', sha256: sha256(lib) },
    golem: { executable: 'private/golem_doubao', cwd: '.' },
    dex: ['private/classes37.dex', 'private/classes15.dex'],
    native: {
      class: 'ms/bd/c/w3',
      method: 'a',
      signature: '(IIJLjava/lang/String;Ljava/lang/Object;)Ljava/lang/Object;',
    },
    signer: { offset: '0x19fd95', scene: 1 },
    bootstrap: {
      profile: 'private/msb_profile.json',
      initConfig: 'private/msb_init_config.json',
    },
    timeoutMs: 5000,
  };
  const manifestPath = path.join(dir, 'profile.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  return { dir, manifestPath, manifest };
}

function runSidecar(args, input = '') {
  const r = spawnSync(PYTHON, [SIDECAR, ...args], {
    input,
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
  });
  return { status: r.status, stdout: String(r.stdout || '').trim(), stderr: String(r.stderr || '').trim() };
}

test('dynamic sidecar rejects a missing manifest path', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const r = runSidecar(['--manifest', path.join(os.tmpdir(), 'dcd-does-not-exist.json')]);
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'manifest_missing' });
});

test('dynamic sidecar validates manifest schema and library digest before signing', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const fx = makePrivateFixture();

  const wrongSchema = path.join(fx.dir, 'wrong-schema.json');
  fs.writeFileSync(wrongSchema, JSON.stringify({ ...fx.manifest, schema: 'wrong/v0' }));
  let r = runSidecar(['--manifest', wrongSchema]);
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'manifest_schema_mismatch' });

  const wrongHash = path.join(fx.dir, 'wrong-hash.json');
  fs.writeFileSync(wrongHash, JSON.stringify({
    ...fx.manifest,
    library: { ...fx.manifest.library, sha256: '0'.repeat(64) },
  }));
  r = runSidecar(['--manifest', wrongHash]);
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'library_hash_mismatch' });
});

test('dynamic sidecar reads stdin contract without echoing request material', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const fx = makePrivateFixture();

  let r = runSidecar(['--manifest', fx.manifestPath], '{}');
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'url_required' });

  const secretHeader = 'cookie\r\nx-test-secret=must-not-appear-in-errors';
  r = runSidecar(['--manifest', fx.manifestPath], JSON.stringify({
    url: 'https://example.invalid/chat/completion',
  }));
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'headerBlob_required' });

  r = runSidecar(['--manifest', fx.manifestPath], JSON.stringify({
    url: 'https://example.invalid/chat/completion',
    headerBlob: secretHeader,
    nowMs: 'not-a-number',
  }));
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'invalid_nowMs' });
  assert.equal(r.stdout.includes('must-not-appear'), false);
});

test('dynamic sidecar rejects out-of-range timeout and incomplete native metadata', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const fx = makePrivateFixture();

  const badTimeout = path.join(fx.dir, 'bad-timeout.json');
  fs.writeFileSync(badTimeout, JSON.stringify({ ...fx.manifest, timeoutMs: 999 }));
  let r = runSidecar(['--manifest', badTimeout]);
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'timeoutMs_out_of_range' });

  const badNative = path.join(fx.dir, 'bad-native.json');
  fs.writeFileSync(badNative, JSON.stringify({ ...fx.manifest, native: { class: 'ms/bd/c/w3' } }));
  r = runSidecar(['--manifest', badNative]);
  assert.notEqual(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: 'native_method_required' });
});