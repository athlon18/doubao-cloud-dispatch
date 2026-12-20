import test from 'node:test';
import assert from 'node:assert/strict';
import { createQrLoginManager, passportAidSign } from '../src/cloud/qr-login.mjs';


function fakeSigner() {
  return {
    ua: 'Fake-Mac-Client/1.0',
    async sign(url, init = {}) {
      return { url: `${url}${url.includes('?') ? '&' : '?'}a_bogus=fake-bogus`, method: 'GET', headers: init.headers || {} };
    },
  };
}

function jsonResponse(data, { status = 200, setCookies = [] } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

function redirectResponse(location, { setCookies = [] } = {}) {
  const headers = new Headers({ location });
  for (const c of setCookies) headers.append('set-cookie', c);
  return new Response('', { status: 302, headers });
}

test('QR 登录管理器：生成二维码、状态流转、提取 cookie 并交给回调保存', async () => {
  const calls = [];
  let pollStep = 0;
  let confirmedPayload = null;
  const fakeFetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (href === 'https://www.doubao.com/') {
      return redirectResponse('/chat/login', { setCookies: ['ttwid=web-token; Path=/; HttpOnly'] });
    }
    if (href.includes('/passport/safe/csrf_token/')) {
      return jsonResponse({ data: { passport_csrf_token: 'csrf-token-1' }, message: 'success' }, {
        setCookies: ['passport_csrf_token=csrf-token-1; Path=/'],
      });
    }
    if (href.includes('/passport/anonymity_user/biz_auth/')) {
      assert.equal(init.method, 'POST');
      assert.match(init.headers.Cookie, /ttwid=web-token/);
      assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.match(String(init.body), /d_pop=/);
      return jsonResponse({ data: { access_token: 'anon-access-token' }, message: 'success' }, {
        setCookies: ['user_token=anon-user-token; Path=/; HttpOnly'],
      });
    }
    if (href.includes('/passport/web/get_qrcode/')) {
      assert.match(href, /^https:\/\/accounts\.doubao\.com\/passport\/web\/get_qrcode\//);
      assert.match(href, /[?&]next=https%3A%2F%2Fwww\.doubao\.com/);
      assert.match(href, /[?&]sign=[0-9a-f]{64}/);
      assert.match(href, /[?&]qs=[0-9a-f]+/);
      assert.match(href, /[?&]a_bogus=fake-bogus/);
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'csrf-token-1');
      assert.equal(init.headers['User-Agent'], 'Fake-Mac-Client/1.0');
      assert.match(init.headers['x-tt-passport-aid-sign'], /^[0-9a-f]{64}$/);
      assert.match(init.headers['x-tt-passport-trace-id'], /^[0-9a-f]{8}$/);
      assert.match(init.headers.Cookie, /ttwid=web-token/);
      assert.match(init.headers.Cookie, /user_token=anon-user-token/);
      const png = Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64');
      return jsonResponse({
        data: { error_code: 0, token: 'qr-token-1', qrcode: png, expire_time: Math.floor(Date.now() / 1000) + 300 },
        message: 'success',
      });
    }
    if (href.includes('/passport/web/check_qrconnect/')) {
      assert.match(href, /token=qr-token-1/);
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'csrf-token-1');
      pollStep += 1;
      if (pollStep === 1) return jsonResponse({ data: { error_code: 0, status: 'new' }, message: 'success' });
      if (pollStep === 2) return jsonResponse({ data: { error_code: 0, status: 'scanned' }, message: 'success' });
      return jsonResponse({
        data: {
          error_code: 0,
          status: 'confirmed',
          redirect_url: 'https://www.doubao.com/passport/web/web_login_success/page?ticket=t1',
        },
        message: 'success',
      });
    }
    if (href.includes('/passport/web/web_login_success/page')) {
      return redirectResponse('/chat/', { setCookies: ['sessionid=secret-session-id; Path=/; HttpOnly'] });
    }
    if (href === 'https://www.doubao.com/chat/') {
      return jsonResponse({ ok: true }, { setCookies: ['sid_guard=guard-value; Path=/'] });
    }
    return new Response('not found', { status: 404 });
  };

  const logs = [];
  const logger = { info: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
  const manager = createQrLoginManager({
    fetchImpl: fakeFetch,
    timeoutMs: 60000,
    signer: fakeSigner(),
    channel: 'web',
    logger,
    onConfirmed: (payload) => {
      confirmedPayload = payload;
      return { id: 'acc_1', label: payload.label || '新账号', enabled: true, primary: false, hasSession: true, cookieCount: 3 };
    },
  });

  const started = await manager.start({ label: '扫码号', enabled: true, primary: false });
  assert.equal(started.status, 'waiting_scan');
  assert.match(started.qrImage, /^data:image\/png;base64,/);
  assert.ok(!JSON.stringify(started).includes('secret-session-id'));
  assert.ok(!JSON.stringify(started).includes('csrf-token-1'));
  assert.ok(started.expiresAt);

  const p1 = await manager.poll(started.id);
  assert.equal(p1.status, 'waiting_scan');
  const p2 = await manager.poll(started.id);
  assert.equal(p2.status, 'scanned');
  const p3 = await manager.poll(started.id);
  assert.equal(p3.status, 'confirmed');
  assert.equal(p3.account.id, 'acc_1');
  assert.ok(!JSON.stringify(p3).includes('secret-session-id'));
  assert.match(confirmedPayload.cookieHeader, /sessionid=secret-session-id/);
  assert.match(confirmedPayload.cookieHeader, /ttwid=web-token/);
  assert.equal(confirmedPayload.label, '扫码号');
  assert.equal(confirmedPayload.accountId, '');
  assert.ok(calls.some((c) => c.href.includes('csrf_token')));
  const logText = logs.join('\n');
  assert.match(logText, /biz_auth http=200 ok=true/);
  assert.match(logText, /start ok id=/);
  assert.match(logText, /status=new/);
  assert.match(logText, /status=scanned/);
  assert.match(logText, /confirmed id=/);
  assert.match(logText, /saved id=.* accountId=acc_1/);
  assert.ok(!logText.includes('secret-session-id'));
  assert.ok(!logText.includes('csrf-token-1'));
  assert.ok(!logText.includes('qr-token-1'));
  assert.ok(!logText.includes('ticket=t1'));

  // 已确认的会话重复轮询不再请求上游，也不泄漏 cookie
  const p4 = await manager.poll(started.id);
  assert.equal(p4.status, 'confirmed');
  assert.ok(!JSON.stringify(p4).includes('secret-session-id'));
  assert.equal(manager.cancel(started.id), true);
  assert.equal(await manager.poll(started.id), null);
});

