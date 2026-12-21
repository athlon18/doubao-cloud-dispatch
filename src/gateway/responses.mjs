import crypto from 'node:crypto';
import { splitStreamText, toolArgumentsText } from './stream-util.mjs';

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

const DEFAULT_NAMESPACE = 'functions';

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

function normalizeToolFormat(format) {
  if (!format || typeof format !== 'object') return null;
  const type = typeof format.type === 'string' ? format.type.trim() : '';
  const syntax = typeof format.syntax === 'string' ? format.syntax.trim() : '';
  const definition = typeof format.definition === 'string' ? format.definition : '';
  if (!type && !definition) return null;
  return { type, syntax, definition };
}

function pushToolSpec(out, spec, namespace) {
  if (!spec || typeof spec !== 'object') return;
  const effectiveNamespace = namespace && namespace !== DEFAULT_NAMESPACE ? namespace : null;
  const name = typeof spec.name === 'string' ? spec.name.trim() : '';
  if (!name) return;
  const id = effectiveNamespace ? `${effectiveNamespace}.${name}` : name;
  if (spec.type === 'function') {
    out.push({
      id,
      kind: 'function',
      name,
      namespace: effectiveNamespace,
      description: typeof spec.description === 'string' ? spec.description : '',
      parameters: spec.parameters && typeof spec.parameters === 'object' && !Array.isArray(spec.parameters)
        ? spec.parameters
        : { type: 'object', properties: {} },
      strict: spec.strict === true,
    });
  } else if (spec.type === 'custom') {
    out.push({
      id,
      kind: 'custom',
      name,
      namespace: effectiveNamespace,
      description: typeof spec.description === 'string' ? spec.description : '',
      format: normalizeToolFormat(spec.format),
    });
  }
}

/**
 * Collect callable Responses API tools that the gateway can bridge:
 * top-level function/custom tools and function/custom tools inside namespace wrappers.
 * Server-side built-ins such as web_search/tool_search are intentionally not advertised.
 */
export function collectTools(rawTools) {
  if (!Array.isArray(rawTools)) return [];
  const out = [];
  for (const tool of rawTools) {
    if (!tool || typeof tool !== 'object') continue;
    if (tool.type === 'namespace') {
      const namespace = typeof tool.name === 'string' ? tool.name.trim() : '';
      if (Array.isArray(tool.tools)) {
        for (const member of tool.tools) pushToolSpec(out, member, namespace || null);
      }
      continue;
    }
    pushToolSpec(out, tool, null);
  }
  const seen = new Set();
  return out.filter((tool) => {
    if (seen.has(tool.id)) return false;
    seen.add(tool.id);
    return true;
  });
}

export function collectFunctionTools(rawTools) {
  return collectTools(rawTools).filter((tool) => tool.kind === 'function');
}

function choiceKey(entry) {
  if (!entry || typeof entry !== 'object') return '';
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  const namespace = typeof entry.namespace === 'string' ? entry.namespace.trim() : '';
  if (!name) return '';
  if (namespace && namespace !== DEFAULT_NAMESPACE) return `${namespace}.${name}`;
  return name;
}

function resolveToolChoice(tools, toolChoice) {
  if (!tools.length) return { tools: [], allowTools: false, mode: 'none' };
  if (toolChoice === 'none') return { tools: [], allowTools: false, mode: 'none' };
  if (toolChoice === 'required') return { tools: [...tools], allowTools: true, mode: 'required' };

  if (toolChoice && typeof toolChoice === 'object') {
    if (toolChoice.type === 'allowed_tools' && Array.isArray(toolChoice.tools)) {
      const wanted = new Set(toolChoice.tools.map(choiceKey).filter(Boolean));
      const allowed = tools.filter((tool) => wanted.has(tool.id) || (!tool.namespace && wanted.has(tool.name)));
      if (allowed.length) {
        return { tools: allowed, allowTools: true, mode: toolChoice.mode === 'required' ? 'required' : 'auto' };
      }
      return { tools: [], allowTools: false, mode: 'none' };
    }
    const key = choiceKey(toolChoice);
    if (key) {
      const allowed = tools.filter((tool) => tool.id === key || (!tool.namespace && tool.name === key));
      if (allowed.length) return { tools: allowed, allowTools: true, mode: 'required' };
      return { tools: [], allowTools: false, mode: 'none' };
    }
  }

  return { tools: [...tools], allowTools: true, mode: 'auto' };
}

