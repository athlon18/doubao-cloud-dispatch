// 真实网络测试：默认跳过。需要已配置 cookie 时运行：DCD_LIVE=1 node --test test/live.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch, createSigner } from '../src/cloud/index.mjs';

const live = process.env.DCD_LIVE === '1';

test('live: 签名器生成 a_bogus', { skip: !live }, async () => {
  const signer = await createSigner();
  try {
    const a = await signer.sign('/chat/completion?aid=582478', { method: 'POST', body: '{}' });
    const b = await signer.sign('/chat/completion?aid=582478', { method: 'POST', body: '{}' });
    const ua = new URL(a.url);
    assert.ok(ua.searchParams.get('a_bogus'), 'a_bogus 应存在');
    assert.ok(ua.searchParams.get('a_bogus').length > 50);
    assert.notEqual(ua.searchParams.get('a_bogus'), new URL(b.url).searchParams.get('a_bogus'));
  } finally { signer.close(); }
});

test('live: 新建工作云会话（新工作任务）派单并拿到 SSE 回复', { skip: !live, timeout: 300000 }, async () => {
  const r = await dispatch({ text: '只回复：pong（不要调用任何工具）', timeoutMs: 240000 });
  assert.equal(r.ok, true);
  assert.match(r.conversationId, /^\d+$/);
  assert.ok(r.text.length > 0, '应收到回复文本');
  console.log('  -> conversation', r.conversationId, 'text:', JSON.stringify(r.text.slice(0, 80)), `${r.durationMs}ms`);
});
