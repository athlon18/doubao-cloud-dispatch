import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGatewayPrompt,
  collectFunctionTools,
  parseModelReply,
  buildOutputItems,
  streamCompletedResponse,
} from '../src/gateway/responses.mjs';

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
