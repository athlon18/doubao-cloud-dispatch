import test from 'node:test';
import assert from 'node:assert/strict';
import { createQrLoginManager, passportAidSign } from '../src/cloud/qr-login.mjs';
import { freshClientIdentity } from '../src/cloud/identity.mjs';


function registeredIdentity(surface = 'mac-client') {
  return {
    ...freshClientIdentity(surface),
    deviceToken: `test-device-token-${Math.random().toString(16).slice(2)}`,
    deviceRegistered: true,
    registrationSource: 'desktop-device-register',
    registeredAt: new Date().toISOString(),
    deviceModel: surface === 'windows-client' ? 'PC' : 'MacBookPro17,1',
  };
}
function fakeDeviceRegistrar() {
  return async (surface) => registeredIdentity(surface);
}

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
  const manager = createQrLoginManager({ deviceRegistrar: fakeDeviceRegistrar(),
    fetchImpl: fakeFetch,
    timeoutMs: 60000,
    signer: fakeSigner(),
    channel: 'web',
    minPollIntervalMs: 0,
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
  const manager = createQrLoginManager({ deviceRegistrar: fakeDeviceRegistrar(), fetchImpl: fakeFetch, signer: fakeSigner(), channel: 'web', onConfirmed: () => { throw new Error('should not confirm'); } });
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
  const manager = createQrLoginManager({ deviceRegistrar: fakeDeviceRegistrar(), fetchImpl: fakeFetch, signer: fakeSigner(), channel: 'web', onConfirmed: () => ({}) });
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
  const manager = createQrLoginManager({ deviceRegistrar: fakeDeviceRegistrar(), fetchImpl: fakeFetch, signer: fakeSigner(), channel: 'web', onConfirmed: () => { throw new Error('should not confirm'); } });
  const started = await manager.start({});
  const updated = await manager.poll(started.id);
  assert.match(updated.message, /2156/);
  assert.match(updated.message, /服务繁忙/);
});


