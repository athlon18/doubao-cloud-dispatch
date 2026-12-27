import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshClientIdentity, backfillClientIdentity } from '../src/cloud/identity.mjs';
import {
  clearSamanthaRuntimeCache,
  readSamanthaVersionProfile,
  resolveSamanthaRuntimeVersionInfo,
} from '../src/cloud/samantha-runtime.mjs';
import { buildSamanthaQuery, buildSamanthaHeaders } from '../src/cloud/protocol.mjs';
import { channelForRequest, endpointForChannel, transportForChannel } from '../src/cloud/channels.mjs';
import { getDesktopAdapter, getDesktopAdapterOverview } from '../src/cloud/desktop-adapters.mjs';
import { detectVersionDrift } from '../src/cloud/version-drift.mjs';
import { accountMetadataProfile } from '../src/cloud/account-request.mjs';
import { dispatch } from '../src/cloud/dispatch.mjs';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function samanthaFrame(eventType, eventData) {
  return `data: ${JSON.stringify({ event_id: String(Date.now()), event_type: eventType, event_data: JSON.stringify(eventData) })}\n\n`;
}

function openSseStream(raw) {
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(raw)); },
  });
  return { body };
}

test('桌面适配器：Windows 本机资源动态发现 runtime 3.51.0 / pc 2.40.21，且不污染 Mac', () => {
  const dir = tempDir('dcd-win-adapter-');
  const local = path.join(dir, 'AppData', 'Local');
  const appRoot = path.join(local, 'Doubao', 'Application', 'app');
  writeFile(path.join(appRoot, 'manifest.json'), JSON.stringify({ version: '2.40.21' }));
  writeFile(
    path.join(appRoot, 'local_webcontents', 'apps', 'entry-main', 'main.js'),
    'const x={web_package_version:"3.49.20",runtime_version:()=>"3.49.20"};',
  );
  const geckoEntry = path.join(
    local, 'Doubao', 'User Data', 'gecko_cache', 'hash1', 'desktop2_web_resource', '777_unzip', 'cn', 'apps', 'entry-main',
  );
  writeFile(path.join(geckoEntry, 'main.js'), 'const x={web_package_version:"3.51.0",runtime_version:()=>"3.51.0"};');
  const env = { HOME: dir, USERPROFILE: dir, LOCALAPPDATA: local, DCD_CONFIG_DIR: path.join(dir, 'cfg'), DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  clearSamanthaRuntimeCache();

  const win = freshClientIdentity('windows-client');
  const info = resolveSamanthaRuntimeVersionInfo({ env, identity: win });
  assert.equal(info.version, '3.51.0');
  assert.equal(info.source, 'hot-update');
  assert.equal(info.resourceSource, 'gecko');
  assert.equal(info.surface, 'windows-client');

  const profile = readSamanthaVersionProfile(env, Date.now(), { surface: 'windows-client' });
  assert.equal(profile.pcVersion, '2.40.21');
  assert.equal(profile.runtimeVersion, '3.51.0');
  assert.equal(profile.source, 'local-resource');

  const adapter = getDesktopAdapter('windows-client', { env });
  assert.equal(adapter.localBuild.pcVersion, '2.40.21');
  assert.equal(adapter.localBuild.bundledRuntimeVersion, '3.49.20');
  assert.equal(adapter.localBuild.hotUpdateRuntimeVersion, '3.51.0');
  assert.equal(adapter.endpoint, '/samantha/chat/completion');
  assert.equal(adapter.channel, 'win:samantha');
  assert.equal(adapter.effective.runtimeVersion, '3.51.0');

  clearSamanthaRuntimeCache();
  const macInfo = resolveSamanthaRuntimeVersionInfo({
    env,
    identity: { surface: 'mac-client', platform: 'macos', profile: 'mac' },
  });
  assert.equal(macInfo.version, '3.51.3');
  assert.equal(macInfo.source, 'fallback');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('桌面适配器：同步画像按 surface 隔离，Windows 画像更新身份/query/headers，通用 Mac 清单不串端', () => {
  const dir = tempDir('dcd-surface-profile-');
  const cfg = path.join(dir, 'cfg');
  const macUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.14';
  const winUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.40.22';
  writeFile(path.join(cfg, 'samantha-hotupdate.json'), JSON.stringify({
    runtime_version: '3.50.7', pc_version: '2.41.14', chromium_version: '147.0.7727.149',
    channel: 'mac_official', user_agent: macUa,
  }));
  writeFile(path.join(cfg, 'samantha-hotupdate-windows.json'), JSON.stringify({
    surface: 'windows-client', runtime_version: '3.52.0', pc_version: '2.40.22',
    chromium_version: '147.0.7727.200', channel: 'win_test', user_agent: winUa,
  }));
  const env = { HOME: dir, USERPROFILE: dir, LOCALAPPDATA: path.join(dir, 'no-local'), DCD_CONFIG_DIR: cfg, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  clearSamanthaRuntimeCache();

  const winBase = freshClientIdentity('windows-client');
  const migrated = backfillClientIdentity({
    ...winBase, pcVersion: '2.40.20', runtimeVersion: '3.50.3', samanthaRuntimeVersion: '3.50.3',
  }, { env });
  assert.equal(migrated.changed, true);
  assert.equal(migrated.identity.pcVersion, '2.40.22');
  assert.equal(migrated.identity.runtimeVersion, '3.52.0');
  assert.equal(migrated.identity.samanthaRuntimeVersion, '3.52.0');
  assert.equal(migrated.identity.chromiumVersion, '147.0.7727.200');
  assert.equal(migrated.identity.channel, 'win_test');
  assert.equal(migrated.identity.userAgent, winUa);

  const q = buildSamanthaQuery({
    clientDeviceId: winBase.deviceId, clientAppId: 582478, accountIdentity: migrated.identity, env,
  });
  assert.equal(q.os, 'Windows');
  assert.equal(q.pc_version, '2.40.22');
  assert.equal(q.doubao_pc_version, '2.40.22');
  assert.equal(q.runtime_version, '3.52.0');
  assert.equal(q.chromium_version, '147.0.7727.200');
  assert.equal(q.channel, 'win_test');
  const h = buildSamanthaHeaders({ accountIdentity: migrated.identity, clientProfile: 'desktop', env });
  assert.equal(h['user-agent'], winUa);
  assert.equal(h['sec-ch-ua-platform'], '"Windows"');

  // 只有通用 Mac 清单时，Windows 不得继承 Mac 画像。
  const dir2 = tempDir('dcd-surface-macleak-');
  const cfg2 = path.join(dir2, 'cfg');
  writeFile(path.join(cfg2, 'samantha-hotupdate.json'), JSON.stringify({
    runtime_version: '3.50.7', pc_version: '2.41.14', chromium_version: '147.0.7727.149',
    channel: 'mac_official', user_agent: macUa,
  }));
  const env2 = { HOME: dir2, USERPROFILE: dir2, LOCALAPPDATA: path.join(dir2, 'no-local'), DCD_CONFIG_DIR: cfg2, DCD_MAC_APP_DIR: path.join(dir2, 'no-apps') };
  clearSamanthaRuntimeCache();
  const winStatic = freshClientIdentity('windows-client');
  const unchanged = backfillClientIdentity(winStatic, { env: env2 });
  assert.equal(unchanged.identity.pcVersion, '2.41.16');
  assert.equal(unchanged.identity.runtimeVersion, '3.50.7');
  assert.equal(unchanged.identity.channel, 'win');
  const qWin = buildSamanthaQuery({
    clientDeviceId: winStatic.deviceId, clientAppId: 582478, accountIdentity: winStatic, env: env2,
  });
  assert.equal(qWin.runtime_version, '3.50.7');
  assert.equal(qWin.channel, 'win');
  const qMac = buildSamanthaQuery({
    clientDeviceId: 'dev-mac', clientAppId: 582478,
    accountIdentity: { surface: 'mac-client', platform: 'macos', profile: 'mac' }, env: env2,
  });
  assert.equal(qMac.runtime_version, '3.50.7');
  assert.equal(qMac.channel, 'mac_official');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
});

test('桌面适配器：Windows 官方身份走 win:samantha，传统 desktop profile 仍走 desktop:work', async () => {
  const win = freshClientIdentity('windows-client');
  const mac = freshClientIdentity('mac-client');
  assert.equal(channelForRequest('desktop', { accountIdentity: win }), 'win:samantha');
  assert.equal(endpointForChannel('win:samantha'), '/samantha/chat/completion');
  assert.equal(transportForChannel('win:samantha'), 'samantha');
  assert.equal(channelForRequest('desktop'), 'desktop:work');
  assert.equal(endpointForChannel('desktop:work'), '/chat/completion');
  assert.equal(transportForChannel('desktop:work'), 'work');
  assert.equal(channelForRequest('mac', { accountIdentity: mac }), 'mac:samantha');
  assert.equal(accountMetadataProfile(win), 'desktop');
  assert.equal(accountMetadataProfile(mac), 'mac');

  const dir = tempDir('dcd-win-dispatch-');
  const env = { HOME: dir, USERPROFILE: dir, LOCALAPPDATA: path.join(dir, 'no-local'), DCD_CONFIG_DIR: path.join(dir, 'cfg'), DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  clearSamanthaRuntimeCache();
  const calls = [];
  const raw = [
    samanthaFrame(2002, { conversation_id: '0', local_conversation_id: 'lc1', local_message_id: 'lm1', section_id: '0' }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 4, message: { id: 'm1', content: JSON.stringify({ text: 'win-ok' }) } }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 1, is_finish: true, tts_content: 'win-ok', message: { id: 'm1', content: '{}' } }),
    samanthaFrame(2003, {}),
  ].join('');
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(openSseStream(raw).body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const res = await dispatch({
    text: '只回复 win-ok', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000, env,
    useSamanthaChat: true, clientProfile: 'desktop',
    clientDeviceId: win.deviceId, clientIid: win.iid, clientAppId: 582478,
    accountIdentity: win,
  });
  assert.equal(res.ok, true);
  assert.equal(res.transport, 'samantha');
  assert.equal(res.text, 'win-ok');
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/samantha/chat/completion');
  assert.equal(url.searchParams.get('os'), 'Windows');
  assert.equal(url.searchParams.get('pc_version'), '2.41.16');
  assert.equal(url.searchParams.get('runtime_version'), '3.50.7');
  assert.equal(url.searchParams.get('channel'), 'win');
  assert.equal(url.searchParams.has('a_bogus'), false);
  assert.match(calls[0].init.headers['user-agent'], /Windows NT 10\.0.*SamanthaDoubao\/2\.41\.16/);
  assert.equal(calls[0].init.headers['sec-ch-ua-platform'], '"Windows"');
  assert.equal(calls[0].init.headers.origin, 'https://www.doubao.com');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('桌面适配器：管理后台概览输出公开版本矩阵，版本漂移检测按端分别计算', () => {
  const dir = tempDir('dcd-adapter-overview-');
  const cfg = path.join(dir, 'cfg');
  writeFile(path.join(cfg, 'samantha-hotupdate-mac.json'), JSON.stringify({
    runtime_version: '3.51.3', pc_version: '2.42.12', chromium_version: '147.0.7727.149', channel: 'mac_official',
  }));
  const env = { HOME: dir, USERPROFILE: dir, LOCALAPPDATA: path.join(dir, 'no-local'), DCD_CONFIG_DIR: cfg, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  clearSamanthaRuntimeCache();
  const overview = getDesktopAdapterOverview({ env });
  assert.deepEqual(overview.adapters.map((a) => a.surface), ['windows-client', 'mac-client']);
  const win = overview.adapters.find((a) => a.surface === 'windows-client');
  const mac = overview.adapters.find((a) => a.surface === 'mac-client');
  assert.equal(win.channel, 'win:samantha');
  assert.equal(win.endpoint, '/samantha/chat/completion');
  assert.equal(win.verification, 'resource-inspected');
  assert.equal(win.effective.runtimeVersion, '3.50.7');
  assert.equal(mac.verification, 'resource-inspected');
  assert.equal(mac.effective.runtimeVersion, '3.51.3');
  assert.equal(mac.effective.runtimeSource, 'hot-update');
  assert.ok(!JSON.stringify(overview).includes('deviceId'));
  assert.ok(!JSON.stringify(overview).includes('cookie'));

  const accounts = [
    { id: 'win', label: 'Win', identity: freshClientIdentity('windows-client') },
    { id: 'mac', label: 'Mac', identity: freshClientIdentity('mac-client') },
  ];
  const drift = detectVersionDrift({ accounts, env });
  assert.equal(drift.ok, true);
  assert.equal(drift.accountsChecked, 2);
  assert.equal(drift.runtimes['mac-client'].version, '3.51.3');
  assert.equal(drift.runtimes['windows-client'].version, '3.50.7');
  fs.rmSync(dir, { recursive: true, force: true });
});
