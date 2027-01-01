// 豆包「小豆邀请」活动适配器：把账号池账号的小豆邀请码/奖励摘要映射为通用活动视图。
// 只允许通过活动中心契约输出，豆包签到页本身不硬编码任何邀请逻辑。
import { fetchXiaodouInvite, redeemXiaodouInvite } from '../../../cloud/account-invite.mjs';
import { formatInt } from '../format.mjs';

export const XIAODOU_EVENT_ID = 'xiaodou-invite';
// 2027-01-02 通过官方 invite_code/info 接口校验多个有效邀请码，expire_at 均为 1830182399；
// 换算为北京时间 2027-12-30 23:59:59。create 接口本身不返回活动结束时间，因此按“邀请码有效期”展示。
export const XIAODOU_INVITE_EXPIRE_TEXT = '2027-12-30 23:59（北京时间）';
export const XIAODOU_OFFICIAL_PAGE_URL = 'https://www.doubao.com/xiaodou/';

export const XIAODOU_EVENT_RULES = Object.freeze([
  Object.freeze({ label: '新用户额度', value: '新用户通过小豆邀请码登录，可获得 7,200 小豆体验额度' }),
  Object.freeze({ label: '邀请人奖励', value: '每成功邀请 1 位好友，获得 2,400 小豆额度' }),
  Object.freeze({ label: '奖励机会', value: '每位用户最多 3 次邀请奖励机会' }),
  Object.freeze({ label: '邀请码', value: '由小豆活动接口按账号读取/生成，有效期以接口返回为准' }),
  Object.freeze({ label: '邀请码兑换', value: '未参与活动的账号可粘贴 6 位邀请码或分享链接完成兑换，兑换后刷新资格与邀请码状态' }),
  Object.freeze({ label: '邀请码有效期', value: '官方 invite_code/info 接口对有效邀请码返回 expire_at=2027-12-30 23:59:59（北京时间）' }),
]);

function buildRedeemAction() {
  return {
    id: 'redeem',
    label: '填写邀请码',
    kind: 'primary',
    input: {
      label: '小豆邀请码',
      placeholder: '粘贴 6 位邀请码或活动分享链接',
      message: '将使用该邀请码为当前账号完成小豆活动兑换，兑换成功后自动刷新活动状态',
      maxLength: 200,
    },
  };
}

