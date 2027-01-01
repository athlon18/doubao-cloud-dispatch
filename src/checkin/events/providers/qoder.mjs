// Qoder 邀请活动适配器：读取每个 Qoder 账号的专属邀请码、邀请人数与奖励统计，映射为通用活动视图。
// 鉴权复用 Qoder 领域现有的 PAT/设备令牌解析器；令牌轮换后立即回写，避免活动查询破坏签到登录态。
import { buildAuthComponents } from '../../../qoder/client.mjs';
import { accountMode } from '../../../qoder/store.mjs';
import { formatInt, normalizeLongTermExpiry } from '../format.mjs';

export const QODER_EVENT_ID = 'qoder-referral';

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function numberOf(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

async function resolveAccountAuth(service, acc, { fetchImpl, now }) {
  const cfg = service.cfg || {};
  const base = String(acc.api_base || acc.request?.base_url || cfg.api_base || 'https://openapi.qoder.com.cn').replace(/\/+$/, '');
  const st = service.stateStore?.snapshot?.()?.accounts?.[acc.name] || {};
  const cached = st.token && st.token.access
    ? { access: st.token.access, refresh: st.token.refresh || '', expiresAt: Number(st.token.expires_at || 0) * 1000 }
    : null;
  const { resolver } = buildAuthComponents({
    cfg: { ...cfg, api_base: base }, acc: { ...acc, api_base: base }, fetchImpl, logger: service.logSink || null, now,
  });
  const resolved = await resolver.resolve(acc, cached);
  const tok = resolved.token;
  if (accountMode(acc) === 'device' && tok?.access
    && (tok.access !== acc.token || (tok.refresh || '') !== (acc.refresh_token || ''))) {
    // 设备令牌是一次性轮换凭证，必须写回账号文件。
    service.runner?.persistRefreshed?.(acc, tok);
  }
  return { base, headers: resolved.headers };
}

async function requestJson(fetchImpl, url, headers) {
  const res = await fetchImpl(url, { method: 'GET', headers });
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) {
    const msg = String(json?.errorMessage || json?.errorCode || '').trim();
    throw new Error(msg ? `Qoder 邀请接口 HTTP ${res.status}：${msg}` : `Qoder 邀请接口 HTTP ${res.status}`);
  }
  if (!json || typeof json !== 'object') throw new Error('Qoder 邀请接口返回无法解析');
  if (json.errorCode) throw new Error(`Qoder 邀请接口失败：${json.errorCode}${json.errorMessage ? `（${json.errorMessage}）` : ''}`);
  return json;
}

export function parseQoderInvitationCode(json) {
  const root = asObject(json);
  return {
    code: String(root.code || '').trim(),
    expires_at: normalizeLongTermExpiry(root.expires_at),
    campaign_key: String(root.campaign_key || '').trim(),
  };
}

export function parseQoderInvitationRewards(json) {
  const root = asObject(json);
  const rewards = asObject(root.rewards);
  const totalInvitations = numberOf(root.total_invitations, 0);
  const successfulInvitations = numberOf(root.successful_invitations, totalInvitations);
  const total = rewards.total !== undefined && rewards.total !== null
    ? numberOf(rewards.total, 0)
    : numberOf(rewards.base, 0) + numberOf(rewards.milestone, 0);
  return {
    campaign_key: String(root.campaign_key || '').trim(),
    total_invitations: totalInvitations,
    successful_invitations: successfulInvitations,
    reward_total: total,
  };
}

function fetchEndpoints(base, acc) {
  const isOpenApi = /openapi\.qoder\.(com|com\.cn)$/i.test(new URL(base).host) || accountMode(acc) !== 'request';
  return isOpenApi
    ? { code: `${base}/sash/api/v1/me/invitationCode`, rewards: `${base}/sash/api/v1/me/invitationRewards` }
    : { code: `${base}/api/v1/me/invitationCode`, rewards: `${base}/api/v1/me/invitationRewards` };
}

async function fetchAccountInvite(service, acc, ctx) {
  const { base, headers } = await resolveAccountAuth(service, acc, ctx);
  const endpoints = fetchEndpoints(base, acc);
  const [codeRes, rewardsRes] = await Promise.allSettled([
    requestJson(ctx.fetchImpl, endpoints.code, headers),
    requestJson(ctx.fetchImpl, endpoints.rewards, headers),
  ]);
  const code = codeRes.status === 'fulfilled' ? parseQoderInvitationCode(codeRes.value) : null;
  const rewards = rewardsRes.status === 'fulfilled' ? parseQoderInvitationRewards(rewardsRes.value) : null;
  return {
    code,
    rewards,
    codeError: codeRes.status === 'rejected' ? String(codeRes.reason?.message || codeRes.reason) : '',
    rewardsError: rewardsRes.status === 'rejected' ? String(rewardsRes.reason?.message || rewardsRes.reason) : '',
  };
}

function rewardsMetrics(rewards) {
  return [
    { label: '累计邀请', value: `${formatInt(rewards.total_invitations)} 人` },
    { label: '成功邀请', value: `${formatInt(rewards.successful_invitations)} 人` },
    { label: '累计奖励', value: `${formatInt(rewards.reward_total)} 积分` },
  ];
}

