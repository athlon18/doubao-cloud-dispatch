import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGatewayPrompt,
  collectTools,
  collectFunctionTools,
  parseModelReply,
  buildOutputItems,
  streamCompletedResponse,
} from '../src/gateway/responses.mjs';
import { gatewayConfig, listGatewayModels, resolveGatewayModel, loadGatewayCatalog } from '../src/gateway/cloud.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const applyPatchGrammar = 'start: "*** Begin Patch" patch "*** End Patch"\npatch: /(.|\\n)+/';

function catalogModel(id, opts = {}) {
  const { extra = { memory_profile: '300k_230', total_window_size: '300000' }, ...rest } = opts;
  return { id, name: id, modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra, ...rest };
}
function staticCatalog(models) {
  const entries = models.map((m) => (typeof m === 'string' ? catalogModel(m) : m));
  return {
    calls: 0,
    async getCatalog() { this.calls += 1; return { botId: 'test-bot', models: entries, fetchedAt: Date.now() }; },
  };
}

const tools = [
  {
    type: 'function',
    name: 'exec_command',
    description: 'Runs a shell command',
    parameters: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] },
  },
  {
    type: 'custom',
    name: 'apply_patch',
    description: 'The `apply_patch` tool can be used to edit files.',
    format: { type: 'grammar', syntax: 'lark', definition: applyPatchGrammar },
  },
  {
    type: 'web_search',
    external_web_access: true,
  },
  {
    type: 'namespace',
    name: 'mcp',
    description: 'MCP tools',
    tools: [
      { type: 'function', name: 'search', description: 'Search docs', parameters: { type: 'object', properties: { q: { type: 'string' } } } },
      { type: 'custom', name: 'freeform_note', description: 'Write a note', format: { type: 'text' } },
    ],
  },
  {
    type: 'namespace',
    name: 'functions',
    description: 'Default namespace',
    tools: [
      { type: 'function', name: 'update_plan', description: 'Update plan', parameters: { type: 'object', properties: {} } },
    ],
  },
];

const patch = [
  '*** Begin Patch',
  '*** Add File: hello.txt',
  '+hello',
  '*** End Patch',
].join('\n');

test('collectTools supports function, freeform custom, and namespace tools while ignoring server built-ins', () => {
  const collected = collectTools(tools);
  assert.deepEqual(collected.map((t) => `${t.kind}:${t.id}`), [
    'function:exec_command',
    'custom:apply_patch',
    'function:mcp.search',
    'custom:mcp.freeform_note',
    'function:update_plan',
  ]);
  assert.equal(collected[1].format.syntax, 'lark');
  assert.equal(collected[1].format.definition, applyPatchGrammar);
  assert.equal(collected[2].namespace, 'mcp');
  assert.equal(collected[4].namespace, null);
  assert.deepEqual(collectFunctionTools(tools).map((t) => t.id), ['exec_command', 'mcp.search', 'update_plan']);
  assert.deepEqual(collectTools(undefined), []);
});

test('buildGatewayPrompt flattens responses history including custom tool calls and outputs', () => {
  const body = {
    instructions: 'dev rules',
    tools,
    tool_choice: 'auto',
    input: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'edit hello.txt' }] },
      { type: 'function_call', call_id: 'call_1', name: 'exec_command', arguments: '{"cmd":"ls"}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'hello.txt' },
      { type: 'custom_tool_call', call_id: 'call_2', name: 'apply_patch', input: patch },
      { type: 'custom_tool_call_output', call_id: 'call_2', output: 'Success' },
    ],
  };
  const g = buildGatewayPrompt(body);
  assert.equal(g.allowTools, true);
  assert.equal(g.toolMap.get('apply_patch').kind, 'custom');
  assert.equal(g.toolMap.get('mcp.search').namespace, 'mcp');
  assert.match(g.prompt, /GATEWAY TOOL PROTOCOL/);
  assert.match(g.prompt, /"apply_patch" \(custom \/ FREEFORM tool\)/);
  assert.match(g.prompt, /input grammar/);
  assert.match(g.prompt, /\*\*\* Begin Patch/);
  assert.match(g.prompt, /\[USER\]\nedit hello\.txt/);
  assert.match(g.prompt, /\[ASSISTANT TOOL CALL\]\ncall_id: call_1\nname: exec_command\narguments: \{"cmd":"ls"\}/);
  assert.match(g.prompt, /\[ASSISTANT TOOL CALL\]\ncall_id: call_2\nname: apply_patch\ninput: \*\*\* Begin Patch/);
  assert.match(g.prompt, /\[TOOL RESULT\]\ncall_id: call_2\nSuccess/);
  assert.match(g.prompt, /Never claim a tool is unavailable/);
  assert.match(g.prompt, /prefer it for file edits/);
});

