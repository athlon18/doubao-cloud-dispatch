import test from 'node:test';
import assert from 'node:assert/strict';
import { createGatewayServer } from '../src/gateway/server.mjs';

const logger = { log() {}, error() {} };

function staticCatalog(models) {
  const entries = models.map((id) => ({ id, name: id, modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: { memory_profile: '300k_230', total_window_size: '300000' } }));
  return { async getCatalog() { return { botId: 'test-bot', models: entries, fetchedAt: Date.now() }; } };
}

function parseSse(text) {
  const out = [];
  for (const block of text.split(/\n\n+/)) {
    let event = null;
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue; // SSE comment / keepalive
    const raw = dataLines.join('\n');
    if (raw === '[DONE]') { out.push({ event, done: true }); continue; }
    out.push({ event, data: JSON.parse(raw) });
  }
  return out;
}

async function withGateway(chat, fn) {
  const cfg = { defaultModel: 'model-a', apiKey: 'test-key', host: '127.0.0.1', port: 0, profile: 'fake', timeoutSec: 5 };
  const { server } = createGatewayServer({ cfg, logger, chat, catalogClient: staticCatalog(['model-a']) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const openaiHeaders = { authorization: 'Bearer test-key', 'content-type': 'application/json' };
const anthropicHeaders = {
  'x-api-key': 'test-key',
  'anthropic-version': '2023-06-01',
  'content-type': 'application/json',
};

const weatherTool = {
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Look up weather',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
    },
  },
};

const readTool = {
  name: 'Read',
  description: 'Read a file',
  input_schema: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
  },
};

test('chat completions non-streaming text uses standard response shape and converts system messages', async () => {
  const captured = [];
  const chat = async ({ text, model }) => {
    captured.push({ text, model });
    return { text: 'Hello from chat', meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({
        model: 'model-a',
        messages: [
          { role: 'system', content: 'Be concise' },
          { role: 'user', content: 'hi' },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.object, 'chat.completion');
    assert.match(body.id, /^chatcmpl_/);
    assert.equal(body.model, 'model-a');
    assert.equal(body.choices[0].message.role, 'assistant');
    assert.equal(body.choices[0].message.content, 'Hello from chat');
    assert.equal(body.choices[0].finish_reason, 'stop');
    assert.equal(body.usage.estimated, true);
    assert.ok(body.usage.prompt_tokens > 0);
    assert.ok(body.usage.completion_tokens > 0);
    assert.equal(body.usage.total_tokens, body.usage.prompt_tokens + body.usage.completion_tokens);
    assert.ok(body.usage.prompt_chars > 0);
    assert.equal(body.usage.completion_chars, 'Hello from chat'.length);
    assert.match(captured[0].text, /\[DEVELOPER\]\nBe concise/);
    assert.match(captured[0].text, /\[USER\]\nhi/);
  });
});

test('chat completions bridges function tool calls and flattens assistant/tool history', async () => {
  const captured = [];
  const chat = async ({ text }) => {
    captured.push(text);
    return {
      text: JSON.stringify({ tool_calls: [{ name: 'get_weather', arguments: { city: '杭州' } }] }),
      meta: { profile: 'fake' },
    };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({
        model: 'model-a',
        tools: [weatherTool],
        tool_choice: 'auto',
        messages: [
          { role: 'system', content: 'Use tools when needed' },
          { role: 'user', content: '上海天气？' },
          {
            role: 'assistant', content: null,
            tool_calls: [{ id: 'call_prev', type: 'function', function: { name: 'get_weather', arguments: '{"city":"上海"}' } }],
          },
          { role: 'tool', tool_call_id: 'call_prev', content: '{"temp":22}' },
          { role: 'user', content: '杭州呢？' },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.choices[0].finish_reason, 'tool_calls');
    assert.equal(body.choices[0].message.content, null);
    const call = body.choices[0].message.tool_calls[0];
    assert.match(call.id, /^call_/);
    assert.equal(call.type, 'function');
    assert.equal(call.function.name, 'get_weather');
    assert.deepEqual(JSON.parse(call.function.arguments), { city: '杭州' });

    const prompt = captured[0];
    assert.match(prompt, /"get_weather" \(function\)/);
    assert.match(prompt, /\[ASSISTANT TOOL CALL\]\ncall_id: call_prev\nname: get_weather\narguments: \{"city":"上海"\}/);
    assert.match(prompt, /\[TOOL RESULT\]\ncall_id: call_prev\n\{"temp":22\}/);
    assert.match(prompt, /\[USER\]\n杭州呢？/);
  });
});

test('chat completions streaming emits standard chunks, tool call deltas and optional usage chunk', async () => {
  const chat = async () => ({
    text: JSON.stringify({ tool_calls: [{ name: 'get_weather', arguments: { city: '杭州' } }] }),
    meta: { profile: 'fake' },
  });
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({
        model: 'model-a', stream: true, stream_options: { include_usage: true }, tools: [weatherTool],
        messages: [{ role: 'user', content: '杭州天气' }],
      }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const events = parseSse(await res.text());
    assert.equal(events.at(-1).done, true);
    const chunks = events.filter((e) => e.data && !e.done).map((e) => e.data);
    assert.ok(chunks.every((c) => c.object === 'chat.completion.chunk'));
    assert.equal(chunks[0].choices[0].delta.role, 'assistant');
    const toolNameChunk = chunks.find((c) => c.choices?.[0]?.delta?.tool_calls?.[0]?.function?.name);
    assert.equal(toolNameChunk.choices[0].delta.tool_calls[0].function.name, 'get_weather');
    const argsChunks = chunks
      .filter((c) => c.choices?.[0]?.delta?.tool_calls?.[0]?.function?.arguments)
      .map((c) => c.choices[0].delta.tool_calls[0].function.arguments);
    assert.deepEqual(JSON.parse(argsChunks.join('')), { city: '杭州' });
    assert.ok(chunks.some((c) => c.choices?.[0]?.finish_reason === 'tool_calls'));
    const usageChunk = chunks.find((c) => Array.isArray(c.choices) && c.choices.length === 0);
    assert.equal(usageChunk.usage.estimated, true);
    assert.ok(usageChunk.usage.prompt_tokens > 0);
    assert.ok(usageChunk.usage.completion_tokens > 0);
    assert.ok(usageChunk.usage.prompt_chars > 0);
    assert.ok(usageChunk.usage.completion_chars > 0);
  });
});

test('chat completions streaming text ends with stop and [DONE]', async () => {
  const chat = async () => ({ text: 'plain stream', meta: { profile: 'fake' } });
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'model-a', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    });
    const events = parseSse(await res.text());
    assert.equal(events.at(-1).done, true);
    const chunks = events.filter((e) => e.data && !e.done).map((e) => e.data);
    assert.equal(chunks.find((c) => c.choices?.[0]?.delta?.content)?.choices[0].delta.content, 'plain stream');
    assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');
  });
});

