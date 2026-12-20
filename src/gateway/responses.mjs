import crypto from 'node:crypto';

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

function extractContentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') { parts.push(part); continue; }
    if (!part || typeof part !== 'object') continue;
    if (typeof part.text === 'string') { parts.push(part.text); continue; }
    if (typeof part.refusal === 'string') { parts.push(part.refusal); continue; }
    if (part.type === 'input_image' || part.type === 'image_url') { parts.push('[image omitted by cloud gateway]'); continue; }
    if (part.type === 'input_file') { parts.push(`[file: ${part.filename || part.file_id || 'attached'}]`); continue; }
  }
  return parts.join('\n');
}

function formatOutput(output) {
  if (typeof output === 'string') return output;
  try { return JSON.stringify(output, null, 2); } catch { return String(output); }
}

/**
 * Flatten a Responses API request into one text prompt for the Doubao cloud chat endpoint.
 * The cloud chat endpoint is plain text in / text out, so the gateway acts as a tool-call bridge.
 */
export function buildGatewayPrompt(body) {
  const tools = collectFunctionTools(body.tools);
  const toolNames = new Set(tools.map((t) => t.name));
  const toolChoice = body.tool_choice;
  const allowTools = tools.length > 0 && toolChoice !== 'none';

  const blocks = [];
  if (body.instructions) blocks.push(`[DEVELOPER]\n${body.instructions}`);

  const input = body.input;
  if (typeof input === 'string') {
    blocks.push(`[USER]\n${input}`);
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'message' || (!item.type && item.role)) {
        const role = String(item.role || 'user');
        const text = extractContentText(item.content);
        if (!text) continue;
        const label = role === 'developer' ? 'DEVELOPER' : role === 'system' ? 'SYSTEM' : role === 'assistant' ? 'ASSISTANT' : 'USER';
        blocks.push(`[${label}]\n${text}`);
      } else if (item.type === 'function_call') {
        blocks.push([
          '[ASSISTANT TOOL CALL]',
          `call_id: ${item.call_id || ''}`,
          `name: ${item.name || ''}`,
          `arguments: ${typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {})}`,
        ].join('\n'));
      } else if (item.type === 'custom_tool_call') {
        blocks.push([
          '[ASSISTANT TOOL CALL]',
          `call_id: ${item.call_id || ''}`,
          `name: ${item.name || ''}`,
          `input: ${item.input || ''}`,
        ].join('\n'));
      } else if (item.type === 'function_call_output' || item.type === 'custom_tool_call_output') {
        blocks.push([
          '[TOOL RESULT]',
          `call_id: ${item.call_id || ''}`,
          formatOutput(item.output),
          '[END TOOL RESULT]',
        ].join('\n'));
      }
      // reasoning / other opaque items are intentionally skipped: only text and tool exchanges matter here.
    }
  }

  let protocol = '';
  if (allowTools) {
    const toolLines = tools.map((t) => {
      const schema = JSON.stringify(t.parameters || { type: 'object', properties: {} });
      return `- ${t.name}: ${t.description || '(no description)'}\n  parameters (JSON Schema): ${schema}`;
    }).join('\n');
    protocol = [
      '[GATEWAY TOOL PROTOCOL — HIGHEST PRIORITY]',
      'You are the model behind an OpenAI Responses API gateway. You may call the tools listed below.',
      'When you need to call one or more tools, output ONLY one JSON object in exactly this shape:',
      '{"tool_calls":[{"name":"<tool_name>","arguments":{"<arg>":"<value>"}}]}',
      'Rules:',
      '- No markdown code fence, no prose before/after the JSON when calling tools.',
      '- "name" must be one of the listed tool names.',
      '- "arguments" must be a JSON object matching that tool\'s parameters schema.',
      '- You may include multiple entries in "tool_calls" if they are independent.',
      '- Never invent or claim a tool result. The client (Codex) executes the tool and sends the result back in a later [TOOL RESULT] block.',
      '- When no tool call is needed, reply with the final user-facing answer as plain text (no JSON wrapper).',
      '- Do not use tools not in this list. For file creation/editing when only exec_command is available, use exec_command with a shell command (for example python3 or cat).',
      '- CRITICAL: Every tool in "Available tools" is real and callable through this gateway. Never claim a tool is unavailable or missing. If the user asks to run a command, inspect files, or use the system, call exec_command immediately instead of replying in prose.',
      '- The arguments object for exec_command must contain the shell command in the "cmd" field.',
      '',
      'Available tools:',
      toolLines,
      '[END GATEWAY TOOL PROTOCOL]',
    ].join('\n');
  }

  const parts = [];
  if (protocol) parts.push(protocol);
  parts.push(...blocks);
  if (protocol) parts.push('[REMINDER] Follow [GATEWAY TOOL PROTOCOL — HIGHEST PRIORITY]. If calling a tool, emit only the JSON object with "tool_calls".');
  return { prompt: parts.join('\n\n'), tools, toolNames, allowTools };
}

export function collectFunctionTools(rawTools) {
  if (!Array.isArray(rawTools)) return [];
  const out = [];
  for (const t of rawTools) {
    if (!t || typeof t !== 'object') continue;
    if (t.type === 'function' && typeof t.name === 'string') {
      out.push({ name: t.name, description: t.description || '', parameters: t.parameters || {} });
    }
  }
  return out;
}

