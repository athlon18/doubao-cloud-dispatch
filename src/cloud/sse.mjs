// 豆包 /chat/completion 的 SSE 解析与回复聚合。
// 事件样例见 README / test/sse.test.mjs 的合成 fixture。

/** 增量 SSE 帧解析器：push(文本片段) → 每解析出一个完整事件回调 onEvent({id, event, data}) */
export class SseParser {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.buf = '';
  }

  push(chunk) {
    this.buf += chunk;
    // 行尾统一，但保留尚未完结的最后一段
    let idx;
    while ((idx = findBoundary(this.buf)) !== null) {
      const raw = this.buf.slice(0, idx.start);
      this.buf = this.buf.slice(idx.end);
      const ev = parseBlock(raw);
      if (ev) this.onEvent(ev);
    }
  }

  /** 流结束时把残余内容也解析掉 */
  end() {
    const rest = this.buf.trim();
    this.buf = '';
    if (rest) {
      const ev = parseBlock(rest);
      if (ev) this.onEvent(ev);
    }
  }
}

function findBoundary(s) {
  const a = s.indexOf('\n\n');
  const b = s.indexOf('\r\n\r\n');
  if (a < 0 && b < 0) return null;
  if (a >= 0 && (b < 0 || a < b)) return { start: a, end: a + 2 };
  return { start: b, end: b + 4 };
}

function parseBlock(block) {
  let id, event = 'message';
  const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const i = line.indexOf(':');
    const field = i < 0 ? line : line.slice(0, i);
    let value = i < 0 ? '' : line.slice(i + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'id') id = value;
    else if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (!dataLines.length && id === undefined && event === 'message') return null;
  const raw = dataLines.join('\n');
  let data = raw;
  try { data = raw ? JSON.parse(raw) : {}; } catch { /* keep raw string */ }
  return { id, event, data, raw };
}

/** 把事件流聚合成一次可用的派单结果 */
export class ReplyAccumulator {
  constructor() {
    this.state = {
      conversationId: '',
      sectionId: '',
      questionId: '',
      localMessageId: '',
      messageId: '',
      messageIndex: null,
      assistantMessageIndex: null,
      lastMessageIndex: null,
      text: '',
      brief: '',
      blocks: {},
      toolCalls: [],
      finishReason: '',
      done: false,
      endTypes: [],
      events: {},
    };
  }

  consume(ev) {
    const st = this.state;
    st.events[ev.event] = (st.events[ev.event] || 0) + 1;
    const d = ev.data;

    if (ev.event === 'SSE_ACK') {
      const meta = d?.ack_client_meta || {};
      st.conversationId = meta.conversation_id || st.conversationId;
      st.sectionId = meta.section_id || st.sectionId;
      const q = (d?.query_list || [])[0];
      if (q) {
        st.questionId = String(q.question_id ?? '');
        st.localMessageId = q.local_message_id || st.localMessageId;
        this._observeIndex(q.message_index, { user: true });
      }
      return;
    }

    if (ev.event === 'FULL_MSG_NOTIFY' || ev.event === 'STREAM_MSG_NOTIFY') {
      // 这两类通知里前者是用户消息回显、后者是回复消息头（含思考/elapsed 占位块），
      // 正文/工具块一律从 STREAM_CHUNK 的增量里取，这里只记录消息 ID。
      const msg = d?.message || d?.content || d;
      if (msg && typeof msg === 'object') {
        if (msg.message_id) st.messageId = String(msg.message_id);
        if (msg.ext?.gen_msg_id) st.messageId = String(msg.ext.gen_msg_id);
        if (msg.index_in_conv !== undefined) this._observeIndex(msg.index_in_conv, { user: msg.user_type === 1 });
      } else {
        // STREAM_MSG_NOTIFY 没有 message_id 时，ext.gen_msg_id 在 d.ext 里
        if (d?.ext?.gen_msg_id) st.messageId = String(d.ext.gen_msg_id);
      }
      if (d?.meta && typeof d.meta === 'object' && d.meta.index_in_conv !== undefined) {
        this._observeIndex(d.meta.index_in_conv, { user: d.meta.user_type === 1 });
      }
      return;
    }

    if (ev.event === 'STREAM_CHUNK') {
      if (d?.message_id) st.messageId = String(d.message_id);
      for (const op of d?.patch_op || []) {
        const pv = op.patch_value;
        if (!pv || typeof pv !== 'object') continue;
        if (Array.isArray(pv.content_block)) this._ingestBlocks(pv.content_block, { messageId: d.message_id });
        if (pv.ext?.finish_reason_chat) st.finishReason = pv.ext.finish_reason_chat;
        if (pv.ext?.finish_time_ms) st.finishTimeMs = pv.ext.finish_time_ms;
      }
      // 部分 iOS /chat/completion 响应把 content_block 直接放在 content 下（非 patch_op 包裹）。
      if (Array.isArray(d?.content?.content_block)) {
        this._ingestBlocks(d.content.content_block, { messageId: d.message_id });
      }
      return;
    }

    if (ev.event === 'CHUNK_DELTA') {
      if (typeof d?.text === 'string' && d.text) st.text += d.text;
      return;
    }

    if (ev.event === 'SSE_REPLY_END') {
      st.endTypes.push(d?.end_type);
      if (d?.end_type === 1 && d.msg_finish_attr) {
        if (d.msg_finish_attr.msgid) st.messageId = String(d.msg_finish_attr.msgid);
        if (d.msg_finish_attr.brief) st.brief = d.msg_finish_attr.brief;
        if (d.msg_finish_attr.conversation_id) st.conversationId = String(d.msg_finish_attr.conversation_id);
        if (d.msg_finish_attr.section_id) st.sectionId = String(d.msg_finish_attr.section_id);
      }
      // end_type: 1=整条消息结束 2=answer 结束 3=流收尾
      if (d?.end_type === 2 || d?.end_type === 3) st.done = true;
      return;
    }
  }

