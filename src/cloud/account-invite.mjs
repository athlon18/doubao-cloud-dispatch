// 豆包「小豆邀请」活动接口：按账号读取/生成小豆邀请码与奖励摘要。
// 协议来自豆包主 App（com.larus.nova 16.4.0）OnboardingApi 定义：活动接口必须使用豆包主 App 身份（aid=482431 / app_name=nova_ai），
// 使用小豆独立 App 身份（aid=1068172）会全部返回 710010101；查询参数需带齐 Android 端完整字段，否则同样退化。
// 只读查询使用 {get_only:true}；只有显式点击“生成邀请码”才会传 {get_only:false}，避免后台刷新悄悄消耗邀请机会。

export const XIAODOU_INVITE_HOST = 'https://api-normal.doubao.com';
export const XIAODOU_INVITE_PATH = '/alice/ug/campaign/onboarding/invite_code/create/';
export const XIAODOU_INVITE_REDEEM_PATH = '/alice/ug/campaign/onboarding/invite_code/redeem/';
export const XIAODOU_INVITE_AID = '482431';
export const XIAODOU_INVITE_APP_NAME = 'nova_ai';
export const XIAODOU_INVITE_VERSION_CODE = '16040040';
export const XIAODOU_INVITE_VERSION_NAME = '16.4.0';
export const XIAODOU_INVITE_UA = 'com.larus.nova/16040040 (Linux; U; Android 14; zh_CN)';
export const XIAODOU_INVITE_NO_CODE = 710010101;
export const XIAODOU_INVITE_NOT_ELIGIBLE = 625002011;
export const XIAODOU_INVITE_DISABLED_PLACEHOLDER = '------';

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
    app_name: XIAODOU_INVITE_APP_NAME,
    version_code: XIAODOU_INVITE_VERSION_CODE,
    version_name: XIAODOU_INVITE_VERSION_NAME,
    manifest_version_code: XIAODOU_INVITE_VERSION_CODE,
    update_version_code: XIAODOU_INVITE_VERSION_CODE,
    device_platform: 'android',
    os: 'android',
    os_version: '14',
    os_api: '34',
    device_type: 'Linux',
    device_brand: 'Linux',
    language: 'zh',
    region: 'CN',
    sys_region: 'CN',
    pkg_type: 'release_version',
    channel: 'official',
    ac: 'wifi',
    ssmix: 'a',
    resolution: '1080*2400',
    dpi: '440',
  });
  if (deviceId) params.set('device_id', deviceId);
  return params.toString();
}

// 规范化小豆邀请接口响应，兼容驼峰/下划线字段，不把未知字段透传给前端。
export function normalizeXiaodouInviteResponse(json) {
  const root = asObject(json);
  const data = asObject(root.data);
  const summary = asObject(data.rewardSummary ?? data.reward_summary);
  const rawCode = String(data.code ?? '').trim();
  const resultCode = String(data.resultCode ?? data.result_code ?? '').trim();
  // 官方接口用 6 个短横线占位表示该账号当前不下发邀请码（result_code=INVITATION_DISABLED），
  // 不把占位符当成真实邀请码展示，也不要把它误判为“待生成”。
  const codeAvailable = Boolean(rawCode) && rawCode !== XIAODOU_INVITE_DISABLED_PLACEHOLDER;
  return {
    code: codeAvailable ? rawCode : '',
    code_available: codeAvailable,
    invitation_disabled: resultCode === 'INVITATION_DISABLED' || rawCode === XIAODOU_INVITE_DISABLED_PLACEHOLDER,
    expire_at: normalizeExpireAt(data.expireAt ?? data.expire_at),
    icon_url: String(data.iconUrl ?? data.icon_url ?? '').trim(),
    max_uses: numOrNull(data.maxUses ?? data.max_uses),
    remain: numOrNull(data.remain),
    result_code: resultCode,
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

// 从粘贴内容提取 6 位小豆邀请码：兼容纯邀请码、M- 分享 ID、官方分享链接与整段分享文案。
export function normalizeXiaodouInviteCodeInput(value) {
  const text = String(value ?? '').trim();
  if (!text) throw new XiaodouInviteError('XIAODOU_CODE_INVALID', '请输入小豆邀请码');
  let candidate = '';
  const urlMatch = text.match(/activity\.doubao\.com\/ug\/invite-share\/([A-Za-z0-9-]+)/i);
  if (urlMatch) candidate = urlMatch[1];
  if (!candidate && /^[A-Za-z0-9-]{6,20}$/.test(text)) candidate = text;
  if (!candidate) {
    const labelled = text.match(/(?:邀请码|invite\s*code)\s*[:：]?\s*([A-Za-z0-9-]{6,20})/i);
    if (labelled) candidate = labelled[1];
  }
  if (!candidate) {
    const bare = text.match(/(?<![A-Za-z0-9])(?:M-)?([A-Za-z0-9]{6})(?![A-Za-z0-9])/);
    if (bare) candidate = bare[1];
  }
  const code = String(candidate || '').trim().replace(/^M-/i, '').toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    throw new XiaodouInviteError('XIAODOU_CODE_INVALID', '邀请码格式不正确，应为 6 位字母数字');
  }
  return code;
}

async function postXiaodouInviteJson(account, { path, body, fetchImpl = globalThis.fetch, timeoutMs = 20000 } = {}) {
  const cookie = String(account?.cookieHeader || '').trim();
  if (!cookie) throw new XiaodouInviteError('XIAODOU_COOKIE_MISSING', '账号缺少豆包登录 Cookie，请重新登录账号');
  const url = `${XIAODOU_INVITE_HOST}${path}?${xiaodouInviteQuery(account)}`;
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(Math.max(1000, Number(timeoutMs) || 20000))
    : undefined;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'agw-js-conv': 'str',
        Cookie: cookie,
        'User-Agent': XIAODOU_INVITE_UA,
      },
      body: JSON.stringify(body),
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
  return json;
}

