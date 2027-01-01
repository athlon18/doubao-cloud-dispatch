// WorkBuddy 邀请活动适配器：读取每个 WorkBuddy 账号的专属邀请码与邀请进度，映射为通用活动视图。
// 国内版/国际版使用各自产品域名；访问令牌失效时按既有刷新逻辑续期并回写账号库，避免活动查询影响签到登录态。
import { refreshWorkBuddyToken, workbuddyHeaders } from '../../../workbuddy/client.mjs';
import { productForRegion } from '../../../workbuddy/constants.mjs';
import { formatInt, normalizeLongTermExpiry } from '../format.mjs';

export const WORKBUDDY_EVENT_ID = 'workbuddy-invite';
export const WORKBUDDY_INVITE_ENDPOINTS = Object.freeze({
  code: '/activity/workbuddy/invitation/v2/my-code',
  progress: '/activity/workbuddy/invitation/v2/my-progress',
});

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function numberOf(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function unwrap(json) {
  if (json?.code !== undefined && Number(json.code) !== 0) {
    throw new Error(String(json.msg || json.message || `WorkBuddy 邀请接口失败（code ${json.code}）`).slice(0, 160));
  }
  return asObject(json?.data);
}

export function parseWorkBuddyInviteCode(json) {
  const data = unwrap(json);
  return {
    code: String(data.invite_code ?? data.inviteCode ?? '').trim(),
    expires_at: normalizeLongTermExpiry(data.expires_at ?? data.expiresAt ?? ''),
  };
}

export function parseWorkBuddyInviteProgress(json) {
  const data = unwrap(json);
  const capValue = numberOf(data.cap_value ?? data.capValue, 0);
  const maxInviteCount = numberOf(data.max_invite_count ?? data.maxInviteCount, 0);
  return {
    code: String(data.invite_code ?? data.inviteCode ?? '').trim(),
    invite_count: numberOf(data.invite_count ?? data.inviteCount, 0),
    valid_invite_count: numberOf(data.valid_invite_count ?? data.validInviteCount, 0),
    total_credits: numberOf(data.total_credits ?? data.totalCredits, 0),
    inviter_reward_credits: numberOf(data.inviter_reward_credits ?? data.inviterRewardCredits, 0),
    welcome_credits: numberOf(data.welcome_credits ?? data.welcomeCredits, 0),
    max_invite_count: maxInviteCount,
    cap_value: capValue,
    cap_reached: data.cap_reached === true || data.capReached === true,
  };
}

async function getInvitationJson(url, headers, fetchImpl) {
  const res = await fetchImpl(url, { method: 'GET', headers });
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error(`WorkBuddy 登录已失效（HTTP ${res.status}）`), { auth: true });
  }
  if (!res.ok) throw new Error(`WorkBuddy 邀请接口 HTTP ${res.status}`);
  if (!json || typeof json !== 'object') throw new Error('WorkBuddy 邀请接口返回无法解析');
  return json;
}

async function fetchAccountInvite(service, rawAccount, { fetchImpl, nowMs }) {
  const product = productForRegion(rawAccount.region);
  const working = { ...rawAccount };
  let refreshed = false;

  const persistRefreshed = (token) => {
    const fields = {
      access_token: token.accessToken,
      ...(token.refreshToken ? { refresh_token: token.refreshToken } : {}),
      ...(token.domain ? { domain: token.domain } : {}),
      ...(token.tokenType ? { token_type: token.tokenType } : {}),
      ...(token.expiresAt ? { access_expires_at: token.expiresAt } : {}),
      ...(token.refreshExpiresAt ? { refresh_expires_at: token.refreshExpiresAt } : {}),
      last_refresh_at: new Date(nowMs).toISOString(),
    };
    Object.assign(working, fields);
    try {
      service.registry?.update?.((accounts) => {
        const index = accounts.findIndex((a) => a.name.toLowerCase() === rawAccount.name.toLowerCase());
        if (index >= 0) accounts[index] = { ...accounts[index], ...fields };
      });
    } catch { /* 回写失败不阻塞活动读取 */ }
  };

  const callWithRefresh = async (path) => {
    const run = () => getInvitationJson(
      `${product.endpoint}${path}`,
      workbuddyHeaders(working, product),
      fetchImpl,
    );
    try {
      return await run();
    } catch (err) {
      if (err?.auth && working.refresh_token && !refreshed) {
        const token = await refreshWorkBuddyToken(product, working, { fetchImpl, nowMs });
        refreshed = true;
        persistRefreshed(token);
        return run();
      }
      throw err;
    }
  };

  const [codeRes, progressRes] = await Promise.allSettled([
    callWithRefresh(WORKBUDDY_INVITE_ENDPOINTS.code),
    callWithRefresh(WORKBUDDY_INVITE_ENDPOINTS.progress),
  ]);
  return {
    code: codeRes.status === 'fulfilled' ? parseWorkBuddyInviteCode(codeRes.value) : null,
    progress: progressRes.status === 'fulfilled' ? parseWorkBuddyInviteProgress(progressRes.value) : null,
    codeError: codeRes.status === 'rejected' ? String(codeRes.reason?.message || codeRes.reason) : '',
    progressError: progressRes.status === 'rejected' ? String(progressRes.reason?.message || progressRes.reason) : '',
  };
}