function compactText(text, limit) {
  const value = String(text || '').replace(/\r\n/g, '\n').trim();
  if (value.length <= limit) return value;
  let cut = value.slice(0, limit);
  const nl = cut.lastIndexOf('\n');
  if (nl >= Math.floor(limit * 0.55)) cut = cut.slice(0, nl);
  return `${cut.trimEnd()}…`;
}

function compactSchemaForPrompt(value, descriptionLimit = 240) {
  if (Array.isArray(value)) return value.map((item) => compactSchemaForPrompt(item, descriptionLimit));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'description' && typeof item === 'string') out[key] = compactText(item, descriptionLimit);
    else out[key] = compactSchemaForPrompt(item, descriptionLimit);
  }
  return out;
}

function describeToolForPrompt(tool) {
  const description = compactText(tool.description, 1100) || '(no description)';
  if (tool.kind === 'function') {
    const schema = JSON.stringify(compactSchemaForPrompt(tool.parameters || { type: 'object', properties: {} }));
    return `- "${tool.id}" (function): ${description}\n  arguments (JSON Schema): ${schema}`;
  }
  const lines = [
    `- "${tool.id}" (custom / FREEFORM tool): ${description}`,
    '  input: one raw freeform string; put the complete tool input in the "input" field, not wrapped in an arguments object.',
  ];
  if (tool.format) {
    const label = [tool.format.type, tool.format.syntax].filter(Boolean).join('/') || 'freeform';
    lines.push(`  format: ${label}`);
    if (tool.format.definition) {
      lines.push('  input grammar (the input must conform to this grammar):');
      lines.push(tool.format.definition);
    }
  }
  return lines.join('\n');
}

/**
 * Flatten a Responses API request into one text prompt for the Doubao cloud chat endpoint.
 * The cloud chat endpoint is plain text in / text out, so the gateway acts as a tool-call bridge.
 */
function latestUserRequestInfo(input) {
  if (typeof input === 'string') return { text: input.trim(), hasFollowingToolResult: false };
  if (!Array.isArray(input)) return { text: '', hasFollowingToolResult: false };
  let latestIndex = -1;
  let text = '';
  for (let i = 0; i < input.length; i += 1) {
    const item = input[i];
    if (!item || typeof item !== 'object') continue;
    if (item.role === 'user' && typeof item.content === 'string' && item.content.trim()) {
      latestIndex = i;
      text = item.content;
    }
  }
  let hasFollowingToolResult = false;
  for (let i = latestIndex + 1; i < input.length; i += 1) {
    const type = input[i]?.type;
    if (type === 'function_call_output' || type === 'custom_tool_call_output') {
      hasFollowingToolResult = true;
      break;
    }
  }
  return { text, hasFollowingToolResult };
}

function explicitlyRequestedToolNames(tools, input) {
  const { text: latestUserText } = latestUserRequestInfo(input);
  if (!latestUserText) return [];
  const matched = [];
  for (const tool of tools) {
    const names = [tool.name, tool.id].filter(Boolean);
    for (const name of names) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'g');
      let m;
      let requested = false;
      while ((m = re.exec(latestUserText))) {
        const before = latestUserText.slice(Math.max(0, m.index - 12), m.index);
        if (!/(不要|别|禁止|勿|无需|不用|\bdon'?t\b|\bdo not\b|\bnever\b|\bwithout\b)[^。.!！\n]{0,8}$/i.test(before)) {
          requested = true;
          break;
        }
      }
      if (requested) {
        if (!matched.includes(tool.id)) matched.push(tool.id);
        break;
      }
    }
  }
  return matched;
}

