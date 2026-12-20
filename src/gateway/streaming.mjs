import { parseModelReply } from './responses.mjs';
import { createChatStreamWriter } from './chat.mjs';
import { createAnthropicMessageStream } from './anthropic.mjs';
import { createResponsesStreamWriter } from './responses.mjs';
import { splitStreamText, toolArgumentsText } from './stream-util.mjs';

function hasAllowedTools(allowedTools) {
  if (!allowedTools) return false;
  if (allowedTools instanceof Map || allowedTools instanceof Set) return allowedTools.size > 0;
  if (Array.isArray(allowedTools)) return allowedTools.length > 0;
  return false;
}

function serializeCallForProtocol(family, call) {
  if (family === 'openai-responses' && call?.kind === 'custom') return String(call.input ?? '');
  return toolArgumentsText(call);
}

/**
 * Consume a streamed cloud text answer and split it into the gateway tool bridge
 * envelope ({ "tool_calls": [...] }) or plain assistant text.
 * Plain text is forwarded immediately; JSON/text that may be a tool call is buffered
 * only until it can be classified, and completed tool call objects are emitted as
 * soon as each object closes inside the upstream stream.
 */
class ToolEnvelopeParser {
  constructor({ allowedTools, onCall }) {
    this.allowedTools = allowedTools;
    this.onCall = onCall;
    this.raw = '';
    this.pos = null;
    this.broken = false;
    this.closed = false;
  }

