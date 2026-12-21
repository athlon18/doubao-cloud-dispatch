import { newId } from './responses.mjs';
import { splitStreamText, toolArgumentsText } from './stream-util.mjs';

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') { parts.push(part); continue; }
    if (!part || typeof part !== 'object') continue;
    if (typeof part.text === 'string') { parts.push(part.text); continue; }
    if (part.type === 'image_url' || part.type === 'input_image') { parts.push('[image omitted by cloud gateway]'); continue; }
  }
  return parts.join('\n');
}

/**
 * Convert an OpenAI Chat Completions request into the canonical request shape
 * understood by the shared gateway prompt builder (Responses API style input/tools).
 */
export function chatRequestToCanonical(body = {}) {
  const instructions = [];
  const input = [];
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const role = typeof message.role === 'string' ? message.role : 'user';
    const text = contentText(message.content);
    if (role === 'system' || role === 'developer') {
      if (text) instructions.push(text);
      continue;
    }
    if (role === 'assistant') {
      if (text) input.push({ role: 'assistant', content: text });
      for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
        if (!call || typeof call !== 'object') continue;
        const fn = call.function && typeof call.function === 'object' ? call.function : call;
        const name = typeof fn.name === 'string' ? fn.name : '';
        if (!name) continue;
        const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
        input.push({
          type: 'function_call',
          call_id: typeof call.id === 'string' ? call.id : '',
          name,
          arguments: args,
        });
      }
      continue;
    }
    if (role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: typeof message.tool_call_id === 'string' ? message.tool_call_id : '',
        output: text,
      });
      continue;
    }
    if (text) input.push({ role: 'user', content: text });
  }

  let rawTools = [];
  if (Array.isArray(body.tools)) {
    for (const tool of body.tools) {
      if (!tool || typeof tool !== 'object' || tool.type !== 'function') continue;
      const fn = tool.function && typeof tool.function === 'object' ? tool.function : tool;
      if (typeof fn.name !== 'string' || !fn.name.trim()) continue;
      rawTools.push({
        type: 'function',
        name: fn.name.trim(),
        description: typeof fn.description === 'string' ? fn.description : '',
        parameters: fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : { type: 'object', properties: {} },
        strict: fn.strict === true,
      });
    }
  } else if (Array.isArray(body.functions)) {
    // Legacy `functions` request field, still accepted by the official Chat Completions API.
    for (const fn of body.functions) {
      if (!fn || typeof fn !== 'object' || typeof fn.name !== 'string' || !fn.name.trim()) continue;
      rawTools.push({
        type: 'function',
        name: fn.name.trim(),
        description: typeof fn.description === 'string' ? fn.description : '',
        parameters: fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : { type: 'object', properties: {} },
        strict: fn.strict === true,
      });
    }
  }

  let toolChoice = body.tool_choice;
  if (toolChoice && typeof toolChoice === 'object') {
    const name = toolChoice.function && typeof toolChoice.function === 'object'
      ? toolChoice.function.name
      : toolChoice.name;
    if (typeof name === 'string' && name.trim()) {
      toolChoice = { type: 'function', name: name.trim() };
    }
  } else if (typeof body.function_call === 'string' && body.tool_choice == null) {
    toolChoice = body.function_call;
  } else if (body.function_call && typeof body.function_call === 'object' && body.tool_choice == null) {
    const name = typeof body.function_call.name === 'string' ? body.function_call.name.trim() : '';
    if (name) toolChoice = { type: 'function', name };
  }

  const canonical = {
    input,
    tools: rawTools,
    tool_choice: toolChoice == null ? 'auto' : toolChoice,
  };
  if (instructions.length) canonical.instructions = instructions.join('\n\n');
  if (body.parallel_tool_calls === false) canonical.parallel_tool_calls = false;
  return canonical;
}

function normalizeToolCalls(parsed) {
  if (parsed.type !== 'tool_calls') return [];
  return parsed.calls.map((call) => ({
    id: newId('call'),
    name: call.name,
    arguments: call.kind === 'custom' ? JSON.stringify({ input: call.input }) : String(call.arguments ?? '{}'),
  }));
}

function usageObject(usage) {
  const u = usage && Number.isFinite(Number(usage.promptTokens)) ? usage : null;
  return {
    prompt_tokens: u ? Math.round(Number(u.promptTokens)) : 0,
    completion_tokens: u ? Math.round(Number(u.completionTokens)) : 0,
    total_tokens: u ? Math.round(Number(u.totalTokens || (Number(u.promptTokens) + Number(u.completionTokens)))) : 0,
    prompt_chars: u ? Math.round(Number(u.promptChars || 0)) : 0,
    completion_chars: u ? Math.round(Number(u.completionChars || 0)) : 0,
    estimated: true,
  };
}

