import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { runAdminCli } from '../src/admin/cli.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { createModelFallbackChat, looksLikeModelQueueNotice } from '../src/gateway/model-fallback.mjs';

const QUEUE_TEXT = '前方还有 1000+ 个任务，正在排队中';

function tempDir(prefix = 'dcd-fallback-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function staticCatalog(ids) {
  const entries = ids.map((id) => ({ id, name: id, modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: {} }));
  return { async getCatalog() { return { botId: 'test-bot', models: entries, fetchedAt: Date.now() }; } };
}

async function withGateway({ chat, models = ['model-a', 'model-b'], cfg = {}, logs = [] }, fn) {
  const logger = { log: (line) => logs.push(String(line)), warn: (line) => logs.push(String(line)), error: (line) => logs.push(String(line)) };
  const baseCfg = {
    host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: 'test-key',
    profile: 'fake', timeoutSec: 5, fallbackModels: ['model-b'], ...cfg,
  };
  const { server } = createGatewayServer({ cfg: baseCfg, logger, chat, catalogClient: staticCatalog(models) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const headers = { authorization: 'Bearer test-key', 'content-type': 'application/json' };

test('模型排队识别：只命中排队提示，不把普通文本当排队', () => {
  assert.equal(looksLikeModelQueueNotice(QUEUE_TEXT), true);
  assert.equal(looksLikeModelQueueNotice('  前方还有 23 个任务，正在排队中  '), true);
  assert.equal(looksLikeModelQueueNotice('前方还有路要走'), false);
  assert.equal(looksLikeModelQueueNotice('你好'), false);
  assert.equal(looksLikeModelQueueNotice('账号限流冷却中 710022004'), false);
});

test('模型级回退：非流式命中排队提示时自动切换备用模型', async () => {
  const calls = [];
  const logs = [];
  const chat = async (args) => {
    calls.push(args.model);
    if (args.model === 'model-a') return { text: QUEUE_TEXT, meta: { profile: 'p' } };
    return { text: '备用模型回答', meta: { profile: 'p' } };
  };
  await withGateway({ chat, logs }, async (base) => {
    const res = await fetch(base + '/v1/responses', {
      method: 'POST', headers,
      body: JSON.stringify({ model: 'model-a', input: '你好', stream: false }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const text = body.output?.[0]?.content?.[0]?.text || '';
    assert.equal(text, '备用模型回答');
    assert.deepEqual(calls, ['model-a', 'model-b']);
    assert.ok(logs.some((line) => /model=model-b fallbackFrom=model-a/.test(line)));
  });
});

test('模型级回退：流式排队提示先暂存，切备用模型后不泄漏排队文案', async () => {
  const calls = [];
  const chat = async (args) => {
    calls.push(args.model);
    if (args.model === 'model-a') {
      if (args.onEvent) {
        args.onEvent({ event: 'STREAM_CHUNK', state: { text: '前方还有' } });
        args.onEvent({ event: 'STREAM_CHUNK', state: { text: QUEUE_TEXT } });
      }
      return { text: QUEUE_TEXT, meta: { profile: 'p' } };
    }
    if (args.onEvent) args.onEvent({ event: 'STREAM_CHUNK', state: { text: '备用流式回答' } });
    return { text: '备用流式回答', meta: { profile: 'p' } };
  };
  await withGateway({ chat }, async (base) => {
    const res = await fetch(base + '/v1/responses', {
      method: 'POST', headers,
      body: JSON.stringify({ model: 'model-a', input: '你好', stream: true }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /备用流式回答/);
    assert.ok(!text.includes('排队中'));
    assert.deepEqual(calls, ['model-a', 'model-b']);
  });
});

test('模型级回退：普通流式文本不被误判，也不会切备用模型', async () => {
  const calls = [];
  const chat = async (args) => {
    calls.push(args.model);
    if (args.onEvent) args.onEvent({ event: 'STREAM_CHUNK', state: { text: '前方还有路要走' } });
    return { text: '前方还有路要走', meta: { profile: 'p' } };
  };
  await withGateway({ chat }, async (base) => {
    const res = await fetch(base + '/v1/responses', {
      method: 'POST', headers,
      body: JSON.stringify({ model: 'model-a', input: '你好', stream: true }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /前方还有路要走/);
    assert.deepEqual(calls, ['model-a']);
  });
});

test('模型级回退：排队类错误也切换；备用模型不在目录时跳过', async () => {
  const calls = [];
  const chat = async (args) => {
    calls.push(args.model);
    if (args.model === 'model-a') throw new Error(`dispatch: stream error: ${QUEUE_TEXT}`);
    if (args.model === 'missing-model') throw new Error('should not be called');
    return { text: '降级成功', meta: { profile: 'p' } };
  };
  await withGateway({ chat, cfg: { fallbackModels: ['missing-model', 'model-b'] } }, async (base) => {
    const res = await fetch(base + '/v1/chat/completions', {
      method: 'POST', headers,
      body: JSON.stringify({ model: 'model-a', messages: [{ role: 'user', content: 'hi' }], stream: false }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.choices?.[0]?.message?.content, '降级成功');
    assert.deepEqual(calls, ['model-a', 'model-b']);
  });
});

test('模型回退 wrapper：无备用配置时直接透传，不改变原有错误行为', async () => {
  let calls = 0;
  const base = async (args) => { calls += 1; return { text: `direct:${args.model}`, meta: {} }; };
  const chat = createModelFallbackChat({ baseChat: base, getConfig: () => ({ fallbackModels: [] }), logger: {} });
  const res = await chat({ model: 'model-a' });
  assert.equal(calls, 1);
  assert.equal(res.text, 'direct:model-a');
});

test('DCD 配置与 CLI/Web：fallbackModels 可保存、去重、页面可见', async () => {
  const dir = tempDir();
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const saved = store.saveGatewayConfig({ fallbackModels: ['model-b', 'model-c', 'model-b'] });
  assert.deepEqual(saved.fallbackModels, ['model-b', 'model-c']);
  assert.deepEqual(store.getGatewayConfig().fallbackModels, ['model-b', 'model-c']);

  const out = [];
  const code = await runAdminCli(['config', 'set', '--fallback-models', 'seed-lite-7b,model-c'], { env, stdout: (l) => out.push(String(l)), stderr: () => {} });
  assert.equal(code, 0);
  assert.deepEqual(store.getGatewayConfig().fallbackModels, ['seed-lite-7b', 'model-c']);
  assert.match(out.join('\n'), /fallbackModels=seed-lite-7b,model-c/);

  const showOut = [];
  await runAdminCli(['config', 'show'], { env, stdout: (l) => showOut.push(String(l)), stderr: () => {} });
  assert.match(showOut.join('\n'), /fallbackModels: seed-lite-7b,model-c/);

  const logger = { log() {}, warn() {}, error() {} };
  const chat = async () => ({ text: 'ok', meta: {} });
  const { server } = createGatewayServer({ cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, chat, catalogClient: staticCatalog(['model-a', 'model-b']), adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base + '/admin');
    const html = await page.text();
    assert.match(html, /\/api\/admin\/ui\.js/);
    const ui = await (await fetch(base + '/api/admin/ui.js')).text();
    assert.match(ui, /gatewayConfig/);

    const login = await fetch(base + '/api/admin/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: adminToken }),
    });
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const metaRes = await fetch(base + '/api/admin/meta', { headers: { cookie } });
    assert.equal(metaRes.status, 200);
    const meta = await metaRes.json();
    const metaFields = meta.gatewayConfig.sections.flatMap((s) => s.blocks).flatMap((b) => b.fields);
    const fallbackField = metaFields.find((f) => f.key === 'fallbackModels');
    assert.equal(fallbackField.id, 'cfgFallbackModels');
    assert.match(fallbackField.label, /备用模型/);
    const put = await fetch(base + '/api/admin/config', {
      method: 'PUT', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ gateway: { fallbackModels: ['model-b', 'model-c'] } }),
    });
    assert.equal(put.status, 200);
    const data = await put.json();
    assert.deepEqual(data.gateway.fallbackModels, ['model-b', 'model-c']);
    const get = await fetch(base + '/api/admin/config', { headers: { cookie } });
    const cfgData = await get.json();
    assert.deepEqual(cfgData.gateway.fallbackModels, ['model-b', 'model-c']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});