  _observeIndex(value, { user = false } = {}) {
    if (value === undefined || value === null || value === '') return;
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    const st = this.state;
    if (user) st.messageIndex = n;
    if (!user) st.assistantMessageIndex = n;
    st.lastMessageIndex = st.lastMessageIndex == null ? n : Math.max(st.lastMessageIndex, n);
  }

  _ingestBlocks(cbs, { messageId } = {}) {
    const st = this.state;
    for (const cb of cbs) {
      if (!cb || typeof cb !== 'object') continue;
      const id = cb.block_id || '';
      const prev = id ? (st.blocks[id] ||= { block_id: id, block_type: cb.block_type, text: '', title: '', is_finish: false }) : { text: '', title: '' };
      const finish = cb.is_finish === true;
      let text = '';
      let title = '';
      if (cb.block_type === 10000) {
        // 正文文本块：text_block.text 是增量片段（不是全量快照）；text_block.summary 是折叠标题（“正在思考”之类）
        const tb = cb.content?.text_block || {};
        text = tb.text || '';
        title = tb.summary || '';
      } else if (cb.block_type === 10040) {
        title = cb.content?.thinking_block?.finish_title || cb.content?.thinking_block?.streaming_title || '';
      } else if (cb.block_type === 10024) {
        const gt = cb.content?.generic_tool_block || {};
        title = gt.title || gt.tool_name || title;
      } else if (cb.block_type === 10019) {
        const fo = cb.content?.file_operation_block || {};
        title = fo.header?.summary || '';
      } else if (cb.block_type === 10091) {
        title = 'elapsed';
      }

      if (text) {
        prev.text += text;
        st.text += text;
      }
      if (title && id) prev.title = title;
      if (finish) prev.is_finish = true;
      if (id) st.blocks[id] = prev;

      // 记录工具调用（去重，保留最后一次状态）
      if (cb.block_type === 10024 || cb.block_type === 10019) {
        const rec = {
          block_id: id,
          type: cb.block_type === 10024 ? 'generic_tool' : 'file_operation',
          tool_name: cb.content?.generic_tool_block?.tool_name || (cb.block_type === 10019 ? 'file_operation_block' : ''),
          title,
          is_finish: finish,
        };
        const idx = st.toolCalls.findIndex((x) => x.block_id === id);
        if (idx >= 0) st.toolCalls[idx] = { ...st.toolCalls[idx], ...rec };
        else st.toolCalls.push(rec);
      }
    }
  }
}


export function findStreamError(raw) {
  // STREAM_ERROR 的 data 是 JSON：{"error_code":710022004,"error_msg":"..."}
  const re = /"error_code"\s*:\s*(\d+)[^}]*?"error_msg"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m; let last = null;
  while ((m = re.exec(raw))) {
    let msg = m[2];
    try { msg = JSON.parse('"' + msg + '"'); } catch { /* 保留原文 */ }
    last = { code: Number(m[1]), message: msg };
  }
  if (last) return last;
  const m2 = raw.match(/"error_code"\s*:\s*(\d+)/);
  return m2 ? { code: Number(m2[1]), message: raw.slice(Math.max(0, m2.index - 40), m2.index + 160) } : null;
}

export function parseSseText(raw) {
  const acc = new ReplyAccumulator();
  const parser = new SseParser((ev) => acc.consume(ev));
  parser.push(raw);
  parser.end();
  return acc.state;
}

/**
 * 普通聊天 /samantha/chat/completion 的 SSE 聚合器。
 * 事件形态：每帧只有 data（无 event 名），JSON 为
 *   { event_type: 2002|2010|2001|2003, event_id, event_data: "<JSON 字符串>" }
 * - 2002: ACK / 用户消息回显
 * - 2001: 消息增量；message.content = "{\"text\":\"增量\"}"，status=1 且 is_finish=true 为终态，
 *         tts_content 是完整文本（终态兜底，不重复追加）
 * - 2003: 结束
 * 错误帧会把 710022004 等 code 包在 event_data 内（可能是 2001 非流式 JSON），统一捕获。
 */
