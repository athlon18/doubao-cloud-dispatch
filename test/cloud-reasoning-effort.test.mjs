import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, normalizeReasoningEffort, REASONING_LEVEL_NUMERIC } from '../src/cloud/protocol.mjs';
import { buildAndroidPayload, buildIosPayload } from '../src/cloud/mobile-protocol.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

test('normalizeReasoningEffort: 未知/非法档位回退默认 5', () => {
  assert.equal(normalizeReasoningEffort(undefined), 5);
  assert.equal(normalizeReasoningEffort(null), 5);
  assert.equal(normalizeReasoningEffort(''), 5);
  assert.equal(normalizeReasoningEffort('bogus'), 5);
  assert.equal(normalizeReasoningEffort(9), 5);
  assert.equal(normalizeReasoningEffort(-1), 5);
});

test('normalizeReasoningEffort: 线侧档位映射到原生数值，最高档为 5', () => {
  assert.equal(normalizeReasoningEffort('low'), 1);
  assert.equal(normalizeReasoningEffort('medium'), 2);
  assert.equal(normalizeReasoningEffort('high'), 3);
  assert.equal(normalizeReasoningEffort('xhigh'), 4);
  assert.equal(normalizeReasoningEffort('max'), 5);
  assert.equal(normalizeReasoningEffort('ultra'), 5);
  assert.equal(normalizeReasoningEffort('persistent'), 5);
  assert.equal(normalizeReasoningEffort('XHIGH'), 4);
  // 原生数值直通，范围 1..5
  assert.equal(normalizeReasoningEffort(3), 3);
  assert.equal(normalizeReasoningEffort('4'), 4);
  // 最高档组（max/ultra/persistent）都落到原生顶档 5
  for (const top of ['max', 'ultra', 'persistent']) {
    assert.equal(REASONING_LEVEL_NUMERIC[top], 5, `${top} 应为顶档`);
  }
});

test('buildPayload: 传入最高档 max 时原生载荷携带 reasoning_effort=5', () => {
  const p = buildPayload('只回复 pong', { reasoningEffort: 'max' });
  assert.equal(p.option.conversation_init_ext.reasoning_effort, '5');
  assert.equal(p.option.aggregate_params.reasoning_effort, '5');
  assert.equal(p.option.model_config.reasoning_effort, 5);
});

test('buildPayload: 默认档位为 5（未传档位时保持既有行为）', () => {
  const p = buildPayload('只回复 pong', {});
  assert.equal(p.option.conversation_init_ext.reasoning_effort, '5');
  assert.equal(p.option.model_config.reasoning_effort, 5);
});

function catalogModel(id) {
  return { id, name: id, modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: {} };
}
function staticCatalog(models) {
  const entries = models.map(catalogModel);
  return { async getCatalog() { return { botId: 'test-bot', models: entries, fetchedAt: Date.now() }; } };
}

async function postJson(base, headers, path, body) {
  return fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
}

test('网关：Responses 请求 reasoning.effort 透传到聊天链路', async () => {
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'fake', timeoutSec: 5 };
  const captured = [];
  const chat = async ({ reasoningEffort, ...rest }) => {
    captured.push({ reasoningEffort, model: rest.model });
    return { text: '{"tool_calls":[]}', meta: { profile: 'fake' } };
  };
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog(['model-a']) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const headers = { authorization: 'Bearer test-key', 'content-type': 'application/json' };
  try {
    const res = await postJson(base, headers, '/v1/responses', {
      model: 'model-a',
      stream: false,
      reasoning: { effort: 'max' },
      input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'pong' }] }],
    });
    assert.equal(res.status, 200);
    assert.equal(captured[0].reasoningEffort, 'max');
    assert.equal(captured[0].model, 'model-a');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('网关：Chat Completions 请求顶层 reasoning_effort 透传', async () => {
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'fake', timeoutSec: 5 };
  const captured = [];
  const chat = async ({ reasoningEffort, ...rest }) => {
    captured.push({ reasoningEffort });
    return { text: '{}', meta: { profile: 'fake' } };
  };
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog(['model-a']) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const headers = { authorization: 'Bearer test-key', 'content-type': 'application/json' };
  try {
    const res = await postJson(base, headers, '/v1/chat/completions', {
      model: 'model-a',
      stream: false,
      reasoning_effort: 'low',
      messages: [{ role: 'user', content: 'pong' }],
    });
    assert.equal(res.status, 200);
    assert.equal(captured[0].reasoningEffort, 'low');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('网关：Anthropic Messages 请求顶层 reasoning_effort 透传', async () => {
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'fake', timeoutSec: 5 };
  const captured = [];
  const chat = async ({ reasoningEffort, ...rest }) => {
    captured.push({ reasoningEffort, model: rest.model });
    return { text: '{"content":[{"type":"text","text":"pong"}]}', meta: { profile: 'fake' } };
  };
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog(['model-a']) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const headers = {
    'x-api-key': 'test-key', 'anthropic-version': '2023-06-01', 'content-type': 'application/json',
  };
  try {
    const res = await postJson(base, headers, '/v1/messages', {
      model: 'model-a',
      max_tokens: 64,
      stream: false,
      reasoning_effort: 'high',
      messages: [{ role: 'user', content: 'pong' }],
    });
    assert.equal(res.status, 200);
    assert.equal(captured[0].reasoningEffort, 'high');
    assert.equal(captured[0].model, 'model-a');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

const MOBILE_LEVEL_CASES = [
  ['minimal', 1], ['low', 1], ['medium', 2], ['high', 3], ['xhigh', 4],
  ['max', 5], ['ultra', 5], ['persistent', 5],
  [3, 3], ['4', 4], ['bogus', 5], ['', 5],
];

test('mobile Android 载荷：档位归一化到原生数值，model_config=数值、aggregate/init_ext=字符串', () => {
  for (const [level, n] of MOBILE_LEVEL_CASES) {
    const p = buildAndroidPayload('只回复 pong', { reasoningEffort: level });
    assert.equal(p.option.model_config.reasoning_effort, n, `android model_config ${level}`);
    assert.equal(p.option.aggregate_params.reasoning_effort, String(n), `android aggregate ${level}`);
    assert.equal(p.option.conversation_init_ext.reasoning_effort, String(n), `android init_ext ${level}`);
  }
});

test('mobile iOS 载荷：档位归一化到原生数值，model_config=数值、aggregate=字符串', () => {
  for (const [level, n] of MOBILE_LEVEL_CASES) {
    const p = buildIosPayload('只回复 pong', { reasoningEffort: level });
    assert.equal(p.option.model_config.reasoning_effort, n, `ios model_config ${level}`);
    assert.equal(p.option.aggregate_params.reasoning_effort, String(n), `ios aggregate ${level}`);
  }
});