test('buildGatewayPrompt compacts oversized tool descriptions and schema descriptions', () => {
  const words = 'Use this tool carefully. '.repeat(220);
  const g = buildGatewayPrompt({
    tools: [{
      type: 'function',
      name: 'huge_tool',
      description: `Short summary. ${words}`,
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: `Target path. ${words}` },
          force: { type: 'boolean' },
        },
        required: ['target'],
      },
    }],
    input: 'hello',
  });
  assert.ok(g.prompt.length < 4500, `prompt too long: ${g.prompt.length}`);
  assert.match(g.prompt, /huge_tool.*Short summary\./);
  assert.match(g.prompt, /…/);
  const tool = g.toolMap.get('huge_tool');
  assert.equal(tool.parameters.properties.force.type, 'boolean');
  assert.ok(tool.parameters.properties.target.description.length > 500, 'toolMap keeps original schema');
});

test('buildGatewayPrompt adds a final required-tool reminder only for explicit non-negated tool mention', () => {
  const explicit = buildGatewayPrompt({
    tools,
    input: [{ role: 'user', content: '请调用 exec_command 执行 ls，然后汇总结果。' }],
  });
  assert.match(explicit.prompt, /explicitly asks for tool\(s\) "exec_command": you MUST call the matching tool now/);
  assert.match(explicit.prompt, /Ignore older assistant prose/);

  const negated = buildGatewayPrompt({
    tools,
    input: [{ role: 'user', content: '不要调用 exec_command，直接回答即可。' }],
  });
  assert.doesNotMatch(negated.prompt, /explicitly asks for tool/);
  assert.doesNotMatch(negated.prompt, /latest user message asks for tool/);

  const ordinary = buildGatewayPrompt({
    tools,
    input: [{ role: 'user', content: '解释一下什么是 shell。' }],
  });
  assert.doesNotMatch(ordinary.prompt, /explicitly asks for tool/);
  assert.doesNotMatch(ordinary.prompt, /latest user message asks for tool/);

  const continuing = buildGatewayPrompt({
    tools,
    input: [
      { role: 'user', content: '请调用 exec_command 依次完成三步，完成后汇总。' },
      { type: 'function_call', call_id: 'c1', name: 'exec_command', arguments: '{"cmd":"step1"}' },
      { type: 'function_call_output', call_id: 'c1', output: 'step1 done' },
    ],
  });
  assert.doesNotMatch(continuing.prompt, /you MUST call the matching tool now/);
  assert.match(continuing.prompt, /latest user message asks for tool\(s\) "exec_command".*never repeat a completed step/);
  assert.match(continuing.prompt, /Once all requested steps have real \[TOOL RESULT\]s, stop calling tools/);
});

test('buildGatewayPrompt honors tool_choice none, required and a specific tool', () => {
  const none = buildGatewayPrompt({ tools, tool_choice: 'none', input: 'hello' });
  assert.equal(none.allowTools, false);
  assert.doesNotMatch(none.prompt, /GATEWAY TOOL PROTOCOL/);
  assert.equal(none.prompt, '[USER]\nhello');

  const required = buildGatewayPrompt({ tools, tool_choice: 'required', input: 'do it' });
  assert.equal(required.toolChoiceMode, 'required');
  assert.match(required.prompt, /REQUIRED: You must call at least one/);

  const specific = buildGatewayPrompt({
    tools,
    tool_choice: { type: 'custom', name: 'apply_patch' },
    input: 'edit',
  });
  assert.deepEqual([...specific.toolMap.keys()], ['apply_patch']);
  assert.equal(specific.allowTools, true);
  assert.doesNotMatch(specific.prompt, /exec_command/);

  const namespaced = buildGatewayPrompt({
    tools,
    tool_choice: { type: 'function', name: 'search', namespace: 'mcp' },
    input: 'find',
  });
  assert.deepEqual([...namespaced.toolMap.keys()], ['mcp.search']);
});