export function buildGatewayPrompt(body) {
  const allTools = collectTools(body.tools);
  const choice = resolveToolChoice(allTools, body.tool_choice);
  const tools = choice.tools;
  const allowTools = choice.allowTools && tools.length > 0;
  const toolMap = new Map(tools.map((tool) => [tool.id, tool]));
  const toolNames = new Set(toolMap.keys());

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
        const toolName = item.namespace && item.namespace !== DEFAULT_NAMESPACE
          ? `${item.namespace}.${item.name || ''}`
          : (item.name || '');
        blocks.push([
          '[ASSISTANT TOOL CALL]',
          `call_id: ${item.call_id || ''}`,
          `name: ${toolName}`,
          `arguments: ${typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {})}`,
        ].join('\n'));
      } else if (item.type === 'custom_tool_call') {
        const toolName = item.namespace && item.namespace !== DEFAULT_NAMESPACE
          ? `${item.namespace}.${item.name || ''}`
          : (item.name || '');
        blocks.push([
          '[ASSISTANT TOOL CALL]',
          `call_id: ${item.call_id || ''}`,
          `name: ${toolName}`,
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
      // reasoning and other opaque items are intentionally skipped: only text and tool exchanges matter here.
    }
  }

  let protocol = '';
  if (allowTools) {
    const hasFunction = tools.some((tool) => tool.kind === 'function');
    const hasCustom = tools.some((tool) => tool.kind === 'custom');
    const rules = [
      '[GATEWAY TOOL PROTOCOL — HIGHEST PRIORITY]',
      'You are the model behind an OpenAI-compatible API gateway. You may call the tools listed below.',
      'When you need to call one or more tools, output ONLY one JSON object in exactly this shape:',
      '{"tool_calls":[{"name":"<tool_name>","arguments":{"<arg>":"<value>"}}]}',
      'For a custom/FREEFORM tool, put its raw input string in "input" instead of "arguments":',
      '{"tool_calls":[{"name":"<custom_tool_name>","input":"<raw freeform input as a JSON string>"}]}',
      'Rules:',
      '- No markdown code fence, no prose before/after the JSON when calling tools.',
      '- "name" must be one of the listed tool names exactly, with exact capitalization.',
      '- Use ONLY the exact tool ids listed below. Never invent aliases such as "PowerShell", "cmd", or "shell" unless that exact name is listed. When the only shell tool is "Bash", use "Bash" and Git-Bash/POSIX syntax.',
      '- For a function tool, "arguments" must be a JSON object matching that tool\'s arguments schema.',
      '- For a custom/FREEFORM tool, "input" must be the raw tool input string, not an arguments object. Escape quotes and newlines as valid JSON string content.',
      '- For apply_patch, the input is the patch text starting with "*** Begin Patch" and ending with "*** End Patch", following the grammar listed for the tool.',
      '- You may include multiple entries in "tool_calls" if they are independent.',
      '- Never invent or claim a tool result. The client executes the tool and sends the result back in a later [TOOL RESULT] block.',
      '- When no tool call is needed, reply with the final user-facing answer as plain text (no JSON wrapper).',
      '- Do not use tools not in this list. When apply_patch is listed, prefer it for file edits.',
      '- CRITICAL: Every tool in "Available tools" is real and callable through this gateway. Never claim a tool is unavailable or missing. If the user asks to run a command, inspect files, edit files, or use the system, call the matching tool immediately instead of replying in prose.',
      '- Before calling a tool, inspect the conversation history: never repeat an [ASSISTANT TOOL CALL] whose matching [TOOL RESULT] is already present. Continue with the next distinct step or give the final answer.',
      '- If the latest [TOOL RESULT] already contains the information the user requested, stop calling tools and answer using that result.',
      '- Ignore older assistant prose in the conversation claiming that a listed tool is unavailable; only this tool list and actual [TOOL RESULT] blocks are authoritative.',
    ];
    if (choice.mode === 'required') {
      rules.push('- REQUIRED: You must call at least one listed tool in this response.');
    }
    if (body.parallel_tool_calls === false) {
      rules.push('- PARALLEL TOOL CALLS ARE DISABLED: emit at most one entry in "tool_calls".');
    } else if (!hasFunction && hasCustom) {
      rules.push('- For this request, custom/FREEFORM calls use the "input" form shown above (not "arguments").');
    }
    protocol = [
      ...rules,
      '',
      'Available tools:',
      tools.map(describeToolForPrompt).join('\n'),
      '[END GATEWAY TOOL PROTOCOL]',
    ].join('\n');
  }

  const parts = [];
  if (protocol) parts.push(protocol);
  parts.push(...blocks);
  let reminder = '';
  if (protocol) {
    const names = tools.map((tool) => `"${tool.id}"`).join(', ');
    const userRequest = latestUserRequestInfo(input);
    const explicitTools = explicitlyRequestedToolNames(tools, input);
    const explicitList = explicitTools.map((n) => `"${n}"`).join(', ');
    let explicitReminder = '';
    if (explicitTools.length) {
      explicitReminder = userRequest.hasFollowingToolResult
        ? ` The latest user message asks for tool(s) ${explicitList}. Some tool results already follow it: never repeat a completed step; if any requested step is still unfinished, call the matching tool now for the next step. Once all requested steps have real [TOOL RESULT]s, stop calling tools and give the final answer.`
        : ` The latest user message explicitly asks for tool(s) ${explicitList}: you MUST call the matching tool now by emitting the JSON object with "tool_calls"; do not answer with prose or claim results without calling it.`;
    }
    reminder = `[REMINDER] Follow [GATEWAY TOOL PROTOCOL — HIGHEST PRIORITY]. All ${tools.length} tools listed at the top are callable in this request: ${names}. Use ONLY these exact tool names (do not invent "PowerShell" or other aliases). Never claim a listed tool is unavailable or missing. If calling a tool, emit only the JSON object with "tool_calls".${explicitReminder}`;
    parts.push(reminder);
  }
  return { prompt: parts.join('\n\n'), blocks, protocol, reminder, tools, toolMap, toolNames, allowTools, toolChoiceMode: choice.mode };
}