test('QR 登录管理器：桌面客户端通道按官方内置登录页真实协议（aid=582478）签名与轮询', async () => {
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
    if (href.startsWith('https://www.doubao.com/client-login-modal')) {
      assert.match(href, /[?&]aid=582478/);
      assert.match(href, /[?&]channel=mac_official/);
      assert.match(href, /[?&]fp=verify_\d{16}/);
      assert.match(href, /[?&]samantha_web=1/);
      assert.match(href, /[?&]pc_version=2\.42\.12/);
      assert.match(href, /[?&]runtime_version=3\.51\.3/);
      return redirectResponse('/chat/', { setCookies: ['ttwid=client-ttwid; Path=/; HttpOnly'] });
    }
    if (href === 'https://www.doubao.com/chat/') return json({ ok: true });
    if (href.startsWith('https://accounts.doubao.com/passport/safe/csrf_token/')) {
      const u = new URL(href);
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.equal(u.searchParams.get('device_platform'), 'desktop');
      assert.equal(u.searchParams.get('web_platform'), 'desktop');
      assert.equal(u.searchParams.get('samantha_web'), '1');
      assert.match(href, /a_bogus=fake-bogus/);
      return json({ data: { passport_csrf_token: 'client-csrf' }, message: 'success' }, ['passport_csrf_token=client-csrf; Path=/']);
    }
    if (href.startsWith('https://accounts.doubao.com/passport/web/auth/get_oauth_token/')) {
      const u = new URL(href);
      assert.equal(init.method, 'POST');
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.equal(u.searchParams.get('p_ca'), null);
      assert.equal(u.searchParams.get('fp'), null);
      assert.equal(u.searchParams.get('device_platform'), 'desktop');
      assert.equal(u.searchParams.get('os_type'), '3');
      assert.equal(u.searchParams.get('terminal_type'), '1');
      assert.match(u.searchParams.get('sign') || '', /^[0-9a-f]{64}$/);
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'client-csrf');
      assert.match(init.headers['x-tt-passport-aid-sign'], /^[0-9a-f]{64}$/);
      assert.equal(new URLSearchParams(String(init.body || '')).get('platform_app_id'), '8949');
      return json({ data: { access_token: 'client-oauth' }, message: 'success' });
    }
    if (href.startsWith('https://www.doubao.com/passport/anonymity_user/biz_auth/')) {
      const u = new URL(href);
      assert.equal(init.method, 'POST');
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.equal(u.searchParams.get('os_type'), '3');
      assert.equal(u.searchParams.get('terminal_type'), '1');
      assert.equal(u.searchParams.get('device_platform'), 'desktop');
      assert.equal(u.searchParams.get('p_ca'), null);
      assert.equal(u.searchParams.get('fp'), null);
      assert.equal(u.searchParams.get('did'), null);
      assert.match(u.searchParams.get('sign') || '', /^[0-9a-f]{64}$/);
      assert.match(u.searchParams.get('qs') || '', /^[0-9a-f]+$/);
      const body = new URLSearchParams(String(init.body || ''));
      assert.equal(body.get('client_id'), 'cli_a872ee858eae100e');
      assert.equal(body.get('client_type'), 'Lark');
      assert.equal(body.get('scope'), 'internal');
      assert.ok(body.get('d_pop'));
      assert.equal(body.get('terminal_type'), '1');
      assert.equal(body.get('os_type'), '3');
      assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'client-csrf');
      assert.match(init.headers['x-tt-passport-aid-sign'], /^[0-9a-f]{64}$/);
      return json({ data: { access_token: 'client-anon-token' }, message: 'success' }, [
        'user_token=client-user-token; Path=/; HttpOnly',
        'LARK_SUITE_ACCESS_TOKEN=client-lark-token; Path=/; HttpOnly',
      ]);
    }
    if (href.startsWith('https://accounts.doubao.com/passport/web/get_qrcode/')) {
      const u = new URL(href);
      assert.equal(u.searchParams.get('next'), 'https://www.doubao.com');
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.equal(u.searchParams.get('passport_jssdk_version'), '4.4.6');
      assert.equal(u.searchParams.get('passport_jssdk_type'), 'normal');
      assert.equal(u.searchParams.get('is_from_ttaccountsdk'), '1');
      assert.equal(u.searchParams.get('account_sdk_source'), 'web');
      assert.equal(u.searchParams.get('multi_login'), '1');
      assert.equal(u.searchParams.get('device_platform'), 'desktop');
      assert.equal(u.searchParams.get('os_type'), '3');
      assert.equal(u.searchParams.get('terminal_type'), '1');
      assert.equal(u.searchParams.get('doubao_device_platform'), null);
      assert.equal(u.searchParams.get('channel'), null);
      assert.equal(u.searchParams.get('pc_version'), null);
      assert.equal(u.searchParams.get('version_code'), '2.42.12');
      assert.equal(u.searchParams.get('did'), null);
      assert.match(u.searchParams.get('device_id') || '', /^\d{16}$/);
      assert.match(u.searchParams.get('fp') || '', /^verify_/);
      assert.equal(u.searchParams.get('verifyFp'), u.searchParams.get('fp'));
      assert.equal(u.searchParams.get('p_ca'), '4.0.26');
      assert.equal(u.searchParams.get('p_ca_real'), '1.0.0.1138');
      assert.match(u.searchParams.get('account_sdk_source_info') || '', /^[0-9a-f]+$/);
      assert.match(u.searchParams.get('biz_trace_id') || '', /^[0-9a-f]{8}$/);
      assert.match(u.searchParams.get('ts') || '', /^\d{10}$/);
      assert.match(u.searchParams.get('sign') || '', /^[0-9a-f]{64}$/);
      assert.match(u.searchParams.get('qs') || '', /^[0-9a-f]+$/);
      assert.match(init.headers['User-Agent'], /Macintosh; Intel Mac OS X.*Chrome\/147\.0\.0\.0.*SamanthaDoubao\/2\.42\.12/);
      assert.equal(init.headers.Accept, 'application/json, text/plain, */*');
      assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.equal(init.headers.Referer, 'https://www.doubao.com/');
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'client-csrf');
      assert.match(init.headers['x-tt-passport-aid-sign'], /^[0-9a-f]{64}$/);
      assert.equal(init.headers['x-tt-passport-trace-id'], u.searchParams.get('biz_trace_id'));
      assert.equal(init.headers.Origin, 'https://www.doubao.com');
      assert.match(init.headers.Cookie, /ttwid=client-ttwid/);
      assert.match(init.headers.Cookie, /user_token=client-user-token/);
      assert.match(init.headers.Cookie, /LARK_SUITE_ACCESS_TOKEN=client-lark-token/);
      const png = Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64');
      return json({ data: { error_code: 0, token: 'client-token', qrcode: png, expire_time: Math.floor(Date.now() / 1000) + 300 }, message: 'success' }, ['odin_tt=client-odin; Path=/']);
    }
    if (href.startsWith('https://accounts.doubao.com/passport/web/check_qrconnect/')) {
      const u = new URL(href);
      assert.equal(u.searchParams.get('next'), 'https://www.doubao.com');
      assert.equal(u.searchParams.get('token'), 'client-token');
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.equal(u.searchParams.get('passport_jssdk_version'), '4.4.6');
      assert.equal(u.searchParams.get('passport_jssdk_type'), 'normal');
      assert.equal(u.searchParams.get('account_sdk_source'), 'web');
      assert.equal(u.searchParams.get('multi_login'), '1');
      assert.equal(u.searchParams.get('device_platform'), 'desktop');
      assert.equal(u.searchParams.get('os_type'), '3');
      assert.equal(u.searchParams.get('terminal_type'), '1');
      assert.equal(u.searchParams.get('doubao_device_platform'), null);
      assert.equal(u.searchParams.get('fp'), u.searchParams.get('verifyFp'));
      assert.equal(u.searchParams.get('p_ca'), '4.0.26');
      assert.equal(u.searchParams.get('p_ca_real'), '1.0.0.1138');
      assert.match(u.searchParams.get('biz_trace_id') || '', /^[0-9a-f]{8}$/);
      assert.match(u.searchParams.get('sign') || '', /^[0-9a-f]{64}$/);
      assert.match(u.searchParams.get('qs') || '', /^[0-9a-f]+$/);
      assert.equal(u.searchParams.get('channel'), null);
      assert.equal(u.searchParams.get('pc_version'), null);
      assert.equal(u.searchParams.get('version_code'), '2.42.12');
      assert.match(init.headers['User-Agent'], /Macintosh; Intel Mac OS X.*Chrome\/147\.0\.0\.0.*SamanthaDoubao\/2\.42\.12/);
      assert.equal(init.headers.Accept, 'application/json, text/plain, */*');
      assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'client-csrf');
      assert.match(init.headers['x-tt-passport-aid-sign'], /^[0-9a-f]{64}$/);
      assert.equal(init.headers['x-tt-passport-trace-id'], u.searchParams.get('biz_trace_id'));
      assert.match(init.headers.Cookie, /odin_tt=client-odin/);
      assert.match(href, /[?&]a_bogus=fake-bogus/);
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
  const manager = createQrLoginManager({ deviceRegistrar: fakeDeviceRegistrar(),
    fetchImpl: fakeFetch,
    signer: fakeSigner(),
    logger,
    minPollIntervalMs: 0,
    onConfirmed: (payload) => { saved = payload; return { id: 'acc_client', label: payload.label || '豆包号', enabled: true, primary: false, hasSession: true, cookieCount: 2 }; },
  });
  const started = await manager.start({ label: '客户端号' });
  assert.equal(started.status, 'waiting_scan', started.message || '');
  assert.match(started.qrImage, /^data:image\/png;base64,/);
  assert.ok(calls.some((c) => c.href.startsWith('https://accounts.doubao.com/passport/web/auth/get_oauth_token/')));
  assert.ok(calls.some((c) => c.href.startsWith('https://www.doubao.com/passport/anonymity_user/biz_auth/')));
  assert.ok(!calls.some((c) => c.href.includes('/passport/user/biz_auth/')));
  assert.ok(calls.some((c) => c.href.includes('/passport/web/get_qrcode/') && c.href.includes('a_bogus=fake-bogus')));
  assert.ok(calls.some((c) => c.href.includes('/passport/') && /[?&]aid=582478(?:&|$)/.test(c.href)));
  assert.ok(!calls.some((c) => c.href.includes('/passport/') && /[?&]aid=497858(?:&|$)/.test(c.href)));
  assert.equal(started.errorCode, null);
  assert.equal(manager.diagnostics(5)[0].event, 'start-ok');
  assert.equal(manager.diagnostics(5)[0].surface, 'mac-client');
  assert.equal((await manager.poll(started.id)).status, 'waiting_scan');
  assert.equal((await manager.poll(started.id)).status, 'scanned');
  const done = await manager.poll(started.id);
  assert.equal(done.status, 'confirmed');
  assert.equal(done.account.id, 'acc_client');
  assert.ok(manager.diagnostics(10).some((e) => e.event === 'poll' && e.description === 'scanned'));
  assert.ok(!JSON.stringify(manager.diagnostics(20)).includes('client-session-secret'));
  assert.ok(!JSON.stringify(manager.diagnostics(20)).includes('client-token'));
  assert.equal(saved.accountId, '');
  assert.match(saved.cookieHeader, /sessionid=client-session-secret/);
  assert.ok(logs.join('\n').includes('channel=client'));
  assert.ok(!logs.join('\n').includes('client-session-secret'));
  assert.ok(!logs.join('\n').includes('client-token'));
});

