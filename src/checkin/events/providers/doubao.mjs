// 豆包「小豆邀请」活动适配器：把账号池账号的小豆邀请码/奖励摘要映射为通用活动视图。
// 只允许通过活动中心契约输出，豆包签到页本身不硬编码任何邀请逻辑。
import { fetchXiaodouInvite } from '../../../cloud/account-invite.mjs';
import { formatInt } from '../format.mjs';

export const XIAODOU_EVENT_ID = 'xiaodou-invite';

export const XIAODOU_EVENT_RULES = Object.freeze([
  Object.freeze({ label: '新用户额度', value: '新用户通过小豆邀请码登录，可获得 7,200 小豆体验额度' }),
  Object.freeze({ label: '邀请人奖励', value: '每成功邀请 1 位好友，获得 2,400 小豆额度' }),
  Object.freeze({ label: '奖励机会', value: '每位用户最多 3 次邀请奖励机会' }),
  Object.freeze({ label: '邀请码', value: '由小豆活动接口按账号读取/生成，有效期以接口返回为准' }),
]);

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function accountLabel(account) {
  return String(account?.label || account?.nickname || account?.id || '豆包账号');
}

function accountMeta(account) {
  const profile = String(account?.profile || account?.identity?.profile || '').trim();
  const surface = String(account?.identity?.surface || account?.surface || '').trim();
  return [profile, surface].filter(Boolean).join(' · ');
}

function baseMetrics(invite) {
  const perInvite = invite?.points_per_invite ?? 2400;
  const total = invite?.total_granted_points ?? 0;
  const items = [
    { label: '每邀奖励', value: `${formatInt(perInvite)} 小豆` },
    { label: '已获奖励', value: `${formatInt(total)} 小豆` },
  ];
  if (Number.isFinite(invite?.remain) && Number.isFinite(invite?.max_uses)) {
    items.unshift({ label: '剩余次数', value: `${formatInt(invite.remain)}/${formatInt(invite.max_uses)}` });
  }
  return items;
}

function buildAccountView(account, result) {
  const id = String(account?.id || '');
  const name = accountLabel(account);
  const meta = accountMeta(account);
  if (account?.enabled === false) {
    return {
      id, name, label: '已停用', meta, status: 'disabled', status_label: '已停用', status_tone: '',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: [{ label: '当前邀请码', value: '已停用，不读取活动数据' }],
      note: '启用账号后可查看小豆邀请码与奖励进度',
      disabled: true, actions: [],
    };
  }
  if (result?.ok && result.invite) {
    const invite = result.invite;
    return {
      id, name, label: '可邀请', meta, status: 'active', status_label: '可邀请', status_tone: 'ok',
      code: invite.code, code_label: '邀请码', code_expires_at: invite.expire_at || '',
      link: invite.share_url ? { label: '打开分享页', url: invite.share_url } : null,
      metrics: baseMetrics(invite),
      note: invite.share_text || invite.share_subtitle || '',
      disabled: false, actions: [],
    };
  }
  if (result?.unavailable) {
    return {
      id, name, label: '待生成', meta, status: 'no_code', status_label: '待生成', status_tone: 'warn',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: [
        { label: '当前邀请码', value: '未生成' },
        { label: '每邀奖励', value: '2,400 小豆' },
        { label: '奖励机会', value: '最多 3 次' },
      ],
      note: result.message || '当前账号暂无有效邀请码，可点击“生成邀请码”向活动接口申请',
      disabled: false,
      actions: [{
        id: 'generate', label: '生成邀请码', kind: 'primary',
        confirm: '向小豆活动接口生成该账号的邀请码，确认继续？',
      }],
    };
  }
  return {
    id, name, label: '读取失败', meta, status: 'error', status_label: '读取失败', status_tone: 'danger',
    code: '', code_label: '邀请码', code_expires_at: '', link: null,
    metrics: [{ label: '活动状态', value: '邀请数据读取失败' }],
    note: result?.message || '小豆邀请接口读取失败，请稍后刷新重试',
    disabled: false, actions: [],
  };
}

