// WorkBuddy 单个账号签到执行器：状态查询 → 领取 → 幂等复查，并落状态快照。
// 只通过 WorkBuddy 官方签到接口行为模型工作；状态码统一映射成签到域状态。
import { WORKBUDDY_STATUS, productForRegion } from './constants.mjs';
import {
  WorkBuddyError, claimWorkBuddyCheckin, fetchWorkBuddyBalance, fetchWorkBuddyStatus,
} from './client.mjs';
import { localDateKey, localDateTimeString } from './time.mjs';

function resultOf(account, product, fields) {
  return {
    account: account.name,
    region: product.id === 'codebuddy' ? 'cn' : 'intl',
    region_name: product.name,
    status: WORKBUDDY_STATUS.FAILED,
    message: '',
    credit: 0,
    streak_days: null,
    balance: null,
    today_checked_in: false,
    at: '',
    ...fields,
  };
}

function persistFailureState(stateStore, account, { status, message, today, nowMs, timezone, balance = null, keepSuccess = true }) {
  stateStore.update(account.name, (prev) => ({
    ...prev,
    last_attempt: localDateTimeString(nowMs, timezone),
    last_status: status,
    last_message: message,
    last_balance: balance !== null && balance !== undefined ? balance : (prev.last_balance ?? null),
    last_success_date: keepSuccess ? (prev.last_success_date || '') : '',
    consecutive_failures: status === WORKBUDDY_STATUS.NO_ACTIVITY
      ? 0
      : Number(prev.consecutive_failures || 0) + 1,
  }));
}