function sanitizeJsonControlChars(text) {
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        out += ch;
        escape = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escape = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += `\\u${code.toString(16).padStart(4, '0')}`;
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"') inString = true;
    out += ch;
  }
  return out;
}

function tryParseJson(text) {
  try { return JSON.parse(text); } catch { /* try tolerant pass */ }
  const repaired = sanitizeJsonControlChars(text);
  if (repaired !== text) {
    try { return JSON.parse(repaired); } catch { /* ignore */ }
  }
  return undefined;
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

function extractCustomInput(raw) {
  if (raw == null) return '';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('"')) {
      const parsed = tryParseJson(trimmed);
      if (typeof parsed === 'string') return parsed;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return extractCustomInput(parsed);
    }
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw.map((part) => (typeof part === 'string' ? part : (typeof part?.text === 'string' ? part.text : ''))).join('');
  }
  if (typeof raw === 'object') {
    for (const key of ['input', 'patch', 'content', 'text', 'value', 'arguments']) {
      if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] != null) {
        return extractCustomInput(raw[key]);
      }
    }
    const keys = Object.keys(raw);
    if (keys.length === 1 && typeof raw[keys[0]] === 'string') return raw[keys[0]];
    try { return JSON.stringify(raw); } catch { return String(raw); }
  }
  return String(raw);
}

function catalogFromAllowed(allowedTools) {
  const catalog = new Map();
  if (allowedTools instanceof Map) {
    for (const [key, descriptor] of allowedTools) {
      if (descriptor && typeof descriptor === 'object') catalog.set(key, descriptor);
    }
    return catalog;
  }
  if (allowedTools instanceof Set) {
    for (const name of allowedTools) {
      if (typeof name === 'string' && name) {
        catalog.set(name, { id: name, kind: 'function', name, namespace: null });
      }
    }
    return catalog;
  }
  if (Array.isArray(allowedTools)) {
    for (const descriptor of allowedTools) {
      if (descriptor && typeof descriptor === 'object' && descriptor.id) catalog.set(descriptor.id, descriptor);
    }
  }
  return catalog;
}