export function createDoubaoEvents({ store = null, fetchImpl = globalThis.fetch, logger = console, now = Date.now } = {}) {
  let bound = { store };
  const service = {
    bind(runtime = {}) {
      if (runtime.store) bound.store = runtime.store;
      return service;
    },
    async list() {
      const summaries = bound.store?.listAccounts?.() || [];
      const fullAccounts = summaries.map((summary) => bound.store?.getAccount?.(summary.id) || summary);
      const rows = await Promise.all(fullAccounts.map(async (account) => {
        if (account?.enabled === false) return buildAccountView(account, null);
        try {
          const res = await fetchXiaodouInvite(account, { fetchImpl, getOnly: true });
          return buildAccountView(account, { ok: res.unavailable !== true, unavailable: res.unavailable === true, invite: res.invite, message: res.message });
        } catch (err) {
          logger?.warn?.(`[checkin:events:doubao] ${account?.id || 'account'} 小豆邀请读取失败：${String(err?.message || err).slice(0, 160)}`);
          return buildAccountView(account, { ok: false, message: String(err?.message || err).slice(0, 160) });
        }
      }));
      return [{
        schema_version: 1,
        id: XIAODOU_EVENT_ID,
        provider: 'doubao',
        provider_name: '豆包',
        brand: '豆包',
        icon: 'doubao',
        kind: 'limited',
        title: '小豆邀请',
        subtitle: '新用户 7,200 小豆 · 每邀 2,400 小豆 · 最多 3 次机会',
        description: '豆包账号池的小豆邀请码与奖励进度。只读刷新不会自动生成邀请码，需要时在每个账号行点击“生成邀请码”。',
        status: 'active',
        status_label: '限时活动',
        status_tone: 'warn',
        window_text: '限时活动 · 以活动接口返回状态为准',
        reward_text: '新用户 7,200 小豆 · 每成功邀请 1 人 2,400 小豆 · 最多 3 次机会',
        metrics: [
          { label: '新用户额度', value: '7,200 小豆' },
          { label: '每邀奖励', value: '2,400 小豆' },
          { label: '奖励机会', value: '最多 3 次' },
        ],
        rules: XIAODOU_EVENT_RULES.map((rule) => ({ ...rule })),
        notice: '默认只读查询现成邀请码，不自动调用生成接口；点击“生成邀请码”才会向小豆活动接口申请新码。',
        link: { label: '打开豆包活动页', url: 'https://activity.doubao.com/' },
        accounts: rows,
        actions: [],
        empty_text: '还没有豆包账号。请先在「账号池」添加或扫码登录豆包账号，小豆邀请码会自动汇总到这里。',
        updated_at: new Date(now()).toISOString(),
        source: '豆包小豆邀请活动接口',
      }];
    },
    async action({ event_id: eventId = '', action_id: actionId = '', account_id: accountId = '' } = {}) {
      if (String(eventId || '') !== XIAODOU_EVENT_ID) throw Object.assign(new Error(`未知豆包活动：${eventId}`), { statusCode: 404 });
      if (String(actionId || '') !== 'generate') throw Object.assign(new Error(`未知活动动作：${actionId}`), { statusCode: 400 });
      const target = String(accountId || '').trim();
      const account = bound.store?.resolveAccountRef?.(target) || bound.store?.getAccount?.(target);
      if (!account) throw Object.assign(new Error(`未找到豆包账号：${target}`), { statusCode: 404 });
      if (account.enabled === false) throw Object.assign(new Error('账号已停用，无法生成邀请码'), { statusCode: 400 });
      const res = await fetchXiaodouInvite(account, { fetchImpl, getOnly: false });
      if (res.unavailable || !res.invite?.code) {
        throw Object.assign(new Error(res.message || '当前账号暂无法生成邀请码'), { statusCode: 400 });
      }
      return { ok: true, message: '邀请码已生成', account_id: account.id, event_id: XIAODOU_EVENT_ID, action_id: 'generate' };
    },
  };
  return service;
}
