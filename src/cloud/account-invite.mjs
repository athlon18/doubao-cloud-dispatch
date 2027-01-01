// 豆包「小豆邀请」活动接口：按账号读取/生成小豆邀请码与奖励摘要。
// 协议来自小豆官方安装包 com.larus.doubaom 16.0.40 的 OnboardingApi 定义；复用豆包账号池绑定身份，不伪造设备参数。
// 只读查询使用 {get_only:true}；只有显式点击“生成邀请码”才会传 {get_only:false}，避免后台刷新悄悄消耗邀请机会。

export const XIAODOU_INVITE_HOST = 'https://api-normal.doubao.com';
export const XIAODOU_INVITE_PATH = '/alice/ug/campaign/onboarding/invite_code/create/';
export const XIAODOU_INVITE_AID = '1068172';
export const XIAODOU_INVITE_VERSION_CODE = '16000040';
export const XIAODOU_INVITE_UA = 'com.larus.doubaom/16000040 (Linux; U; Android 14; zh_CN)';
export const XIAODOU_INVITE_NO_CODE = 710010101;

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function numOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeExpireAt(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return '';
    const ms = n < 1e11 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) && d.getUTCFullYear() >= 2000 ? d.toISOString() : '';
  }
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : '';
}

export function xiaodouInviteQuery(account = {}) {
  const deviceId = String(account?.identity?.deviceId || account?.identity?.iid || account?.id || '').trim();
  const params = new URLSearchParams({
    aid: XIAODOU_INVITE_AID,
    real_aid: XIAODOU_INVITE_AID,
    device_platform: 'android',
    version_code: XIAODOU_INVITE_VERSION_CODE,
    os_version: '14',
    device_type: 'Linux',
    app_name: 'com.larus.doubaom',
    channel: 'googleplay',
    language: 'zh',
    region: 'CN',
    sys_region: 'CN',
    pkg_type: 'release_version',
  });
  if (deviceId) params.set('device_id', deviceId);
  return params.toString();
}

// 规范化小豆邀请接口响应，兼容驼峰/下划线字段，不把未知字段透传给前端。
export function normalizeXiaodouInviteResponse(json) {
  const root = asObject(json);
  const data = asObject(root.data);
  const summary = asObject(data.rewardSummary ?? data.reward_summary);
  return {
    code: String(data.code ?? '').trim(),
    expire_at: normalizeExpireAt(data.expireAt ?? data.expire_at),
    icon_url: String(data.iconUrl ?? data.icon_url ?? '').trim(),
    max_uses: numOrNull(data.maxUses ?? data.max_uses),
    remain: numOrNull(data.remain),
    result_code: String(data.resultCode ?? data.result_code ?? '').trim(),
    points_per_invite: numOrNull(summary.pointsPerInvite ?? summary.points_per_invite),
    total_granted_points: numOrNull(summary.totalGrantedPoints ?? summary.total_granted_points),
    share_title: String(data.shareTitle ?? data.share_title ?? '').trim(),
    share_subtitle: String(data.shareSubtitle ?? data.share_subtitle ?? '').trim(),
    share_text: String(data.shareText ?? data.share_text ?? '').trim(),
    share_url: String(data.shareUrl ?? data.share_url ?? '').trim(),
  };
}

export class XiaodouInviteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'XiaodouInviteError';
    this.code = code;
  }
}

// 拉取/生成小豆邀请码。默认 getOnly=true 只读查询；返回 unavailable 表示当前账号暂无可生成邀请码。
export async function fetchXiaodouInvite(account, {
  fetchImpl = globalThis.fetch, getOnly = true, timeoutMs = 20000,
} = {}) {
  const cookie = String(account?.cookieHeader || '').trim();
  if (!cookie) throw new XiaodouInviteError('XIAODOU_COOKIE_MISSING', '账号缺少豆包登录 Cookie，请重新登录账号');
  const url = `${XIAODOU_INVITE_HOST}${XIAODOU_INVITE_PATH}?${xiaodouInviteQuery(account)}`;
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 20000))
    : undefined;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Cookie: cookie,
        'User-Agent': XIAODOU_INVITE_UA,
      },
      body: JSON.stringify({ get_only: getOnly !== false }),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    throw new XiaodouInviteError('XIAODOU_NETWORK', `小豆邀请接口连接失败：${err?.message || err}`);
  }
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) throw new XiaodouInviteError('XIAODOU_HTTP', `小豆邀请接口 HTTP ${res.status}`);
  if (!json || typeof json !== 'object') throw new XiaodouInviteError('XIAODOU_BAD_RESPONSE', '小豆邀请接口返回无法解析');
  const apiCode = Number(json.code ?? 0);
  const message = String(json.msg || json.message || '').replace(/\s+/g, ' ').trim();
  if (apiCode === XIAODOU_INVITE_NO_CODE) {
    return { unavailable: true, api_code: apiCode, message: message || '当前账号暂无可生成的邀请码', invite: null };
  }
  if (apiCode !== 0) {
    throw new XiaodouInviteError('XIAODOU_API', message || `小豆邀请接口失败（code ${apiCode}）`);
  }
  return { unavailable: false, api_code: 0, message: message || 'OK', invite: normalizeXiaodouInviteResponse(json) };
}