test('QR 登录管理器：二维码过期', async () => {
  const fakeFetch = async (url) => {
    const href = String(url);
    if (href === 'https://www.doubao.com/') return redirectResponse('/chat/login');
    if (href.includes('/csrf_token')) return jsonResponse({ data: { passport_csrf_token: 'c1' }, message: 'success' });
    if (href.includes('/biz_auth/')) return jsonResponse({ data: { access_token: 'anon' }, message: 'success' }, { setCookies: ['user_token=anon; Path=/'] });
    if (href.includes('/get_qrcode')) return jsonResponse({
      data: { error_code: 0, token: 'tok', qrcode: Buffer.from('fakepng').toString('base64'), expire_time: Math.floor(Date.now() / 1000) + 300 },
      message: 'success',
    });
    if (href.includes('/check_qrconnect')) return jsonResponse({ data: { error_code: 0, status: 'expired' }, message: 'success' });
    return new Response('not found', { status: 404 });
  };
  const manager = createQrLoginManager({ fetchImpl: fakeFetch, signer: fakeSigner(), channel: 'web', onConfirmed: () => { throw new Error('should not confirm'); } });
  const started = await manager.start({});
  assert.equal(started.status, 'waiting_scan');
  const expired = await manager.poll(started.id);
  assert.equal(expired.status, 'expired');
  assert.match(expired.message, /过期/);
});

test('QR 登录管理器：上游错误返回可读状态', async () => {
  const fakeFetch = async (url) => {
    const href = String(url);
    if (href === 'https://www.doubao.com/') return redirectResponse('/chat/login');
    if (href.includes('/csrf_token')) return jsonResponse({ data: {}, message: 'success' });
    return new Response('oops', { status: 500 });
  };
  const manager = createQrLoginManager({ fetchImpl: fakeFetch, signer: fakeSigner(), channel: 'web', onConfirmed: () => ({}) });
  const started = await manager.start({});
  assert.equal(started.status, 'error');
  assert.match(started.message, /csrf|二维码/);
});


test('passport 签名算法：aid-sign 与官方抓包向量一致', () => {
  assert.equal(
    passportAidSign('1797768000', '/passport/web/check_qrconnect/'),
    '90988a0b85942124e1f29873db829925956e0a5c38ae678ac530f4657c382619',
  );
});

test('QR 登录管理器：上游返回 2156 时在状态里给出可读错误', async () => {
  const fakeFetch = async (url) => {
    const href = String(url);
    if (href === 'https://www.doubao.com/') return redirectResponse('/chat/login');
    if (href.includes('/csrf_token')) return jsonResponse({ data: { passport_csrf_token: 'c1' }, message: 'success' });
    if (href.includes('/biz_auth/')) return jsonResponse({ data: { access_token: 'anon' }, message: 'success' }, { setCookies: ['user_token=anon; Path=/'] });
    if (href.includes('/get_qrcode')) return jsonResponse({
      data: { error_code: 0, token: 'tok', qrcode: Buffer.from('fakepng').toString('base64'), expire_time: Math.floor(Date.now() / 1000) + 300 },
      message: 'success',
    });
    if (href.includes('/check_qrconnect')) return jsonResponse({
      data: { error_code: 2156, description: '服务繁忙，请刷新页面或清除缓存后重试' },
      message: 'error',
    });
    return new Response('not found', { status: 404 });
  };
  const manager = createQrLoginManager({ fetchImpl: fakeFetch, signer: fakeSigner(), channel: 'web', onConfirmed: () => { throw new Error('should not confirm'); } });
  const started = await manager.start({});
  const updated = await manager.poll(started.id);
  assert.match(updated.message, /2156/);
  assert.match(updated.message, /服务繁忙/);
});