function buildGenerateAction() {
  return {
    id: 'generate', label: '生成邀请码', kind: 'default',
    confirm: '向小豆活动接口生成该账号的邀请码，确认继续？',
  };
}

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
  if (Number.isFinite(invite?.total_granted_points) && Number.isFinite(invite?.points_per_invite) && invite.points_per_invite > 0) {
    const used = Math.round(invite.total_granted_points / invite.points_per_invite);
    items.push({ label: '已邀请', value: `${formatInt(used)} 人` });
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
    const exhausted = Number.isFinite(invite.remain) && invite.remain <= 0;
    return {
      id, name,
      label: exhausted ? '名额已用完' : '可邀请',
      meta,
      status: exhausted ? 'exhausted' : 'active',
      status_label: exhausted ? '名额已用完' : '可邀请',
      status_tone: exhausted ? 'warn' : 'ok',
      code: invite.code, code_label: '邀请码', code_expires_at: invite.expire_at || '',
      link: invite.share_url ? { label: '打开分享页', url: invite.share_url } : null,
      metrics: baseMetrics(invite),
      note: invite.share_text || invite.share_subtitle
        || (exhausted && invite.code_available ? '官方接口仍保留该账号的历史邀请码，但邀请名额已用完' : ''),
      disabled: false, actions: [],
    };
  }
  if (result?.restricted && result.invite) {
    const invite = result.invite;
    const exhausted = Number.isFinite(invite.remain) && invite.remain <= 0;
    const invited = Number.isFinite(invite.total_granted_points) && Number.isFinite(invite.points_per_invite) && invite.points_per_invite > 0
      ? Math.round(invite.total_granted_points / invite.points_per_invite) : null;
    return {
      id, name,
      label: exhausted ? '名额已用完' : '已参与活动',
      meta,
      status: exhausted ? 'exhausted' : 'restricted',
      status_label: exhausted ? '名额已用完' : '已参与活动',
      status_tone: 'warn',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: baseMetrics(invite),
      note: exhausted
        ? `官方接口返回邀请名额已用完（${invite.result_code || 'INVITE_CODE_EXHAUSTED'}）；该账号${invited !== null ? `已邀请 ${invited} 人，` : ''}当前无可邀请名额`
        : (invite.result_code === 'RISK_REJECTED'
          ? '官方接口风控拒绝（RISK_REJECTED），请稍后刷新重试或核对账号登录态与设备身份'
          : `官方接口未下发邀请码（${invite.result_code || 'INVITATION_DISABLED'}）；账号当前有 ${formatInt(invite.remain ?? 0)}/${formatInt(invite.max_uses ?? 0)} 次邀请机会`),
      disabled: false, actions: [],
    };
  }
  if (result?.unavailable) {
    const notEligible = result.reason === 'not_eligible';
    return {
      id, name,
      label: notEligible ? '暂无资格' : '暂无邀请码',
      meta,
      status: 'no_code',
      status_label: notEligible ? '暂无资格' : '暂无邀请码',
      status_tone: 'warn',
      code: '', code_label: '邀请码', code_expires_at: '', link: null,
      metrics: [
        { label: '当前邀请码', value: notEligible ? '未开通活动' : '未生成' },
        { label: '每邀奖励', value: '2,400 小豆' },
        { label: '奖励机会', value: '最多 3 次' },
      ],
      note: result.message || (notEligible ? '该账号暂无小豆邀请活动资格，可填写邀请码完成兑换' : '当前账号暂无有效邀请码'),
      disabled: false,
      actions: notEligible ? [buildRedeemAction()] : [buildRedeemAction(), buildGenerateAction()],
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
          return buildAccountView(account, {
            ok: res.unavailable !== true && res.restricted !== true,
            unavailable: res.unavailable === true && res.restricted !== true,
            restricted: res.restricted === true,
            reason: res.reason || '',
            invite: res.invite,
            message: res.message,
          });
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
        description: '豆包账号池的小豆邀请码与奖励进度。默认只读查询官方接口；未参与账号可填写邀请码完成兑换；已参与但接口不再下发邀请码的账号展示邀请进度。',
        status: 'active',
        status_label: '限时活动',
        status_tone: 'warn',
        window_text: `限时活动 · 邀请码有效期至 ${XIAODOU_INVITE_EXPIRE_TEXT}`,
        reward_text: '新用户 7,200 小豆 · 每成功邀请 1 人 2,400 小豆 · 最多 3 次机会',
        metrics: [
          { label: '新用户额度', value: '7,200 小豆' },
          { label: '每邀奖励', value: '2,400 小豆' },
          { label: '奖励机会', value: '最多 3 次' },
        ],
        rules: XIAODOU_EVENT_RULES.map((rule) => ({ ...rule })),
        notice: '默认只读查询官方接口；未参与账号可点击“填写邀请码”粘贴邀请码兑换后刷新；仅显示“生成邀请码”的账号会调用生成接口。',
        link: { label: '了解小豆', url: XIAODOU_OFFICIAL_PAGE_URL },
        accounts: rows,
        actions: [],
        empty_text: '还没有豆包账号。请先在「账号池」添加或扫码登录豆包账号，小豆邀请码会自动汇总到这里。',
        updated_at: new Date(now()).toISOString(),
        source: '豆包小豆邀请活动接口',
      }];
    },
    async action({ event_id: eventId = '', action_id: actionId = '', account_id: accountId = '', input = undefined, code = undefined } = {}) {
      if (String(eventId || '') !== XIAODOU_EVENT_ID) throw Object.assign(new Error(`未知豆包活动：${eventId}`), { statusCode: 404 });
      const normalizedActionId = String(actionId || '').trim();
      if (normalizedActionId !== 'generate' && normalizedActionId !== 'redeem') {
        throw Object.assign(new Error(`未知活动动作：${actionId}`), { statusCode: 400 });
      }
      const target = String(accountId || '').trim();
      const account = bound.store?.resolveAccountRef?.(target) || bound.store?.getAccount?.(target);
      if (!account) throw Object.assign(new Error(`未找到豆包账号：${target}`), { statusCode: 404 });
      if (account.enabled === false) throw Object.assign(new Error(`账号已停用，无法${normalizedActionId === 'redeem' ? '兑换邀请码' : '生成邀请码'}`), { statusCode: 400 });
      if (normalizedActionId === 'redeem') {
        const redeemInput = input !== undefined ? input : code;
        try {
          const res = await redeemXiaodouInvite(account, redeemInput, { fetchImpl });
          return {
            ok: true,
            message: res.message && res.message !== '邀请码兑换成功' ? `邀请码兑换成功：${res.message}` : '邀请码兑换成功，活动状态已刷新',
            account_id: account.id,
            event_id: XIAODOU_EVENT_ID,
            action_id: 'redeem',
          };
        } catch (err) {
          throw Object.assign(new Error(String(err?.message || err)), { statusCode: 400 });
        }
      }
      const res = await fetchXiaodouInvite(account, { fetchImpl, getOnly: false });
      if (res.unavailable || !res.invite?.code) {
        throw Object.assign(new Error(res.message || '当前账号暂无法生成邀请码'), { statusCode: 400 });
      }
      return { ok: true, message: '邀请码已生成', account_id: account.id, event_id: XIAODOU_EVENT_ID, action_id: 'generate' };
    },
  };
  return service;
}
