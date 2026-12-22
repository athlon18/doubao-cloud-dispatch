import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshClientIdentity, backfillClientIdentity } from '../src/cloud/identity.mjs';
import { clearSamanthaRuntimeCache, readSamanthaVersionProfile } from '../src/cloud/samantha-runtime.mjs';
import { detectVersionDrift } from '../src/cloud/version-drift.mjs';
import { buildSamanthaQuery, buildSamanthaHeaders } from '../src/cloud/protocol.mjs';

test('版本漂移检测：对齐的 Mac 2.41.16 身份 + 3.50.7 热更新清单为 0 drift', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-drift-clean-'));
  const manifest = path.join(dir, 'samantha-hotupdate.json');
  fs.writeFileSync(manifest, JSON.stringify({ runtime_version: '3.50.7', pc_version: '2.41.16' }));
  const identity = freshClientIdentity('mac-client');
  const env = { HOME: dir, DCD_SAMANTHA_HOTUPDATE_MANIFEST: manifest, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  const res = detectVersionDrift({ accounts: [{ id: 'acc_clean', label: 'Mac', identity }], env });
  clearSamanthaRuntimeCache();
  assert.equal(res.ok, true);
  assert.equal(res.accountsChecked, 1);
  assert.equal(res.drifts.length, 0);
  assert.equal(res.runtime.version, '3.50.7');
  assert.equal(res.runtime.source, 'hot-update');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('版本漂移检测：旧 2.40.20/3.49.14/channel/tea_uuid=iid 全部标红', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-drift-old-'));
  const manifest = path.join(dir, 'samantha-hotupdate.json');
  fs.writeFileSync(manifest, JSON.stringify({ runtime_version: '3.50.7' }));
  const base = freshClientIdentity('mac-client');
  const legacy = {
    ...base,
    pcVersion: '2.40.20', runtimeVersion: '3.49.14', samanthaRuntimeVersion: '3.49.14',
    channel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos',
    teaUuid: base.iid,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.7727.149 Safari/537.36 SamanthaDoubao/2.40.20',
  };
  const res = detectVersionDrift({ accounts: [{ id: 'acc_old', label: '旧 Mac', identity: legacy }], env: { HOME: dir, DCD_SAMANTHA_HOTUPDATE_MANIFEST: manifest, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') } });
  clearSamanthaRuntimeCache();
  assert.equal(res.ok, false);
  const fields = new Set(res.drifts.map((d) => d.field));
  for (const f of ['pcVersion', 'userAgentVersion', 'userAgentChromeVersion', 'runtimeVersion', 'samanthaRuntimeVersion', 'channel', 'teaUuid']) {
    assert.equal(fields.has(f), true, `expected drift field ${f}`);
  }
  assert.ok(!JSON.stringify(res).includes(base.deviceId));
  fs.rmSync(dir, { recursive: true, force: true });
});


test('版本画像动态推导：只更新同步清单即可让账号身份、请求 query/headers 和漂移检测同步到新版本', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-profile-dyn-'));
  const manifest = path.join(dir, 'samantha-hotupdate.json');
  const futureUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.15';
  fs.writeFileSync(manifest, JSON.stringify({
    runtime_version: '3.50.9', pc_version: '2.41.15', chromium_version: '147.0.7727.200',
    channel: 'mac_official', user_agent: futureUa,
  }));
  const env = { HOME: dir, DCD_SAMANTHA_HOTUPDATE_MANIFEST: manifest, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  clearSamanthaRuntimeCache();
  const profile = readSamanthaVersionProfile(env);
  assert.equal(profile.pcVersion, '2.41.15');
  assert.equal(profile.runtimeVersion, '3.50.9');
  assert.equal(profile.userAgent, futureUa);

  const old = freshClientIdentity('mac-client');
  const migrated = backfillClientIdentity({
    ...old, pcVersion: '2.40.20', runtimeVersion: '3.49.14', samanthaRuntimeVersion: '3.49.14',
    channel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.7727.149 Safari/537.36 SamanthaDoubao/2.40.20',
  }, { env });
  assert.equal(migrated.changed, true);
  assert.equal(migrated.identity.pcVersion, '2.41.15');
  assert.equal(migrated.identity.runtimeVersion, '3.50.9');
  assert.equal(migrated.identity.samanthaRuntimeVersion, '3.50.9');
  assert.equal(migrated.identity.chromiumVersion, '147.0.7727.200');
  assert.equal(migrated.identity.userAgent, futureUa);

  const q = buildSamanthaQuery({ clientDeviceId: old.deviceId, clientIid: old.iid, clientAppId: 582478, accountIdentity: old, env });
  assert.equal(q.pc_version, '2.41.15');
  assert.equal(q.doubao_pc_version, '2.41.15');
  assert.equal(q.runtime_version, '3.50.9');
  assert.equal(q.chromium_version, '147.0.7727.200');
  assert.equal(q.channel, 'mac_official');
  const h = buildSamanthaHeaders({ accountIdentity: old, clientProfile: 'mac', env });
  assert.equal(h['user-agent'], futureUa);

  clearSamanthaRuntimeCache();
  const stale = detectVersionDrift({ accounts: [{ id: 'acc_stale', identity: old }], env });
  clearSamanthaRuntimeCache();
  assert.equal(stale.ok, false);
  assert.ok(stale.drifts.some((d) => d.field === 'pcVersion' && d.expected === '2.41.15'));
  fs.rmSync(dir, { recursive: true, force: true });
});