function resolveDescriptor(catalog, rawName, rawNamespace) {
  let name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) return null;
  if (name.startsWith('functions.')) name = name.slice('functions.'.length);

  const namespace = typeof rawNamespace === 'string' ? rawNamespace.trim() : '';
  if (namespace) {
    const qualified = `${namespace}.${name}`;
    if (catalog.has(qualified)) return catalog.get(qualified);
    if (namespace === DEFAULT_NAMESPACE && catalog.has(name)) return catalog.get(name);
  }
  if (catalog.has(name)) return catalog.get(name);

  const simplified = name.replace(/[./:]+/g, '.');
  if (catalog.has(simplified)) return catalog.get(simplified);

  // Case-insensitive exact match (e.g. model emits "bash" while schema uses "Bash").
  const lower = name.toLowerCase();
  for (const tool of catalog.values()) {
    if (String(tool.id || '').toLowerCase() === lower || String(tool.name || '').toLowerCase() === lower) return tool;
  }

  // Common shell aliases: the model knows the OS is Windows and sometimes emits
  // "PowerShell" even though the client only exposes the Bash tool.
  if (/^(?:powershell|pwsh|cmd|cmd\.exe|shell|terminal|run_command|exec_command|exec|bash)(?:\.exe)?$/i.test(name)) {
    for (const id of ['Bash', 'bash', 'shell', 'exec_command', 'run_command', 'terminal', 'PowerShell']) {
      if (catalog.has(id)) return catalog.get(id);
    }
    const shellTools = [...catalog.values()].filter((tool) => /(?:^|[._-])(bash|shell|powershell|terminal|exec_command)$/i.test(String(tool.name || tool.id || '')));
    if (shellTools.length === 1) return shellTools[0];
  }

  const leafMatches = [...catalog.values()].filter((tool) => tool.id === name || tool.id.endsWith(`.${name}`) || tool.name === name);
  if (leafMatches.length === 1) return leafMatches[0];
  return null;
}

function normalizeToolCalls(obj, catalog) {
  let rawCalls = [];
  if (Array.isArray(obj?.tool_calls)) rawCalls = obj.tool_calls;
  else if (Array.isArray(obj?.calls)) rawCalls = obj.calls;
  else if (obj && typeof obj.name === 'string' && ('arguments' in obj || 'parameters' in obj || 'input' in obj)) rawCalls = [obj];
  else if (obj?.function && typeof obj.function === 'object') rawCalls = [obj];

  const calls = [];
  for (const raw of rawCalls) {
    if (!raw || typeof raw !== 'object') continue;
    const fn = raw.function && typeof raw.function === 'object' ? raw.function : raw;
    let name = fn.name || raw.name || raw.recipient_name || raw.tool || '';
    if (typeof name === 'string' && name.startsWith('functions.')) name = name.slice('functions.'.length);
    const namespace = raw.namespace ?? fn.namespace ?? null;
    const descriptor = resolveDescriptor(catalog, name, namespace);
    if (!descriptor) continue;

    if (descriptor.kind === 'custom') {
      const rawValue = raw.input ?? fn.input ?? raw.arguments ?? fn.arguments ?? raw.parameters ?? fn.parameters
        ?? raw.args ?? fn.args ?? raw.content ?? raw.patch;
      calls.push({
        kind: 'custom',
        id: descriptor.id,
        name: descriptor.name,
        namespace: descriptor.namespace || null,
        input: extractCustomInput(rawValue),
      });
    } else {
      const rawArgs = fn.arguments ?? fn.parameters ?? raw.arguments ?? raw.parameters ?? raw.input ?? raw.args;
      const args = normalizeArguments(descriptor.name, rawArgs);
      // A Windows model may call "PowerShell" while Qoder only exposes Bash (Git Bash).
      // Preserve the command by running it through Windows PowerShell with UTF-16LE base64.
      if (descriptor.name === 'Bash' && /^(?:powershell|pwsh)(?:\.exe)?$/i.test(String(name || '').trim())) {
        const commandKey = typeof args.command === 'string' ? 'command' : (typeof args.cmd === 'string' ? 'cmd' : '');
        const originalCommand = commandKey ? String(args[commandKey]).trim() : '';
        if (originalCommand && !/^(?:powershell|pwsh)(?:\.exe)?\b/i.test(originalCommand)) {
          const encoded = Buffer.from(originalCommand, 'utf16le').toString('base64');
          args[commandKey] = `powershell.exe -NoProfile -EncodedCommand ${encoded}`;
        }
      }
      calls.push({
        kind: 'function',
        id: descriptor.id,
        name: descriptor.name,
        namespace: descriptor.namespace || null,
        arguments: JSON.stringify(args),
      });
    }
  }
  return calls;
}

