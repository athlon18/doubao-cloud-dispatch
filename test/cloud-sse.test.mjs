import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SseParser, ReplyAccumulator, parseSseText } from '../src/cloud/sse.mjs';

const fixture = fs.readFileSync(new URL('./fixtures/sample.sse.txt', import.meta.url), 'utf8');

test('SSE 整体解析：ACK、增量文本(含 CHUNK_DELTA)、工具块、结束事件', () => {
  const st = parseSseText(fixture);
  assert.equal(st.conversationId, '33333333333333333');
  assert.equal(st.sectionId, '44444444444444444');
  assert.equal(st.questionId, '11111111111111111');
  assert.equal(st.localMessageId, '22222222-2222-4222-8222-222222222222');
  assert.equal(st.messageId, '66666666666666666');
  // 用户消息回显不进正文；正文 = 两个 STREAM_CHUNK 片段 + CHUNK_DELTA
  assert.equal(st.text, '结果如下：\nhostname 是 debian。');
  assert.equal(st.brief, '结果如下： hostname 是 debian。');
  assert.equal(st.finishReason, 'succeed:completion');
  assert.equal(st.finishTimeMs, '1790000001234');
  assert.equal(st.done, true);
  assert.deepEqual(st.endTypes, [1, 2, 3]);
  assert.equal(st.events.SSE_HEARTBEAT, 1);
  assert.equal(st.events.SSE_ACK, 1);
  assert.equal(st.events.STREAM_CHUNK, 6);
  assert.equal(st.events.CHUNK_DELTA, 1);

  const tools = st.toolCalls;
  assert.equal(tools.length, 2);
  assert.equal(tools[0].type, 'generic_tool');
  assert.equal(tools[0].tool_name, 'manage_environment');
  assert.equal(tools[0].title, '已切换到设备 · Demo Device');
  assert.equal(tools[0].is_finish, true);
  assert.equal(tools[1].type, 'file_operation');
  assert.equal(tools[1].title, '运行 hostname 命令');
});

test('SSE 分片：任意字节切片结果一致（含多字节 UTF-8 截断）', () => {
  const whole = parseSseText(fixture);
  const buf = Buffer.from(fixture, 'utf8');
  for (const step of [1, 3, 7, 64]) {
    const acc = new ReplyAccumulator();
    const parser = new SseParser((ev) => acc.consume(ev));
    const dec = new TextDecoder();
    for (let i = 0; i < buf.length; i += step) parser.push(dec.decode(buf.subarray(i, i + step), { stream: true }));
    parser.push(dec.decode());
    parser.end();
    assert.equal(acc.state.text, whole.text, `step=${step}`);
    assert.equal(acc.state.conversationId, whole.conversationId);
    assert.equal(acc.state.toolCalls.length, whole.toolCalls.length);
  }
});

test('SSE CRLF 与多行 data 兼容', () => {
  const raw = 'id: 1\r\nevent: SSE_ACK\r\ndata: {"ack_client_meta":{"conversation_id":"c1","section_id":"s1"},"query_list":[]}\r\n\r\n';
  const st = parseSseText(raw);
  assert.equal(st.conversationId, 'c1');
  assert.equal(st.sectionId, 's1');

  let got;
  const p = new SseParser((ev) => { got = ev; });
  p.push('event: CUSTOM\ndata: line1\ndata: line2\n\n');
  assert.equal(got.event, 'CUSTOM');
  assert.equal(got.raw, 'line1\nline2');
  assert.equal(got.data, 'line1\nline2');
});

test('SSE 采集 message_index / index_in_conv 作为续聊游标', () => {
  const raw = [
    'event: SSE_ACK\ndata: {"ack_client_meta":{"conversation_id":"c1","section_id":"s1"},"query_list":[{"question_id":"q1","message_index":1}]}',
    'event: FULL_MSG_NOTIFY\ndata: {"message":{"message_id":"m1","user_type":1,"index_in_conv":1}}',
    'event: STREAM_MSG_NOTIFY\ndata: {"content":{"content_block":[]},"meta":{"message_id":"m2","user_type":2,"index_in_conv":2}}',
    'event: SSE_REPLY_END\ndata: {"end_type":1,"msg_finish_attr":{"msgid":"m2"}}',
  ].join('\n\n') + '\n\n';
  const st = parseSseText(raw);
  assert.equal(st.messageIndex, 1);
  assert.equal(st.assistantMessageIndex, 2);
  assert.equal(st.lastMessageIndex, 2);
});

test('SSE 无结尾空行时 end() 也能吐出残余事件', () => {
  const acc = new ReplyAccumulator();
  const p = new SseParser((ev) => acc.consume(ev));
  p.push('event: SSE_REPLY_END\ndata: {"end_type":3}');
  p.end();
  assert.deepEqual(acc.state.endTypes, [3]);
  assert.equal(acc.state.done, true);
});
