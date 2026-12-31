// 自动签到状态推导：账号卡片、用量弹窗与风控视图共用的纯逻辑。
  function deriveCheckin(a) {
    const o = a?.quotaOverview || null;
    const ck = o?.checkin || null;
    const auto = o?.checkinAuto || null;
    const pending = o?.checkinPending === true;
    const pausedReason = o?.checkinPausedReason || '';
    const nextAttemptAt = auto?.nextAttemptAt || o?.checkinNextAttemptAt || '';
    const rewardAmount = auto?.rewardAmount ?? ck?.rewardAmount ?? null;
    const continuousDays = ck?.continuousDays ?? null;
    const totalRewardAmount = ck?.totalRewardAmount ?? null;
    const at = auto?.at || o?.fetchedAt || '';
    const reason = auto?.reason || pausedReason || '';
    const error = auto?.error || ck?.error || '';
    const reasonLabels = { account_cooling: '账号冷却中', checkin_driver_unavailable: '脱机签到未启用', checkin_inflight: '读取中' };
    const state = {
      o, ck, auto, pending, pausedReason, nextAttemptAt, rewardAmount, continuousDays,
      totalRewardAmount, at, reason, error, reasonLabel: reason ? (reasonLabels[reason] || reason) : '',
      status: 'unknown', pillText: '等待读取签到状态', pillTitle: '',
      noTask: ck?.noTask === true, authInvalid: ck?.authInvalid === true,
      claimable: ck?.claimable === true ? true : (ck?.claimable === false ? false : null),
    };
    const autoState = auto?.state || '';
    const claimableKnown = ck?.ok === true && ck?.checkedInToday !== true && !state.noTask && !state.authInvalid;
    if (autoState === 'no_activity' || ck?.noTask === true) {
      state.status = 'none'; state.pillText = '无签到活动';
    } else if (ck?.checkedInToday === true || autoState === 'already' || auto?.ok === true) {
      state.status = 'done';
      state.pillText = '今日已签到' + (continuousDays ? ' · 连续' + continuousDays + '天' : '');
    } else if (autoState === 'auth_invalid' || ck?.authInvalid === true) {
      state.status = 'error'; state.pillText = '登录态失效'; state.pillTitle = error || '请重新扫码续期恢复登录态';
    } else if (autoState === 'driver_unavailable') {
      state.status = 'error'; state.pillText = '脱机签到未启用';
      state.pillTitle = error || '纯 HTTP 脱机签到驱动未启用，无法自动领取';
    } else if (autoState === 'claim_rejected') {
      state.status = 'error'; state.pillText = '签到提交被拒';
      state.pillTitle = [error || '上游拒绝了本次签到提交', '今日不再重试，明天自动重试'].join(' · ');
    } else if (autoState === 'claim_capped') {
      state.status = 'todo'; state.pillText = '今日提交已达上限';
      state.pillTitle = [error || '今日签到提交已达 2 次上限，明天自动重试', nextAttemptAt ? '下次自动检查：' + new Date(nextAttemptAt).toLocaleString() : ''].filter(Boolean).join(' · ');
    } else if (autoState === 'failed') {
      state.status = 'error'; state.pillText = '签到失败 · 待重试';
      state.pillTitle = [error || '签到失败', nextAttemptAt ? '下次重试：' + new Date(nextAttemptAt).toLocaleString() : ''].filter(Boolean).join(' · ');
    } else if (pending || autoState === 'paused') {
      state.status = 'todo';
      const reasonMap = { account_cooling: '账号冷却中 · 稍后重试', checkin_driver_unavailable: '脱机签到未启用', checkin_inflight: '读取中' };
      state.pillText = reasonMap[reason] || '状态未确认 · 稍后重试';
      state.pillTitle = [reason, nextAttemptAt ? '下次重试：' + new Date(nextAttemptAt).toLocaleString() : ''].filter(Boolean).join(' · ');
    } else if (claimableKnown && state.claimable === true) {
      state.status = 'claimable';
      state.pillText = '今日可签 · 待自动领取';
      state.pillTitle = '后台会用纯 HTTP 脱机签名自动签到，无需打开客户端手动点';
    } else if (claimableKnown && (state.claimable === false || autoState === 'unavailable')) {
      state.status = 'none'; state.pillText = '今日暂不可领';
      state.pillTitle = '接口返回今天没有「立即签到」按钮（活动未开放或暂不可领）';
    } else if (ck && ck.ok !== true) {
      state.status = 'error'; state.pillText = '签到状态读取失败';
      state.pillTitle = [error || '暂时无法读取签到状态', nextAttemptAt ? '下次重试：' + new Date(nextAttemptAt).toLocaleString() : ''].filter(Boolean).join(' · ');
    } else if (ck?.ok === true) {
      state.status = 'none'; state.pillText = '今日未签到 · 暂不可领';
      state.pillTitle = '详情里今天没有可领取的签到按钮';
    } else {
      state.status = 'unknown'; state.pillText = '等待读取签到状态'; state.pillTitle = '点账号右上角刷新，或等后台自动读取';
    }
    return state;
  }

  function quotaOverviewParts(a) {
    const o = a?.quotaOverview || null;
    const quotaOk = o?.quotaOk === true && o.totalRemaining != null;
    const c = deriveCheckin(a);
    return {
      o, quotaOk, total: quotaOk ? o.totalRemaining : null,
      summaries: quotaOk ? (o.summaries || []) : [], planName: o?.planName || '',
      ...c,
    };
  }


export { deriveCheckin, quotaOverviewParts };
