import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseModelCatalog,
  parseContextLengthConfig,
  contextLengthOptions,
  modelContextWindow,
  modelContextLengthKey,
} from '../src/cloud/model-catalog.mjs';
import {
  listGatewayModels,
  resolveGatewayModel,
  resolveGatewayContextLength,
} from '../src/gateway/cloud.mjs';
import { buildPayload, buildSamanthaPayload } from '../src/cloud/protocol.mjs';
import { buildAndroidPayload, buildIosPayload } from '../src/cloud/mobile-protocol.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { createAdminStore } from '../src/admin/store.mjs';
import { syncCodex } from '../bin/sync-model-catalog.mjs';

const logger = { log() {}, error() {} };
const contextConfig = {
  default_key: '300k',
  option_list: [
    { key: '256k', name: '256K' },
    { key: '300k', name: '300K' },
    { key: '1m', name: '1M' },
  ],
};

function contextualModel() {
  return {
    id: 'person-deepseek',
    name: 'DeepSeek V4.1 Flash',
    modeId: '3',
    agentMode: 1,
    modeName: '工作',
    deepThink: 10001,
    extra: { memory_profile: '300k_230', total_window_size: '300000' },
    contextLength: {
      defaultKey: '300k',
      options: [
        { key: '256k', name: '256K', contextWindow: 256000 },
        { key: '300k', name: '300K', contextWindow: 300000 },
        { key: '1m', name: '1M', contextWindow: 1000000 },
      ],
    },
  };
}

function plainModel() {
  return {
    id: 'plain-model', name: 'Plain', modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001,
    extra: { total_window_size: '128000' },
  };
}

function staticCatalog(models) {
  return { async getCatalog() { return { botId: 'test-bot', models: models.map((m) => ({ ...m })), fetchedAt: Date.now() }; } };
}

test('parseModelCatalog 解析 context_length_config 并支持按档位取上下文窗口', () => {
  const reply = {
    data: {
      entry_list: [{
        active_switch_conf: {
          use_menu_conf_v2: true,
          menu_conf_v2: {
            mode_list: {
              item_list: [{
                mode_id: '3', agent_mode: 1, name: '工作',
                model_list: {
                  item_list: [{
                    model_item_key: 'person-deepseek', item_id: '10001', name: 'DeepSeek',
                    model_extra_params: { memory_profile: '300k_230', total_window_size: '300000' },
                    context_length_config: contextConfig,
                  }],
                },
              }],
            },
          },
        },
      }],
    },
  };
  const [model] = parseModelCatalog(reply);
  assert.equal(model.contextLength.defaultKey, '300k');
  assert.deepEqual(contextLengthOptions(model).map((o) => [o.key, o.name, o.contextWindow]), [
    ['256k', '256K', 256000],
    ['300k', '300K', 300000],
    ['1m', '1M', 1000000],
  ]);
  assert.equal(modelContextWindow(model), 300000);
  assert.equal(modelContextWindow(model, '256k'), 256000);
  assert.equal(modelContextWindow(model, '1m'), 1000000);
  assert.equal(modelContextLengthKey(model, '1M'), '1m');
  assert.equal(modelContextLengthKey(model, 'bad'), null);
  const plain = plainModel();
  assert.deepEqual(contextLengthOptions(plain), []);
  assert.equal(modelContextWindow(plain), 128000);
  const malformed = parseContextLengthConfig({ option_list: [{ name: 'missing key' }] });
  assert.equal(malformed, null);
});

