import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGatewayPrompt,
  collectFunctionTools,
  parseModelReply,
  buildOutputItems,
  streamCompletedResponse,
} from '../src/gateway/responses.mjs';
import { gatewayConfig, gatewayModelIds, listGatewayModels, parseModelAliases, resolveGatewayModel } from '../src/gateway/cloud.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const tools = [
  {
    type: 'function',
    name: 'exec_command',
    description: 'Runs a shell command',
    parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] },
  },
  {
    type: 'namespaced',
    name: 'ignored',
    description: 'not a top-level function tool',
  },
];

test('collectFunctionTools keeps only top-level function tools', () => {
  assert.deepEqual(collectFunctionTools(tools).map((t) => t.name), ['exec_command']);
  assert.deepEqual(collectFunctionTools(undefined), []);
});

test('buildGatewayPrompt flattens responses input, tool history and protocol', () => {
  const body = {
    instructions: 'dev rules',
    tools,
    tool_choice: 'auto',
    input: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'run printf hi' }] },
      { type: 'function_call', call_id: 'call_1', name: 'exec_command', arguments: '{"cmd":"printf hi"}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'hi' },
    ],
  };
  const g = buildGatewayPrompt(body);
  assert.equal(g.allowTools, true);
  assert.equal(g.toolNames.has('exec_command'), true);
  assert.equal(g.toolNames.has('ignored'), false);
  assert.match(g.prompt, /GATEWAY TOOL PROTOCOL/);
  assert.match(g.prompt, /\[USER\]\nrun printf hi/);
  assert.match(g.prompt, /\[ASSISTANT TOOL CALL\]\ncall_id: call_1\nname: exec_command/);
  assert.match(g.prompt, /\[TOOL RESULT\]\ncall_id: call_1\nhi/);
  assert.match(g.prompt, /Never claim a tool is unavailable/);
});

test('buildGatewayPrompt skips protocol when tool_choice is none', () => {
  const g = buildGatewayPrompt({ tools, tool_choice: 'none', input: 'hello' });
  assert.equal(g.allowTools, false);
  assert.doesNotMatch(g.prompt, /GATEWAY TOOL PROTOCOL/);
  assert.equal(g.prompt, '[USER]\nhello');
});

test('parseModelReply parses bare JSON, fenced JSON and JSON with prose', () => {
  for (const raw of [
    '{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}',
    '```json\n{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}\n```',
    'sure:\n{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}',
  ]) {
    const parsed = parseModelReply(raw, new Set(['exec_command']));
    assert.equal(parsed.type, 'tool_calls');
    assert.deepEqual(JSON.parse(parsed.calls[0].arguments), { cmd: 'pwd' });
  }
});

test('parseModelReply normalizes function wrapper, string arguments and unknown tools', () => {
  const parsed = parseModelReply(JSON.stringify({
    tool_calls: [
      { type: 'function', function: { name: 'functions.exec_command', arguments: '{"cmd":"ls"}' } },
      { function: { name: 'not_allowed', arguments: '{}' } },
    ],
  }), new Set(['exec_command']));
  assert.equal(parsed.type, 'tool_calls');
  assert.equal(parsed.calls.length, 1);
  assert.equal(parsed.calls[0].name, 'exec_command');
  assert.deepEqual(JSON.parse(parsed.calls[0].arguments), { cmd: 'ls' });
});

test('parseModelReply returns plain text when no tool call exists', () => {
  assert.deepEqual(parseModelReply('OK', new Set(['exec_command'])), { type: 'text', text: 'OK' });
  assert.deepEqual(parseModelReply('', new Set(['exec_command'])), { type: 'text', text: '' });
});

test('buildOutputItems creates Responses function_call and message items', () => {
  const calls = parseModelReply('{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}', new Set(['exec_command']));
  const items = buildOutputItems(calls);
  assert.equal(items[0].type, 'function_call');
  assert.equal(items[0].name, 'exec_command');
  assert.equal(items[0].arguments, '{"cmd":"pwd"}');
  assert.match(items[0].call_id, /^call_/);

  const msg = buildOutputItems({ type: 'text', text: 'hello' });
  assert.equal(msg[0].type, 'message');
  assert.equal(msg[0].content[0].text, 'hello');
});

test('streamCompletedResponse emits valid SSE events for text', () => {
  const events = [];
  const res = {
    writableEnded: false,
    write(chunk) { events.push(chunk); },
  };
  streamCompletedResponse(res, { id: 'resp_1', model: 'm', parsed: { type: 'text', text: 'OK' } });
  const all = events.join('');
  assert.match(all, /event: response\.output_item\.added/);
  assert.match(all, /event: response\.output_text\.delta/);
  assert.match(all, /"text":"OK"/);
  assert.match(all, /event: response\.completed/);
});


test('gateway model list deduplicates configured ids and selects first as default', () => {
  const cfg = { defaultModel: ' model-a,model-b,model-a , ' };
  assert.deepEqual(gatewayModelIds(cfg), ['model-a', 'model-b']);
  assert.deepEqual(listGatewayModels(cfg).map((m) => m.id), ['model-a', 'model-b']);
});

test('gateway rejects unconfigured models instead of silently passing them to cloud', async () => {
  const cfg = { defaultModel: 'model-a,model-b', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'auto', timeoutSec: 5 };
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({ cfg, logger });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.model, 'model-a');
    assert.deepEqual(health.models, ['model-a', 'model-b']);

    const unauthorized = await fetch(`${base}/v1/models`);
    assert.equal(unauthorized.status, 401);

    const models = await fetch(`${base}/v1/models`, { headers: { authorization: 'Bearer test-key' } }).then((r) => r.json());
    assert.deepEqual(models.data.map((m) => m.id), ['model-a', 'model-b']);

    const bad = await fetch(`${base}/v1/responses`, {
      method: 'POST',
      headers: { authorization: 'Bearer test-key', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-6.3-astra', stream: true, input: 'hi' }),
    });
    assert.equal(bad.status, 400);
    const body = await bad.json();
    assert.equal(body.error.code, 'model_not_found');
    assert.match(body.error.message, /gpt-6\.3-astra/);
    assert.match(body.error.message, /model-a, model-b/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


test('gateway model aliases resolve explicitly and must target configured models', () => {
  const cfg = gatewayConfig({
    DOUBAO_GATEWAY_MODEL: 'model-a',
    DOUBAO_GATEWAY_MODEL_ALIASES: 'gpt-6.3-astra=model-a, codex-alias = model-a',
  });
  assert.deepEqual(cfg.modelAliases, { 'gpt-6.3-astra': 'model-a', 'codex-alias': 'model-a' });

  const aliased = resolveGatewayModel(cfg, 'gpt-6.3-astra');
  assert.equal(aliased.ok, true);
  assert.equal(aliased.alias, true);
  assert.equal(aliased.requested, 'gpt-6.3-astra');
  assert.equal(aliased.model, 'model-a');

  const direct = resolveGatewayModel(cfg, 'model-a');
  assert.equal(direct.ok, true);
  assert.equal(direct.alias, false);
  assert.equal(direct.model, 'model-a');

  assert.equal(resolveGatewayModel(cfg, 'unknown-model').ok, false);
  assert.throws(() => parseModelAliases('bad-entry'), /invalid model alias/);
  assert.throws(() => createGatewayServer({
    cfg: { defaultModel: 'model-a', modelAliases: { alias: 'model-b' }, apiKey: 'k' },
    logger: { log() {}, error() {} },
  }), /unconfigured model 'model-b'/);
});
