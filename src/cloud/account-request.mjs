// 账号元数据请求（额度/签到/资料/模型目录）共用的协议参数。
// 约束：必须复用账号扫码时绑定的客户端身份与当前热更新版本画像，
// 禁止再内置 2.40.20 / 假 device_id / 假 web_id 等旧默认值。
import { buildQuery, buildSamanthaHeaders } from './protocol.mjs';
import { normalizeAccountIdentity } from './identity.mjs';

export function resolveAccountRequestContext({ account, cookieHeader, identity, env = process.env } = {}) {
  const cookie = String(account?.cookieHeader || cookieHeader || '').trim();
  let id = identity || account?.identity || null;
  try { id = id ? normalizeAccountIdentity(id) : null; } catch { id = null; }
  return { cookieHeader: cookie, identity: id, env };
}

export function accountMetadataProfile(identity) {
  const p = String(identity?.profile || '').toLowerCase();
  if (p === 'mac' || identity?.surface === 'mac-client' || identity?.platform === 'macos') return 'mac';
  if (p === 'desktop' || identity?.surface === 'windows-client' || identity?.platform === 'windows') return 'desktop';
  if (p === 'android') return 'android';
  if (p === 'ios') return 'ios';
  return 'mac';
}

/** 使用账号真实绑定的身份构造桌面公共 query（与 /chat/completion 同一套身份）。 */
export function buildAccountMetadataQuery({ account, cookieHeader, identity, env = process.env, extra = {} } = {}) {
  const ctx = resolveAccountRequestContext({ account, cookieHeader, identity, env });
  if (!ctx.cookieHeader) throw new Error('missing account cookie');
  if (!ctx.identity) throw new Error('missing account identity (rescan account to bind a client identity)');
  const profile = accountMetadataProfile(ctx.identity);
  const query = buildQuery({
    clientProfile: profile,
    accountIdentity: ctx.identity,
    env,
    ...extra,
  });
  return { ...ctx, profile, query: new URLSearchParams(query).toString() };
}

export function buildAccountMetadataHeaders({ account, cookieHeader, identity, env = process.env, accept = 'application/json, text/plain, */*', referer, origin } = {}) {
  const ctx = resolveAccountRequestContext({ account, cookieHeader, identity, env });
  if (!ctx.identity) throw new Error('missing account identity (rescan account to bind a client identity)');
  const profile = accountMetadataProfile(ctx.identity);
  const headers = buildSamanthaHeaders({
    clientProfile: profile,
    accountIdentity: ctx.identity,
    env,
    accept,
  });
  if (referer) headers.referer = referer;
  if (origin) headers.origin = origin;
  return { ...ctx, profile, headers };
}
