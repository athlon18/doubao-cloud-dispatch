import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';
import { createQoderService } from '../src/qoder/index.mjs';

function tempDir(prefix = 'dcd-qoder-api-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function reply(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const buf = Buffer.from(text);
  return {
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
  };
}

async function withQoderServer(fn, { qoderFetch } = {}) {
  const dir = tempDir();
  const env = { ...process.env, HOME: dir, DCD_CONFIG_DIR: dir };
  const store = createAdminStore({ configDir: dir, env });
  const adminToken = store.setAdminToken('test-admin-token-123456');
  const logger = { log() {}, warn() {}, error() {} };
  const fetchImpl = qoderFetch || (async (url) => {
    if (url.includes('/jobToken/exchange')) return reply(200, { token: 'jt-api-jobtoken123456', refreshToken: 'jrt-api-refresh123456', expiresIn: 3600 });
    if (url.includes('/campaigns?') && url) return reply(200, { data: { campaigns: [{ campaignId: 'api-1', campaignKey: 'api-daily', actionType: 'CLAIM_BENEFIT', claimStatus: 'CLAIMABLE', benefit: { kind: 'CREDITS', amount: 100 }, title: '每日领取 100 Credits', startAt: Date.now() }] } });
    if (url.includes('/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g-api', amount: 100 });
    if (url.includes('/quota/usage')) return reply(200, { userQuota: { remaining: 90, total: 100 } });
    throw new Error('unexpected qoder url ' + url);
  });
  const qoder = createQoderService({ configDir: dir, fetchImpl, logger, pollIntervalMs: 60000, now: () => Date.parse('2027-01-02T02:00:00Z') });
  const chat = async () => ({ text: 'ok', meta: {} });
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'model-a', apiKey: '' }, logger, chat, adminStore: store, qoder,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn({ base, adminToken, store, qoder, dir });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    qoder.close();
  }
}

async function login(ctx) {
  const res = await fetch(ctx.base + '/api/admin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ctx.adminToken }),
  });
  assert.equal(res.status, 200);
  return String(res.headers.get('set-cookie') || '').split(';')[0];
}

function api(ctx, cookie, pathname, { method = 'GET', body } = {}) {
  const init = { method, headers: { cookie } };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  return fetch(ctx.base + '/api/admin' + pathname, init);
}

