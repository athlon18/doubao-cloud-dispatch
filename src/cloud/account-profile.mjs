// 读取豆包账号展示资料（昵称）。只取公开的 screen_name/avatar_url，不返回手机号/邮箱等字段。
// 请求身份复用账号绑定的客户端身份与当前版本画像，禁止内置假设备/旧版本号。
import { buildAccountMetadataHeaders, buildAccountMetadataQuery, resolveAccountRequestContext } from './account-request.mjs';

const PROFILE_PATH = '/passport/account/info';

export function parseAccountProfile(payload) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  if (!data || typeof data !== 'object') return { ok: false, error: 'empty account profile response' };
  const nickname = String(data.screen_name ?? data.nickname ?? data.nick_name ?? '').trim().slice(0, 80);
  const avatarUrl = String(data.avatar_url ?? data.avatar ?? '').trim();
  if (!nickname) return { ok: false, error: 'account profile has no nickname' };
  return { ok: true, nickname, avatarUrl: avatarUrl ? avatarUrl.slice(0, 500) : '' };
}

export async function fetchAccountProfile({
  account,
  cookieHeader,
  identity,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
  baseUrl = 'https://www.doubao.com',
  env = process.env,
} = {}) {
  const ctx = resolveAccountRequestContext({ account, cookieHeader, identity, env });
  if (!ctx.cookieHeader) return { ok: false, error: 'missing account cookie' };
  if (!ctx.identity) return { ok: false, error: 'missing account identity' };
  if (typeof fetchImpl !== 'function') return { ok: false, error: 'fetch is not available' };
  try {
    const { query } = buildAccountMetadataQuery({ account, cookieHeader, identity, env });
    const { headers } = buildAccountMetadataHeaders({
      account, cookieHeader, identity, env,
      accept: 'application/json, text/plain, */*',
      referer: 'https://www.doubao.com/chat/',
      origin: 'https://www.doubao.com',
    });
    const resp = await fetchImpl(`${String(baseUrl).replace(/\/$/, '')}${PROFILE_PATH}?${query}`, {
      method: 'POST',
      headers: { ...headers, cookie: ctx.cookieHeader },
      body: '{}',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return { ok: false, error: `profile upstream HTTP ${resp.status}` };
    let json;
    try { json = await resp.json(); } catch { return { ok: false, error: 'invalid account profile response' }; }
    return parseAccountProfile(json);
  } catch (err) {
    const msg = String(err?.name === 'TimeoutError' ? 'profile request timed out' : (err?.message || err || 'profile request failed'));
    return { ok: false, error: msg.slice(0, 200) };
  }
}
