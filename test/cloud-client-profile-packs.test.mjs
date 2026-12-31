import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_PROFILE_PACK_SCHEMA,
  CLIENT_PROFILE_CATALOG_SCHEMA,
  getClientProfileCatalog,
  listClientProfilePacks,
  resolveClientProfilePack,
  activateClientProfilePack,
  rollbackClientProfilePack,
  setClientProfileCanary,
  packSupportsCapability,
} from '../src/cloud/client-profile-pack.mjs';
import { getClientVersion, getClientVersionOverview } from '../src/cloud/client-versions.mjs';
import { normalizeAccountRouteList, resolveAccountRoutes } from '../src/cloud/account-routes.mjs';
import { dispatch } from '../src/cloud/dispatch.mjs';
import { clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'scripts', 'client-packs.mjs');

function tempEnv(prefix = 'dcd-packs-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const cfg = path.join(dir, 'cfg');
  const env = {
    HOME: dir,
    USERPROFILE: dir,
    LOCALAPPDATA: path.join(dir, 'no-local'),
    DCD_CONFIG_DIR: cfg,
    DCD_MAC_APP_DIR: path.join(dir, 'no-apps'),
    DCD_ANDROID_DYNAMIC_MANIFEST: path.join(dir, 'no-android-manifest.json'),
  };
  return { dir, cfg, env };
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
}

function writePack(env, surface, version, extra = {}) {
  const file = path.join(env.DCD_CONFIG_DIR, 'client-packs', surface, `${version}.json`);
  writeJson(file, {
    schema: CLIENT_PROFILE_PACK_SCHEMA,
    surface,
    appVersion: version,
    state: 'supported',
    ...extra,
  });
  return file;
}

const WIN_UA_216 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.16';
const WIN_UA_217 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.17';

function samanthaFrame(eventType, eventData) {
  return `data: ${JSON.stringify({ event_id: String(Date.now()), event_type: eventType, event_data: JSON.stringify(eventData) })}\n\n`;
}

function samanthaSse() {
  return [
    samanthaFrame(2002, { conversation_id: '0', local_conversation_id: 'lc1', local_message_id: 'lm1', section_id: '0' }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 4, message: { id: 'm1', content: JSON.stringify({ text: '正常' }) } }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 1, is_finish: true, tts_content: '正常', message: { id: 'm1', content: '{}' } }),
    samanthaFrame(2003, {}),
  ].join('');
}

function windowsIdentity(overrides = {}) {
  return {
    surface: 'windows-client', platform: 'windows', profile: 'desktop',
    deviceId: 'dev-1', iid: 'iid-1', fp: 'verify_dev-1',
    channel: 'win', pcVersion: '2.41.16', runtimeVersion: '3.50.7', samanthaRuntimeVersion: '3.50.7',
    chromiumVersion: '147.0.7727.149', userAgent: WIN_UA_216,
    ...overrides,
  };
}

test('内置画像包：四端各有一个 supported 基线 pack，带稳定公开指纹且不泄露凭据/路径', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const catalog = getClientProfileCatalog({ env });
  assert.equal(catalog.schema, CLIENT_PROFILE_CATALOG_SCHEMA);
  assert.equal(catalog.summary.total, 4);
  assert.equal(catalog.summary.supported, 4);
  assert.equal(catalog.summary.warnings, 0);
  const expected = { 'mac-client': '2.42.12', 'windows-client': '2.41.16', android: '16.2.0', ios: '16.2.1' };
  for (const [surface, version] of Object.entries(expected)) {
    const view = catalog.surfaces.find((s) => s.surface === surface);
    assert.ok(view, surface);
    assert.equal(view.activePackId, `${surface}@${version}`);
    assert.equal(view.activeSource, 'default');
    assert.match(view.activeFingerprint.id, /^cp_[0-9a-f]{16}$/);
    assert.equal(view.packs.length, 1);
    assert.equal(view.packs[0].source, 'builtin');
  }
  const serialized = JSON.stringify(catalog);
  assert.equal(serialized.includes(dir), false, 'catalog must not contain local paths');
  for (const forbidden of ['cookie', 'device_id', 'iid', 'verify_dev']) {
    assert.equal(serialized.toLowerCase().includes(forbidden), false, `catalog leaked ${forbidden}`);
  }
  // 指纹稳定：同一输入重复生成 id 不变
  const again = getClientProfileCatalog({ env });
  assert.equal(again.surfaces[0].activeFingerprint.id, catalog.surfaces[0].activeFingerprint.id);
});