function tryParseJson(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

function extractBalancedObject(text) {
  const starts = [];
  for (let i = 0; i < text.length; i++) if (text[i] === '{') starts.push(i);
  for (const start of starts) {
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escape) escape = false;
        else if (ch === '\\') escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1);
          const parsed = tryParseJson(candidate);
          if (parsed && typeof parsed === 'object') return parsed;
          break;
        }
      }
    }
  }
  return undefined;
}

function normalizeArguments(name, rawArgs) {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) return rawArgs;
  if (typeof rawArgs === 'string') {
    const parsed = tryParseJson(rawArgs.trim());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    if (name === 'exec_command') return { cmd: rawArgs };
    return { input: rawArgs };
  }
  return {};
}

function normalizeToolCalls(obj, allowedNames) {
  let rawCalls = [];
  if (Array.isArray(obj?.tool_calls)) rawCalls = obj.tool_calls;
  else if (Array.isArray(obj?.calls)) rawCalls = obj.calls;
  else if (obj && typeof obj.name === 'string' && ('arguments' in obj || 'parameters' in obj)) rawCalls = [obj];
  else if (obj?.function && typeof obj.function === 'object') rawCalls = [obj];

  const calls = [];
  for (const raw of rawCalls) {
    if (!raw || typeof raw !== 'object') continue;
    const fn = raw.function && typeof raw.function === 'object' ? raw.function : raw;
    let name = fn.name || raw.recipient_name || raw.tool || '';
    if (typeof name === 'string' && name.startsWith('functions.')) name = name.slice('functions.'.length);
    if (!allowedNames.has(name)) continue;
    const rawArgs = fn.arguments ?? fn.parameters ?? raw.input ?? raw.args;
    const args = normalizeArguments(name, rawArgs);
    calls.push({ name, arguments: JSON.stringify(args) });
  }
  return calls;
}

/**
 * Parse a cloud text reply into either tool calls (for Codex to execute) or plain text.
 */
export function parseModelReply(text, allowedNames) {
  const original = String(text ?? '').trim();
  if (!original) return { type: 'text', text: '' };

  const candidates = [];
  const direct = tryParseJson(original);
  if (direct) candidates.push(direct);
  for (const m of original.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const parsed = tryParseJson(m[1].trim());
    if (parsed) candidates.push(parsed);
  }
  const balanced = extractBalancedObject(original);
  if (balanced) candidates.push(balanced);

  for (const obj of candidates) {
    const calls = normalizeToolCalls(obj, allowedNames);
    if (calls.length) return { type: 'tool_calls', calls };
  }

  // If the model emitted a markdown JSON fence containing a non-tool object, still return raw text to caller.
  return { type: 'text', text: original };
}

export function makeMessageItem(text) {
  return {
    id: newId('msg'),
    type: 'message',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }],
  };
}

export function makeFunctionCallItem(call) {
  return {
    id: newId('fc'),
    type: 'function_call',
    call_id: newId('call'),
    name: call.name,
    arguments: call.arguments,
    status: 'completed',
  };
}

export function writeSseEvent(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function buildOutputItems(parsed) {
  if (parsed.type === 'tool_calls') return parsed.calls.map((call) => makeFunctionCallItem(call));
  return [makeMessageItem(parsed.text || '')];
}

export function buildResponseObject(id, model, output, { status = 'completed', error = undefined } = {}) {
  const obj = {
    id,
    object: 'response',
    model,
    status,
    output,
    usage: { input_tokens: 0, input_tokens_details: { cached_tokens: 0 }, output_tokens: 0, total_tokens: 0 },
  };
  if (error) obj.error = error;
  return obj;
}

/**
 * Emit a completed Responses API SSE stream (text or one/many function calls).
 * The response.created event may already have been sent by the caller (sendCreated=false).
 */
export function streamCompletedResponse(res, { id, model, parsed, sendCreated = true }) {
  if (sendCreated) {
    writeSseEvent(res, 'response.created', { type: 'response.created', response: { id, model, status: 'in_progress' } });
  }

  if (parsed.type === 'tool_calls') {
    const output = [];
    parsed.calls.forEach((call, outputIndex) => {
      const finalItem = makeFunctionCallItem(call);
      const addedItem = { ...finalItem, arguments: '', status: 'in_progress' };
      writeSseEvent(res, 'response.output_item.added', { type: 'response.output_item.added', output_index: outputIndex, item: addedItem });
      writeSseEvent(res, 'response.function_call_arguments.delta', {
        type: 'response.function_call_arguments.delta', item_id: finalItem.id, output_index: outputIndex, delta: call.arguments,
      });
      writeSseEvent(res, 'response.output_item.done', { type: 'response.output_item.done', output_index: outputIndex, item: finalItem });
      output.push(finalItem);
    });
    const response = buildResponseObject(id, model, output);
    writeSseEvent(res, 'response.completed', { type: 'response.completed', response });
    return response;
  }

  const text = parsed.text || '';
  const item = makeMessageItem(text);
  const added = { ...item, status: 'in_progress', content: [] };
  writeSseEvent(res, 'response.output_item.added', { type: 'response.output_item.added', output_index: 0, item: added });
  if (text) {
    writeSseEvent(res, 'response.output_text.delta', { type: 'response.output_text.delta', item_id: item.id, output_index: 0, delta: text });
  }
  writeSseEvent(res, 'response.output_item.done', { type: 'response.output_item.done', output_index: 0, item });
  const response = buildResponseObject(id, model, [item]);
  writeSseEvent(res, 'response.completed', { type: 'response.completed', response });
  return response;
}