test('Qoder 管理接口：未登录 401、状态/账号 CRUD/脱敏、运行签到与结果日志', async () => {
  await withQoderServer(async (ctx) => {
    const anon = await fetch(ctx.base + '/api/admin/qoder/status');
    assert.equal(anon.status, 401);
    const cookie = await login(ctx);

    let res = await api(ctx, cookie, '/qoder/status');
    assert.equal(res.status, 200);
    let status = await res.json();
    assert.equal(status.today, '2027-01-02');
    assert.equal(status.timezone, 'Asia/Shanghai');
    assert.equal(status.cron, '0 10 * * *');
    assert.equal(status.running, false);
    assert.deepEqual(status.accounts, []);
    assert.deepEqual(status.results, []);

    res = await api(ctx, cookie, '/qoder/logs');
    assert.equal(res.status, 200);
    let logs = await res.json();
    assert.equal(typeof logs.logs, 'string');

    res = await api(ctx, cookie, '/qoder/accounts', { method: 'POST', body: { name: 'api-pat', pat: 'pt-1234567890abcdef', realm: 'cn' } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, name: 'api-pat', message: '账号已保存' });
    res = await api(ctx, cookie, '/qoder/accounts', { method: 'POST', body: { name: 'api-dev', token: 'dt-devicetoken123456', refresh_token: 'drt-devicerefresh1234', realm: 'intl' } });
    assert.equal(res.status, 200);
    res = await api(ctx, cookie, '/qoder/accounts', { method: 'POST', body: { name: '', pat: '' } });
    assert.equal(res.status, 400);
    const errBody = await res.json();
    assert.equal(errBody.ok, false);
    assert.ok(errBody.error.message.length > 0);
    assert.equal(typeof errBody.message, 'string');

    res = await api(ctx, cookie, '/qoder/accounts');
    assert.equal(res.status, 200);
    let accounts = await res.json();
    assert.deepEqual(accounts.map((a) => [a.name, a.mode, a.realm]), [['api-pat', 'pat', 'cn'], ['api-dev', 'device', 'intl']]);
    assert.equal(accounts[0].credential, 'pt-123***cdef');
    assert.ok(!JSON.stringify(accounts).includes('pt-1234567890abcdef'));
    assert.ok(!JSON.stringify(accounts).includes('dt-devicetoken123456'));

    // 手动签到（wait=true）走完整 PAT 兑换 → 活动列表 → 领取 → 额度 → 状态落盘
    res = await api(ctx, cookie, '/qoder/run', { method: 'POST', body: { account: 'api-pat', wait: true } });
    assert.equal(res.status, 200);
    const runOut = await res.json();
    assert.equal(runOut.ok, true);
    assert.equal(runOut.results.length, 1);
    assert.equal(runOut.results[0].account, 'api-pat');
    assert.equal(runOut.results[0].status, 'CLAIMED');
    assert.equal(runOut.results[0].credits, 100);
    assert.equal(runOut.results[0].quota, '套餐剩余 90/100');

    res = await api(ctx, cookie, '/qoder/status');
    status = await res.json();
    const pat = status.accounts.find((a) => a.name === 'api-pat');
    assert.equal(pat.today_done, true);
    assert.equal(pat.state.last_status, 'CLAIMED');
    assert.equal(pat.state.total_success, 1);
    assert.equal(pat.state.last_quota, '套餐剩余 90/100');
    assert.ok(pat.state.token && pat.state.token.access.includes('***'), '状态令牌脱敏');
    assert.ok(!JSON.stringify(status).includes('jt-api-jobtoken123456'), '状态接口不得泄露 job token');
    assert.equal(status.results[0].status, 'CLAIMED');
    assert.equal(status.results[0].account, 'api-pat');

    res = await api(ctx, cookie, '/qoder/results');
    assert.equal(res.status, 200);
    const results = await res.json();
    assert.equal(results.length, 1);
    assert.equal(results[0].status, 'CLAIMED');
    assert.ok(!JSON.stringify(results).includes('jt-api-jobtoken123456'));

    res = await api(ctx, cookie, '/qoder/logs');
    logs = await res.json();
    assert.equal(typeof logs.logs, 'string');
    assert.ok(logs.logs.length > 0);
    assert.ok(!logs.logs.includes('pt-1234567890abcdef'));
    assert.ok(!logs.logs.includes('jt-api-jobtoken123456'));

    // dry-run 不提交 claim
    res = await api(ctx, cookie, '/qoder/run', { method: 'POST', body: { account: 'api-pat', dry_run: true, wait: true } });
    const dry = await res.json();
    assert.equal(dry.results[0].status, 'DRY_RUN');

    // 停用 / 重命名 / 删除
    res = await api(ctx, cookie, '/qoder/accounts/toggle', { method: 'POST', body: { name: 'api-dev', disabled: true } });
    assert.equal(res.status, 200);
    res = await api(ctx, cookie, '/qoder/accounts/rename', { method: 'POST', body: { name: 'api-dev', new_name: 'api-dev2' } });
    assert.equal(res.status, 200);
    res = await api(ctx, cookie, '/qoder/accounts');
    accounts = await res.json();
    const dev2 = accounts.find((a) => a.name === 'api-dev2');
    assert.ok(dev2);
    assert.equal(dev2.disabled, true);
    assert.equal(accounts.some((a) => a.name === 'api-dev'), false);
    res = await api(ctx, cookie, '/qoder/accounts/delete', { method: 'POST', body: { name: 'api-dev2' } });
    assert.equal(res.status, 200);
    res = await api(ctx, cookie, '/qoder/accounts');
    accounts = await res.json();
    assert.deepEqual(accounts.map((a) => a.name), ['api-pat']);

    // 不存在账号删除返回 400 + 统一错误契约
    res = await api(ctx, cookie, '/qoder/accounts/delete', { method: 'POST', body: { name: 'ghost' } });
    assert.equal(res.status, 400);
    const missing = await res.json();
    assert.equal(missing.ok, false);
    assert.match(missing.error.message, /不存在/);

    // 方法/路径错误
    res = await api(ctx, cookie, '/qoder/status', { method: 'POST' });
    assert.equal(res.status, 404);
    res = await api(ctx, cookie, '/qoder/run');
    assert.equal(res.status, 405);
    assert.deepEqual(await res.json(), { error: { message: 'method not allowed' } });
    res = await api(ctx, cookie, '/qoder/accounts', { method: 'PUT' });
    assert.equal(res.status, 405);
    res = await api(ctx, cookie, '/qoder/nope');
    assert.equal(res.status, 404);
    const notFound = await res.json();
    assert.equal(notFound.ok, false);
  });
});