test('网关模型列表生成上下文档位元数据与虚拟变体，并校验/回退档位', () => {
  const catalog = { models: [contextualModel(), plainModel()] };
  const listed = listGatewayModels(catalog);
  assert.deepEqual(listed.map((m) => m.id), [
    'person-deepseek',
    'person-deepseek--ctx-256k',
    'person-deepseek--ctx-1m',
    'plain-model',
  ]);
  assert.equal(listed[0].context_window, 300000);
  assert.deepEqual(listed[0].context_window_options, [
    { key: '256k', name: '256K', context_window: 256000, default: false },
    { key: '300k', name: '300K', context_window: 300000, default: true },
    { key: '1m', name: '1M', context_window: 1000000, default: false },
  ]);
  assert.equal(listed[1].display_name, 'DeepSeek V4.1 Flash · 256K');
  assert.equal(listed[1].context_window, 256000);
  assert.equal(listed[1].base_model, 'person-deepseek');
  assert.equal(listed[1].context_length_key, '256k');
  assert.equal(listed[3].context_window_options, undefined);

  const cfg = { defaultModel: 'person-deepseek' };
  const variant = resolveGatewayModel(cfg, 'person-deepseek--ctx-1m', catalog.models);
  assert.equal(variant.ok, true);
  assert.equal(variant.model, 'person-deepseek');
  assert.equal(variant.contextLengthKey, '1m');
  const invalid = resolveGatewayModel(cfg, 'person-deepseek--ctx-999m', catalog.models);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.invalidContextKey, '999m');

  assert.equal(resolveGatewayContextLength(variant, undefined).key, '1m');
  assert.equal(resolveGatewayContextLength(variant, '1m').key, '1m');
  assert.equal(resolveGatewayContextLength(variant, '256k').ok, false);
  assert.equal(resolveGatewayContextLength({ requested: 'person-deepseek', entry: contextualModel() }, '256k').key, '256k');
  assert.equal(resolveGatewayContextLength({ requested: 'person-deepseek', entry: contextualModel() }, '999m').ok, false);
  assert.equal(resolveGatewayContextLength({ requested: 'plain-model', entry: plainModel() }, '1m').ok, false);
  assert.equal(resolveGatewayContextLength({ requested: 'plain-model', entry: plainModel() }, undefined).ok, true);
});

