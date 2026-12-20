import { newId } from './responses.mjs';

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

function usageObject() {
  return { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
}

export function buildChatCompletion({ id, model, parsed, created = Math.floor(Date.now() / 1000) }) {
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
      usage: usageObject(),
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
    usage: usageObject(),
  };
}

function writeChatChunk(res, payload) {
  if (res.writableEnded) return;
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Stream a Chat Completions response using the standard `chat.completion.chunk`
 * data-only SSE format, ending with the `[DONE]` sentinel.
 */
export function streamChatCompletion(res, { id, model, parsed, created = Math.floor(Date.now() / 1000), includeUsage = false }) {
  const base = { id, object: 'chat.completion.chunk', created, model };
  const toolCalls = normalizeToolCalls(parsed);

  writeChatChunk(res, { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });

  if (toolCalls.length) {
    toolCalls.forEach((call, index) => {
      writeChatChunk(res, {
        ...base,
        choices: [{
          index: 0,
          delta: {
            tool_calls: [{
              index,
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: '' },
            }],
          },
          finish_reason: null,
        }],
      });
      writeChatChunk(res, {
        ...base,
        choices: [{
          index: 0,
          delta: { tool_calls: [{ index, function: { arguments: call.arguments } }] },
          finish_reason: null,
        }],
      });
    });
    writeChatChunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
  } else {
    const text = parsed.text || '';
    if (text) writeChatChunk(res, { ...base, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] });
    writeChatChunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
  }

  if (includeUsage) {
    writeChatChunk(res, { ...base, choices: [], usage: usageObject() });
  }
  if (!res.writableEnded) res.write('data: [DONE]\n\n');
}

export function writeChatStreamError(res, message) {
  if (res.writableEnded) return;
  writeChatChunk(res, { error: { message: String(message || 'cloud error'), type: 'server_error', code: 'cloud_error' } });
  res.write('data: [DONE]\n\n');
}