test('多版本共存 + 能力选择：2.42.13 声明 context_length(256k/1m)，2.42.14 不支持时按能力选中 2.42.13', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePack(env, 'mac-client', '2.42.13', {
    runtimeVersion: '3.51.4', chromiumVersion: '147.0.7727.150', channel: 'mac_official',
    userAgent: 'SamanthaDoubao/2.42.13',
    capabilities: { chat_completion: true, context_length: { supported: true, options: ['256k', '1m'], default: '256k' } },
    requires: { minGateway: '0.8.0', sessionProfile: 'mac-client' },
  });
  writePack(env, 'mac-client', '2.42.14', {
    runtimeVersion: '3.51.5', chromiumVersion: '147.0.7727.150', channel: 'mac_official',
    userAgent: 'SamanthaDoubao/2.42.14',
    capabilities: { chat_completion: true },
  });
  writePack(env, 'ios', '16.4.0', { build: '16040045', signerProfile: 'ios-grace', signerVersion: '16.2.1' });

  const catalog = getClientProfileCatalog({ env, surface: 'mac-client' });
  assert.deepEqual(catalog.surfaces[0].packs.map((p) => p.id), [
    'mac-client@2.42.14', 'mac-client@2.42.13', 'mac-client@2.42.12',
  ]);
  assert.equal(catalog.surfaces[0].activePackId, 'mac-client@2.42.12', '未切换 active 时仍用基线');

  const iosPacks = listClientProfilePacks({ env, surface: 'ios' });
  assert.equal(iosPacks.length, 2);
  assert.equal(iosPacks[0].id, 'ios@16.4.0');

  const capable = resolveClientProfilePack({ env, surface: 'mac-client', capability: 'context_length', capabilityValue: '1m' });
  assert.equal(capable.ok, true);
  assert.equal(capable.pack.id, 'mac-client@2.42.13');
  assert.equal(capable.selection.mode, 'default');
  assert.equal(capable.pack.capabilities.context_length.default, '256k');
  assert.equal(packSupportsCapability(capable.pack, 'context_length', '256k'), true);
  assert.equal(packSupportsCapability(capable.pack, 'context_length', '2m'), false);
  assert.equal(packSupportsCapability(capable.pack, 'context_length'), true);

  const missingTier = resolveClientProfilePack({ env, surface: 'mac-client', capability: 'context_length', capabilityValue: '300k' });
  assert.equal(missingTier.ok, false);
  assert.equal(missingTier.code, 'CLIENT_PACK_NO_CAPABLE_VERSION');

  const explicitNoCap = resolveClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.14', capability: 'context_length' });
  assert.equal(explicitNoCap.ok, false);
  assert.equal(explicitNoCap.code, 'CLIENT_PACK_CAPABILITY_UNSUPPORTED');

  const explicitByVersion = resolveClientProfilePack({ env, surface: 'mac-client', packId: '2.42.13' });
  assert.equal(explicitByVersion.ok, true);
  assert.equal(explicitByVersion.pack.id, 'mac-client@2.42.13');
  assert.equal(explicitByVersion.selection.mode, 'explicit');

  // client-versions 态势跟随 active pack（当前仍是 baseline），且总览携带 pack 目录
  const overview = getClientVersionOverview({ env });
  assert.equal(overview.surfaces.find((s) => s.surface === 'mac-client').clientPack.id, 'mac-client@2.42.12');
  assert.equal(overview.clientProfilePacks.schema, CLIENT_PROFILE_CATALOG_SCHEMA);
  assert.ok(overview.clientProfilePacks.surfaces.find((s) => s.surface === 'mac-client').packs.length === 3);
});

