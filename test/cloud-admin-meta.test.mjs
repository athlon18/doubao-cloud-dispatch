import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { getAdminUiMeta } from '../src/admin/ui-meta.mjs';
import { DEFAULT_RISK_POLICY, RISK_POLICY_INT_LIMITS } from '../src/cloud/risk-ledger.mjs';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-admin-meta-'));
}

function staticCatalog(ids) {
  const entries = ids.map((id) => ({ id, name: id, modeId: '3', agentMode: 1, modeName: '工作', deepThink: 10001, extra: {} }));
  return { async getCatalog() { return { botId: 'test-bot', models: entries, fetchedAt: Date.now() }; } };
}

async function withAdminServer(fn) {
  const dir = tempDir();
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const logger = { log() {}, warn() {}, error() {} };
  const chat = async () => ({ text: 'ok', meta: {} });
  const { server } = createGatewayServer({ cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, chat, catalogClient: staticCatalog(['model-a', 'model-b']), adminStore: store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn({ base, adminToken, store });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('GET /api/admin/meta 需要登录且下发配置/风控/协议元数据', async () => {
  await withAdminServer(async ({ base, adminToken, store }) => {
    const anon = await fetch(base + '/api/admin/meta');
    assert.equal(anon.status, 401);

    const login = await fetch(base + '/api/admin/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: adminToken }),
    });
    const cookie = String(login.headers.get('set-cookie') || '').split(';')[0];
    const res = await fetch(base + '/api/admin/meta', { headers: { cookie } });
    assert.equal(res.status, 200);
    const meta = await res.json();
    assert.equal(meta.ok, true);
    assert.ok(Array.isArray(meta.profiles) && meta.profiles.includes('auto'));
    assert.deepEqual(meta.protocols.map((p) => p.value), ['openai-chat-completions', 'openai-responses', 'anthropic-messages']);
    assert.ok(meta.surfaces.some((s) => s.surface === 'mac-client'));

    const fields = meta.gatewayConfig.sections.flatMap((s) => s.blocks).flatMap((b) => b.fields);
    const byKey = Object.fromEntries(fields.map((f) => [f.key, f]));
    const cfgKeys = Object.keys(store.getGatewayConfig()).sort();
    assert.deepEqual(Object.keys(byKey).sort(), cfgKeys, '网关配置 schema 必须覆盖全部可配置键');
    assert.equal(byKey.fallbackModels.id, 'cfgFallbackModels');
    assert.equal(byKey.enableResponses.endpoint, '/v1/responses');
    assert.equal(byKey.defaultModel.type, 'combobox');
    assert.ok(fields.every((f) => f.cliFlag && f.id && f.type && f.label), '每个字段都需要渲染与 CLI 所需元数据');

    const riskByKey = Object.fromEntries(meta.riskPolicy.fields.map((f) => [f.key, f]));
    for (const key of Object.keys(DEFAULT_RISK_POLICY)) {
      if (key === 'version') continue; // 版本号由后端归一化维护，不属于可编辑字段
      assert.ok(riskByKey[key], `风控 schema 缺少字段 ${key}`);
    }
    for (const [key, [min, max]] of Object.entries(RISK_POLICY_INT_LIMITS)) {
      assert.equal(riskByKey[key].min, min);
      assert.equal(riskByKey[key].max, max);
    }
    assert.equal(riskByKey.autoClearAccountsOnShared.id, 'riskAutoClear');
  });
});

test('getAdminUiMeta 返回的配置字段顺序稳定且无敏感内容', () => {
  const meta = getAdminUiMeta({ version: '0.0.0-test' });
  const fields = meta.gatewayConfig.sections.flatMap((s) => s.blocks).flatMap((b) => b.fields);
  assert.equal(fields.length, Object.keys(createAdminStore({ configDir: tempDir(), env: { ...process.env, HOME: tempDir(), DCD_CONFIG_DIR: tempDir() } }).getGatewayConfig()).length);
  const text = JSON.stringify(meta);
  assert.doesNotMatch(text, /cookie|device_id|\biid\b|\bfp\b|password|api[_-]?key|secret/i);
});
