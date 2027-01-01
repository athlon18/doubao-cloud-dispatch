import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCheckinHub } from '../src/checkin/hub.mjs';
import { validateCheckinStatusView } from '../src/checkin/contract.mjs';

function tempDir(prefix = 'dcd-checkin-conformance-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('内置签到提供方契约符合性：Qoder / 豆包 / WorkBuddy 能力、调度、服务方法与标准状态视图一致', () => {
  const logger = { log() {}, warn() {}, error() {} };
  const hub = createCheckinHub({ configDir: tempDir(), logger });
  try {
    const providers = hub.list();
    assert.deepEqual(providers.map((p) => p.id), ['qoder', 'doubao', 'workbuddy']);
    const byId = Object.fromEntries(providers.map((p) => [p.id, p]));
    assert.equal(byId.qoder.schedule.reset_at, '10:00');
    assert.equal(byId.qoder.schedule.run_at, '10:00');
    assert.equal(byId.qoder.schedule.driver, 'service');
    assert.equal(byId.doubao.schedule.reset_at, '00:00');
    assert.equal(byId.doubao.schedule.run_at, '00:05');
    assert.equal(byId.doubao.schedule.driver, 'gateway');
    assert.equal(byId.workbuddy.schedule.reset_at, '00:00');
    assert.equal(byId.workbuddy.schedule.run_at, '00:05');
    assert.equal(byId.workbuddy.schedule.driver, 'hub');
    for (const p of providers) {
      assert.equal(p.capabilities.run, true, `${p.id} 应声明 run 能力`);
      assert.equal(p.capabilities.accounts, true, `${p.id} 应声明 accounts 能力`);
      assert.equal(typeof p.capabilities.logs, 'boolean');
      const service = hub.getService(p.id);
      assert.equal(typeof service.start, 'function');
      assert.equal(typeof service.stop, 'function');
      assert.equal(typeof service.close, 'function');
      assert.equal(typeof service.statusView, 'function');
      assert.equal(typeof service.logs, 'function');
      assert.equal(typeof service.runNow, 'function');
      const view = service.statusView();
      validateCheckinStatusView(view, p.id);
      assert.equal(view.provider, p.id);
      assert.ok(Array.isArray(view.accounts));
      assert.ok(Array.isArray(view.results));
      assert.equal(typeof view.running, 'boolean');
      assert.equal(typeof view.today, 'string');
      assert.ok(view.schedule && typeof view.schedule === 'object');
    }

    // 账号加入后各提供方的标准账号字段仍满足同一契约（以 Qoder 与 WorkBuddy 为例）。
    const qoder = hub.getService('qoder');
    qoder.addAccount({ name: 'q-1', realm: 'cn', pat: 'pt-conformance-1234567890' });
    const qView = qoder.statusView();
    validateCheckinStatusView(qView, 'qoder');
    assert.equal(qView.accounts[0].id, 'q-1');
    assert.equal(qView.accounts[0].name, 'q-1');
    assert.equal(typeof qView.accounts[0].status_label, 'string');
    assert.ok(Array.isArray(qView.accounts[0].facts));
    assert.equal(typeof qView.accounts[0].today_done, 'boolean');

    const wb = hub.getService('workbuddy');
    wb.addAccount({ name: 'w-1', region: 'cn', access_token: 'tok-conformance-1234567890' });
    const wView = wb.statusView();
    validateCheckinStatusView(wView, 'workbuddy');
    assert.equal(wView.accounts[0].id, 'w-1');
    assert.equal(wView.ui.schema_version, 1);
    assert.ok(Array.isArray(wView.ui.form_fields));
    assert.equal(wView.ui.capabilities.oauth_login, true);
  } finally {
    hub.close();
  }
});
