import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { dispatchWithFallback } from '../src/cloud/failover.mjs';

const logger = { log() {}, error() {} };

function staticCatalog(models) {
  const entries = models.map((id) => ({ id, name: id, modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: {} }));
  return { async getCatalog() { return { botId: 'test-bot', models: entries, fetchedAt: Date.now() }; } };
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

const readTool = {
  name: 'Read',
  description: 'Read a file',
  input_schema: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
  },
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

const patch = [
  '*** Begin Patch',
  '*** Add File: hello.txt',
  '+hello',
  '*** End Patch',
].join('\n');

function parseBlock(block) {
  let event = null;
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return null;
  const raw = dataLines.join('\n');
  if (raw === '[DONE]') return { event, done: true };
  return { event, data: JSON.parse(raw) };
}

function parseCompleteSse(text) {
  const blocks = text.split(/\n\n+/);
  // Ignore a trailing block that has not yet been terminated by a blank line.
  const complete = text.endsWith('\n\n') ? blocks : blocks.slice(0, -1);
  return complete.map(parseBlock).filter(Boolean);
}

async function readUntilEvent(reader, decoder, state, predicate, timeoutMs = 1500) {
  const started = Date.now();
  while (true) {
    const events = parseCompleteSse(state.text);
    const hit = events.find(predicate);
    if (hit) return hit;
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) throw new Error(`timeout waiting for event; got: ${state.text.slice(0, 1200)}`);
    let timer;
    const result = await Promise.race([
      reader.read(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout waiting for event; got: ${state.text.slice(0, 1200)}`)), remaining); }),
    ]).finally(() => clearTimeout(timer));
    if (result.done) {
      const eventsAfter = parseCompleteSse(state.text);
      const found = eventsAfter.find(predicate);
      if (found) return found;
      throw new Error(`stream ended before expected event; got: ${state.text.slice(0, 1200)}`);
    }
    state.text += decoder.decode(result.value, { stream: true });
  }
}

async function readAll(reader, decoder, state) {
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    state.text += decoder.decode(value, { stream: true });
  }
  state.text += decoder.decode();
  return parseCompleteSse(state.text);
}

test('anthropic streaming flushes text deltas before the upstream turn completes', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const chat = async ({ onEvent }) => {
    onEvent({ state: { text: '第一段' } });
    await gate;
    onEvent({ state: { text: '第一段第二段' } });
    return { text: '第一段第二段', meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const state = { text: '' };
    try {
      const first = await readUntilEvent(reader, decoder, state, (e) => e.event === 'content_block_delta' && e.data.delta?.text === '第一段');
      assert.equal(first.data.delta.type, 'text_delta');
      release();
      await readAll(reader, decoder, state);
      const events = parseCompleteSse(state.text);
      assert.equal(events[0].event, 'message_start');
      const deltas = events.filter((e) => e.event === 'content_block_delta').map((e) => e.data.delta.text);
      assert.deepEqual(deltas, ['第一段', '第二段']);
      const stop = events.find((e) => e.event === 'content_block_stop');
      assert.equal(stop.data.index, 0);
      const messageDelta = events.find((e) => e.event === 'message_delta');
      assert.equal(messageDelta.data.delta.stop_reason, 'end_turn');
      assert.equal(events.at(-1).event, 'message_stop');
    } finally {
      release();
      await reader.cancel().catch(() => {});
    }
  });
});

test('markdown starting with one or two asterisks is not held until stream completion', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const chat = async ({ onEvent }) => {
    onEvent({ state: { text: '*' } });
    onEvent({ state: { text: '**标题**' } });
    await gate;
    onEvent({ state: { text: '**标题**\n正文' } });
    return { text: '**标题**\n正文', meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true, tools: [readTool],
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const state = { text: '' };
    try {
      const first = await readUntilEvent(reader, decoder, state, (e) => e.event === 'content_block_delta' && e.data.delta?.text === '**标题**');
      assert.equal(first.data.delta.type, 'text_delta');
      release();
      await readAll(reader, decoder, state);
      const events = parseCompleteSse(state.text);
      const text = events.filter((e) => e.event === 'content_block_delta').map((e) => e.data.delta.text).join('');
      assert.equal(text, '**标题**\n正文');
    } finally {
      release();
      await reader.cancel().catch(() => {});
    }
  });
});

test('inline code starting with a backtick streams without waiting for completion', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const chat = async ({ onEvent }) => {
    onEvent({ state: { text: '`' } });
    onEvent({ state: { text: '`code` 结束' } });
    await gate;
    return { text: '`code` 结束', meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true, tools: [readTool],
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const state = { text: '' };
    try {
      await readUntilEvent(reader, decoder, state, (e) => e.event === 'content_block_delta');
      release();
      await readAll(reader, decoder, state);
      const events = parseCompleteSse(state.text);
      const text = events.filter((e) => e.event === 'content_block_delta').map((e) => e.data.delta.text).join('');
      assert.equal(text, '`code` 结束');
    } finally {
      release();
      await reader.cancel().catch(() => {});
    }
  });
});

test('fenced JSON tool call is still parsed as tool_use after streaming classifier changes', async () => {
  const full = '```json\n{"tool_calls":[{"name":"Read","arguments":{"path":"a.txt"}}]}\n```';
  const chat = async ({ onEvent }) => {
    for (let i = 0; i < full.length; i += 11) onEvent({ state: { text: full.slice(0, i + 11) } });
    return { text: full, meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true, tools: [readTool],
        messages: [{ role: 'user', content: 'read' }],
      }),
    });
    const events = parseCompleteSse(await res.text());
    const start = events.find((e) => e.event === 'content_block_start' && e.data.content_block.type === 'tool_use');
    assert.ok(start);
    assert.equal(start.data.content_block.name, 'Read');
    const delta = events.find((e) => e.event === 'content_block_delta' && e.data.delta.type === 'input_json_delta');
    assert.equal(JSON.parse(delta.data.delta.partial_json).path, 'a.txt');
    assert.equal(events.find((e) => e.event === 'message_delta').data.delta.stop_reason, 'tool_use');
  });
});