test('QR 登录管理器：豆包桌面客户端通道（默认）不依赖 biz_auth 和签名', async () => {
  const calls = [];
  let pollStep = 0;
  let saved = null;
  const fakeFetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, method: init.method || 'GET', headers: init.headers || {} });
    const json = (obj, setCookies = []) => {
      const headers = new Headers({ 'content-type': 'application/json' });
      for (const c of setCookies) headers.append('set-cookie', c);
      return new Response(JSON.stringify(obj), { status: 200, headers });
    };
    if (href === 'https://www.doubao.com/chat/login') {
      return redirectResponse('/chat/', { setCookies: ['ttwid=client-ttwid; Path=/; HttpOnly'] });
    }
    if (href === 'https://www.doubao.com/chat/') return json({ ok: true });
    if (href === 'https://www.doubao.com/passport/safe/csrf_token/?aid=497858') {
      return json({ data: { passport_csrf_token: 'client-csrf' }, message: 'success' }, ['passport_csrf_token=client-csrf; Path=/']);
    }
    if (href.startsWith('https://www.doubao.com/passport/web/get_qrcode/')) {
      assert.match(href, /[?&]next=https%3A%2F%2Fwww\.doubao\.com%2Fchat%2F/);
      assert.match(href, /[?&]aid=497858/);
      assert.match(init.headers['User-Agent'], /Macintosh; Intel Mac OS X.*SamanthaDoubao\/2\.40\.20/);
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'client-csrf');
      assert.match(init.headers.Cookie, /ttwid=client-ttwid/);
      assert.ok(!init.headers.Origin);
      const png = Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64');
      return json({ data: { error_code: 0, token: 'client-token', qrcode: png, expire_time: Math.floor(Date.now() / 1000) + 300 }, message: 'success' }, ['odin_tt=client-odin; Path=/']);
    }
    if (href.startsWith('https://www.doubao.com/passport/web/check_qrconnect/')) {
      assert.match(init.headers['User-Agent'], /Macintosh; Intel Mac OS X.*SamanthaDoubao\/2\.40\.20/);
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'client-csrf');
      assert.match(init.headers.Cookie, /odin_tt=client-odin/);
      assert.ok(!href.includes('a_bogus='));
      pollStep += 1;
      if (pollStep === 1) return json({ data: { error_code: 0, status: 'new' }, message: 'success' });
      if (pollStep === 2) return json({ data: { error_code: 0, status: 'scanned' }, message: 'success' });
      return json({ data: { error_code: 0, status: 'confirmed', redirect_url: '/passport/web/web_login_success/page?ticket=ct1' }, message: 'success' });
    }
    if (href.startsWith('https://www.doubao.com/passport/web/web_login_success/page')) {
      return redirectResponse('/chat/', { setCookies: ['sessionid=client-session-secret; Path=/; HttpOnly'] });
    }
    return new Response('not found', { status: 404 });
  };
  const logs = [];
  const logger = { info: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
  const manager = createQrLoginManager({
    fetchImpl: fakeFetch,
    signer: fakeSigner(),
    logger,
    onConfirmed: (payload) => { saved = payload; return { id: 'acc_client', label: payload.label || '豆包号', enabled: true, primary: false, hasSession: true, cookieCount: 2 }; },
  });
  const started = await manager.start({ label: '客户端号' });
  assert.equal(started.status, 'waiting_scan');
  assert.match(started.qrImage, /^data:image\/png;base64,/);
  assert.ok(!calls.some((c) => c.href.includes('biz_auth')));
  assert.ok(!calls.some((c) => c.href.includes('a_bogus')));
  assert.ok(calls.every((c) => !c.href.includes('a_bogus=fake-bogus')));
  assert.equal((await manager.poll(started.id)).status, 'waiting_scan');
  assert.equal((await manager.poll(started.id)).status, 'scanned');
  const done = await manager.poll(started.id);
  assert.equal(done.status, 'confirmed');
  assert.equal(done.account.id, 'acc_client');
  assert.equal(saved.accountId, '');
  assert.match(saved.cookieHeader, /sessionid=client-session-secret/);
  assert.ok(logs.join('\n').includes('channel=client'));
  assert.ok(!logs.join('\n').includes('client-session-secret'));
  assert.ok(!logs.join('\n').includes('client-token'));
});