test('chat completions errors use OpenAI error envelope and x-api-key auth', async () => {
  const chat = async () => ({ text: 'ok', meta: { profile: 'fake' } });
  await withGateway(chat, async (base) => {
    const badKey = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: { 'x-api-key': 'wrong', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'model-a', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(badKey.status, 401);
    assert.equal((await badKey.json()).error.type, 'authentication_error');

    const missingMessages = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'model-a' }),
    });
    assert.equal(missingMessages.status, 400);
    assert.equal((await missingMessages.json()).error.type, 'invalid_request_error');

    const badModel = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'nope', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(badModel.status, 400);
    const body = await badModel.json();
    assert.equal(body.error.code, 'model_not_found');
    assert.match(body.error.message, /nope/);

    const anthropicModels = await fetch(`${base}/v1/models`, { headers: { 'x-api-key': 'test-key', 'anthropic-version': '2023-06-01' } });
    assert.equal(anthropicModels.status, 200);
    const list = await anthropicModels.json();
    assert.equal(list.data[0].type, 'model');
    assert.equal(list.data[0].id, 'model-a');
  });
});

test('anthropic messages non-streaming text uses standard message shape', async () => {
  const captured = [];
  const chat = async ({ text }) => {
    captured.push(text);
    return { text: 'Anthropic bridge ok', meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a',
        max_tokens: 1024,
        system: [{ type: 'text', text: 'Be precise' }],
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(body.id, /^msg_/);
    assert.equal(body.type, 'message');
    assert.equal(body.role, 'assistant');
    assert.equal(body.model, 'model-a');
    assert.equal(body.stop_reason, 'end_turn');
    assert.equal(body.stop_sequence, null);
    assert.deepEqual(body.content, [{ type: 'text', text: 'Anthropic bridge ok' }]);
    assert.deepEqual(body.usage, { input_tokens: 0, output_tokens: 0 });
    assert.match(captured[0], /\[DEVELOPER\]\nBe precise/);
    assert.match(captured[0], /\[USER\]\nhello/);
  });
});