// 活动中心账号展示名：优先昵称；没有昵称的邮箱账号对本地部分做脱敏，避免把完整邮箱直接展示在活动页。
function displayAccountName(acc) {
  const nickname = String(acc?.nickname || '').trim();
  if (nickname) return nickname;
  const raw = String(acc?.name || 'Qoder 账号');
  const at = raw.indexOf('@');
  if (at > 0) return `${raw.slice(0, Math.min(2, at))}***${raw.slice(at)}`;
  return raw;
}

function buildAccountView(acc, result) {
  const id = String(acc?.name || '');
  const name = displayAccountName(acc);
  const meta = String(acc?.realm || 'cn') === 'intl' ? '国际版' : '国内版';
  if (acc?.disabled === true) {
    return {
      id, name, label: '已停用', meta, status: 'disabled', status_label: '已停用', status_tone: '',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: [{ label: '当前邀请码', value: '已停用，不读取活动数据' }],
      note: '启用账号后可查看 Qoder 邀请码与奖励统计', disabled: true, actions: [],
    };
  }
  const code = result?.code || null;
  const rewards = result?.rewards || null;
  if (code?.code) {
    const origin = meta === '国际版' ? 'https://qoder.com' : 'https://qoder.com.cn';
    return {
      id, name, label: '可邀请', meta, status: 'active', status_label: '可邀请', status_tone: 'ok',
      code: code.code, code_label: '邀请码', code_expires_at: code.expires_at || '',
      link: { label: '打开邀请链接', url: `${origin}/referral?referral_code=${encodeURIComponent(code.code)}` },
      metrics: rewards ? rewardsMetrics(rewards) : [{ label: '奖励数据', value: '读取失败，可稍后刷新' }],
      note: result?.rewardsError || '',
      disabled: false, actions: [],
    };
  }
  if (rewards) {
    return {
      id, name, label: '邀请码不可用', meta, status: 'no_code', status_label: '邀请码不可用', status_tone: 'warn',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: rewardsMetrics(rewards),
      note: result?.codeError || '当前账号暂时没有可用邀请码',
      disabled: false, actions: [],
    };
  }
  return {
    id, name, label: '读取失败', meta, status: 'error', status_label: '读取失败', status_tone: 'danger',
    code: '', code_label: '邀请码', code_expires_at: '', link: null,
    metrics: [{ label: '活动状态', value: '邀请数据读取失败' }],
    note: result?.codeError || result?.rewardsError || 'Qoder 邀请接口读取失败，请稍后刷新重试',
    disabled: false, actions: [],
  };
}

export function createQoderEvents({ service, fetchImpl = globalThis.fetch, logger = console, now = Date.now } = {}) {
  const ctx = { fetchImpl, now };
  return {
    async list() {
      const accounts = service?.registry?.list?.() || [];
      const rows = await Promise.all(accounts.map(async (acc) => {
        if (acc.disabled === true) return buildAccountView(acc, null);
        try {
          const result = await fetchAccountInvite(service, acc, ctx);
          return buildAccountView(acc, result);
        } catch (err) {
          logger?.warn?.(`[checkin:events:qoder] ${acc?.name || 'account'} 邀请数据读取失败：${String(err?.message || err).slice(0, 160)}`);
          return buildAccountView(acc, { codeError: String(err?.message || err).slice(0, 160) });
        }
      }));
      return [{
        schema_version: 1,
        id: QODER_EVENT_ID,
        provider: 'qoder',
        provider_name: 'Qoder',
        brand: 'Qoder',
        icon: 'qoder',
        kind: 'invite',
        title: '邀请好友计划',
        subtitle: '专属邀请码、邀请关系与奖励进度',
        description: 'Qoder 账号的专属邀请码与邀请奖励统计；奖励明细与最新规则以 Qoder 官方活动页为准。',
        status: 'active',
        status_label: '进行中',
        status_tone: 'ok',
        window_text: '邀请活动 · 以 Qoder 官方活动页为准',
        reward_text: '邀请好友注册并完成任务，双方按活动规则获得奖励',
        metrics: [
          { label: '活动类型', value: '邀请返利' },
          { label: '账号专属码', value: '每账号独立生成' },
        ],
        rules: [
          { label: '专属邀请码', value: '每个 Qoder 账号拥有独立邀请码与邀请链接' },
          { label: '奖励统计', value: '展示累计邀请、成功邀请与累计奖励积分，明细以 Qoder 邀请页为准' },
          { label: '数据来源', value: 'Qoder 邀请接口实时读取，刷新不会修改邀请关系' },
        ],
        notice: '邀请码与奖励数据均为只读查询；奖励发放规则以 Qoder 官方活动页说明为准。',
        link: { label: '打开 Qoder 邀请活动页', url: 'https://qoder.com.cn/referral' },
        accounts: rows,
        actions: [],
        empty_text: '还没有 Qoder 账号。请先在「自动签到 → Qoder」添加或扫码登录账号，邀请码与奖励进度会自动汇总到这里。',
        updated_at: new Date(now()).toISOString(),
        source: 'Qoder 邀请接口',
      }];
    },
    async action({ event_id: eventId = '', action_id: actionId = '' } = {}) {
      if (String(eventId || '') !== QODER_EVENT_ID) throw Object.assign(new Error(`未知 Qoder 活动：${eventId}`), { statusCode: 404 });
      throw Object.assign(new Error(`Qoder 活动不支持该动作：${actionId}`), { statusCode: 400 });
    },
  };
}