test('anthropic streaming emits tool_use as soon as each tool call object closes upstream', async () => {
  const full = JSON.stringify({
    tool_calls: [
      { name: 'Read', arguments: { path: 'a.txt' } },
      { name: 'Read', arguments: { path: 'b.txt' } },
    ],
  });
  const firstObjectEnd = full.indexOf('},{') + 1;
  const chunks = [
    full.slice(0, 4),
    full.slice(4, 24),
    full.slice(24, firstObjectEnd),
    full.slice(firstObjectEnd, firstObjectEnd + 12),
    full.slice(firstObjectEnd + 12),
  ];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const chat = async ({ onEvent }) => {
    let soFar = '';
    for (const chunk of chunks.slice(0, 3)) {
      soFar += chunk;
      onEvent({ state: { text: soFar } });
    }
    await gate;
    for (const chunk of chunks.slice(3)) {
      soFar += chunk;
      onEvent({ state: { text: soFar } });
    }
    return { text: full, meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 1024, stream: true, tools: [readTool],
        messages: [{ role: 'user', content: 'read both' }],
      }),
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const state = { text: '' };
    try {
      await readUntilEvent(reader, decoder, state, (e) => e.event === 'content_block_stop' && e.data.index === 0);
      release();
      await readAll(reader, decoder, state);
      const events = parseCompleteSse(state.text);
      const starts = events.filter((e) => e.event === 'content_block_start');
      assert.equal(starts.length, 2);
      assert.deepEqual(starts.map((e) => e.data.index), [0, 1]);
      assert.ok(starts.every((e) => e.data.content_block.type === 'tool_use' && e.data.content_block.name === 'Read'));
      assert.notEqual(starts[0].data.content_block.id, starts[1].data.content_block.id);
      const jsonByIndex = new Map();
      for (const ev of events.filter((e) => e.event === 'content_block_delta')) {
        assert.equal(ev.data.delta.type, 'input_json_delta');
        jsonByIndex.set(ev.data.index, (jsonByIndex.get(ev.data.index) || '') + ev.data.delta.partial_json);
      }
      assert.deepEqual(JSON.parse(jsonByIndex.get(0)), { path: 'a.txt' });
      assert.deepEqual(JSON.parse(jsonByIndex.get(1)), { path: 'b.txt' });
      const messageDelta = events.find((e) => e.event === 'message_delta');
      assert.equal(messageDelta.data.delta.stop_reason, 'tool_use');
      assert.equal(events.at(-1).event, 'message_stop');
    } finally {
      release();
      await reader.cancel().catch(() => {});
    }
  });
});

