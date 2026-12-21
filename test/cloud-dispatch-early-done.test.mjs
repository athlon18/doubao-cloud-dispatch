import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../src/cloud/dispatch.mjs';

const signer = {
  // dispatch 在 clientProfile='desktop' 时按 windows signer 校验；保持 platform 匹配，
  // 避免测试回退到真实 createSigner（冷启动在 CI 并行负载下可能接近 1 秒，干扰耗时断言）。
  platform: 'windows',
  ua: 'test-ua',
  async sign(path) { return { url: path + '&a_bogus=stub' }; },
  close() {},
};

function openSseStream(raw) {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(raw));
      // 故意不 close：模拟有些账号/设备在 SSE_REPLY_END 后仍保持 HTTP 连接不结束。
    },
    cancel() { cancelled = true; },
  });
  return { body, wasCancelled: () => cancelled };
}

test('dispatch returns on SSE_REPLY_END even when upstream keeps connection open (timeoutMs=0)', { timeout: 5000 }, async () => {
  const raw = [
    'id: 0\nevent: SSE_HEARTBEAT\ndata: {}\n\n',
    'id: 1\nevent: SSE_ACK\ndata: {"query_list":[{"question_id":"q1","local_message_id":"l1","message_index":0}],"ack_client_meta":{"conversation_id":"c1","section_id":"s1"}}\n\n',
    'id: 2\nevent: STREAM_CHUNK\ndata: {"message_id":"m1","patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"block_id":"b1","content":{"text_block":{"text":"OK"}}}]}}]}\n\n',
    'id: 3\nevent: STREAM_CHUNK\ndata: {"message_id":"m1","patch_op":[{"patch_value":{"ext":{"finish_reason_chat":"succeed:completion"}}}]}\n\n',
    'id: 4\nevent: SSE_REPLY_END\ndata: {"end_type":1,"msg_finish_attr":{"msgid":"m1","brief":"OK"}}\n\n',
    'id: 5\nevent: SSE_REPLY_END\ndata: {"end_type":2,"answer_finish_attr":{"has_suggest":false}}\n\n',
  ].join('');
  const stream = openSseStream(raw);
  const fetchImpl = async () => new Response(stream.body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const startedAt = Date.now();
  const res = await dispatch({ text: 'ping', cookies: 'sessionid=abc', signer, fetchImpl, clientProfile: 'desktop', timeoutMs: 0 });
  assert.equal(res.text, 'OK');
  assert.equal(res.done, true);
  assert.equal(res.finishReason, 'succeed:completion');
  assert.ok(Date.now() - startedAt < 2000, 'should not wait for upstream EOF');
  assert.equal(stream.wasCancelled(), true);
});

test('dispatch rejects on STREAM_ERROR without waiting for upstream EOF', { timeout: 5000 }, async () => {
  const raw = [
    'id: 0\nevent: SSE_HEARTBEAT\ndata: {}\n\n',
    'id: 1\nevent: STREAM_ERROR\ndata: {"error_code":710022004,"error_msg":"rate limited"}\n\n',
  ].join('');
  const stream = openSseStream(raw);
  const fetchImpl = async () => new Response(stream.body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const startedAt = Date.now();
  await assert.rejects(
    () => dispatch({ text: 'ping', cookies: 'sessionid=abc', signer, fetchImpl, clientProfile: 'desktop', timeoutMs: 0 }),
    (err) => {
      assert.equal(err.code, 710022004);
      assert.match(err.message, /stream error 710022004: rate limited/);
      return true;
    },
  );
  assert.ok(Date.now() - startedAt < 2000, 'should not wait for upstream EOF');
  assert.equal(stream.wasCancelled(), true);
});
