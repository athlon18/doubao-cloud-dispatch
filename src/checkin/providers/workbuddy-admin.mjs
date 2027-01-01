// WorkBuddy 签到提供方的管理接口：sub 为去掉提供方前缀后的相对路径（''、'/status'、'/accounts' 等）。
// 与 Qoder 管理接口保持同一响应形态；令牌只写不读，读取接口只回脱敏凭证。
function fail(sendJson, res, status, message) {
  return sendJson(res, status, { ok: false, error: { message }, message });
}

function methodNotAllowed(sendJson, res) {
  return sendJson(res, 405, { error: { message: 'method not allowed' } });
}

export async function handleWorkBuddyAdmin({ workbuddy, req, res, sub = '', url, readBody, sendJson }) {
  if (!workbuddy) return fail(sendJson, res, 503, 'WorkBuddy 签到模块未启用');
  const method = req.method || 'GET';
  try {
    if (method === 'GET' && (sub === '' || sub === '/status')) return sendJson(res, 200, workbuddy.statusView());
    if (method === 'GET' && sub === '/results') return sendJson(res, 200, { results: workbuddy.results() });
    if (method === 'GET' && sub === '/logs') return sendJson(res, 200, { logs: workbuddy.logs() });
    if (sub === '/run') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = (await readBody(req)) || {};
      return sendJson(res, 200, await workbuddy.runNow({
        account: body.account || url?.searchParams?.get('account') || '',
        force: body.force === true,
        dryRun: body.dry_run === true || body.dryRun === true,
        wait: body.wait === true,
      }));
    }
    if (sub === '/accounts') {
      if (method === 'GET') return sendJson(res, 200, workbuddy.registry.views());
      if (method === 'POST') {
        const body = (await readBody(req)) || {};
        return sendJson(res, 200, workbuddy.addAccount({
          name: body.name,
          region: body.region,
          access_token: body.access_token || body.token,
          refresh_token: body.refresh_token,
          access_expires_at: body.access_expires_at || body.expires_at,
          refresh_expires_at: body.refresh_expires_at,
          domain: body.domain,
          token_type: body.token_type,
          user_id: body.user_id,
          enterprise_id: body.enterprise_id,
          enterprise_name: body.enterprise_name,
          nickname: body.nickname,
          account_type: body.account_type,
          phone_masked: body.phone_masked || body.phone_number,
          avatar_url: body.avatar_url,
          uin: body.uin,
          source: body.source,
        }));
      }
      return methodNotAllowed(sendJson, res);
    }
    if (method === 'POST' && sub === '/accounts/delete') {
      const body = (await readBody(req)) || {};
      return sendJson(res, 200, workbuddy.deleteAccount(body.name));
    }
    if (method === 'POST' && sub === '/accounts/toggle') {
      const body = (await readBody(req)) || {};
      return sendJson(res, 200, workbuddy.toggleAccount(body.name, body.disabled === true));
    }
    if (method === 'POST' && sub === '/accounts/rename') {
      const body = (await readBody(req)) || {};
      return sendJson(res, 200, workbuddy.renameAccount(body.name, body.new_name));
    }
    if (method === 'GET' && sub === '/login/sites') return sendJson(res, 200, workbuddy.loginSites());
    if (sub === '/login/start') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = (await readBody(req)) || {};
      return sendJson(res, 200, await workbuddy.loginStart({ region: body.region, name: body.name }));
    }
    if (method === 'GET' && sub === '/login/status') {
      return sendJson(res, 200, workbuddy.loginStatus(url?.searchParams?.get('state') || ''));
    }
    if (sub === '/login/cancel') {
      if (method !== 'POST') return methodNotAllowed(sendJson, res);
      const body = (await readBody(req)) || {};
      return sendJson(res, 200, workbuddy.loginCancel(body.state));
    }
    if (method === 'GET' && sub === '/login/qr') {
      const png = await workbuddy.loginQr(url?.searchParams?.get('state') || '');
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(png);
      return true;
    }
    return fail(sendJson, res, 404, 'not found');
  } catch (err) {
    return fail(sendJson, res, err?.statusCode || 400, String(err?.message || err));
  }
}