export function buildChatCompletion({ id, model, parsed, created = Math.floor(Date.now() / 1000), usage = null }) {
  const toolCalls = normalizeToolCalls(parsed);
  if (toolCalls.length) {
    return {
      id,
      object: 'chat.completion',
      created,
      model,
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: null,
          tool_calls: toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          })),
        },
        finish_reason: 'tool_calls',
      }],
      usage: usageObject(usage),
    };
  }
  return {
    id,
    object: 'chat.completion',
    created,
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: parsed.text || '' },
      finish_reason: 'stop',
    }],
    usage: usageObject(usage),
  };
}

function writeChatChunk(res, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Incremental Chat Completions SSE writer.
 * Emits a first role chunk immediately, then live text or tool_call deltas,
 * and finally the finish chunk (plus optional usage chunk and [DONE]).
 */
export function createChatStreamWriter(res, { id, model, created = Math.floor(Date.now() / 1000), includeUsage = false } = {}) {
  const base = { id, object: 'chat.completion.chunk', created, model };
  const toolStates = new Map();
  let started = false;
  let finished = false;
  let finishReason = null;
  let hasToolCalls = false;

  function ensureStarted() {
    if (started) return;
    started = true;
    writeChatChunk(res, {
      ...base,
      choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }],
    });
  }

  return {
    start() {
      ensureStarted();
    },
    textDelta(text) {
      if (finished || !text) return;
      ensureStarted();
      writeChatChunk(res, {
        ...base,
        choices: [{ index: 0, delta: { content: String(text) }, finish_reason: null }],
      });
    },
    toolCallStart(callIndex, call) {
      if (finished) return;
      ensureStarted();
      hasToolCalls = true;
      const index = Number.isInteger(callIndex) ? callIndex : toolStates.size;
      const idValue = newId('call');
      toolStates.set(index, { id: idValue, name: call.name, started: true, ended: false });
      writeChatChunk(res, {
        ...base,
        choices: [{
          index: 0,
          delta: {
            tool_calls: [{
              index,
              id: idValue,
              type: 'function',
              function: { name: call.name, arguments: '' },
            }],
          },
          finish_reason: null,
        }],
      });
    },
    toolCallArgumentsDelta(callIndex, delta) {
      if (finished || !delta) return;
      const index = Number.isInteger(callIndex) ? callIndex : 0;
      writeChatChunk(res, {
        ...base,
        choices: [{
          index: 0,
          delta: { tool_calls: [{ index, function: { arguments: String(delta) } }] },
          finish_reason: null,
        }],
      });
    },
    toolCallEnd(_callIndex) {
      // Chat Completions has no per-tool-call stop event; finish_reason ends the turn.
    },
    finish({ stopReason = 'stop', usage = null } = {}) {
      if (finished) return;
      ensureStarted();
      finishReason = hasToolCalls || stopReason === 'tool_calls' ? 'tool_calls' : 'stop';
      writeChatChunk(res, {
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
      });
      if (includeUsage) {
        writeChatChunk(res, { ...base, choices: [], usage: usageObject(usage) });
      }
      if (!res.writableEnded) res.write('data: [DONE]\n\n');
      finished = true;
    },
    fail(message) {
      if (finished) return;
      writeChatStreamError(res, message);
      finished = true;
    },
    get finishReason() { return finishReason; },
  };
}

export function emitChatToolCall(writer, callIndex, call) {
  writer.toolCallStart(callIndex, call);
  for (const chunk of splitStreamText(toolArgumentsText(call))) {
    writer.toolCallArgumentsDelta(callIndex, chunk);
  }
  writer.toolCallEnd(callIndex);
}

/**
 * Stream a Chat Completions response using the standard `chat.completion.chunk`
 * data-only SSE format, ending with the `[DONE]` sentinel.
 */
export function streamChatCompletion(res, { id, model, parsed, created = Math.floor(Date.now() / 1000), includeUsage = false, usage = null }) {
  const writer = createChatStreamWriter(res, { id, model, created, includeUsage });
  writer.start();
  if (parsed.type === 'tool_calls') {
    parsed.calls.forEach((call, index) => emitChatToolCall(writer, index, call));
    writer.finish({ stopReason: 'tool_calls', usage });
  } else {
    writer.textDelta(parsed.text || '');
    writer.finish({ stopReason: 'stop', usage });
  }
}

export function writeChatStreamError(res, message) {
  if (res.writableEnded || res.destroyed) return;
  writeChatChunk(res, { error: { message: String(message || 'cloud error'), type: 'server_error', code: 'cloud_error' } });
  res.write('data: [DONE]\n\n');
}