test('chat completions streaming preserves live text chunk boundaries and emits incremental tool_calls', async () => {
  const chatText = async ({ onEvent }) => {
    onEvent({ state: { text: '你' } });
    onEvent({ state: { text: '你好' } });
    return { text: '你好', meta: { profile: 'fake' } };
  };
  await withGateway(chatText, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'model-a', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    });
    const events = parseCompleteSse(await res.text());
    assert.equal(events.at(-1).done, true);
    const chunks = events.filter((e) => e.data && !e.done).map((e) => e.data);
    assert.equal(chunks[0].choices[0].delta.role, 'assistant');
    const deltas = chunks.filter((c) => c.choices?.[0]?.delta?.content).map((c) => c.choices[0].delta.content);
    assert.deepEqual(deltas, ['你', '你好'.slice('你'.length)]);
    assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');
  });

  const full = JSON.stringify({
    tool_calls: [
      { name: 'get_weather', arguments: { city: '杭州' } },
      { name: 'get_weather', arguments: { city: '上海' } },
    ],
  });
  const chatTools = async ({ onEvent }) => {
    let soFar = '';
    for (let i = 0; i < full.length; i += 13) {
      soFar += full.slice(i, i + 13);
      onEvent({ state: { text: soFar } });
    }
    return { text: full, meta: { profile: 'fake' } };
  };
  await withGateway(chatTools, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({
        model: 'model-a', stream: true, tools: [weatherTool],
        messages: [{ role: 'user', content: 'weather' }],
      }),
    });
    const events = parseCompleteSse(await res.text());
    const chunks = events.filter((e) => e.data && !e.done).map((e) => e.data);
    const toolStarts = chunks.flatMap((c) => c.choices?.[0]?.delta?.tool_calls || []).filter((t) => t.function?.name);
    assert.deepEqual(toolStarts.map((t) => t.index), [0, 1]);
    assert.deepEqual(toolStarts.map((t) => t.function.name), ['get_weather', 'get_weather']);
    assert.notEqual(toolStarts[0].id, toolStarts[1].id);
    const argsByIndex = new Map();
    for (const c of chunks) {
      for (const t of c.choices?.[0]?.delta?.tool_calls || []) {
        if (t.function?.arguments) argsByIndex.set(t.index, (argsByIndex.get(t.index) || '') + t.function.arguments);
      }
    }
    assert.deepEqual(JSON.parse(argsByIndex.get(0)), { city: '杭州' });
    assert.deepEqual(JSON.parse(argsByIndex.get(1)), { city: '上海' });
    assert.equal(chunks.at(-1).choices[0].finish_reason, 'tool_calls');
  });
});