test('parseModelReply parses bare JSON, fenced JSON and JSON with prose', () => {
  for (const raw of [
    '{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}',
    '```json\n{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}\n```',
    'sure:\n{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}}]}',
  ]) {
    const parsed = parseModelReply(raw, new Set(['exec_command']));
    assert.equal(parsed.type, 'tool_calls');
    assert.equal(parsed.calls[0].kind, 'function');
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

test('parseModelReply maps PowerShell/cmd aliases to Bash and preserves PowerShell commands', () => {
  const g = buildGatewayPrompt({
    tools: [{
      type: 'function',
      name: 'Bash',
      description: 'Executes a given bash command. On Windows this runs Git Bash (POSIX sh), not cmd.exe or PowerShell.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' }, description: { type: 'string' } },
        required: ['command'],
      },
    }],
    input: 'x',
  });
  const powershellCommand = "(Get-ChildItem -LiteralPath 'E:\\\\Desktop' -Force).Count";
  const parsed = parseModelReply(JSON.stringify({
    tool_calls: [{ name: 'PowerShell', arguments: { command: powershellCommand, description: 'count desktop entries' } }],
  }), g.toolMap);
  assert.equal(parsed.type, 'tool_calls');
  assert.equal(parsed.calls.length, 1);
  assert.equal(parsed.calls[0].name, 'Bash');
  const args = JSON.parse(parsed.calls[0].arguments);
  assert.equal(args.description, 'count desktop entries');
  assert.match(args.command, /^powershell\.exe -NoProfile -EncodedCommand /);
  const encoded = args.command.split(' ').at(-1);
  assert.equal(Buffer.from(encoded, 'base64').toString('utf16le'), powershellCommand);

  const lower = parseModelReply('{"tool_calls":[{"name":"bash","arguments":{"command":"pwd"}}]}', g.toolMap);
  assert.equal(lower.type, 'tool_calls');
  assert.equal(lower.calls[0].name, 'Bash');
  assert.deepEqual(JSON.parse(lower.calls[0].arguments), { command: 'pwd' });
});

test('parseModelReply returns plain text when no tool call exists', () => {
  assert.deepEqual(parseModelReply('OK', new Set(['exec_command'])), { type: 'text', text: 'OK' });
  assert.deepEqual(parseModelReply('', new Set(['exec_command'])), { type: 'text', text: '' });
});

test('parseModelReply bridges freeform custom tools from JSON, wrapped arguments and raw patches', () => {
  const g = buildGatewayPrompt({ tools, input: 'edit' });
  const catalog = g.toolMap;

  const direct = parseModelReply(JSON.stringify({ tool_calls: [{ name: 'apply_patch', input: patch }] }), catalog);
  assert.equal(direct.type, 'tool_calls');
  assert.equal(direct.calls[0].kind, 'custom');
  assert.equal(direct.calls[0].name, 'apply_patch');
  assert.equal(direct.calls[0].input, patch);

  const wrapped = parseModelReply(JSON.stringify({
    tool_calls: [{ type: 'custom_tool_call', name: 'apply_patch', arguments: { input: patch } }],
  }), catalog);
  assert.equal(wrapped.calls[0].kind, 'custom');
  assert.equal(wrapped.calls[0].input, patch);

  const stringArgs = parseModelReply(JSON.stringify({
    tool_calls: [{ name: 'apply_patch', arguments: JSON.stringify({ input: patch }) }],
  }), catalog);
  assert.equal(stringArgs.calls[0].input, patch);

  // Some models emit literal newlines inside JSON strings; the gateway repairs control characters.
  const rawNewlines = '{"tool_calls":[{"name":"apply_patch","input":"*** Begin Patch\n*** Add File: a.txt\n+hi\n*** End Patch"}]}';
  const repaired = parseModelReply(rawNewlines, catalog);
  assert.equal(repaired.calls[0].kind, 'custom');
  assert.equal(repaired.calls[0].input, '*** Begin Patch\n*** Add File: a.txt\n+hi\n*** End Patch');

  const rawPatch = parseModelReply(patch, catalog);
  assert.equal(rawPatch.type, 'tool_calls');
  assert.equal(rawPatch.calls[0].input, patch);

  const fencedPatch = parseModelReply('```diff\n' + patch + '\n```', catalog);
  assert.equal(fencedPatch.calls[0].input, patch);
});

test('parseModelReply bridges namespaced tools and restores namespace metadata', () => {
  const g = buildGatewayPrompt({ tools, input: 'search' });
  const parsed = parseModelReply(JSON.stringify({
    tool_calls: [{ name: 'mcp.search', arguments: { q: 'hello' } }],
  }), g.toolMap);
  assert.equal(parsed.type, 'tool_calls');
  assert.equal(parsed.calls[0].kind, 'function');
  assert.equal(parsed.calls[0].name, 'search');
  assert.equal(parsed.calls[0].namespace, 'mcp');
  const items = buildOutputItems(parsed);
  assert.equal(items[0].type, 'function_call');
  assert.equal(items[0].name, 'search');
  assert.equal(items[0].namespace, 'mcp');
});

