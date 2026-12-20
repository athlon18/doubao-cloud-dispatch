import { newId } from './responses.mjs';

function joinTextBlocks(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (typeof block === 'string') { parts.push(block); continue; }
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') { parts.push(block.text); continue; }
    if (typeof block.text === 'string' && block.type == null) { parts.push(block.text); continue; }
    if (block.type === 'image') { parts.push('[image omitted by cloud gateway]'); continue; }
  }
  return parts.join('\n');
}

function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (typeof block === 'string') { parts.push(block); continue; }
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') { parts.push(block.text); continue; }
    if (block.type === 'image') { parts.push('[image omitted by cloud gateway]'); continue; }
  }
  return parts.join('\n');
}

/**
 * Convert an Anthropic Messages API request into the canonical request shape
 * understood by the shared gateway prompt builder (Responses API style input/tools).
 */
export function anthropicRequestToCanonical(body = {}) {
  let instructions = '';
  if (typeof body.system === 'string') instructions = body.system;
  else if (Array.isArray(body.system)) instructions = joinTextBlocks(body.system);

  const input = [];
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const content = message.content;
    if (typeof content === 'string') {
      if (content) input.push({ role, content });
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text') {
        if (typeof block.text === 'string' && block.text) input.push({ role, content: block.text });
        continue;
      }
      if (block.type === 'image') {
        input.push({ role, content: '[image omitted by cloud gateway]' });
        continue;
      }
      if (role === 'assistant' && block.type === 'tool_use') {
        const name = typeof block.name === 'string' ? block.name.trim() : '';
        if (!name) continue;
        input.push({
          type: 'function_call',
          call_id: typeof block.id === 'string' ? block.id : '',
          name,
          arguments: JSON.stringify(block.input && typeof block.input === 'object' ? block.input : {}),
        });
        continue;
      }
      if (role === 'user' && block.type === 'tool_result') {
        input.push({
          type: 'function_call_output',
          call_id: typeof block.tool_use_id === 'string' ? block.tool_use_id : '',
          output: toolResultText(block.content),
        });
      }
      // thinking/redacted_thinking/server tool blocks are not representable in the cloud text bridge.
    }
  }

  const rawTools = [];
  for (const tool of Array.isArray(body.tools) ? body.tools : []) {
    if (!tool || typeof tool !== 'object') continue;
    const name = typeof tool.name === 'string' ? tool.name.trim() : '';
    if (!name) continue;
    // Anthropic client-side tools carry input_schema. Provider-side tools without one
    // (e.g. web_search_20250305) cannot be executed by this gateway and are not advertised.
    if (!tool.input_schema || typeof tool.input_schema !== 'object') continue;
    rawTools.push({
      type: 'function',
      name,
      description: typeof tool.description === 'string' ? tool.description : '',
      parameters: tool.input_schema,
      strict: false,
    });
  }

  let toolChoice = 'auto';
  let disableParallel = false;
  const rawChoice = body.tool_choice;
  if (rawChoice && typeof rawChoice === 'object') {
    if (rawChoice.disable_parallel_tool_use === true) disableParallel = true;
    if (rawChoice.type === 'any') toolChoice = 'required';
    else if (rawChoice.type === 'none') toolChoice = 'none';
    else if (rawChoice.type === 'tool') {
      const name = typeof rawChoice.name === 'string' ? rawChoice.name.trim() : '';
      toolChoice = name ? { type: 'function', name } : 'auto';
    } else if (rawChoice.type === 'auto') toolChoice = 'auto';
  }

  const canonical = {
    input,
    tools: rawTools,
    tool_choice: toolChoice,
  };
  if (instructions) canonical.instructions = instructions;
  if (disableParallel) canonical.parallel_tool_calls = false;
  return canonical;
}

export function validateAnthropicRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'body must be a JSON object';
  if (!Number.isInteger(body.max_tokens) || body.max_tokens <= 0) return 'max_tokens: field required and must be a positive integer';
  if (!Array.isArray(body.messages) || body.messages.length === 0) return 'messages: field required and must be a non-empty array';
  for (const message of body.messages) {
    if (!message || typeof message !== 'object' || (message.role !== 'user' && message.role !== 'assistant')) {
      return 'messages: each message must have role "user" or "assistant"';
    }
  }
  return '';
}

function parseInputObject(argumentsText) {
  try {
    const parsed = JSON.parse(String(argumentsText ?? '{}'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* fall back below */ }
  return {};
}

function buildToolUses(parsed) {
  if (parsed.type !== 'tool_calls') return [];
  return parsed.calls.map((call) => {
    const input = call.kind === 'custom'
      ? { input: String(call.input ?? '') }
      : parseInputObject(call.arguments);
    return { id: newId('toolu'), name: call.name, input };
  });
}

export function buildAnthropicMessage({ id, model, parsed }) {
  const toolUses = buildToolUses(parsed);
  if (toolUses.length) {
    return {
      id,
      type: 'message',
      role: 'assistant',
      model,
      content: toolUses.map((tool) => ({ type: 'tool_use', id: tool.id, name: tool.name, input: tool.input })),
      stop_reason: 'tool_use',
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    };
  }
  return {
    id,
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text: parsed.text || '' }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

export function writeAnthropicSse(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

/**
 * Stream an Anthropic Messages API response with the standard event sequence:
 * message_start → content_block_start/delta/stop → message_delta → message_stop.
 */
export function streamAnthropicMessage(res, { id, model, parsed }) {
  writeAnthropicSse(res, 'message_start', {
    type: 'message_start',
    message: {
      id, type: 'message', role: 'assistant', model,
      content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  });

  let stopReason = 'end_turn';
  const toolUses = buildToolUses(parsed);
  if (toolUses.length) {
    stopReason = 'tool_use';
    toolUses.forEach((tool, index) => {
      writeAnthropicSse(res, 'content_block_start', {
        type: 'content_block_start',
        index,
        content_block: { type: 'tool_use', id: tool.id, name: tool.name, input: {} },
      });
      writeAnthropicSse(res, 'content_block_delta', {
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) },
      });
      writeAnthropicSse(res, 'content_block_stop', { type: 'content_block_stop', index });
    });
  } else {
    const text = parsed.text || '';
    writeAnthropicSse(res, 'content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    });
    if (text) {
      writeAnthropicSse(res, 'content_block_delta', {
        type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text },
      });
    }
    writeAnthropicSse(res, 'content_block_stop', { type: 'content_block_stop', index: 0 });
  }

  writeAnthropicSse(res, 'message_delta', {
    type: 'message_delta',
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 0 },
  });
  writeAnthropicSse(res, 'message_stop', { type: 'message_stop' });
}

export function writeAnthropicStreamError(res, message) {
  if (res.writableEnded) return;
  writeAnthropicSse(res, 'error', {
    type: 'error',
    error: { type: 'api_error', message: String(message || 'cloud error') },
  });
}