function extractDirectApplyPatch(text, catalog) {
  const descriptor = catalog.get('apply_patch')
    || [...catalog.values()].find((tool) => tool.kind === 'custom' && tool.name === 'apply_patch');
  if (!descriptor) return null;
  let candidate = String(text || '').trim();
  const fenced = candidate.match(/```(?:diff|patch)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (fenced) candidate = fenced[1].trim();
  const start = candidate.indexOf('*** Begin Patch');
  const endMarker = '*** End Patch';
  const end = candidate.lastIndexOf(endMarker);
  if (start < 0 || end < start) return null;
  const preamble = candidate.slice(0, start).trim();
  if (preamble && !/^(?:apply_patch:?|patch:?)$/i.test(preamble)) return null;
  const input = candidate.slice(start, end + endMarker.length);
  return {
    kind: 'custom',
    id: descriptor.id,
    name: descriptor.name,
    namespace: descriptor.namespace || null,
    input,
  };
}

/**
 * Parse a cloud text reply into either tool calls (for Codex to execute) or plain text.
 */
export function parseModelReply(text, allowedTools) {
  const original = String(text ?? '').trim();
  if (!original) return { type: 'text', text: '' };
  const catalog = catalogFromAllowed(allowedTools);
  if (!catalog.size) return { type: 'text', text: original };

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
    const calls = normalizeToolCalls(obj, catalog);
    if (calls.length) return { type: 'tool_calls', calls };
  }

  // A freeform model may emit an apply_patch block directly instead of the JSON envelope.
  const rawPatch = extractDirectApplyPatch(original, catalog);
  if (rawPatch) return { type: 'tool_calls', calls: [rawPatch] };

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
  const item = {
    id: newId('fc'),
    type: 'function_call',
    call_id: call.call_id || newId('call'),
    name: call.name,
    arguments: call.arguments,
    status: 'completed',
  };
  if (call.namespace) item.namespace = call.namespace;
  return item;
}

export function makeCustomToolCallItem(call) {
  const item = {
    id: newId('ctc'),
    type: 'custom_tool_call',
    call_id: call.call_id || newId('call'),
    name: call.name,
    input: String(call.input ?? ''),
    status: 'completed',
  };
  if (call.namespace) item.namespace = call.namespace;
  return item;
}

function makeToolCallItem(call) {
  return call.kind === 'custom' ? makeCustomToolCallItem(call) : makeFunctionCallItem(call);
}

export function writeSseEvent(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function buildOutputItems(parsed) {
  if (parsed.type === 'tool_calls') return parsed.calls.map((call) => makeToolCallItem(call));
  return [makeMessageItem(parsed.text || '')];
}

export function buildResponseObject(id, model, output, { status = 'completed', error = undefined, usage = null } = {}) {
  const u = usage && Number.isFinite(Number(usage.promptTokens)) ? usage : null;
  const obj = {
    id,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    model,
    status,
    output,
    usage: {
      input_tokens: u ? Math.round(Number(u.promptTokens)) : 0,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: u ? Math.round(Number(u.completionTokens)) : 0,
      total_tokens: u ? Math.round(Number(u.totalTokens || (Number(u.promptTokens) + Number(u.completionTokens)))) : 0,
      estimated: true,
      input_chars: u ? Math.round(Number(u.promptChars || 0)) : 0,
      output_chars: u ? Math.round(Number(u.completionChars || 0)) : 0,
    },
  };
  if (error) obj.error = error;
  return obj;
}

function responseProgressObject(id, model) {
  return {
    id,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    model,
    status: 'in_progress',
    output: [],
    usage: null,
  };
}

/**
 * Incremental OpenAI Responses API SSE writer.
 * Emits response.created/in_progress upfront, then message or tool-call item deltas
 * as they arrive, and closes with response.completed or response.failed.
 */
export function createResponsesStreamWriter(res, { id, model, sendCreated = true } = {}) {
  let started = false;
  let finished = false;
  let textItem = null;
  const outputItems = [];
  const toolStates = new Map();

  function start() {
    if (started) return;
    started = true;
    if (sendCreated) {
      writeSseEvent(res, 'response.created', { type: 'response.created', response: responseProgressObject(id, model) });
      writeSseEvent(res, 'response.in_progress', { type: 'response.in_progress', response: responseProgressObject(id, model) });
    }
  }

  function closeTextItem() {
    if (!textItem) return;
    const state = textItem;
    textItem = null;
    state.finalItem.content = [{ type: 'output_text', text: state.text, annotations: [] }];
    state.finalItem.status = 'completed';
    writeSseEvent(res, 'response.output_text.done', {
      type: 'response.output_text.done',
      item_id: state.finalItem.id,
      output_index: state.outputIndex,
      content_index: 0,
      text: state.text,
    });
    writeSseEvent(res, 'response.content_part.done', {
      type: 'response.content_part.done',
      item_id: state.finalItem.id,
      output_index: state.outputIndex,
      content_index: 0,
      part: { type: 'output_text', text: state.text, annotations: [] },
    });
    writeSseEvent(res, 'response.output_item.done', {
      type: 'response.output_item.done',
      output_index: state.outputIndex,
      item: state.finalItem,
    });
  }

  function ensureTextItem() {
    if (textItem) return textItem;
    start();
    const outputIndex = outputItems.length;
    const finalItem = {
      id: newId('msg'),
      type: 'message',
      role: 'assistant',
      status: 'in_progress',
      content: [],
    };
    outputItems.push(finalItem);
    writeSseEvent(res, 'response.output_item.added', {
      type: 'response.output_item.added',
      output_index: outputIndex,
      item: { ...finalItem, content: [] },
    });
    writeSseEvent(res, 'response.content_part.added', {
      type: 'response.content_part.added',
      item_id: finalItem.id,
      output_index: outputIndex,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] },
    });
    textItem = { finalItem, text: '', outputIndex };
    return textItem;
  }

  return {
    start,
    textDelta(text) {
      if (finished || !text) return;
      const state = ensureTextItem();
      const delta = String(text);
      state.text += delta;
      writeSseEvent(res, 'response.output_text.delta', {
        type: 'response.output_text.delta',
        item_id: state.finalItem.id,
        output_index: state.outputIndex,
        content_index: 0,
        delta,
      });
    },
    toolCallStart(callIndex, call) {
      if (finished) return;
      start();
      closeTextItem();
      const outputIndex = outputItems.length;
      const isCustom = call.kind === 'custom';
      const finalItem = isCustom
        ? { id: newId('ctc'), type: 'custom_tool_call', call_id: newId('call'), name: call.name, input: '', status: 'in_progress' }
        : { id: newId('fc'), type: 'function_call', call_id: newId('call'), name: call.name, arguments: '', status: 'in_progress' };
      if (call.namespace) finalItem.namespace = call.namespace;
      outputItems.push(finalItem);
      writeSseEvent(res, 'response.output_item.added', {
        type: 'response.output_item.added',
        output_index: outputIndex,
        item: { ...finalItem },
      });
      const key = Number.isInteger(callIndex) ? callIndex : toolStates.size;
      toolStates.set(key, { finalItem, outputIndex, isCustom, value: '', ended: false });
    },
    toolCallArgumentsDelta(callIndex, delta) {
      if (finished || !delta) return;
      const key = Number.isInteger(callIndex) ? callIndex : 0;
      const state = toolStates.get(key);
      if (!state) return;
      state.value += String(delta);
      if (state.isCustom) {
        writeSseEvent(res, 'response.custom_tool_call_input.delta', {
          type: 'response.custom_tool_call_input.delta',
          item_id: state.finalItem.id,
          call_id: state.finalItem.call_id,
          output_index: state.outputIndex,
          delta: String(delta),
        });
      } else {
        writeSseEvent(res, 'response.function_call_arguments.delta', {
          type: 'response.function_call_arguments.delta',
          item_id: state.finalItem.id,
          call_id: state.finalItem.call_id,
          output_index: state.outputIndex,
          delta: String(delta),
        });
      }
    },
    toolCallEnd(callIndex) {
      if (finished) return;
      const key = Number.isInteger(callIndex) ? callIndex : 0;
      const state = toolStates.get(key);
      if (!state || state.ended) return;
      state.ended = true;
      if (state.isCustom) {
        state.finalItem.input = state.value;
        state.finalItem.status = 'completed';
        writeSseEvent(res, 'response.custom_tool_call_input.done', {
          type: 'response.custom_tool_call_input.done',
          item_id: state.finalItem.id,
          call_id: state.finalItem.call_id,
          output_index: state.outputIndex,
          input: state.value,
        });
      } else {
        state.finalItem.arguments = state.value;
        state.finalItem.status = 'completed';
        writeSseEvent(res, 'response.function_call_arguments.done', {
          type: 'response.function_call_arguments.done',
          item_id: state.finalItem.id,
          call_id: state.finalItem.call_id,
          output_index: state.outputIndex,
          arguments: state.value,
        });
      }
      writeSseEvent(res, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: state.outputIndex,
        item: state.finalItem,
      });
    },
    finish({ stopReason = 'stop', usage = null } = {}) {
      if (finished) return;
      start();
      closeTextItem();
      if (!outputItems.length) {
        const state = ensureTextItem();
        // Close the synthetic empty message item with the normal completion sequence.
        closeTextItem();
        void state;
      }
      for (const [key, state] of toolStates) {
        if (!state.ended) this.toolCallEnd(key);
      }
      const response = buildResponseObject(id, model, outputItems, { usage });
      writeSseEvent(res, 'response.completed', { type: 'response.completed', response });
      finished = true;
    },
    fail(message) {
      if (finished) return;
      start();
      const response = {
        ...responseProgressObject(id, model),
        status: 'failed',
        error: { code: 'cloud_error', message: String(message || 'cloud error') },
      };
      writeSseEvent(res, 'response.failed', { type: 'response.failed', response });
      finished = true;
    },
  };
}

export function emitResponsesToolCall(writer, callIndex, call) {
  writer.toolCallStart(callIndex, call);
  const value = call.kind === 'custom' ? String(call.input ?? '') : toolArgumentsText(call);
  for (const chunk of splitStreamText(value)) {
    writer.toolCallArgumentsDelta(callIndex, chunk);
  }
  writer.toolCallEnd(callIndex);
}

/**
 * Emit a completed Responses API SSE stream (text, function calls and freeform custom tool calls).
 * The response.created event may already have been sent by the caller (sendCreated=false).
 */
export function streamCompletedResponse(res, { id, model, parsed, sendCreated = true }) {
  const writer = createResponsesStreamWriter(res, { id, model, sendCreated });
  writer.start();
  if (parsed.type === 'tool_calls') {
    parsed.calls.forEach((call, outputIndex) => emitResponsesToolCall(writer, outputIndex, call));
    writer.finish({ stopReason: 'tool_calls' });
  } else {
    writer.textDelta(parsed.text || '');
    writer.finish({ stopReason: 'stop' });
  }
  return buildResponseObject(id, model, buildOutputItems(parsed));
}