test('网关三协议入口均解析 context_length/变体并透传 memoryProfileKey，非法档位返回 400', async () => {
  const captured = [];
  const chat = async (args) => {
    captured.push(args);
    return { text: 'ok', meta: { profile: 'fake' } };
  };
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'person-deepseek', profile: 'fake', apiKey: 'test-key', timeoutSec: 5 };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog([contextualModel(), plainModel()]) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const openaiHeaders = { authorization: 'Bearer test-key', 'content-type': 'application/json' };
  const anthropicHeaders = { 'x-api-key': 'test-key', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  try {
    const modelList = await fetch(`${base}/v1/models`, { headers: { authorization: 'Bearer test-key' } }).then((r) => r.json());
    assert.ok(modelList.data.some((m) => m.id === 'person-deepseek--ctx-1m'));
    assert.equal(modelList.data.find((m) => m.id === 'person-deepseek').context_window_options.length, 3);

    let res = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'person-deepseek--ctx-1m', input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }] }),
    });
    assert.equal(res.status, 200);
    assert.equal(captured.at(-1).model, 'person-deepseek');
    assert.equal(captured.at(-1).memoryProfileKey, '1m');

    res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'person-deepseek', context_length: '256k', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(res.status, 200);
    assert.equal(captured.at(-1).memoryProfileKey, '256k');

    res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({ model: 'person-deepseek', max_tokens: 16, model_config: { memory_profile_key: '1m' }, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(res.status, 200);
    assert.equal(captured.at(-1).memoryProfileKey, '1m');

    const before = captured.length;
    res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'person-deepseek', context_length: '999m', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_context_length');
    res = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'plain-model', context_length: '1m', input: 'hi' }),
    });
    assert.equal(res.status, 400);
    res = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'person-deepseek--ctx-1m', context_length: '256k', input: 'hi' }),
    });
    assert.equal(res.status, 400);
    res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({ model: 'person-deepseek--ctx-999m', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(res.status, 404);
    assert.equal(captured.length, before);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('桌面、Samantha、Android、iOS 请求仅在显式选择时附带 memory_profile_key', () => {
  const desktop = buildPayload('hi', { modelItemKey: 'person-deepseek', memoryProfileKey: '1m' });
  assert.equal(desktop.option.model_config.memory_profile_key, '1m');
  assert.equal(buildPayload('hi', { modelItemKey: 'person-deepseek' }).option.model_config.memory_profile_key, undefined);

  const samantha = buildSamanthaPayload('hi', { modelItemKey: 'person-deepseek', memoryProfileKey: '256k' });
  assert.equal(samantha.model_config.memory_profile_key, '256k');
  assert.equal(samantha.model_config.model_item_key, 'person-deepseek');
  assert.equal(buildSamanthaPayload('hi', { modelItemKey: 'person-deepseek' }).model_config, undefined);

  const android = buildAndroidPayload('hi', { memoryProfileKey: '300k', mobileIdentity: { uid: '10001' } });
  assert.equal(android.option.model_config.memory_profile_key, '300k');
  assert.equal(buildAndroidPayload('hi', { mobileIdentity: { uid: '10001' } }).option.model_config.memory_profile_key, undefined);

  const ios = buildIosPayload('hi', { memoryProfileKey: '1m', mobileIdentity: { uid: '10001' } });
  assert.equal(ios.option.model_config.memory_profile_key, '1m');
  assert.equal(buildIosPayload('hi', { mobileIdentity: { uid: '10001' } }).option.model_config.memory_profile_key, undefined);
});

test('Codex 目录同步接受上下文变体并继承基础模型 reasoning 档位', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-context-sync-'));
  const file = path.join(dir, 'models.json');
  try {
    syncCodex({
      models: [{
        id: 'person-deepseek--ctx-1m',
        display_name: 'DeepSeek V4.1 Flash · 1M',
        context_window: 1000000,
        base_model: 'person-deepseek',
      }],
      args: { models: file },
      overrides: {
        'person-deepseek': {
          default_reasoning_level: 'max',
          supported_reasoning_levels: [{ effort: 'max' }],
        },
      },
    });
    const [saved] = JSON.parse(fs.readFileSync(file, 'utf8')).models;
    assert.equal(saved.slug, 'person-deepseek--ctx-1m');
    assert.equal(saved.display_name, 'DeepSeek V4.1 Flash · 1M (Doubao Cloud)');
    assert.equal(saved.context_window, 1000000);
    assert.equal(saved.max_context_window, 1000000);
    assert.equal(saved.default_reasoning_level, 'max');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('管理后台模型接口返回上下文档位，快速测试透传 contextLength', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-context-admin-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const adminToken = store.setAdminToken('test-admin-token-context');
  store.saveGatewayConfig({ defaultModel: 'person-deepseek', timeoutSec: 5, profile: 'desktop' });
  const captured = [];
  const chat = async (args) => { captured.push(args); return { text: 'pong', meta: { profile: 'fake' } }; };
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'person-deepseek', apiKey: '', profile: 'desktop', timeoutSec: 5 };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog([contextualModel()]), adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(p, { method = 'GET', body, auth = true } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && cookie) headers.cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { res, data, text };
  }
  try {
    const page = await api('/admin', { auth: false });
    assert.match(page.text, /\/api\/admin\/ui\.js/);
    const ui = await api('/api/admin/ui.js', { auth: false });
    assert.equal(ui.res.status, 200);
    assert.match(ui.text, /testContextField/);
    assert.match(ui.text, /context_window_options|contextLength\?\.options/);
    const login = await api('/api/admin/login', { method: 'POST', body: { token: adminToken }, auth: false });
    cookie = String(login.res.headers.get('set-cookie') || '').split(';')[0];
    const models = await api('/api/admin/models');
    assert.equal(models.res.status, 200);
    assert.deepEqual(models.data.models[0].contextLength, {
      defaultKey: '300k',
      options: [
        { key: '256k', name: '256K', contextWindow: 256000, default: false },
        { key: '300k', name: '300K', contextWindow: 300000, default: true },
        { key: '1m', name: '1M', contextWindow: 1000000, default: false },
      ],
    });
    const testRes = await api('/api/admin/test', {
      method: 'POST',
      body: { model: 'person-deepseek', protocol: 'openai-responses', message: '只回复 pong', stream: false, contextLength: '1m' },
    });
    assert.equal(testRes.res.status, 200);
    assert.equal(testRes.data.ok, true);
    assert.equal(captured.at(-1).memoryProfileKey, '1m');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
