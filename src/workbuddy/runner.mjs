// WorkBuddy 单个账号签到执行器：令牌续期 → 状态查询 → 领取 → 幂等复查 → 落完整活动/余额快照。
// 只通过 WorkBuddy 官方接口行为模型工作；状态码统一映射成签到域状态。
import { WORKBUDDY_STATUS, productForRegion } from './constants.mjs';
import {
  WorkBuddyError, claimWorkBuddyCheckin, fetchWorkBuddyBalance, fetchWorkBuddyStatus, refreshWorkBuddyToken,
  fetchWorkBuddyAccounts,
} from './client.mjs';
import { localDateKey, localDateTimeString } from './time.mjs';

const REFRESH_LEAD_MS = 5 * 60 * 1000;

function resultOf(account, product, fields) {
  return {
    account: account.name,
    region: product.region,
    region_name: product.name,
    status: WORKBUDDY_STATUS.FAILED,
    message: '',
    credit: 0,
    streak_days: null,
    balance: null,
    today_checked_in: false,
    activity: null,
    balance_detail: null,
    refreshed: false,
    at: '',
    ...fields,
  };
}

function timeMs(value) {
  if (!value) return 0;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : 0;
}

function accessExpiresSoon(account, nowMs) {
  const exp = timeMs(account.access_expires_at);
  return exp > 0 && exp - nowMs <= REFRESH_LEAD_MS;
}

function refreshExpired(account, nowMs) {
  const exp = timeMs(account.refresh_expires_at);
  return exp > 0 && exp <= nowMs;
}

function persistFailureState(stateStore, account, { status, message, nowMs, timezone, balance = null, balanceDetail = null, activity = null, keepSuccess = true }) {
  stateStore.update(account.name, (prev) => ({
    ...prev,
    last_attempt: localDateTimeString(nowMs, timezone),
    last_status: status,
    last_message: message,
    last_balance: balance !== null && balance !== undefined ? balance : (prev.last_balance ?? null),
    last_balance_detail: balanceDetail !== null && balanceDetail !== undefined ? balanceDetail : (prev.last_balance_detail || null),
    last_activity: activity !== null && activity !== undefined ? activity : (prev.last_activity || null),
    last_success_date: keepSuccess ? (prev.last_success_date || '') : '',
    consecutive_failures: status === WORKBUDDY_STATUS.NO_ACTIVITY
      ? 0
      : Number(prev.consecutive_failures || 0) + 1,
  }));
}

function snapshotMessage(status, credit, { claimed = false } = {}) {
  const streak = Number(status?.streakDays || 0);
  const tail = streak > 0 ? `（连续 ${streak} 天）` : '';
  if (claimed) return `签到成功${credit > 0 ? ` +${credit} 积分` : ''}${tail}`;
  return `今日已签到${credit > 0 ? ` +${credit} 积分` : ''}${tail}`;
}

function activitySnapshot(status) {
  return {
    active: status.active === true,
    today_checked_in: status.todayCheckedIn === true,
    activity_name: status.activityName || '',
    theme_name: status.activityTheme || '',
    season: Number(status.season || 0),
    start_time: status.startTime || '',
    end_time: status.endTime || '',
    daily_credit: Number(status.dailyCredit || 0),
    today_credit: Number(status.todayCredit || 0),
    total_credits: Number(status.totalCredits || 0),
    cumulative_days: Number(status.cumulativeDays || 0),
    streak_days: Number(status.streakDays || 0),
    bonus_credit: Number(status.bonusCredit || 0),
    tomorrow_credit: Number(status.tomorrowCredit || 0),
    is_streak_day: status.isStreakDay === true,
    next_streak_day: Number(status.nextStreakDay || 0),
    streak_bonus_days: Number(status.streakBonusDays || 0),
    streak_bonus_credit: Number(status.streakBonusCredit || 0),
    week_checkin_days: Number(status.weekCheckinDays || 0),
    week_progress: Array.isArray(status.weekProgress) ? status.weekProgress.map(Boolean) : [],
    checkin_dates: Array.isArray(status.checkinDates) ? status.checkinDates.slice(-31) : [],
    claim_button_text: status.claimButtonText || '',
    action_button: status.actionButton || null,
  };
}