function progressMetrics(progress) {
  const items = [
    { label: '累计邀请', value: `${formatInt(progress.invite_count)} 人` },
    { label: '有效邀请', value: `${formatInt(progress.valid_invite_count)} 人` },
    { label: '累计积分', value: `${formatInt(progress.total_credits)} 积分` },
    { label: '每邀奖励', value: `${formatInt(progress.inviter_reward_credits)} 积分` },
  ];
  if (progress.cap_value > 0) items.push({ label: '奖励上限', value: `${formatInt(progress.cap_value)} 积分` });
  return items;
}

function buildAccountView(acc, result) {
  const id = String(acc?.name || '');
  const name = String(acc?.nickname || acc?.name || 'WorkBuddy 账号');
  const meta = String(acc?.region || 'cn') === 'intl' ? '国际版' : '国内版';
  if (acc?.disabled === true) {
    return {
      id, name, label: '已停用', meta, status: 'disabled', status_label: '已停用', status_tone: '',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: [{ label: '当前邀请码', value: '已停用，不读取活动数据' }],
      note: '启用账号后可查看邀请码与邀请进度', disabled: true, actions: [],
    };
  }
  const code = result?.code?.code ? result.code : null;
  const progress = result?.progress || null;
  const effectiveCode = code?.code || progress?.code || '';
  if (effectiveCode) {
    const label = progress?.cap_reached ? '奖励已达上限' : '可邀请';
    return {
      id, name, label, meta, status: progress?.cap_reached ? 'capped' : 'active',
      status_label: label, status_tone: progress?.cap_reached ? 'warn' : 'ok',
      code: effectiveCode, code_label: '邀请码',
      code_expires_at: code?.expires_at || '',
      link: null,
      metrics: progress ? progressMetrics(progress) : [{ label: '邀请进度', value: '读取失败，可稍后刷新' }],
      note: result?.progressError || '',
      disabled: false, actions: [],
    };
  }
  if (progress) {
    return {
      id, name, label: '邀请码不可用', meta, status: 'no_code', status_label: '邀请码不可用', status_tone: 'warn',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: progressMetrics(progress),
      note: result?.codeError || '当前账号暂时没有可用邀请码',
      disabled: false, actions: [],
    };
  }
  return {
    id, name, label: '读取失败', meta, status: 'error', status_label: '读取失败', status_tone: 'danger',
    code: '', code_label: '邀请码', code_expires_at: '', link: null,
    metrics: [{ label: '活动状态', value: '邀请数据读取失败' }],
    note: result?.codeError || result?.progressError || 'WorkBuddy 邀请接口读取失败，请稍后刷新重试',
    disabled: false, actions: [],
  };
}

export function createWorkBuddyEvents({ service, fetchImpl = globalThis.fetch, logger = console, now = Date.now } = {}) {
  return {
    async list() {
      const accounts = service?.registry?.list?.() || [];
      const nowMs = now();
      const rows = await Promise.all(accounts.map(async (acc) => {
        if (acc.disabled === true) return buildAccountView(acc, null);
        try {
          const result = await fetchAccountInvite(service, acc, { fetchImpl, nowMs });
          return buildAccountView(acc, result);
        } catch (err) {
          logger?.warn?.(`[checkin:events:workbuddy] ${acc?.name || 'account'} 邀请数据读取失败：${String(err?.message || err).slice(0, 160)}`);
          return buildAccountView(acc, { codeError: String(err?.message || err).slice(0, 160) });
        }
      }));
      return [{
        schema_version: 1,
        id: WORKBUDDY_EVENT_ID,
        provider: 'workbuddy',
        provider_name: 'WorkBuddy',
        brand: 'WorkBuddy',
        icon: 'workbuddy',
        kind: 'invite',
        title: '邀请好友',
        subtitle: '专属邀请码与邀请奖励进度',
        description: 'WorkBuddy 账号（国内版 / 国际版）的专属邀请码、有效邀请与累计积分统计。',
        status: 'active',
        status_label: '进行中',
        status_tone: 'ok',
        window_text: '邀请活动 · 以 WorkBuddy 官方邀请页为准',
        reward_text: '邀请好友注册并完成任务，按活动规则获得积分奖励',
        metrics: [
          { label: '活动类型', value: '邀请得积分' },
          { label: '账号专属码', value: '每账号独立生成' },
        ],
        rules: [
          { label: '专属邀请码', value: '每个 WorkBuddy 账号拥有独立邀请码' },
          { label: '奖励统计', value: '展示累计邀请、有效邀请、累计积分与每邀奖励，发放结果以 WorkBuddy 邀请页为准' },
          { label: '数据来源', value: 'WorkBuddy 邀请接口实时读取，刷新不会修改邀请关系' },
        ],
        notice: '邀请码与奖励统计均为只读查询；奖励上限与发放规则以 WorkBuddy 官方邀请页为准。',
        link: null,
        accounts: rows,
        actions: [],
        empty_text: '还没有 WorkBuddy 账号。请先在「自动签到 → WorkBuddy」授权或添加账号，邀请码与奖励进度会自动汇总到这里。',
        updated_at: new Date(nowMs).toISOString(),
        source: 'WorkBuddy 邀请接口',
      }];
    },
    async action({ event_id: eventId = '', action_id: actionId = '' } = {}) {
      if (String(eventId || '') !== WORKBUDDY_EVENT_ID) throw Object.assign(new Error(`未知 WorkBuddy 活动：${eventId}`), { statusCode: 404 });
      throw Object.assign(new Error(`WorkBuddy 活动不支持该动作：${actionId}`), { statusCode: 400 });
    },
  };
}