test('responses streaming emits incremental text events and completes with the full message', async () => {
  const chat = async ({ onEvent }) => {
    onEvent({ state: { text: '一' } });
    onEvent({ state: { text: '一二' } });
    onEvent({ state: { text: '一二三' } });
    return { text: '一二三', meta: { profile: 'fake' } };
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({ model: 'model-a', stream: true, input: 'count' }),
    });
    const events = parseCompleteSse(await res.text());
    assert.deepEqual(events.slice(0, 2).map((e) => e.event), ['response.created', 'response.in_progress']);
    assert.equal(events.at(-1).event, 'response.completed');
    const deltas = events.filter((e) => e.event === 'response.output_text.delta').map((e) => e.data.delta);
    assert.deepEqual(deltas, ['一', '二', '三']);
    assert.ok(events.some((e) => e.event === 'response.content_part.added'));
    assert.ok(events.some((e) => e.event === 'response.output_text.done'));
    assert.ok(events.some((e) => e.event === 'response.content_part.done'));
    const completed = events.at(-1).data.response;
    assert.equal(completed.status, 'completed');
    assert.equal(completed.output[0].type, 'message');
    assert.equal(completed.output[0].content[0].text, '一二三');
  });
});

test('responses streaming bridges streamed function calls and streamed apply_patch custom calls', async () => {
  const full = JSON.stringify({ tool_calls: [{ name: 'get_weather', arguments: { city: '杭州' } }] });
  const chatFunction = async ({ onEvent }) => {
    let soFar = '';
    for (let i = 0; i < full.length; i += 9) {
      soFar += full.slice(i, i + 9);
      onEvent({ state: { text: soFar } });
    }
    return { text: full, meta: { profile: 'fake' } };
  };
  await withGateway(chatFunction, async (base) => {
    const res = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({
        model: 'model-a', stream: true, input: 'weather',
        tools: [{ type: 'function', name: 'get_weather', parameters: weatherTool.function.parameters }],
      }),
    });
    const events = parseCompleteSse(await res.text());
    const argsDeltas = events.filter((e) => e.event === 'response.function_call_arguments.delta').map((e) => e.data.delta);
    assert.ok(argsDeltas.length >= 1);
    assert.deepEqual(JSON.parse(argsDeltas.join('')), { city: '杭州' });
    assert.ok(events.some((e) => e.event === 'response.function_call_arguments.done'));
    const completed = events.at(-1).data.response;
    assert.equal(completed.output[0].type, 'function_call');
    assert.equal(completed.output[0].name, 'get_weather');
    assert.deepEqual(JSON.parse(completed.output[0].arguments), { city: '杭州' });
  });

  const chatPatch = async ({ onEvent }) => {
    const parts = ['*** Begin', ' Patch\n*** Add File: hello.txt\n', '+hello\n*** End Patch'];
    let soFar = '';
    for (const part of parts) {
      soFar += part;
      onEvent({ state: { text: soFar } });
    }
    return { text: patch, meta: { profile: 'fake' } };
  };
  await withGateway(chatPatch, async (base) => {
    const res = await fetch(`${base}/v1/responses`, {
      method: 'POST', headers: openaiHeaders,
      body: JSON.stringify({
        model: 'model-a', stream: true, input: 'edit',
        tools: [{ type: 'custom', name: 'apply_patch', description: 'patch', format: { type: 'text' } }],
      }),
    });
    const events = parseCompleteSse(await res.text());
    const inputDeltas = events.filter((e) => e.event === 'response.custom_tool_call_input.delta').map((e) => e.data.delta);
    assert.equal(inputDeltas.join(''), patch);
    const completed = events.at(-1).data.response;
    assert.equal(completed.output[0].type, 'custom_tool_call');
    assert.equal(completed.output[0].name, 'apply_patch');
    assert.equal(completed.output[0].input, patch);
  });
});