test('anthropic messages bridges tool_use/tool_result history and returns tool_use blocks', async () => {
  const captured = [];
  const chat = async ({ text }) => {
    captured.push(text);
    return {
      text: JSON.stringify({ tool_calls: [{ name: 'Read', arguments: { path: 'b.txt' } }] }),
      meta: { profile: 'fake' },
    };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a',
        max_tokens: 2048,
        tools: [readTool],
        tool_choice: { type: 'auto' },
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'read a.txt' }] },
          {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Reading.' },
              { type: 'tool_use', id: 'toolu_prev', name: 'Read', input: { path: 'a.txt' } },
            ],
          },
          {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 'toolu_prev', content: [{ type: 'text', text: 'hello from a' }] },
              { type: 'text', text: 'now read b' },
            ],
          },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.stop_reason, 'tool_use');
    assert.equal(body.content.length, 1);
    assert.equal(body.content[0].type, 'tool_use');
    assert.match(body.content[0].id, /^toolu_/);
    assert.equal(body.content[0].name, 'Read');
    assert.deepEqual(body.content[0].input, { path: 'b.txt' });

    const prompt = captured[0];
    assert.match(prompt, /"Read" \(function\)/);
    assert.match(prompt, /\[ASSISTANT TOOL CALL\]\ncall_id: toolu_prev\nname: Read\narguments: \{"path":"a\.txt"\}/);
    assert.match(prompt, /\[TOOL RESULT\]\ncall_id: toolu_prev\nhello from a/);
    assert.match(prompt, /\[USER\]\nnow read b/);
  });
});

test('anthropic messages streaming emits message_start/content blocks/message_delta/message_stop for text', async () => {
  const chat = async () => ({ text: 'streamed claude text', meta: { profile: 'fake' } });
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const events = parseSse(await res.text());
    assert.deepEqual(events.map((e) => e.event), [
      'message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop',
    ]);
    assert.equal(events[0].data.type, 'message_start');
    assert.equal(events[1].data.content_block.type, 'text');
    assert.equal(events[2].data.delta.type, 'text_delta');
    assert.equal(events[2].data.delta.text, 'streamed claude text');
    assert.equal(events[4].data.delta.stop_reason, 'end_turn');
    assert.equal(events[5].data.type, 'message_stop');
  });
});

test('anthropic messages streaming emits input_json_delta for tool_use', async () => {
  const chat = async () => ({
    text: JSON.stringify({ tool_calls: [{ name: 'Read', arguments: { path: 'c.txt' } }] }),
    meta: { profile: 'fake' },
  });
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true, tools: [readTool],
        messages: [{ role: 'user', content: 'read c' }],
      }),
    });
    const events = parseSse(await res.text());
    assert.deepEqual(events.map((e) => e.event), [
      'message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop',
    ]);
    assert.equal(events[1].data.content_block.type, 'tool_use');
    assert.equal(events[1].data.content_block.name, 'Read');
    assert.equal(events[2].data.delta.type, 'input_json_delta');
    assert.deepEqual(JSON.parse(events[2].data.delta.partial_json), { path: 'c.txt' });
    assert.equal(events[4].data.delta.stop_reason, 'tool_use');
  });
});

test('anthropic messages errors use Anthropic error envelope and auth type', async () => {
  const chat = async () => ({ text: 'ok', meta: { profile: 'fake' } });
  await withGateway(chat, async (base) => {
    const badKey = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: { ...anthropicHeaders, 'x-api-key': 'wrong' },
      body: JSON.stringify({ model: 'model-a', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(badKey.status, 401);
    const authErr = await badKey.json();
    assert.equal(authErr.type, 'error');
    assert.equal(authErr.error.type, 'authentication_error');

    const missingMaxTokens = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({ model: 'model-a', messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(missingMaxTokens.status, 400);
    const invalid = await missingMaxTokens.json();
    assert.equal(invalid.type, 'error');
    assert.equal(invalid.error.type, 'invalid_request_error');
    assert.match(invalid.error.message, /max_tokens/);

    const badModel = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({ model: 'nope', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(badModel.status, 404);
    const modelErr = await badModel.json();
    assert.equal(modelErr.type, 'error');
    assert.equal(modelErr.error.type, 'not_found_error');
    assert.match(modelErr.error.message, /nope/);
  });
});