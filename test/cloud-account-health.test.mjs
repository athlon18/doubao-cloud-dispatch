import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { markProfileRateLimited } from '../src/cloud/failover.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { summarizeAccountAvailability } from '../src/gateway/account-health.mjs';

const logger = { log() {}, warn() {}, error() {} };

function setupBlocked() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-health-'));
  const store = createAdminStore({ configDir: dir, env: { ...process.env, HOME: dir } });
  const a = store.addAccount({ label: '主账号', cookie: 'sessionid=aaa; x=1', primary: true });
  const b = store.addAccount({ label: '助手', cookie: 'sessionid=bbb; y=2' });
  for (const acc of [a, b]) {
    markProfileRateLimited('mac', { kind: 'verification', code: 710022004, subtype: 'semantic_reasoning', verifyScene: 'doubao_message_web' }, {
      file: store.paths.rateLimit, accountId: acc.id,
    });
  }
  return { dir, store, a, b };
}

test('账号可用性摘要：全部待人工验证时 usable=0 / manual=2 / allUnavailable=true', () => {
  const { store, a, b } = setupBlocked();
  const s = summarizeAccountAvailability(store);
  assert.equal(s.total, 2);
  assert.equal(s.enabled, 2);
  assert.equal(s.usable, 0);
  assert.equal(s.manualVerification, 2);
  assert.equal(s.coolingDown, 0);
  assert.equal(s.allUnavailable, true);
  assert.ok(a.id && b.id);
});

test('/health 不再在全部账号不可用时只报 ok=true + accounts=N', async () => {
  const { store } = setupBlocked();
  const cfg = { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '', profile: 'mac' };
  const { server } = createGatewayServer({ cfg, logger, chat: async () => ({ text: 'x', meta: {} }), catalogClient: { list: async () => [] }, adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const h = await (await fetch(base + '/health')).json();
    assert.equal(h.ok, false);
    assert.equal(h.status, 'all_accounts_unavailable');
    assert.equal(h.accounts, 2);
    assert.equal(h.availableAccounts, 0);
    assert.equal(h.usableAccounts, 0);
    assert.equal(h.manualVerificationAccounts, 2);
    assert.equal(h.allAccountsUnavailable, true);
    assert.deepEqual(h.accountStatus, { total: 2, enabled: 2, disabled: 0, usable: 0, available: 0, manualVerification: 2, coolingDown: 0, channelBlocked: 0, allUnavailable: true });
    assert.ok(!JSON.stringify(h).includes('sessionid'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