test('热加载/回退：activate 写 active.json 不重启生效；pack 文件改 blocked 自动回退，显式选择被拒绝', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePack(env, 'mac-client', '2.42.13', {
    runtimeVersion: '3.51.4', chromiumVersion: '147.0.7727.150', channel: 'mac_official',
    capabilities: { chat_completion: true, context_length: { supported: true, options: ['1m'] } },
  });
  writePack(env, 'mac-client', '2.42.14', { runtimeVersion: '3.51.5', chromiumVersion: '147.0.7727.150', channel: 'mac_official' });

  const activated = activateClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.13' });
  assert.equal(activated.activePackId, 'mac-client@2.42.13');
  assert.equal(activated.previousPackId, 'mac-client@2.42.12');
  assert.match(activated.fingerprint.id, /^cp_[0-9a-f]{16}$/);

  const snap = getClientVersion('mac-client', { env });
  assert.equal(snap.appVersion, '2.42.13');
  assert.equal(snap.baseline.appVersion, '2.42.13');
  assert.equal(snap.clientPack.id, 'mac-client@2.42.13');
  assert.equal(snap.clientPack.selection.mode, 'active');
  assert.equal(snap.clientPack.fingerprint.id, activated.fingerprint.id);

  // active 指向不支持 context_length 的 2.42.14：按能力解析自动回退到 2.42.13
  activateClientProfilePack({ env, surface: 'mac-client', packId: '2.42.14' });
  const capabilityFallback = resolveClientProfilePack({ env, surface: 'mac-client', capability: 'context_length', capabilityValue: '1m' });
  assert.equal(capabilityFallback.ok, true);
  assert.equal(capabilityFallback.pack.id, 'mac-client@2.42.13');
  assert.equal(capabilityFallback.selection.mode, 'fallback');
  assert.equal(capabilityFallback.selection.fallbackReason, 'active_pack_capability_unsupported');

  // 文件改 blocked 后无需重启：目录 fallback 回内置基线，显式选择报 CLIENT_PACK_BLOCKED
  writePack(env, 'mac-client', '2.42.14', { state: 'blocked', stateReason: '真机验收失败' });
  const catalog = getClientProfileCatalog({ env, surface: 'mac-client' });
  assert.equal(catalog.surfaces[0].activePackId, 'mac-client@2.42.12');
  assert.equal(catalog.surfaces[0].activeSource, 'fallback');
  assert.equal(catalog.surfaces[0].activeFallbackReason, 'active_pack_blocked');
  assert.equal(catalog.surfaces[0].activeRequestedPackId, 'mac-client@2.42.14');
  assert.equal(getClientVersion('mac-client', { env }).appVersion, '2.42.12');
  const blocked = resolveClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.14' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'CLIENT_PACK_BLOCKED');

  // 通过 HTTP 接口/activate 时 blocked 也拒绝
  assert.throws(() => activateClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.14' }), /blocked/);
});

test('灰度：按稳定 key 分桶进入 canary，未命中走 active；100% / 清除 / 目标 blocked 语义正确', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePack(env, 'mac-client', '2.42.13', {});
  writePack(env, 'mac-client', '2.42.14', {});
  activateClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.13' });
  const set = setClientProfileCanary({ env, surface: 'mac-client', packId: 'mac-client@2.42.14', percent: 35 });
  assert.equal(set.canary.percent, 35);
  assert.equal(getClientProfileCatalog({ env, surface: 'mac-client' }).surfaces[0].canary.packId, 'mac-client@2.42.14');

  let canaryHits = 0;
  let activeHits = 0;
  for (let i = 0; i < 300; i++) {
    const key = `acc_${i}`;
    const first = resolveClientProfilePack({ env, surface: 'mac-client', key });
    const second = resolveClientProfilePack({ env, surface: 'mac-client', key });
    assert.equal(first.pack.id, second.pack.id, '同一 key 分桶必须稳定');
    assert.equal(first.selection.mode, second.selection.mode);
    if (first.selection.mode === 'canary') {
      canaryHits++;
      assert.equal(first.pack.id, 'mac-client@2.42.14');
    } else {
      activeHits++;
      assert.equal(first.selection.mode, 'active');
      assert.equal(first.pack.id, 'mac-client@2.42.13');
    }
  }
  assert.ok(canaryHits > 60 && canaryHits < 160, `35% 灰度命中应接近 105/300，实际 ${canaryHits}`);
  assert.ok(activeHits > 140, `其余流量应走 active，实际 ${activeHits}`);

  // 未提供 key 时不参与灰度，走 active
  const noKey = resolveClientProfilePack({ env, surface: 'mac-client' });
  assert.equal(noKey.selection.mode, 'active');
  assert.equal(noKey.pack.id, 'mac-client@2.42.13');

  setClientProfileCanary({ env, surface: 'mac-client', packId: 'mac-client@2.42.14', percent: 100 });
  const full = resolveClientProfilePack({ env, surface: 'mac-client', key: 'any-account' });
  assert.equal(full.selection.mode, 'canary');
  assert.equal(full.pack.id, 'mac-client@2.42.14');

  // 灰度目标 blocked：忽略灰度回落到 active，目录标记 eligible=false
  writePack(env, 'mac-client', '2.42.14', { state: 'blocked', stateReason: '灰度失败' });
  const skipped = resolveClientProfilePack({ env, surface: 'mac-client', key: 'any-account' });
  assert.equal(skipped.selection.mode, 'active');
  assert.equal(skipped.pack.id, 'mac-client@2.42.13');
  assert.equal(skipped.selection.canaryIgnoredReason, 'canary_pack_blocked');
  const catalog = getClientProfileCatalog({ env, surface: 'mac-client' });
  assert.equal(catalog.surfaces[0].canary.eligible, false);

  // 清除灰度
  const cleared = setClientProfileCanary({ env, surface: 'mac-client', percent: 0 });
  assert.equal(cleared.cleared, true);
  assert.equal(getClientProfileCatalog({ env, surface: 'mac-client' }).surfaces[0].canary, undefined);
});