test('扫码登录管理器：Mac 客户端通道手机号验证码登录（send_code + sms_login）', async () => {
  const calls = [];
  let verifyStep = 0;
  let saved = null;
  const fakeFetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (href.startsWith('https://www.doubao.com/client-login-modal')) {
      return jsonResponse({}, { setCookies: ['ttwid=sms-ttwid; Path=/; HttpOnly'] });
    }
    if (href.includes('/passport/safe/csrf_token/')) {
      return jsonResponse({ data: { passport_csrf_token: 'sms-csrf' }, message: 'success' }, { setCookies: ['passport_csrf_token=sms-csrf; Path=/'] });
    }
    if (href.startsWith('https://accounts.doubao.com/passport/web/auth/get_oauth_token/')) {
      return jsonResponse({ data: { access_token: 'sms-oauth' }, message: 'success' });
    }
    if (href.startsWith('https://www.doubao.com/passport/anonymity_user/biz_auth/')) {
      assert.equal(init.method, 'POST');
      return jsonResponse({ data: { access_token: 'sms-anon' }, message: 'success' }, { setCookies: [
        'user_token=sms-user-token; Path=/; HttpOnly',
        'LARK_SUITE_ACCESS_TOKEN=sms-lark-token; Path=/; HttpOnly',
      ] });
    }
    if (href.startsWith('https://accounts.doubao.com/passport/web/send_code/')) {
      const u = new URL(href);
      assert.equal(init.method, 'POST');
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.match(u.searchParams.get('sign') || '', /^[0-9a-f]{64}$/);
      assert.equal(init.headers['x-tt-passport-csrf-token'], 'sms-csrf');
      assert.match(init.headers.Cookie, /user_token=sms-user-token/);
      const body = new URLSearchParams(String(init.body || ''));
      // passport SDK encryptParams(J4): mobile/type 做 XOR5 hex 编码，并带 mix_mode/fixed_mix_mode。
      assert.equal(body.get('mobile'), '2e3d332534363d353534363d353535');
      assert.equal(body.get('type'), '3731');
      assert.equal(body.get('mix_mode'), '1');
      assert.equal(body.get('fixed_mix_mode'), '1');
      assert.equal(body.get('is6Digits'), '1');
      return jsonResponse({ data: { sms_code_key: 'code-key-1' }, message: 'success' });
    }
    if (href.startsWith('https://accounts.doubao.com/passport/web/sms_login/')) {
      const u = new URL(href);
      assert.equal(init.method, 'POST');
      assert.equal(u.searchParams.get('aid'), '582478');
      assert.match(u.searchParams.get('sign') || '', /^[0-9a-f]{64}$/);
      assert.match(init.headers.Cookie, /user_token=sms-user-token/);
      const body = new URLSearchParams(String(init.body || ''));
      assert.equal(body.get('mobile'), '2e3d332534363d353534363d353535');
      assert.equal(body.get('code'), '343736313033');
      assert.equal(body.get('mix_mode'), '1');
      assert.equal(body.get('fixed_mix_mode'), '1');
      assert.equal(body.get('login_only'), 'false');
      verifyStep += 1;
      if (verifyStep === 1) return jsonResponse({ data: { error_code: 1009, description: '验证码错误' }, message: 'error' });
      return jsonResponse({ data: { redirect_url: 'https://www.doubao.com/passport/web/web_login_success/page?ticket=sms1' }, message: 'success' }, { setCookies: [
        'sid_tt=sms-sid; Path=/; HttpOnly',
      ] });
    }
    if (href.startsWith('https://www.doubao.com/passport/web/web_login_success/page')) {
      return redirectResponse('/chat/', { setCookies: ['sessionid=sms-session-secret; Path=/; HttpOnly'] });
    }
    if (href === 'https://www.doubao.com/chat/') return jsonResponse({ ok: true });
    return new Response('not found', { status: 404 });
  };
  const logs = [];
  const logger = { info: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) };
  const manager = createQrLoginManager({ deviceRegistrar: fakeDeviceRegistrar(),
    fetchImpl: fakeFetch,
    signer: fakeSigner(),
    logger,
    onConfirmed: (payload) => { saved = payload; return { id: 'acc_sms', label: payload.label || '手机号账号', enabled: true, primary: false, hasSession: true, cookieCount: 3 }; },
  });
  const bad = await manager.startSms({ label: '手机号', mobile: '12345' });
  assert.equal(bad.status, 'error');
  assert.equal(bad.httpStatus, 400);
  assert.equal(saved, null);
  const started = await manager.startSms({ label: '手机号账号', mobile: '13800138000' });
  assert.equal(started.status, 'code_sent', started.message);
  assert.equal(started.flow, 'sms');
  assert.equal(started.mobile, '+86 138****8000');
  assert.ok(!JSON.stringify(started).includes('13800138000'));
  assert.ok(!JSON.stringify(started).includes('sms-csrf'));
  await assert.rejects(() => manager.verifySms(started.id, '123456'), /error_code=1009/);
  const done = await manager.verifySms(started.id, '123456');
  assert.equal(done.status, 'confirmed');
  assert.equal(done.account.id, 'acc_sms');
  assert.equal(saved.label, '手机号账号');
  assert.match(saved.cookieHeader, /sessionid=sms-session-secret/);
  assert.match(saved.cookieHeader, /sid_tt=sms-sid/);
  assert.match(saved.cookieHeader, /ttwid=sms-ttwid/);
  assert.ok(calls.some((c) => c.href.startsWith('https://accounts.doubao.com/passport/web/send_code/')));
  assert.ok(calls.some((c) => c.href.startsWith('https://accounts.doubao.com/passport/web/sms_login/')));
  assert.ok(!logs.join('\n').includes('sms-session-secret'));
  assert.ok(!logs.join('\n').includes('sms-user-token'));
  assert.ok(!logs.join('\n').includes('13800138000'));
  assert.ok(logs.join('\n').includes('sms sent'));
  assert.ok(logs.join('\n').includes('sms saved'));
});
