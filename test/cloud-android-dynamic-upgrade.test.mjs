import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'android-dynamic-upgrade.py');
const PYTHON = process.env.PYTHON_EXE || (process.platform === 'win32' ? 'python' : 'python3');
const SIGNATURE = '(IIJLjava/lang/String;Ljava/lang/Object;)Ljava/lang/Object;';

function pythonAvailable() {
  const r = spawnSync(PYTHON, ['--version'], { encoding: 'utf8', windowsHide: true });
  return !r.error && r.status === 0;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function uleb(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
}

function buildMinimalDex(classDefs) {
  // classDefs: [{ name: 'Lfoo/Bar;', super: 'Lfoo/Base;' }]
  const types = [];
  const idx = (value) => {
    if (!value) return -1;
    if (!types.includes(value)) types.push(value);
    return types.indexOf(value);
  };
  for (const c of classDefs) {
    idx(c.name);
    if (c.super) idx(c.super);
  }
  const strData = types.map((t) => Buffer.concat([uleb(Buffer.byteLength(t, 'utf8')), Buffer.from(t, 'utf8'), Buffer.from([0])]));
  let cursor = 112;
  const strOffsets = [];
  for (const d of strData) {
    strOffsets.push(cursor);
    cursor += d.length;
  }
  const strIdsOff = cursor;
  cursor += 4 * types.length;
  const typeIdsOff = cursor;
  cursor += 4 * types.length;
  const classDefsOff = cursor;
  cursor += 32 * classDefs.length;
  const buf = Buffer.alloc(cursor);
  Buffer.from('dex\n035\0', 'latin1').copy(buf, 0);
  buf.writeUInt32LE(cursor, 32);
  buf.writeUInt32LE(112, 36);
  buf.writeUInt32LE(types.length, 56);
  buf.writeUInt32LE(strIdsOff, 60);
  buf.writeUInt32LE(types.length, 64);
  buf.writeUInt32LE(typeIdsOff, 68);
  buf.writeUInt32LE(classDefs.length, 96);
  buf.writeUInt32LE(classDefsOff, 100);
  let dataPos = 112;
  strData.forEach((d, i) => {
    d.copy(buf, dataPos);
    dataPos += d.length;
    buf.writeUInt32LE(strOffsets[i], strIdsOff + 4 * i);
    buf.writeUInt32LE(i, typeIdsOff + 4 * i);
  });
  classDefs.forEach((c, i) => {
    const p = classDefsOff + 32 * i;
    buf.writeUInt32LE(types.indexOf(c.name), p);
    buf.writeUInt32LE(1, p + 4);
    const superIdx = c.super ? types.indexOf(c.super) : 0xffffffff;
    buf.writeUInt32LE(superIdx, p + 8);
    buf.writeUInt32LE(0, p + 12);
  });
  return buf;
}

function writeSyntheticApk(dir) {
  const src = path.join(dir, 'apk-src');
  const lib = Buffer.from('synthetic-16.2.1-libmetasec');
  const dex1 = buildMinimalDex([{ name: 'Lms/bd/c/w3;', super: 'Lms/bd/c/parent;' }]);
  const dex2 = buildMinimalDex([{ name: 'Lms/bd/c/parent;' }]);
  fs.mkdirSync(path.join(src, 'lib', 'armeabi-v7a'), { recursive: true });
  fs.writeFileSync(path.join(src, 'lib', 'armeabi-v7a', 'libmetasec_ml.so'), lib);
  fs.writeFileSync(path.join(src, 'classes.dex'), dex1);
  fs.writeFileSync(path.join(src, 'classes2.dex'), dex2);
  const apk = path.join(dir, 'doubao_16.2.1_synthetic.apk');
  const r = spawnSync(PYTHON, ['-c', `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for dp, _, fns in os.walk(src):
        for fn in fns:
            p = os.path.join(dp, fn)
            z.write(p, os.path.relpath(p, src).replace(os.sep, "/"))
`, src, apk], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return { apk, lib, dex1, dex2 };
}

function makeBaseFixture(dir) {
  const baseDir = path.join(dir, 'base');
  fs.mkdirSync(baseDir, { recursive: true });
  fs.writeFileSync(path.join(baseDir, 'libmetasec_ml.so'), Buffer.from('old-lib'));
  fs.writeFileSync(path.join(baseDir, 'golem.exe'), '');
  fs.writeFileSync(path.join(baseDir, 'unicorn.dll'), '');
  fs.writeFileSync(path.join(baseDir, 'msb_profile.json'), '{}');
  fs.writeFileSync(path.join(baseDir, 'msb_init_config.json'), '[]');
  const manifest = {
    schema: 'dcd.android-dynamic-profile/v1',
    app: { package: 'com.larus.nova', versionName: '16.2.0', versionCode: 16020040, abi: 'armeabi-v7a' },
    library: { path: 'libmetasec_ml.so', sha256: sha256(Buffer.from('old-lib')) },
    golem: { executable: 'golem.exe', unicorn: 'unicorn.dll', cwd: '.' },
    dex: ['classes37.dex', 'classes15.dex'],
    native: { class: 'ms/bd/c/w3', method: 'a', signature: SIGNATURE, entry: '0x16b009' },
    signer: { offset: '0x19fd95', scene: 1 },
    bootstrap: { profile: 'msb_profile.json', initConfig: 'msb_init_config.json', reportHost: 'https://mssdk.doubao.com' },
    timeoutMs: 30000,
  };
  const manifestPath = path.join(baseDir, 'profile_16.2.0.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  return { baseDir, manifestPath, manifest };
}

function runUpgrade(args) {
  const r = spawnSync(PYTHON, [SCRIPT, ...args], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  let json = null;
  try { json = JSON.parse(String(r.stdout || '').trim().split(/\r?\n/).pop()); } catch {}
  return { status: r.status, stdout: String(r.stdout || '').trim(), stderr: String(r.stderr || '').trim(), json };
}

function metadataArgs(version = '16.2.1', code = '16020041') {
  return ['--package', 'com.larus.nova', '--version-name', version, '--version-code', code, '--abi', 'armeabi-v7a'];
}

test('upgrade inspect resolves native class closure from new dex files and flags changed library', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-upgrade-inspect-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { apk, lib } = writeSyntheticApk(dir);
  const { manifestPath } = makeBaseFixture(dir);
  const reportPath = path.join(dir, 'report.json');

  const r = runUpgrade([
    'inspect', '--apk', apk, '--base-manifest', manifestPath,
    ...metadataArgs(), '--report', reportPath,
  ]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.status, 'candidate_unverified');
  assert.equal(r.json.libraryChanged, true);
  assert.equal(r.json.nativeClassFound, true);
  assert.deepEqual(r.json.selectedDex, ['classes.dex', 'classes2.dex']);
  assert.ok(r.json.warnings.includes('library_hash_changed'));
  assert.ok(r.json.warnings.includes('base_dex_missing'));

  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  assert.equal(report.library.sha256, sha256(lib));
  assert.equal(report.library.changed, true);
  assert.equal(report.app.versionName, '16.2.1');
  assert.equal(report.app.versionCode, 16020041);
  assert.deepEqual(report.dex.nativeClosure, ['Lms/bd/c/w3;', 'Lms/bd/c/parent;']);
  assert.equal(report.status, 'candidate_unverified');
  assert.ok(report.requiresManualReview.includes('signer.offset'));
});

test('upgrade prepare writes a candidate private manifest and drops stale audited entry', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-upgrade-prepare-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { apk, lib, dex1, dex2 } = writeSyntheticApk(dir);
  const { baseDir, manifestPath } = makeBaseFixture(dir);
  const outDir = path.join(dir, 'profile-16.2.1');
  const profile = path.join(dir, 'fresh_profile.json');
  const initConfig = path.join(dir, 'fresh_init.json');
  fs.writeFileSync(profile, '{}');
  fs.writeFileSync(initConfig, '[]');

  const r = runUpgrade([
    'prepare', '--apk', apk, '--base-manifest', manifestPath, '--out-dir', outDir,
    ...metadataArgs(), '--signer-offset', '0x123456',
    '--bootstrap-profile', profile, '--bootstrap-init-config', initConfig,
  ]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.manifest, path.join(outDir, 'profile.candidate.json'));
  assert.deepEqual(r.json.selectedDex, ['classes.dex', 'classes2.dex']);
  assert.ok(r.json.warnings.includes('candidate_not_verified_live'));

  const manifest = JSON.parse(fs.readFileSync(r.json.manifest, 'utf8'));
  assert.equal(manifest.schema, 'dcd.android-dynamic-profile/v1');
  assert.deepEqual(manifest.app, {
    package: 'com.larus.nova', versionName: '16.2.1', versionCode: 16020041, abi: 'armeabi-v7a',
  });
  assert.equal(manifest.library.path, 'libmetasec_ml.so');
  assert.equal(manifest.library.sha256, sha256(lib));
  assert.equal(manifest.library.sha256, sha256(fs.readFileSync(path.join(outDir, 'libmetasec_ml.so'))));
  assert.deepEqual(manifest.dex, ['dex/classes.dex', 'dex/classes2.dex']);
  assert.deepEqual(fs.readFileSync(path.join(outDir, 'dex', 'classes.dex')), dex1);
  assert.deepEqual(fs.readFileSync(path.join(outDir, 'dex', 'classes2.dex')), dex2);
  assert.equal(manifest.native.class, 'ms/bd/c/w3');
  assert.equal(manifest.native.method, 'a');
  assert.equal(manifest.native.signature, SIGNATURE);
  assert.equal(Object.hasOwn(manifest.native, 'entry'), false);
  assert.equal(manifest.signer.offset, '0x123456');
  assert.equal(manifest.signer.scene, 1);
  assert.equal(manifest.golem.executable, path.join(baseDir, 'golem.exe'));
  assert.equal(manifest.golem.unicorn, path.join(baseDir, 'unicorn.dll'));
  assert.equal(manifest.golem.cwd, baseDir);
  assert.equal(manifest.bootstrap.profile, profile);
  assert.equal(manifest.bootstrap.initConfig, initConfig);
  assert.equal(manifest.bootstrap.reportHost, 'https://mssdk.doubao.com');

  const report = JSON.parse(fs.readFileSync(r.json.report, 'utf8'));
  assert.equal(report.status, 'candidate_unverified');
  assert.equal(report.warnings.includes('candidate_not_verified_live'), true);
});

test('upgrade prepare rejects non-empty output dir and invalid manual anchors', (t) => {
  if (!pythonAvailable()) return t.skip('python is not available');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-upgrade-errors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { apk } = writeSyntheticApk(dir);
  const { manifestPath } = makeBaseFixture(dir);
  const outDir = path.join(dir, 'non-empty');
  fs.mkdirSync(outDir);
  fs.writeFileSync(path.join(outDir, 'keep.txt'), 'existing');

  let r = runUpgrade([
    'prepare', '--apk', apk, '--base-manifest', manifestPath, '--out-dir', outDir,
    ...metadataArgs(), '--signer-offset', '0x123456',
    '--bootstrap-profile', path.join(dir, 'missing_profile.json'),
    '--bootstrap-init-config', path.join(dir, 'missing_init.json'),
  ]);
  assert.notEqual(r.status, 0);
  assert.equal(r.json.error, 'out_dir_not_empty');

  const freshOut = path.join(dir, 'fresh-out');
  const profile = path.join(dir, 'profile.json');
  const initConfig = path.join(dir, 'init.json');
  fs.writeFileSync(profile, '{}');
  fs.writeFileSync(initConfig, '[]');
  r = runUpgrade([
    'prepare', '--apk', apk, '--base-manifest', manifestPath, '--out-dir', freshOut,
    ...metadataArgs(), '--signer-offset', 'not-an-offset',
    '--bootstrap-profile', profile, '--bootstrap-init-config', initConfig,
  ]);
  assert.notEqual(r.status, 0);
  assert.equal(r.json.error, 'signer_offset_invalid');
});