test('回滚栈：A(基线) → 2.42.13 → 2.42.14，连续 rollback 依次恢复且无目标时拒绝', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePack(env, 'mac-client', '2.42.13', {});
  writePack(env, 'mac-client', '2.42.14', {});
  activateClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.13' });
  activateClientProfilePack({ env, surface: 'mac-client', packId: 'mac-client@2.42.14' });
  assert.equal(getClientProfileCatalog({ env, surface: 'mac-client' }).surfaces[0].activePackId, 'mac-client@2.42.14');
  const first = rollbackClientProfilePack({ env, surface: 'mac-client' });
  assert.equal(first.activePackId, 'mac-client@2.42.13');
  assert.equal(first.previousPackId, 'mac-client@2.42.14');
  const second = rollbackClientProfilePack({ env, surface: 'mac-client' });
  assert.equal(second.activePackId, 'mac-client@2.42.12');
  assert.throws(() => rollbackClientProfilePack({ env, surface: 'mac-client' }), (err) => err.code === 'CLIENT_PACK_NO_ROLLBACK_TARGET');
});

test('非法/含凭据 pack 文件被忽略并记录告警，不污染目录也不返回本机路径', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dirPath = path.join(env.DCD_CONFIG_DIR, 'client-packs');
  writeJson(path.join(dirPath, 'broken.json'), '{not-json');
  writeJson(path.join(dirPath, 'mac-client', 'cred.json'), {
    schema: CLIENT_PROFILE_PACK_SCHEMA, surface: 'mac-client', appVersion: '2.42.15', state: 'supported', cookie: 'sessionid=secret',
  });
  writeJson(path.join(dirPath, 'mac-client', 'mismatch.json'), {
    schema: CLIENT_PROFILE_PACK_SCHEMA, surface: 'windows-client', appVersion: '2.42.16', state: 'supported',
  });
  writeJson(path.join(dirPath, 'ios', 'deprecated.json'), {
    schema: CLIENT_PROFILE_PACK_SCHEMA, surface: 'ios', appVersion: '16.3.0', state: 'deprecated', stateReason: '等待 16.4.0 验收',
  });
  const catalog = getClientProfileCatalog({ env });
  assert.equal(catalog.summary.total, 5, '4 builtin + 1 valid deprecated external pack');
  assert.equal(catalog.summary.warnings, 3);
  assert.ok(catalog.warnings.every((w) => !String(w.ref || '').startsWith('/') && !String(w.ref || '').includes(dir)));
  const serialized = JSON.stringify(catalog);
  assert.equal(serialized.includes('sessionid=secret'), false);
  assert.equal(serialized.includes(dir), false);
  const ios = catalog.surfaces.find((s) => s.surface === 'ios');
  assert.equal(ios.activePackId, 'ios@16.2.1', 'deprecated 不参与自动选择');
  const explicitDeprecated = resolveClientProfilePack({ env, surface: 'ios', packId: 'ios@16.3.0' });
  assert.equal(explicitDeprecated.ok, true);
  assert.equal(explicitDeprecated.pack.state, 'deprecated');
});