test('buildOutputItems creates Responses function_call, custom_tool_call and message items', () => {
  const calls = parseModelReply('{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"pwd"}},{"name":"apply_patch","input":"*** Begin Patch\\n*** End Patch"}]}', buildGatewayPrompt({ tools, input: 'x' }).toolMap);
  const items = buildOutputItems(calls);
  assert.equal(items[0].type, 'function_call');
  assert.equal(items[0].name, 'exec_command');
  assert.equal(items[0].arguments, '{"cmd":"pwd"}');
  assert.match(items[0].call_id, /^call_/);
  assert.match(items[0].id, /^fc_/);

  assert.equal(items[1].type, 'custom_tool_call');
  assert.equal(items[1].name, 'apply_patch');
  assert.equal(items[1].input, '*** Begin Patch\n*** End Patch');
  assert.equal(items[1].status, 'completed');
  assert.match(items[1].call_id, /^call_/);
  assert.match(items[1].id, /^ctc_/);

  const msg = buildOutputItems({ type: 'text', text: 'hello' });
  assert.equal(msg[0].type, 'message');
  assert.equal(msg[0].content[0].text, 'hello');
});

function parseSse(chunks) {
  return chunks.join('').trim().split('\n\n').map((block) => {
    const event = block.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
    const data = block.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
    return { event, data: data ? JSON.parse(data) : null };
  });
}

test('streamCompletedResponse emits valid SSE events for text', () => {
  const events = [];
  const res = { writableEnded: false, write(chunk) { events.push(chunk); } };
  streamCompletedResponse(res, { id: 'resp_1', model: 'm', parsed: { type: 'text', text: 'OK' } });
  const all = events.join('');
  assert.match(all, /event: response\.output_item\.added/);
  assert.match(all, /event: response\.output_text\.delta/);
  assert.match(all, /"text":"OK"/);
  assert.match(all, /event: response\.completed/);
});

test('streamCompletedResponse emits custom_tool_call items and custom input events', () => {
  const chunks = [];
  const res = { writableEnded: false, write(chunk) { chunks.push(chunk); } };
  const g = buildGatewayPrompt({ tools, input: 'edit' });
  const parsed = parseModelReply(JSON.stringify({ tool_calls: [{ name: 'apply_patch', input: patch }] }), g.toolMap);
  streamCompletedResponse(res, { id: 'resp_1', model: 'm', parsed });

  const events = parseSse(chunks);
  assert.deepEqual(events.map((e) => e.event), [
    'response.created',
    'response.in_progress',
    'response.output_item.added',
    'response.custom_tool_call_input.delta',
    'response.custom_tool_call_input.done',
    'response.output_item.done',
    'response.completed',
  ]);
  const added = events[2].data.item;
  assert.equal(added.type, 'custom_tool_call');
  assert.equal(added.name, 'apply_patch');
  assert.equal(added.input, '');
  assert.equal(added.status, 'in_progress');
  assert.equal(events[3].data.type, 'response.custom_tool_call_input.delta');
  assert.equal(events[3].data.delta, patch);
  assert.equal(events[3].data.call_id, added.call_id);
  assert.equal(events[4].data.input, patch);
  const done = events[5].data.item;
  assert.equal(done.type, 'custom_tool_call');
  assert.equal(done.input, patch);
  assert.equal(done.status, 'completed');
  assert.match(done.id, /^ctc_/);
  assert.match(done.call_id, /^call_/);
  const completed = events[6].data.response;
  assert.equal(completed.status, 'completed');
  assert.equal(completed.output[0].type, 'custom_tool_call');
  assert.equal(completed.output[0].input, patch);
});

test('gateway model list is loaded dynamically from official catalog', async () => {
  const models = [
    catalogModel('model-b', { name: 'Model B', extra: { memory_profile: '256k', total_window_size: '256000' } }),
    catalogModel('model-a', { name: 'Model A' }),
  ];
  const catalog = await loadGatewayCatalog(staticCatalog(models));
  assert.deepEqual(listGatewayModels(catalog).map((m) => m.id), ['model-b', 'model-a']);
  assert.deepEqual(listGatewayModels(catalog).map((m) => m.display_name), ['Model B', 'Model A']);
  assert.equal(listGatewayModels(catalog)[0].context_window, 256000);
  assert.equal(listGatewayModels(catalog)[1].context_window, 300000);
});

