// 通用签到管理接口：/api/admin/checkin 返回已注册提供方；/api/admin/checkin/<provider>/* 分发到对应提供方。
// 旧 /api/admin/qoder/* 作为兼容别名映射到 qoder 提供方。
function fail(sendJson, res, status, message) {
  return sendJson(res, status, { ok: false, error: { message }, message });
}

function methodNotAllowed(sendJson, res) {
  return sendJson(res, 405, { error: { message: 'method not allowed' } });
}

export async function handleCheckinAdminRequest({ checkinHub, req, res, sub, url, readBody, sendJson }) {
  if (!checkinHub) return fail(sendJson, res, 503, '签到模块未启用');
  const method = req.method || 'GET';
  if (sub === '/checkin' || sub === '/checkin/providers') {
    if (method !== 'GET') return methodNotAllowed(sendJson, res);
    return sendJson(res, 200, { providers: checkinHub.list() });
  }
  let rest = '';
  if (sub.startsWith('/checkin/')) rest = sub.slice('/checkin/'.length);
  else if (sub === '/qoder' || sub.startsWith('/qoder/')) rest = `qoder${sub.slice('/qoder'.length)}`;
  else return fail(sendJson, res, 404, 'not found');
  const slash = rest.indexOf('/');
  const id = slash < 0 ? rest : rest.slice(0, slash);
  const suffix = slash < 0 ? '' : rest.slice(slash);
  const entry = checkinHub.get(id);
  if (!entry) return fail(sendJson, res, 404, `未知签到提供方：${id}`);
  if (!entry.admin?.handle) return fail(sendJson, res, 404, '该签到提供方未提供管理接口');
  try {
    return await entry.admin.handle({ service: entry.service, req, res, sub: suffix, url, readBody, sendJson });
  } catch (err) {
    return fail(sendJson, res, err?.statusCode || 400, String(err?.message || err));
  }
}