// 拉取/生成小豆邀请码。默认 getOnly=true 只读查询；返回 unavailable 表示当前账号暂无可生成邀请码。
export async function fetchXiaodouInvite(account, {
  fetchImpl = globalThis.fetch, getOnly = true, timeoutMs = 20000,
} = {}) {
  const json = await postXiaodouInviteJson(account, {
    path: XIAODOU_INVITE_PATH,
    body: { get_only: getOnly !== false },
    fetchImpl,
    timeoutMs,
  });
  const apiCode = Number(json.code ?? 0);
  const message = String(json.msg || json.message || '').replace(/\s+/g, ' ').trim();
  if (apiCode === XIAODOU_INVITE_NO_CODE) {
    return { unavailable: true, api_code: apiCode, reason: 'not_enabled', message: message || '当前账号暂无可生成的邀请码', invite: null };
  }
  if (apiCode === XIAODOU_INVITE_NOT_ELIGIBLE) {
    return { unavailable: true, api_code: apiCode, reason: 'not_eligible', message: message || '邀请码功能暂不可用', invite: null };
  }
  if (apiCode !== 0) {
    throw new XiaodouInviteError('XIAODOU_API', message || `小豆邀请接口失败（code ${apiCode}）`);
  }
  const invite = normalizeXiaodouInviteResponse(json);
  if (invite.invitation_disabled || !invite.code_available) {
    return {
      unavailable: true,
      restricted: true,
      api_code: 0,
      reason: 'invitation_disabled',
      message: message || '正式接口未下发邀请码（INVITATION_DISABLED）',
      invite,
    };
  }
  return { unavailable: false, api_code: 0, reason: 'ok', message: message || 'OK', invite };
}

// 使用他人邀请码完成小豆 onboarding 兑换；成功后重新查询活动接口即可看到本账号的最新资格/邀请码状态。
export async function redeemXiaodouInvite(account, codeInput, {
  fetchImpl = globalThis.fetch, timeoutMs = 20000,
} = {}) {
  const code = normalizeXiaodouInviteCodeInput(codeInput);
  const json = await postXiaodouInviteJson(account, {
    path: XIAODOU_INVITE_REDEEM_PATH,
    body: { code },
    fetchImpl,
    timeoutMs,
  });
  const apiCode = Number(json.code ?? 0);
  const rootMessage = String(json.msg || json.message || '').replace(/\s+/g, ' ').trim();
  if (apiCode !== 0) {
    throw new XiaodouInviteError('XIAODOU_REDEEM_API', rootMessage || `小豆邀请码兑换失败（code ${apiCode}）`);
  }
  const data = asObject(json.data);
  const success = data.success === true;
  const resultCode = String(data.resultCode ?? data.result_code ?? '').trim();
  const message = String(data.msg || data.message || rootMessage || '').replace(/\s+/g, ' ').trim();
  if (!success) {
    throw new XiaodouInviteError('XIAODOU_REDEEM_FAILED', message || `小豆邀请码兑换失败${resultCode ? `（${resultCode}）` : ''}`);
  }
  return {
    ok: true,
    code,
    result_code: resultCode || 'OK',
    reward_offer_visible: data.rewardOfferVisible === true || data.reward_offer_visible === true,
    message: message || '邀请码兑换成功',
  };
}