test('resolveGatewayModel accepts dynamic catalog models only and uses configured model only as default', () => {
  const cfg = gatewayConfig({ DOUBAO_GATEWAY_MODEL: 'model-b,model-a' });
  const models = [catalogModel('model-a'), catalogModel('model-b')];
  assert.equal(cfg.defaultModel, 'model-b');
  assert.equal('modelAliases' in cfg, false);
  const a = resolveGatewayModel(cfg, 'model-a', models);
  assert.equal(a.ok, true);
  assert.equal(a.model, 'model-a');
  assert.equal(a.entry.id, 'model-a');
  assert.deepEqual(a.available, ['model-a', 'model-b']);
  const byDefault = resolveGatewayModel(cfg, '', models);
  assert.equal(byDefault.ok, true);
  assert.equal(byDefault.model, 'model-b');
  assert.equal(resolveGatewayModel(cfg, 'gpt-6.3-astra', models).ok, false);
});

test('gateway rejects models missing from dynamic catalog instead of silently passing them to cloud', async () => {
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'auto', timeoutSec: 5 };
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({ cfg, logger, catalogClient: staticCatalog(['model-a', 'model-b']) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/health`).then((r) => r.json());
    assert.equal(health.model, 'model-a');
    assert.equal(health.catalog, 'local-snapshot');
    assert.equal('models' in health, false);
    assert.equal('aliases' in health, false);

    const unauthorized = await fetch(`${base}/v1/models`);
    assert.equal(unauthorized.status, 401);

    const models = await fetch(`${base}/v1/models`, { headers: { authorization: 'Bearer test-key' } }).then((r) => r.json());
    assert.deepEqual(models.data.map((m) => m.id), ['model-a', 'model-b']);
    assert.equal(models.data[0].context_window, 300000);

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

test('gateway end-to-end bridges function and freeform apply_patch calls over HTTP and SSE', async () => {
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'fake', timeoutSec: 5 };
  const captured = [];
  const chat = async ({ text, model, modelEntry, cfg: seenCfg }) => {
    captured.push({ text, model, modelEntry, profile: seenCfg.profile });
    return {
      text: JSON.stringify({
        tool_calls: [
          { name: 'exec_command', arguments: { cmd: 'ls' } },
          { name: 'apply_patch', input: patch },
        ],
      }),
      meta: { profile: 'fake' },
    };
  };
  const logger = { log() {}, error() {} };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog(['model-a']) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const headers = { authorization: 'Bearer test-key', 'content-type': 'application/json' };
  const request = {
    model: 'model-a',
    instructions: 'base rules',
    tools,
    tool_choice: 'auto',
    stream: false,
    input: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'edit hello.txt' }] },
      { type: 'custom_tool_call', call_id: 'call_prev', name: 'apply_patch', input: patch },
      { type: 'custom_tool_call_output', call_id: 'call_prev', output: 'Success. Updated hello.txt' },
    ],
  };
  try {
    const res = await fetch(`${base}/v1/responses`, { method: 'POST', headers, body: JSON.stringify(request) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.model, 'model-a');
    assert.deepEqual(body.output.map((item) => item.type), ['function_call', 'custom_tool_call']);
    assert.equal(body.output[0].name, 'exec_command');
    assert.equal(body.output[0].arguments, '{"cmd":"ls"}');
    assert.equal(body.output[1].name, 'apply_patch');
    assert.equal(body.output[1].input, patch);
    assert.equal(captured[0].model, 'model-a');
    assert.equal(captured[0].modelEntry.id, 'model-a');
    assert.equal(captured[0].modelEntry.modeId, '3');
    assert.equal(captured[0].modelEntry.deepThink, 10001);
    assert.deepEqual(captured[0].modelEntry.extra, { memory_profile: '300k_230', total_window_size: '300000' });
    assert.match(captured[0].text, /\[ASSISTANT TOOL CALL\]\ncall_id: call_prev\nname: apply_patch\ninput: \*\*\* Begin Patch/);
    assert.match(captured[0].text, /\[TOOL RESULT\]\ncall_id: call_prev\nSuccess\. Updated hello\.txt/);

    const streamRes = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers, body: JSON.stringify({ ...request, stream: true }),
    });
    assert.equal(streamRes.status, 200);
    const sse = parseSse([await streamRes.text()]);
    const eventNames = sse.map((e) => e.event);
    assert.equal(eventNames[0], 'response.created');
    assert.equal(eventNames.at(-1), 'response.completed');
    assert.ok(eventNames.includes('response.function_call_arguments.delta'));
    assert.ok(eventNames.includes('response.custom_tool_call_input.delta'));
    const doneItems = sse.filter((e) => e.event === 'response.output_item.done').map((e) => e.data.item);
    assert.equal(doneItems[1].type, 'custom_tool_call');
    assert.equal(doneItems[1].input, patch);
    const completed = sse.find((e) => e.event === 'response.completed').data.response;
    assert.deepEqual(completed.output.map((item) => item.type), ['function_call', 'custom_tool_call']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});