test('Qoder 管理接口：网页登录 start/status/qr/cancel 与未知会话契约', async () => {
  await withQoderServer(async (ctx) => {
    const cookie = await login(ctx);
    let res = await api(ctx, cookie, '/qoder/login/sites');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [
      { id: 'cn', name: '国内版 qoder.com.cn' },
      { id: 'intl', name: '国际版 qoder.com' },
    ]);

    res = await api(ctx, cookie, '/qoder/login/status?state=none-such');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'unknown', message: '会话不存在，请重新生成二维码' });

    res = await api(ctx, cookie, '/qoder/login/start', { method: 'POST', body: { realm: 'cn', name: '扫码号' } });
    assert.equal(res.status, 200);
    const started = await res.json();
    assert.equal(started.ok, true);
    assert.equal(started.realm, 'cn');
    assert.equal(started.realm_name, '国内版');
    assert.match(started.auth_url, /^https:\/\/qoder\.com\.cn\/device\/selectAccounts\?/);
    assert.match(started.qrcode, /^data:image\/png;base64,/);
    assert.ok(started.state);
    assert.ok(started.expires_at);

    res = await api(ctx, cookie, '/qoder/login/status?state=' + encodeURIComponent(started.state));
    assert.equal(res.status, 200);
    const st = await res.json();
    assert.equal(st.status, 'pending');
    assert.equal(st.id, started.state);

    res = await api(ctx, cookie, '/qoder/login/qr?state=' + encodeURIComponent(started.state));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const png = Buffer.from(await res.arrayBuffer());
    assert.ok(png.length > 100);
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], '返回真实 PNG 文件头');

    res = await api(ctx, cookie, '/qoder/login/cancel', { method: 'POST', body: { state: started.state } });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    res = await api(ctx, cookie, '/qoder/login/status?state=' + encodeURIComponent(started.state));
    const after = await res.json();
    assert.equal(after.status, 'unknown', '取消后会话移除，状态接口按契约返回 unknown');

    // 已取消会话取图 → 400 错误契约
    res = await api(ctx, cookie, '/qoder/login/qr?state=' + encodeURIComponent(started.state));
    assert.equal(res.status, 400);
    const qrErr = await res.json();
    assert.equal(qrErr.ok, false);

    res = await api(ctx, cookie, '/qoder/login/start');
    assert.equal(res.status, 405);
    res = await api(ctx, cookie, '/qoder/login/cancel');
    assert.equal(res.status, 405);
  });
});

test('Qoder 管理接口：非 wait 手动触发立即返回，后台执行完成后结果可查询', async () => {
  let campaigns = 0;
  const qoderFetch = async (url) => {
    if (url.includes('/jobToken/exchange')) return reply(200, { token: 'jt-bg-jobtoken123456', expiresIn: 3600 });
    if (url.includes('/campaigns?') && url) {
      campaigns += 1;
      return reply(200, { data: { campaigns: [{ campaignId: 'bg-1', campaignKey: 'bg-daily', actionType: 'CLAIM_BENEFIT', claimStatus: campaigns === 1 ? 'CLAIMABLE' : 'CLAIMED', benefit: { kind: 'CREDITS', amount: 100 }, title: '每日领取 100 Credits', startAt: Date.now() }] } });
    }
    if (url.includes('/claim')) return reply(200, { status: 'CLAIMED', grantId: 'g-bg', amount: 100 });
    if (url.includes('/quota/usage')) return reply(200, {});
    throw new Error('unexpected ' + url);
  };
  await withQoderServer(async (ctx) => {
    const cookie = await login(ctx);
    await api(ctx, cookie, '/qoder/accounts', { method: 'POST', body: { name: 'bg', pat: 'pt-backgroundpat1234' } });
    const res = await api(ctx, cookie, '/qoder/run', { method: 'POST', body: { account: 'bg' } });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.ok, true);
    assert.match(out.message, /已触发/);
    for (let i = 0; i < 50; i += 1) {
      const r = await api(ctx, cookie, '/qoder/results');
      const arr = await r.json();
      if (arr.length > 0) {
        assert.equal(arr[0].status, 'CLAIMED');
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const r = await api(ctx, cookie, '/qoder/results');
    const arr = await r.json();
    assert.equal(arr.length, 1);
    assert.equal(arr[0].status, 'CLAIMED');
  }, { qoderFetch });
});