  feed(delta) {
    this.raw += String(delta ?? '');
    if (this.broken) return;
    if (this.pos === null) {
      const match = /"(?:tool_calls|calls)"\s*:\s*\[/.exec(this.raw);
      if (!match) return;
      this.pos = match.index + match[0].length;
    }
    while (this.pos < this.raw.length) {
      const ch = this.raw[this.pos];
      if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === ',') {
        this.pos += 1;
        continue;
      }
      if (ch === ']') {
        this.pos += 1;
        this.closed = true;
        return;
      }
      if (ch !== '{') {
        this.broken = true;
        return;
      }
      let end = this.pos;
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (; end < this.raw.length; end += 1) {
        const c = this.raw[end];
        if (inString) {
          if (escaped) escaped = false;
          else if (c === '\\') escaped = true;
          else if (c === '"') inString = false;
          continue;
        }
        if (c === '"') { inString = true; continue; }
        if (c === '{') depth += 1;
        else if (c === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      if (end >= this.raw.length) return; // object not complete yet
      const callRaw = this.raw.slice(this.pos, end + 1);
      this.pos = end + 1;
      let parsed;
      try {
        parsed = parseModelReply('{"tool_calls":[' + callRaw + ']}', this.allowedTools);
      } catch {
        this.broken = true;
        return;
      }
      if (parsed.type === 'tool_calls' && parsed.calls.length) {
        for (const call of parsed.calls) this.onCall(call);
      }
    }
  }
}

export class ReplyStreamClassifier {
  constructor({ allowedTools, writer, serializeCall } = {}) {
    this.allowedTools = allowedTools;
    this.writer = writer;
    this.serializeCall = serializeCall || ((call) => toolArgumentsText(call));
    this.hasTools = hasAllowedTools(allowedTools);
    this.mode = 'pending';
    this.buffer = '';
    this.parser = null;
    this.receivedAnyText = false;
    this.emittedCallCount = 0;
    this.calls = [];
    this._upstreamTextLength = 0;
  }

  onUpstreamEvent(ev) {
    const state = ev?.state;
    if (!state) return;
    const text = typeof state.text === 'string' ? state.text : '';
    if (text.length > this._upstreamTextLength) {
      const delta = text.slice(this._upstreamTextLength);
      this._upstreamTextLength = text.length;
      this.consumeText(delta);
    }
  }

  _emitCall(call) {
    if (!call) return;
    const index = this.emittedCallCount;
    this.emittedCallCount += 1;
    this.calls.push(call);
    this.writer.toolCallStart(index, call);
    const value = this.serializeCall(call);
    for (const chunk of splitStreamText(value)) {
      this.writer.toolCallArgumentsDelta(index, chunk);
    }
    this.writer.toolCallEnd(index);
  }

  consumeText(delta) {
    if (!delta) return;
    this.receivedAnyText = true;
    if (this.mode === 'text') {
      this.writer.textDelta(delta);
      return;
    }
    if (this.mode === 'json-tool') {
      this.parser.feed(delta);
      return;
    }
    if (this.mode === 'buffer') {
      this.buffer += delta;
      return;
    }
    this.buffer += delta;
    const trimmed = this.buffer.replace(/^\s+/, '');
    if (!trimmed) return;
    const first = trimmed[0];

    if (this.hasTools && first === '{') {
      const initial = this.buffer;
      this.buffer = '';
      this.mode = 'json-tool';
      this.parser = new ToolEnvelopeParser({
        allowedTools: this.allowedTools,
        onCall: (call) => this._emitCall(call),
      });
      this.parser.feed(initial);
      return;
    }
    if (this.hasTools && first === '`') {
      this.mode = 'buffer';
      return;
    }
    if (this.hasTools && first === '*') {
      const patchPrefix = '*** Begin Patch';
      const candidate = trimmed.trimEnd();
      if (candidate.startsWith('***') || patchPrefix.startsWith(candidate)) {
        this.mode = 'buffer';
        return;
      }
    }
    // Plain text: flush what was held for classification and stream future deltas live.
    const initial = this.buffer;
    this.buffer = '';
    this.mode = 'text';
    this.writer.textDelta(initial);
  }

  finish() {
    if (this.mode === 'pending') {
      if (this.buffer) {
        const initial = this.buffer;
        this.buffer = '';
        this.mode = 'text';
        this.writer.textDelta(initial);
      }
      return;
    }
    if (this.mode === 'buffer') {
      const raw = this.buffer;
      this.buffer = '';
      const parsed = raw ? parseModelReply(raw, this.allowedTools) : { type: 'text', text: '' };
      if (parsed.type === 'tool_calls' && parsed.calls.length) {
        for (const call of parsed.calls) this._emitCall(call);
        this.mode = 'tool_calls';
      } else {
        this.mode = 'text';
        if (raw) this.writer.textDelta(raw);
      }
      return;
    }
    if (this.mode === 'json-tool') {
      const raw = this.parser?.raw || '';
      const parsed = raw ? parseModelReply(raw, this.allowedTools) : { type: 'text', text: '' };
      if (parsed.type === 'tool_calls' && parsed.calls.length > this.emittedCallCount) {
        for (let i = this.emittedCallCount; i < parsed.calls.length; i += 1) {
          this._emitCall(parsed.calls[i]);
        }
      }
      if (this.emittedCallCount > 0) {
        this.mode = 'tool_calls';
      } else {
        this.mode = 'text';
        if (parsed.type === 'text' && parsed.text) this.writer.textDelta(parsed.text);
        else if (raw) this.writer.textDelta(raw);
      }
      return;
    }
    if (this.emittedCallCount > 0) this.mode = 'tool_calls';
  }

  get stopReason() {
    return this.emittedCallCount > 0 ? 'tool_calls' : 'stop';
  }

  summary() {
    return {
      type: this.emittedCallCount > 0 ? 'tool_calls' : 'text',
      calls: this.calls,
    };
  }
}

export function createGatewayProtocolWriter(family, res, { id, model, created, includeUsage = false } = {}) {
  if (family === 'openai-chat') {
    return createChatStreamWriter(res, { id, model, created, includeUsage });
  }
  if (family === 'anthropic') {
    return createAnthropicMessageStream(res, { id, model });
  }
  return createResponsesStreamWriter(res, { id, model });
}

/**
 * Run one streaming gateway response from upstream cloud events all the way to
 * the client-facing protocol writer. Returns { ok, result, parsed } and never
 * throws for upstream/timeout errors (writes the protocol's standard error event).
 */
export async function streamGatewayChat({
  family, res, id, model, created, includeUsage = false,
  allowedTools, chat, chatArgs = {}, logger = console, reqId = '-', path = '', startedAt = Date.now(),
}) {
  const writer = createGatewayProtocolWriter(family, res, { id, model, created, includeUsage });
  const serializeCall = (call) => serializeCallForProtocol(family, call);
  const classifier = new ReplyStreamClassifier({ allowedTools, writer, serializeCall });
  writer.start();
  try {
    const result = await chat({
      ...chatArgs,
      onEvent: (ev) => classifier.onUpstreamEvent(ev),
    });
    if (!classifier.receivedAnyText && result && typeof result.text === 'string' && result.text) {
      // Non-streaming chat implementations (tests, mobile bridge fallback) return only the final text.
      classifier.consumeText(result.text);
    }
    classifier.finish();
    writer.finish({ stopReason: classifier.stopReason });
    const parsed = classifier.summary();
    logger.log(`[gateway] ${reqId} POST ${path} stream model=${model} kind=${parsed.type} calls=${parsed.calls.length} tools=${parsed.calls.map((c) => `${c.kind || 'function'}:${c.name}`).join(',') || '-'} profile=${result?.meta?.profile || '-'} dur=${Date.now() - startedAt}ms`);
    if (process.env.DOUBAO_GATEWAY_DEBUG === '1') logger.log('[gateway][debug] raw reply: ' + String(result?.text || '').slice(0, 4000));
    return { ok: true, result, parsed };
  } catch (err) {
    const message = err?.message || String(err);
    logger.error(`[gateway] ${reqId} cloud error: ${message}`);
    writer.fail(message);
    return { ok: false, error: err, parsed: classifier.summary() };
  }
}