test('streaming falls back to text for non-tool JSON and malformed tool call JSON', async () => {
  const samples = ['{"answer":"hello"}', '{"tool_calls":[{"name":"Read","arguments":{"path":"x"'];
  for (const sample of samples) {
    const chat = async ({ onEvent }) => {
      onEvent({ state: { text: sample.slice(0, 10) } });
      onEvent({ state: { text: sample } });
      return { text: sample, meta: { profile: 'fake' } };
    };
    await withGateway(chat, async (base) => {
      const res = await fetch(`${base}/v1/messages`, {
        method: 'POST', headers: anthropicHeaders,
        body: JSON.stringify({
          model: 'model-a', max_tokens: 1024, stream: true, tools: [readTool],
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      const events = parseCompleteSse(await res.text());
      const text = events.filter((e) => e.event === 'content_block_delta').map((e) => e.data.delta.text).join('');
      assert.equal(text, sample);
      const messageDelta = events.find((e) => e.event === 'message_delta');
      assert.equal(messageDelta.data.delta.stop_reason, 'end_turn');
    });
  }
});

test('streaming upstream errors after partial output terminate with protocol error events', async () => {
  const chat = async ({ onEvent }) => {
    onEvent({ state: { text: 'partial' } });
    throw new Error('upstream broke');
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST', headers: anthropicHeaders,
      body: JSON.stringify({
        model: 'model-a', max_tokens: 128, stream: true,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    const events = parseCompleteSse(await res.text());
    assert.ok(events.some((e) => e.event === 'content_block_delta'));
    const err = events.find((e) => e.event === 'error');
    assert.ok(err);
    assert.equal(err.data.type, 'error');
    assert.match(err.data.error.message, /upstream broke/);
    assert.equal(events.some((e) => e.event === 'message_stop'), false);
  });
});

test('failover does not retry on another profile after streamed text was emitted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-stream-failover-'));
  const rateLimitFile = path.join(dir, 'rate-limit.json');
  let offlineCalled = false;
  const rateErr = Object.assign(new Error('rate limited'), { status: 200, code: 710022004 });
  await assert.rejects(
    dispatchWithFallback({
      text: 'hi', clientProfile: 'desktop', fallbackProfiles: ['ios'], rateLimitFile,
      onEvent: () => {},
      dispatchImpl: async ({ onEvent }) => {
        onEvent({ state: { text: 'partial' } });
        throw rateErr;
      },
      offlineImpl: async () => { offlineCalled = true; return { ok: true, text: 'fallback' }; },
    }),
    /rate limited/,
  );
  assert.equal(offlineCalled, false);

  // Before any text is emitted, failover to the next profile is still allowed.
  let fallbackCalled = false;
  const res = await dispatchWithFallback({
    text: 'hi', clientProfile: 'desktop', fallbackProfiles: ['ios'], rateLimitFile,
    onEvent: () => {},
    dispatchImpl: async () => { throw Object.assign(new Error('rate limited before content'), { status: 200, code: 710022004 }); },
    offlineImpl: async () => { fallbackCalled = true; return { ok: true, text: 'fallback' }; },
  });
  assert.equal(fallbackCalled, true);
  assert.equal(res.text, 'fallback');
  assert.equal(res.profile, 'ios');
});

test('gateway 在流式客户端断开时中止上游请求（释放通道并发槽）', async () => {
  const ac = new AbortController();
  let seenSignal = null;
  let upstreamAborted = false;
  const chat = async (args) => {
    seenSignal = args.signal;
    return await new Promise((resolve, reject) => {
      const onAbort = () => {
        upstreamAborted = true;
        reject(Object.assign(new Error('client disconnected'), { name: 'AbortError', code: 'CLIENT_ABORTED' }));
      };
      if (args.signal?.aborted) onAbort();
      else args.signal?.addEventListener('abort', onAbort, { once: true });
    });
  };
  await withGateway(chat, async (base) => {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: openaiHeaders,
      body: JSON.stringify({ model: 'model-a', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
      signal: ac.signal,
    });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 30));
    ac.abort();
    try { await res.body?.cancel?.(); } catch { /* ignore */ }
    for (let i = 0; i < 100 && !upstreamAborted; i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.equal(seenSignal instanceof AbortSignal, true);
    assert.equal(seenSignal.aborted, true);
    assert.equal(upstreamAborted, true);
  });
});