export async function executeWorkBuddyAccount({
  account, stateStore, log = null, fetchImpl = globalThis.fetch,
  nowMs = Date.now(), timezone = 'Asia/Shanghai', timeoutMs = 30000, dryRun = false,
  onCredentialUpdated = null, onAccountUpdated = null,
}) {
  const product = productForRegion(account.region);
  const today = localDateKey(nowMs, timezone);
  const at = localDateTimeString(nowMs, timezone);
  const working = { ...account };
  let refreshed = false;
  let refreshAttempted = false;

  const persistRefreshed = () => {
    try { onCredentialUpdated?.({ ...working }); } catch (err) {
      log?.warn?.(`[${working.name}] 回写续期令牌失败：${err?.message || err}`);
    }
  };

  const doRefresh = async () => {
    if (!working.refresh_token) {
      throw new WorkBuddyError('WORKBUDDY_NO_REFRESH', '访问令牌已失效且缺少刷新令牌，请重新登录');
    }
    if (refreshExpired(working, nowMs)) {
      throw new WorkBuddyError('WORKBUDDY_AUTH', '刷新令牌已过期，请重新登录');
    }
    refreshAttempted = true;
    const token = await refreshWorkBuddyToken(product, working, { fetchImpl, timeoutMs, nowMs });
    working.access_token = token.accessToken;
    if (token.refreshToken) working.refresh_token = token.refreshToken;
    if (token.domain) working.domain = token.domain;
    if (token.tokenType) working.token_type = token.tokenType;
    if (token.expiresAt) working.access_expires_at = token.expiresAt;
    if (token.refreshExpiresAt) working.refresh_expires_at = token.refreshExpiresAt;
    refreshed = true;
    persistRefreshed();
    log?.info?.(`[${working.name}] 访问令牌已自动续期`);
    return token;
  };

  const callWithRefresh = async (fn) => {
    try {
      return await fn(working);
    } catch (err) {
      if (err instanceof WorkBuddyError && err.code === 'WORKBUDDY_AUTH' && working.refresh_token && !refreshAttempted) {
        await doRefresh();
        return fn(working);
      }
      throw err;
    }
  };

  // 临近过期先主动续期，避免跑一半 401；续期网络异常时继续用旧令牌尝试。
  if (working.refresh_token && accessExpiresSoon(working, nowMs)) {
    try {
      await doRefresh();
    } catch (err) {
      if (err instanceof WorkBuddyError && err.code === 'WORKBUDDY_AUTH') {
        const message = err.message || '登录已失效，请重新登录';
        persistFailureState(stateStore, working, { status: WORKBUDDY_STATUS.NEEDS_LOGIN, message, nowMs, timezone });
        log?.warn?.(`[${working.name}] ${message}`);
        return resultOf(working, product, { status: WORKBUDDY_STATUS.NEEDS_LOGIN, message, at });
      }
      log?.warn?.(`[${working.name}] 令牌续期失败，继续尝试原令牌：${err?.message || err}`);
    }
  }

  // 旧版本保存的 OAuth 账号只有令牌，缺少账号类型/手机号/企业/头像：执行时按需用 /v2/plugin/accounts 补齐一次。
  if (!working.account_type || !working.phone_masked || !working.nickname) {
    try {
      const list = await callWithRefresh((cred) => fetchWorkBuddyAccounts(product, cred, { fetchImpl, timeoutMs }));
      const mine = (working.user_id && list.find((a) => a.userId === working.user_id && a.lastLogin))
        || (working.user_id && list.find((a) => a.userId === working.user_id))
        || list.find((a) => a.lastLogin)
        || list[0];
      if (mine) {
        const profile = {
          user_id: mine.userId || working.user_id,
          nickname: mine.nickname || working.nickname,
          enterprise_id: mine.enterpriseId || working.enterprise_id,
          enterprise_name: mine.enterpriseName || working.enterprise_name,
          account_type: mine.accountType || working.account_type,
          phone_masked: mine.phoneNumber || working.phone_masked,
          avatar_url: mine.avatarUrl || working.avatar_url,
          uin: mine.uin || working.uin,
          last_login: mine.lastLogin === true || working.last_login === true,
        };
        Object.assign(working, profile);
        try { onAccountUpdated?.({ ...working }); } catch (err) { log?.warn?.(`[${working.name}] 回写账号资料失败：${err?.message || err}`); }
        log?.info?.(`[${working.name}] 已补齐账号资料：${profile.account_type || '未知类型'}${profile.phone_masked ? ` · ${profile.phone_masked}` : ''}`);
      }
    } catch (err) {
      if (err instanceof WorkBuddyError && err.code === 'WORKBUDDY_AUTH') {
        // 交给后续正式请求统一走续期/重登判定。
      } else {
        log?.warn?.(`[${working.name}] 补齐账号资料失败，不影响签到：${err?.message || err}`);
      }
    }
  }

  let balance = null;
  try {
    balance = await callWithRefresh((cred) => fetchWorkBuddyBalance(product, cred, { fetchImpl, timeoutMs }));
  } catch (err) {
    if (err instanceof WorkBuddyError && err.code === 'WORKBUDDY_AUTH') {
      const message = err.message || '登录已失效，请重新登录';
      persistFailureState(stateStore, working, { status: WORKBUDDY_STATUS.NEEDS_LOGIN, message, nowMs, timezone });
      log?.warn?.(`[${working.name}] ${message}`);
      return resultOf(working, product, { status: WORKBUDDY_STATUS.NEEDS_LOGIN, message, at, refreshed });
    }
    log?.warn?.(`[${working.name}] 查询余额失败，不影响签到：${err?.message || err}`);
  }
  const balanceRemain = balance ? balance.remaining : null;
  const balanceDetail = balance || null;

  try {
    const status = await callWithRefresh((cred) => fetchWorkBuddyStatus(product, cred, { fetchImpl, timeoutMs }));
    const activity = activitySnapshot(status);
    if (status.inactive || !status.active) {
      const message = status.message || '当前没有可参与的签到活动';
      persistFailureState(stateStore, working, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, nowMs, timezone,
        balance: balanceRemain, balanceDetail, activity,
      });
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, balance: balanceRemain, balance_detail: balanceDetail,
        activity, at, refreshed,
      });
    }
    if (status.todayCheckedIn) {
      const credit = status.todayCredit || 0;
      const message = snapshotMessage(status, credit);
      const streakDays = Number(status.streakDays || 0) || null;
      stateStore.update(working.name, (prev) => {
        const firstToday = prev.last_success_date !== today;
        return {
          ...prev,
          last_attempt: at,
          last_status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
          last_message: message,
          last_success_date: today,
          last_reward: credit || prev.last_reward || 0,
          streak_days: streakDays,
          last_balance: balanceRemain ?? prev.last_balance ?? null,
          last_balance_detail: balanceDetail || prev.last_balance_detail || null,
          last_activity: activity,
          total_success: Number(prev.total_success || 0) + (firstToday ? 1 : 0),
          consecutive_failures: 0,
        };
      });
      log?.info?.(`[${working.name}] ${message}`);
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
        message,
        credit,
        streak_days: streakDays,
        balance: balanceRemain,
        balance_detail: balanceDetail,
        activity,
        today_checked_in: true,
        at,
        refreshed,
      });
    }
    if (dryRun) {
      const message = `可签到，今日奖励约 ${status.dailyCredit} 积分（未实际领取）`;
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.DRY_RUN,
        message,
        credit: status.dailyCredit,
        streak_days: Number(status.streakDays || 0) || null,
        balance: balanceRemain,
        balance_detail: balanceDetail,
        activity,
        at,
        refreshed,
      });
    }

    const claim = await callWithRefresh((cred) => claimWorkBuddyCheckin(product, cred, { fetchImpl, timeoutMs }));
    if (claim.state === 'inactive') {
      const message = claim.message || '当前账号没有领取资格';
      persistFailureState(stateStore, working, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, nowMs, timezone,
        balance: balanceRemain, balanceDetail, activity,
      });
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, balance: balanceRemain, balance_detail: balanceDetail,
        activity, at, refreshed,
      });
    }
    if (claim.state === 'already') {
      const credit = status.todayCredit || 0;
      const streakDays = Number(status.streakDays || 0) || null;
      const message = claim.message || snapshotMessage(status, credit);
      stateStore.update(working.name, (prev) => {
        const firstToday = prev.last_success_date !== today;
        return {
          ...prev,
          last_attempt: at,
          last_status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
          last_message: message,
          last_success_date: today,
          last_reward: credit || prev.last_reward || 0,
          streak_days: streakDays,
          last_balance: balanceRemain ?? prev.last_balance ?? null,
          last_balance_detail: balanceDetail || prev.last_balance_detail || null,
          last_activity: activity,
          total_success: Number(prev.total_success || 0) + (firstToday ? 1 : 0),
          consecutive_failures: 0,
        };
      });
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
        message,
        credit,
        streak_days: streakDays,
        balance: balanceRemain,
        balance_detail: balanceDetail,
        activity,
        today_checked_in: true,
        at,
        refreshed,
      });
    }

    // 幂等复查：领取接口返回成功后必须再查一次状态，确认 today_checked_in=true 才算完成。
    let verify;
    try {
      verify = await callWithRefresh((cred) => fetchWorkBuddyStatus(product, cred, { fetchImpl, timeoutMs }));
    } catch (err) {
      const message = `领取接口已返回成功，但复查状态失败：${err?.message || err}`;
      persistFailureState(stateStore, working, {
        status: WORKBUDDY_STATUS.FAILED, message, nowMs, timezone,
        balance: balanceRemain, balanceDetail, activity,
      });
      log?.warn?.(`[${working.name}] ${message}`);
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.FAILED, message, credit: claim.credit || 0, balance: balanceRemain,
        balance_detail: balanceDetail, activity, at, refreshed,
      });
    }
    const verifyActivity = activitySnapshot(verify);
    if (!verify.todayCheckedIn) {
      const message = '领取接口已返回成功，但复查状态仍未签到，将在下一轮重试';
      persistFailureState(stateStore, working, {
        status: WORKBUDDY_STATUS.FAILED, message, nowMs, timezone,
        balance: balanceRemain, balanceDetail, activity: verifyActivity,
      });
      log?.warn?.(`[${working.name}] ${message}`);
      return resultOf(working, product, {
        status: WORKBUDDY_STATUS.FAILED, message, credit: claim.credit || 0, balance: balanceRemain,
        balance_detail: balanceDetail, activity: verifyActivity, at, refreshed,
      });
    }
    const credit = claim.credit || verify.todayCredit || 0;
    const streakDays = Number(verify.streakDays || claim.streakDays || 0) || null;
    const message = snapshotMessage(verify, credit, { claimed: true });
    stateStore.update(working.name, (prev) => {
      const firstToday = prev.last_success_date !== today;
      return {
        ...prev,
        last_attempt: at,
        last_status: WORKBUDDY_STATUS.CLAIMED,
        last_message: message,
        last_success_date: today,
        last_reward: credit,
        streak_days: streakDays,
        last_balance: balanceRemain ?? prev.last_balance ?? null,
        last_balance_detail: balanceDetail || prev.last_balance_detail || null,
        last_activity: verifyActivity,
        total_success: Number(prev.total_success || 0) + (firstToday ? 1 : 0),
        consecutive_failures: 0,
      };
    });
    log?.info?.(`[${working.name}] ${message}`);
    return resultOf(working, product, {
      status: WORKBUDDY_STATUS.CLAIMED,
      message,
      credit,
      streak_days: streakDays,
      balance: balanceRemain,
      balance_detail: balanceDetail,
      activity: verifyActivity,
      today_checked_in: true,
      at,
      refreshed,
    });
  } catch (err) {
    const authError = err instanceof WorkBuddyError && err.code === 'WORKBUDDY_AUTH';
    const status = authError ? WORKBUDDY_STATUS.NEEDS_LOGIN : WORKBUDDY_STATUS.FAILED;
    const message = err?.message || String(err);
    persistFailureState(stateStore, working, {
      status, message, nowMs, timezone, balance: balanceRemain, balanceDetail,
    });
    log?.warn?.(`[${working.name}] ${message}`);
    return resultOf(working, product, {
      status, message, balance: balanceRemain, balance_detail: balanceDetail, at, refreshed,
    });
  }
}