test('派发集成：active pack 热覆盖桌面请求版本/UA 并返回实际 fingerprint；显式 pack 优先于 active 指针', async (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  clearSamanthaRuntimeCache();
  writePack(env, 'windows-client', '2.41.17', {
    runtimeVersion: '3.50.8', chromiumVersion: '147.0.7727.150', channel: 'win_pack', userAgent: WIN_UA_217,
    capabilities: { chat_completion: true, context_length: { supported: true, options: ['256k', '1m'] } },
  });
  const active = activateClientProfilePack({ env, surface: 'windows-client', packId: 'windows-client@2.41.17' });

  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(samanthaSse())); } });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const identity = windowsIdentity();
  const res = await dispatch({
    text: '只回复：正常', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000,
    useSamanthaChat: true, clientProfile: 'desktop', env,
    clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: identity,
  });
  assert.equal(res.ok, true);
  assert.equal(res.text, '正常');
  assert.equal(res.clientPack.id, 'windows-client@2.41.17');
  assert.equal(res.clientPack.selection.mode, 'active');
  assert.equal(res.clientPack.fingerprint.id, active.fingerprint.id);
  assert.equal(identity.pcVersion, '2.41.16', '原始账号身份对象不应被就地修改');
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/samantha/chat/completion');
  assert.equal(url.searchParams.get('pc_version'), '2.41.17');
  assert.equal(url.searchParams.get('doubao_pc_version'), '2.41.17');
  assert.equal(url.searchParams.get('runtime_version'), '3.50.8');
  assert.equal(url.searchParams.get('chromium_version'), '147.0.7727.150');
  assert.equal(url.searchParams.get('channel'), 'win_pack');
  assert.equal(calls[0].init.headers['user-agent'], WIN_UA_217);
  assert.equal(url.searchParams.get('device_id'), 'dev-1', '设备标识仍来自账号身份，不由 pack 覆盖');

  // 显式 pack（例如账号线路 route.clientPack）优先于 active 指针
  const explicit = await dispatch({
    text: '只回复：正常', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000,
    useSamanthaChat: true, clientProfile: 'desktop', env,
    clientPack: 'windows-client@2.41.16',
    clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: identity,
  });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.clientPack.id, 'windows-client@2.41.16');
  assert.equal(explicit.clientPack.selection.mode, 'explicit');
  assert.equal(new URL(calls[1].url).searchParams.get('pc_version'), '2.41.16');

  // 灰度 pack 按 accountId 分桶：100% 灰度时请求命中 canary，并回传 selection.mode=canary
  setClientProfileCanary({ env, surface: 'windows-client', packId: 'windows-client@2.41.16', percent: 100 });
  const canaryRes = await dispatch({
    text: '只回复：正常', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000,
    useSamanthaChat: true, clientProfile: 'desktop', env, accountId: 'acc_canary',
    clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: identity,
  });
  assert.equal(canaryRes.ok, true);
  assert.equal(canaryRes.clientPack.id, 'windows-client@2.41.16');
  assert.equal(canaryRes.clientPack.selection.mode, 'canary');
  assert.equal(new URL(calls[2].url).searchParams.get('pc_version'), '2.41.16');

  // 账号线路保留 clientPack 选择字段
  const routes = normalizeAccountRouteList([{ profile: 'desktop', clientPack: 'windows-client@2.41.17', identity }]);
  assert.equal(routes[0].clientPack, 'windows-client@2.41.17');
  const resolved = resolveAccountRoutes({ id: 'acc_x', enabled: true, profile: 'desktop', identity, routes });
  assert.equal(resolved[0].clientPack, 'windows-client@2.41.17');
});