export async function executeWorkBuddyAccount({
  account, stateStore, log = null, fetchImpl = globalThis.fetch,
  nowMs = Date.now(), timezone = 'Asia/Shanghai', timeoutMs = 30000, dryRun = false,
}) {
  const product = productForRegion(account.region);
  const today = localDateKey(nowMs, timezone);
  const at = localDateTimeString(nowMs, timezone);
  let balance = null;
  try {
    balance = await fetchWorkBuddyBalance(product, account, { fetchImpl, timeoutMs });
  } catch (err) {
    if (err?.code === 'WORKBUDDY_AUTH') {
      const message = err.message || '登录已失效，请重新登录';
      persistFailureState(stateStore, account, { status: WORKBUDDY_STATUS.NEEDS_LOGIN, message, today, nowMs, timezone });
      log?.warn?.(`[${account.name}] ${message}`);
      return resultOf(account, product, { status: WORKBUDDY_STATUS.NEEDS_LOGIN, message, at });
    }
    log?.warn?.(`[${account.name}] 查询余额失败，不影响签到：${err?.message || err}`);
  }
  const balanceRemain = balance ? balance.remaining : null;

  try {
    const status = await fetchWorkBuddyStatus(product, account, { fetchImpl, timeoutMs });
    if (status.inactive || !status.active) {
      const message = status.message || '当前没有可参与的签到活动';
      persistFailureState(stateStore, account, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, today, nowMs, timezone, balance: balanceRemain,
      });
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, balance: balanceRemain, at,
      });
    }
    if (status.todayCheckedIn) {
      const message = `今日已签到（连续 ${status.streakDays} 天）`;
      const credit = status.todayCredit || 0;
      stateStore.update(account.name, (prev) => {
        const firstToday = prev.last_success_date !== today;
        return {
          ...prev,
          last_attempt: at,
          last_status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
          last_message: message,
          last_success_date: today,
          last_reward: credit || prev.last_reward || 0,
          streak_days: status.streakDays,
          last_balance: balanceRemain ?? prev.last_balance ?? null,
          total_success: Number(prev.total_success || 0) + (firstToday ? 1 : 0),
          consecutive_failures: 0,
        };
      });
      log?.info?.(`[${account.name}] ${message}`);
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
        message,
        credit,
        streak_days: status.streakDays,
        balance: balanceRemain,
        today_checked_in: true,
        at,
      });
    }
    if (dryRun) {
      const message = `可签到，今日奖励约 ${status.dailyCredit} 积分（未实际领取）`;
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.DRY_RUN,
        message,
        credit: status.dailyCredit,
        streak_days: status.streakDays,
        balance: balanceRemain,
        at,
      });
    }

    const claim = await claimWorkBuddyCheckin(product, account, { fetchImpl, timeoutMs });
    if (claim.state === 'inactive') {
      const message = claim.message || '当前账号没有领取资格';
      persistFailureState(stateStore, account, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, today, nowMs, timezone, balance: balanceRemain,
      });
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.NO_ACTIVITY, message, balance: balanceRemain, at,
      });
    }
    if (claim.state === 'already') {
      const message = claim.message || '今天已签到';
      stateStore.update(account.name, (prev) => {
        const firstToday = prev.last_success_date !== today;
        return {
          ...prev,
          last_attempt: at,
          last_status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
          last_message: message,
          last_success_date: today,
          last_reward: status.todayCredit || prev.last_reward || 0,
          streak_days: status.streakDays || prev.streak_days || null,
          last_balance: balanceRemain ?? prev.last_balance ?? null,
          total_success: Number(prev.total_success || 0) + (firstToday ? 1 : 0),
          consecutive_failures: 0,
        };
      });
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.ALREADY_CLAIMED,
        message,
        credit: status.todayCredit || 0,
        streak_days: status.streakDays || null,
        balance: balanceRemain,
        today_checked_in: true,
        at,
      });
    }

    // 幂等复查：领取接口返回成功后必须再查一次状态，确认 today_checked_in=true 才算完成。
    let verify;
    try {
      verify = await fetchWorkBuddyStatus(product, account, { fetchImpl, timeoutMs });
    } catch (err) {
      const message = `领取接口已返回成功，但复查状态失败：${err?.message || err}`;
      persistFailureState(stateStore, account, {
        status: WORKBUDDY_STATUS.FAILED, message, today, nowMs, timezone, balance: balanceRemain,
      });
      log?.warn?.(`[${account.name}] ${message}`);
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.FAILED, message, credit: claim.credit || 0, balance: balanceRemain, at,
      });
    }
    if (!verify.todayCheckedIn) {
      const message = '领取接口已返回成功，但复查状态仍未签到，将在下一轮重试';
      persistFailureState(stateStore, account, {
        status: WORKBUDDY_STATUS.FAILED, message, today, nowMs, timezone, balance: balanceRemain,
      });
      log?.warn?.(`[${account.name}] ${message}`);
      return resultOf(account, product, {
        status: WORKBUDDY_STATUS.FAILED, message, credit: claim.credit || 0, balance: balanceRemain, at,
      });
    }
    const credit = claim.credit || verify.todayCredit || 0;
    const streakDays = verify.streakDays || claim.streakDays || 0;
    const message = `签到成功 +${credit} 积分（连续 ${streakDays} 天）`;
    stateStore.update(account.name, (prev) => {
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
        total_success: Number(prev.total_success || 0) + (firstToday ? 1 : 0),
        consecutive_failures: 0,
      };
    });
    log?.info?.(`[${account.name}] ${message}`);
    return resultOf(account, product, {
      status: WORKBUDDY_STATUS.CLAIMED,
      message,
      credit,
      streak_days: streakDays,
      balance: balanceRemain,
      today_checked_in: true,
      at,
    });
  } catch (err) {
    const authError = err instanceof WorkBuddyError && err.code === 'WORKBUDDY_AUTH';
    const status = authError ? WORKBUDDY_STATUS.NEEDS_LOGIN : WORKBUDDY_STATUS.FAILED;
    const message = err?.message || String(err);
    persistFailureState(stateStore, account, {
      status, message, today, nowMs, timezone, balance: balanceRemain,
    });
    log?.warn?.(`[${account.name}] ${message}`);
    return resultOf(account, product, {
      status, message, balance: balanceRemain, at,
    });
  }
}