export class SamanthaAccumulator {
  constructor() {
    this.state = {
      conversationId: '',
      sectionId: '',
      questionId: '',
      localMessageId: '',
      localConversationId: '',
      messageId: '',
      messageIndex: null,
      assistantMessageIndex: null,
      lastMessageIndex: null,
      text: '',
      brief: '',
      blocks: {},
      toolCalls: [],
      finishReason: '',
      done: false,
      endTypes: [],
      events: {},
      streamError: null,
    };
  }

  consume(ev) {
    const st = this.state;
    const key = ev.event && ev.event !== 'message' ? ev.event : `type:${ev.data?.event_type ?? 'unknown'}`;
    st.events[key] = (st.events[key] || 0) + 1;

    if (ev.event === 'STREAM_ERROR' || ev.event === 'SSE_ERROR') {
      this._recordError(ev.data ?? ev.raw, ev.raw);
      return;
    }

    let d = ev.data;
    if (typeof d === 'string') {
      try { d = JSON.parse(d); } catch { return; }
    }
    if (!d || typeof d !== 'object') return;

    if (d.event_type == null) {
      // 兼容业务直接返回 JSON 错误（HTTP 200 但 body 是 error JSON）
      if (d.code != null || d.error_code != null) this._recordError(d, ev.raw);
      return;
    }

    const et = Number(d.event_type);
    let payload = d.event_data;
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch { /* keep string */ }
    }
    if (!payload || typeof payload !== 'object') return;

    if ((payload.code != null && Number(payload.code) >= 100000) && (payload.message != null || payload.error_detail != null || payload.decision != null)) {
      this._recordError(payload, ev.raw || JSON.stringify(d));
      return;
    }

    const cid = payload.conversation_id != null ? String(payload.conversation_id) : '';
    if (cid && cid !== '0') st.conversationId = cid;
    if (payload.local_conversation_id) st.localConversationId = String(payload.local_conversation_id);
    if (payload.local_message_id) st.localMessageId = String(payload.local_message_id);
    if (payload.message_id && String(payload.message_id) !== '0') st.messageId = String(payload.message_id);
    if (payload.section_id && String(payload.section_id) !== '0') st.sectionId = String(payload.section_id);

    if (et === 2002) {
      if (payload.local_message_id) st.localMessageId = String(payload.local_message_id);
      if (payload.message_id && String(payload.message_id) !== '0') st.messageId = String(payload.message_id);
      return;
    }

    if (et === 2001) {
      const msg = payload.message && typeof payload.message === 'object' ? payload.message : {};
      if (msg.id && !st.messageId) st.messageId = String(msg.id);
      let content = msg.content;
      if (typeof content === 'string') {
        try { content = JSON.parse(content); } catch { /* keep string */ }
      }
      if (content && typeof content === 'object' && typeof content.text === 'string' && content.text) {
        st.text += content.text;
      }
      if (typeof payload.tts_content === 'string' && payload.tts_content) {
        st.brief = payload.tts_content;
        if (!st.text) st.text = payload.tts_content;
      }
      if (payload.is_finish === true || payload.is_finish === '1' || msg.is_finish === true) {
        st.done = true;
        st.finishReason = st.finishReason || 'stop';
      }
      return;
    }

    if (et === 2010) return; // suggestion 等附带事件

    if (et === 2003) {
      st.done = true;
      if (!st.finishReason) st.finishReason = 'stop';
      return;
    }
  }

  _recordError(payload, raw) {
    const st = this.state;
    let obj = payload;
    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); } catch { /* keep */ }
    }
    let code = null;
    let message = '';
    if (obj && typeof obj === 'object') {
      code = Number(obj.code ?? obj.error_code ?? NaN);
      message = String(obj.message ?? obj.error_msg ?? '');
      if (obj.event_data) {
        let inner = obj.event_data;
        if (typeof inner === 'string') { try { inner = JSON.parse(inner); } catch { /* keep */ } }
        if (inner && typeof inner === 'object') {
          const c2 = Number(inner.code ?? inner.error_code ?? NaN);
          if (Number.isFinite(c2)) code = c2;
          if (inner.message || inner.error_msg) message = String(inner.message ?? inner.error_msg ?? '');
        }
      }
    }
    const rawText = typeof raw === 'string' ? raw : JSON.stringify(raw ?? payload ?? '');
    st.streamError = {
      code: Number.isFinite(code) ? code : null,
      message,
      raw: rawText.slice(0, 6000),
    };
    st.done = true;
    st.finishReason = 'error';
  }
}

export function parseSamanthaSseText(raw) {
  const acc = new SamanthaAccumulator();
  const parser = new SseParser((ev) => acc.consume(ev));
  parser.push(raw);
  parser.end();
  return acc.state;
}
