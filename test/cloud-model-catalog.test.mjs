import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseModelCatalog,
  workModeModels,
  fetchModelCatalog,
  createModelCatalogClient,
} from '../src/cloud/model-catalog.mjs';

const IDENTITY = {
  surface: 'mac-client', platform: 'macos', profile: 'mac', appId: '582478',
  deviceId: '1234567890123456', iid: '1234567890123457', webId: '1234567890123456789',
  teaUuid: '1234567890123456', webTabId: '550e8400-e29b-41d4-a716-446655440000',
  fp: 'verify_1234567890123456', channel: 'mac_official', pcVersion: '2.41.14',
  runtimeVersion: '3.50.6', chromiumVersion: '147.0.7727.149', versionCode: '20800',
};

const rawCatalog = {
  data: {
    entry_list: [{
      active_switch_conf: {
        use_menu_conf_v2: true,
        menu_conf_v2: {
          mode_list: {
            item_list: [
              {
                mode_id: '1', agent_mode: 2, name: '对话',
                model_list: { item_list: [{ model_item_key: 'fast', item_id: '0', name: '快速' }] },
              },
              {
                mode_id: '3', agent_mode: 1, name: '工作',
                model_list: {
                  item_list: [
                    { model_item_key: 'seed-lite-7b', item_id: '10001', name: '豆包 2.1 Lite', model_extra_params: '{"memory_profile":"256k","total_window_size":"256000"}' },
                    { model_item_key: 'person-deepseek', item_id: '10001', name: 'DeepSeek', model_extra_params: { memory_profile: '300k_230', total_window_size: '300000' } },
                    { model_item_key: 'work-auto', item_id: '9', name: '自动', model_extra_params: { total_window_size: '256000' } },
                  ],
                },
              },
            ],
          },
        },
      },
    }],
  },
};

test('parseModelCatalog parses v2 modes, JSON extra params, and distinguishes work models', () => {
  const all = parseModelCatalog(rawCatalog);
  assert.deepEqual(all.map((m) => m.id), ['fast', 'seed-lite-7b', 'person-deepseek', 'work-auto']);
  const work = workModeModels(all);
  assert.deepEqual(work.map((m) => m.id), ['seed-lite-7b', 'person-deepseek', 'work-auto']);
  const lite = work.find((m) => m.id === 'seed-lite-7b');
  assert.equal(lite.name, '豆包 2.1 Lite');
  assert.equal(lite.modeId, '3');
  assert.equal(lite.agentMode, 1);
  assert.deepEqual(lite.extra, { memory_profile: '256k', total_window_size: '256000' });
  const auto = work.find((m) => m.id === 'work-auto');
  assert.equal(auto.deepThink, 9);
});

test('parseModelCatalog prefers work-mode entry when same model key appears in multiple modes', () => {
  const reply = {
    data: { entry_list: [{ active_switch_conf: { use_menu_conf_v2: true, menu_conf_v2: {
      mode_list: { item_list: [
        { mode_id: '1', agent_mode: 2, name: '对话', model_list: { item_list: [{ model_item_key: 'shared', item_id: '3', name: 'Shared' }] } },
        { mode_id: '3', agent_mode: 1, name: '工作', model_list: { item_list: [{ model_item_key: 'shared', item_id: '10001', name: 'Shared Work' }] } },
      ] },
    } } }] },
  };
  const all = parseModelCatalog(reply);
  assert.equal(all.length, 1);
  assert.equal(all[0].modeId, '3');
  assert.equal(all[0].name, 'Shared Work');
});

test('fetchModelCatalog uses launch -> brief_list and sends cookie without exposing it', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), cookie: init.headers.cookie, method: init.method });
    const body = String(url).includes('/alice/user/launch')
      ? { code: 0, data: { assistant_bot_id: 'bot-1' } }
      : { code: 0, ...rawCatalog };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const catalog = await fetchModelCatalog({ cookies: 'sessionid=test-secret', identity: IDENTITY, fetchImpl });
  assert.equal(seen.length, 2);
  assert.match(seen[0].url, /\/alice\/user\/launch\?/);
  assert.match(seen[0].url, /aid=582478/);
  assert.match(seen[0].url, /pc_version=2\.41\.14/);
  assert.match(seen[0].url, /channel=mac_official/);
  assert.match(seen[1].url, /\/alice\/slot\/action_bar_v3\/brief_list\?/);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].cookie, 'sessionid=test-secret');
  assert.equal(catalog.botId, 'bot-1');
  assert.equal(catalog.models.length, 4);
});

test('createModelCatalogClient caches, dedupes, refreshes, and falls back to stale data on failure', async () => {
  let calls = 0;
  let fail = false;
  const fetchImpl = async (url) => {
    const route = String(url).includes('/alice/user/launch') ? 'launch' : 'models';
    if (fail) throw new Error('network down');
    if (route === 'launch') calls += 1;
    const body = route === 'launch' ? { code: 0, data: { assistant_bot_id: 'bot-1' } } : { code: 0, ...rawCatalog };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  let clock = 1000;
  const client = createModelCatalogClient({ cookies: 'sessionid=test-secret', identity: IDENTITY, fetchImpl, ttlMs: 100, now: () => clock });
  const a = await client.getCatalog();
  const b = await client.getCatalog();
  assert.equal(calls, 1);
  assert.equal(a.models.length, b.models.length);
  clock += 101;
  await client.getCatalog();
  assert.equal(calls, 2);
  fail = true;
  clock += 101;
  const stale = await client.getCatalog();
  assert.equal(stale.stale, true);
  assert.match(stale.error, /network down/);
  assert.equal(stale.models.length, 4);
});

test('createModelCatalogClient offlineOnly 只读内置快照，不发起上游请求，显式 forceRefresh 才联网', async () => {
  let fetches = 0;
  const fetchImpl = async () => { fetches += 1; throw new Error('network should not be called'); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-catalog-offline-'));
  const cacheFile = path.join(dir, 'model-catalog-cache.json');
  const client = createModelCatalogClient({
    account: { id: 'acc_offline', cookieHeader: 'sessionid=test-secret', identity: IDENTITY },
    fetchImpl, offlineOnly: true, offlineFallback: true, diskCacheFile: cacheFile,
  });
  const a = await client.getCatalog();
  assert.equal(fetches, 0);
  assert.equal(a.source, 'bundled-fallback');
  assert.ok(a.models.some((m) => m.id === 'person-deepseek-v4-1-flash-261017'));
  const b = await client.getCatalog();
  assert.equal(fetches, 0);
  assert.equal(b.source, 'bundled-fallback');
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(cacheFile).mode & 0o777), 0o600);
});
