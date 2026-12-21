import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../src/cloud/dispatch.mjs';
import { classifyCloudFailure } from '../src/cloud/failover.mjs';

test('dispatch surfaces STREAM_ERROR code instead of misleading missing SSE_ACK', async () => {
  const raw = 'id: 0\nevent: SSE_HEARTBEAT\ndata: {}\n\nid: 0\nevent: STREAM_ERROR\ndata: {"error_code":710022004,"error_msg":"rate limited","extra":{"decision":"shark_admin verify"}}\n\n';
  const signer = {
    platform: 'desktop',
    ua: 'test-ua',
    async sign(path) { return { url: path + '&a_bogus=stub' }; },
    close() {},
  };
  const fetchImpl = async () => new Response(raw, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  await assert.rejects(
    () => dispatch({ text: 'ping', cookies: 'sessionid=abc', signer, fetchImpl, clientProfile: 'desktop', timeoutMs: 5000 }),
    (err) => {
      assert.equal(err.code, 710022004);
      assert.match(err.message, /stream error 710022004: rate limited/);
      const cls = classifyCloudFailure(err);
      assert.equal(cls.rateLimited, true);
      assert.equal(cls.code, 710022004);
      assert.equal(cls.kind, 'rate_limit');
      assert.equal(cls.verification, false);
      assert.equal(cls.retryable, true);
      return true;
    },
  );
});