test('CLI：list/show/activate/rollback 可用且 JSON 输出只含公开元数据', (t) => {
  const { dir, env } = tempEnv();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writePack(env, 'mac-client', '2.42.13', { capabilities: { context_length: { supported: true, options: ['256k', '1m'] } } });
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' });
  const listed = run('list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  const catalog = JSON.parse(listed.stdout);
  assert.equal(catalog.summary.total, 5);
  const shown = run('show', 'mac-client@2.42.13', '--json');
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).pack.id, 'mac-client@2.42.13');
  const selected = run('show', '--surface', 'mac-client', '--require-capability', 'context_length', '--capability-value', '1m', '--json');
  assert.equal(selected.status, 0, selected.stderr);
  assert.equal(JSON.parse(selected.stdout).pack.id, 'mac-client@2.42.13');
  const activated = run('activate', 'mac-client@2.42.13', '--json');
  assert.equal(activated.status, 0, activated.stderr);
  assert.equal(JSON.parse(activated.stdout).activePackId, 'mac-client@2.42.13');
  const canary = run('canary', 'mac-client@2.42.13', '--percent', '25', '--json');
  assert.equal(canary.status, 0, canary.stderr);
  assert.equal(JSON.parse(canary.stdout).canary.percent, 25);
  const cleared = run('canary', 'mac-client@2.42.13', '--percent', '0', '--json');
  assert.equal(cleared.status, 0, cleared.stderr);
  assert.equal(JSON.parse(cleared.stdout).cleared, true);
  const rolled = run('rollback', '--surface', 'mac-client', '--json');
  assert.equal(rolled.status, 0, rolled.stderr);
  assert.equal(JSON.parse(rolled.stdout).activePackId, 'mac-client@2.42.12');
});


test('管理后台 HTTP：登录鉴权后 client-packs 目录/激活/灰度/回滚与 overview 同源（使用 store.configDir）', async (t) => {
  const { dir, cfg, env } = tempEnv('dcd-packs-admin-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // 外部 pack 写入 store.configDir；注意故意不设置 process.env.DCD_CONFIG_DIR，验证接口按 store.configDir 读取。
  const packEnv = { ...env, DCD_CONFIG_DIR: cfg };
  writePack(packEnv, 'mac-client', '2.42.13', {
    runtimeVersion: '3.51.4', chromiumVersion: '147.0.7727.150', channel: 'mac_official',
    capabilities: { context_length: { supported: true, options: ['256k', '1m'] } },
  });
  const store = createAdminStore({ configDir: cfg, env });
  const adminToken = store.setAdminToken('test-admin-token-packs-123456');
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'm', profile: 'desktop' },
    logger,
    chat: async () => { throw new Error('upstream'); },
    adminStore: store,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));
  try {
    const unauth = await fetch(base + '/api/admin/client-packs');
    assert.equal(unauth.status, 401);

    const login = await fetch(base + '/api/admin/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: adminToken }),
    });
    assert.equal(login.status, 200);
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const headers = { cookie, 'content-type': 'application/json' };

    const listed = await fetch(base + '/api/admin/client-packs?surface=mac-client', { headers });
    assert.equal(listed.status, 200);
    const listedBody = await listed.json();
    assert.equal(listedBody.schema, 'dcd.client-profile-catalog/v1');
    assert.equal(listedBody.surfaces.length, 1);
    assert.equal(listedBody.surfaces[0].activePackId, 'mac-client@2.42.12');
    assert.ok(listedBody.surfaces[0].packs.some((p) => p.id === 'mac-client@2.42.13' && p.source === 'file'));

    const activated = await fetch(base + '/api/admin/client-packs/activate', {
      method: 'POST', headers, body: JSON.stringify({ surface: 'mac-client', packId: 'mac-client@2.42.13' }),
    });
    assert.equal(activated.status, 200);
    assert.equal((await activated.json()).activePackId, 'mac-client@2.42.13');

    const overview = await (await fetch(base + '/api/admin/overview', { headers })).json();
    assert.ok(overview.clientVersionPacks);
    const macPack = overview.clientVersionPacks.surfaces.find((s) => s.surface === 'mac-client');
    assert.equal(macPack.activePackId, 'mac-client@2.42.13');
    assert.equal(macPack.activeSource, 'active');
    assert.equal(overview.clientVersions.surfaces.find((s) => s.surface === 'mac-client').clientPack.id, 'mac-client@2.42.13');

    const canary = await fetch(base + '/api/admin/client-packs/canary', {
      method: 'POST', headers, body: JSON.stringify({ surface: 'mac-client', packId: 'mac-client@2.42.14', percent: 20 }),
    });
    assert.equal(canary.status, 404, '不存在的 pack 应返回 404');

    const rolled = await fetch(base + '/api/admin/client-packs/rollback', {
      method: 'POST', headers, body: JSON.stringify({ surface: 'mac-client' }),
    });
    assert.equal(rolled.status, 200);
    assert.equal((await rolled.json()).activePackId, 'mac-client@2.42.12');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
