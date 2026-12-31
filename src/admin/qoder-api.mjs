// Qoder 签到管理接口：挂在 DCD 既有管理员会话鉴权之后，路由前缀 /api/admin/qoder。
// 响应契约沿用 qoder-checkin 面板字段（snake_case）；错误统一返回 {ok:false,error:{message},message}。
function fail(sendJson, res, status, message) {
  return sendJson(res, status, { ok: false, error: { message }, message });
}

function methodNotAllowed(sendJson, res) {
  return sendJson(res, 405, { error: { message: 'method not allowed' } });
}

export async function handleQoderAdminRequest({ qoder, req, res, sub, url, readBody, sendJson }) {
  if (!qoder) return fail(sendJson, res, 503, 'Qoder 签到模块未启用');
  const method = req.method || 'GET';
  try {
    if (method === 'GET' && sub === '/qoder/status') return sendJson(res, 200, qoder.statusView());
    if (method === 'GET' && sub === '/qoder/results') return sendJson(res, 200, qoder.results());
    if (method === 'GET' && sub === '/qoder/logs') return sendJson(res, 200, { logs: qoder.logs() });
    if (sub === '/qoder/run') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = await readBody(req);
      return sendJson(res, 200, await qoder.runNow({
        account: body.account || url.searchParams.get('account') || '',
        force: body.force === true,
        dryRun: body.dry_run === true || body.dryRun === true,
        wait: body.wait === true,
      }));
    }
    if (sub === '/qoder/accounts') {
      if (method === 'GET') return sendJson(res, 200, qoder.registry.views());
      if (method === 'POST') {
        const body = await readBody(req);
        return sendJson(res, 200, qoder.addAccount({
          name: body.name, pat: body.pat, token: body.token,
          refresh_token: body.refresh_token, realm: body.realm,
        }));
      }
      return methodNotAllowed(sendJson, res);
    }
    if (method === 'POST' && sub === '/qoder/accounts/delete') {
      const body = await readBody(req);
      return sendJson(res, 200, qoder.deleteAccount(body.name));
    }
    if (method === 'POST' && sub === '/qoder/accounts/toggle') {
      const body = await readBody(req);
      return sendJson(res, 200, qoder.toggleAccount(body.name, body.disabled === true));
    }
    if (method === 'POST' && sub === '/qoder/accounts/rename') {
      const body = await readBody(req);
      return sendJson(res, 200, qoder.renameAccount(body.name, body.new_name));
    }
    if (method === 'GET' && sub === '/qoder/login/sites') return sendJson(res, 200, qoder.loginSites());
    if (sub === '/qoder/login/start') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = await readBody(req);
      return sendJson(res, 200, await qoder.loginStart({ realm: body.realm, name: body.name }));
    }
    if (method === 'GET' && sub === '/qoder/login/status') {
      return sendJson(res, 200, qoder.loginStatus(url.searchParams.get('state') || ''));
    }
    if (sub === '/qoder/login/cancel') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = await readBody(req);
      return sendJson(res, 200, qoder.loginCancel(body.state));
    }
    if (method === 'GET' && sub === '/qoder/login/qr') {
      const png = await qoder.loginQr(url.searchParams.get('state') || '');
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(png);
      return true;
    }
    return fail(sendJson, res, 404, 'not found');
  } catch (err) {
    const status = err?.statusCode || 400;
    return fail(sendJson, res, status, String(err?.message || err));
  }
}
