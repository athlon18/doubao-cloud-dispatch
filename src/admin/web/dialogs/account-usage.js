// 账号用量弹窗：积分、签到与 Token 消耗明细，以及立即签到操作。
import { $, api, esc, icon, toast, showToastError, fmtInt, fmtTime, fmtDuration, state, loadTab } from '../core/shared.js';
import { deriveCheckin } from '../core/checkin.js';

  // ---- account usage dialog (quota + token) ----
  const accountUsageDialog = $('#accountUsageDialog');
  const usageDialogState = { accountId: '', data: null };

  function quotaBarClass(pct) {
    const p = Number(pct) || 0;
    if (p >= 90) return 'danger';
    if (p >= 70) return 'warn';
    return '';
  }

  function usageQuotaHtml(quota, checkin, account, overview) {
    if (!quota || !quota.ok) {
      return `<div class="usage-section">
        <div class="usage-section-head"><div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div></div>
        <div class="alert warn">暂时无法读取上游额度：${esc(quota?.error || '未知错误')}。可点「刷新」重试；若持续失败请检查账号登录态是否有效。</div>
      </div>` + usageCheckinHtml(checkin, account, overview);
    }
    const sub = quota.subscription || {};
    const balance = quota.balance || null;
    const totals = quota.totals || {};
    const statusBadge = quota.hasActiveSubscription ? '<span class="badge ok">生效中</span>' : '<span class="badge">未订阅</span>';
    const trialBadge = sub.isTrialing ? '<span class="badge warn">体验期</span>' : '';
    const planTitle = esc(sub.shortName || sub.productName || '未识别套餐');
    const planMeta = [
      sub.productName && sub.productName !== sub.shortName ? esc(sub.productName) : '',
      sub.price ? '套餐价 ' + esc(sub.price) : '',
      sub.trialPrice ? '体验价 ' + esc(sub.trialPrice) : '',
    ].filter(Boolean).join(' · ');
    const period = sub.isTrialing && sub.trialEndTime
      ? '体验结束 ' + fmtTime(sub.trialEndTime)
      : (sub.endTime ? '到期 ' + fmtTime(sub.endTime) : '—');
    const totalRemaining = balance && balance.totalRemaining != null ? balance.totalRemaining : totals.remainingAmount;
    const heroHtml = totalRemaining != null ? `<div class="quota-hero">
      <div><div class="k">可用额度</div><div class="v">${fmtInt(totalRemaining)}<small>积分</small></div>${balance && balance.totalAmount != null ? `<div class="muted small" style="margin-top:3px">总计 ${fmtInt(balance.totalAmount)} · 已用 ${fmtInt(balance.usedAmount)}</div>` : ''}</div>
      <div class="quota-pills">${(balance?.summaries || []).map((sm) => `<span class="quota-pill">${esc(sm.title)}<b>${fmtInt(sm.remainingAmount)}</b></span>`).join('')}</div>
    </div>` : '';
    const balanceItemsHtml = balance && Array.isArray(balance.groups) && balance.groups.length ? `<div class="quota-balance-list">${balance.groups.map((g) => g.items.map((it) => {
      const amt = it.remainingAmount != null ? `剩余 ${fmtInt(it.remainingAmount)}` : '—';
      const detail = (it.usedAmount != null && it.totalAmount != null) ? `已用 ${fmtInt(it.usedAmount)} / ${fmtInt(it.totalAmount)}` : '';
      const end = it.endTime ? ' · 到期 ' + fmtTime(it.endTime) : '';
      return `<div class="quota-item"><div class="nm"><b>${esc(it.name)}</b><span>${esc(g.title + end)}</span></div><div class="amt">${amt}${detail ? `<small>${detail}</small>` : ''}</div></div>`;
    }).join('')).join('')}</div>` : '';
    const quotaCards = (quota.quotas || []).map((q) => {
      const wins = Array.isArray(q.windows) ? q.windows : [];
      if (!wins.length) return '';
      return wins.map((w) => {
        const pct = Math.max(0, Math.min(100, Number(w.usedPercent) || 0));
        const cls = quotaBarClass(pct);
        const meta = [
          q.entitlementCount ? '共 ' + q.entitlementCount + ' 项权益' : '',
          w.endTime ? '到期/重置 ' + fmtTime(w.endTime) : '',
          q.usageExhausted || pct >= 100 ? '额度已用尽' : '',
        ].filter(Boolean).join(' · ');
        const amountLine = (w.remainingAmount != null && w.totalAmount != null)
          ? `剩余 ${fmtInt(w.remainingAmount)} / 总计 ${fmtInt(w.totalAmount)}`
          : `剩余约 ${Math.max(0, 100 - pct)}%`;
        return `<div class="quota-card">
          <div class="quota-top">
            <div><div class="quota-name">${esc(q.name)}</div><div class="quota-meta">${esc(meta || '—')}</div></div>
            <div class="quota-pct">已用 ${pct}%</div>
          </div>
          <div class="quota-bar ${cls}"><i style="width:${pct}%"></i></div>
          <div class="quota-meta"><span>${amountLine}</span><span>${balance ? '按上游额度明细计' : '上游摘要未返回具体积分数值'}</span></div>
        </div>`;
      }).join('');
    }).join('');
    return `<div class="usage-section">
      <div class="usage-section-head">
        <div><h3>积分 / 额度详情</h3><div class="sub">来自豆包账号当前套餐与额度详情</div></div>
        <div class="row" style="gap:6px">${statusBadge}${trialBadge}</div>
      </div>
      ${heroHtml}
      <div class="quota-plan"><div><b>${planTitle}</b>${planMeta ? '<span>' + planMeta + '</span>' : ''}</div><span class="muted small">${esc(period)}</span></div>
      ${balanceItemsHtml}
      ${quotaCards || '<div class="empty" style="padding:14px">上游暂无额度分组数据</div>'}
    </div>` + usageCheckinHtml(checkin, account, overview);
  }

  function autoInfoHtml(auto) {
    const rows = [];
    if (auto.at) rows.push([auto.status === 'done' ? '完成时间' : '最近检查', fmtTime(auto.at)]);
    if (auto.reasonLabel && auto.status === 'todo') rows.push(['暂停原因', auto.reasonLabel]);
    if (auto.error && auto.status === 'error') rows.push(['失败原因', auto.error]);
    if (auto.nextAttemptAt && ['done', 'none', 'todo', 'error', 'unknown'].includes(auto.status)) {
      rows.push([(auto.status === 'done' || auto.status === 'none' || auto.noTask) ? '下次自动检查' : '下次重试', fmtTime(auto.nextAttemptAt)]);
    }
    if (!rows.length) return '';
    return `<dl class="kv" style="margin-top:12px">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  }

  function usageCheckinHtml(checkin, account, overview) {
    const auto = deriveCheckin({ quotaOverview: overview || null });
    const ck = checkin || auto.ck;
    if (!ck && !overview) return '';
    if (ck && !ck.ok) {
      if (ck.noTask === true) {
        return `<div class="usage-section checkin-card">
          <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><span class="badge">无签到活动</span></div>
          <div class="muted small">该账号当前没有「每日签到」活动，无需操作。</div>
        </div>`;
      }
      return `<div class="usage-section checkin-card">
        <div class="usage-section-head"><div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div><div class="row" style="gap:6px"><span class="badge ${auto.status === 'error' ? 'danger' : 'warn'}">${esc(auto.pillText)}</span></div></div>
        <div class="alert warn">${esc(auto.error || ck.error || '暂时无法读取签到状态')}</div>
        ${autoInfoHtml(auto)}
      </div>`;
    }
    const done = ck?.checkedInToday === true || auto.status === 'done';
    const rewardAmount = auto.rewardAmount ?? ck?.rewardAmount ?? null;
    const continuousDays = ck?.continuousDays ?? null;
    const totalRewardAmount = ck?.totalRewardAmount ?? null;
    const claimable = auto.status === 'claimable';
    const unavailable = auto.status === 'none';
    const autoState = auto.auto?.state || '';
    const isError = auto.status === 'error';
    const badgeCls = done ? 'ok' : (claimable ? 'brand' : (isError ? 'danger' : 'warn'));
    const badgeText = done ? '今日已签到' : (claimable ? '今日可签 · 待自动领取' : (auto.noTask ? '无签到活动' : (unavailable ? '今日暂不可领' : auto.pillText)));
    const accId = account?.id || '';
    let actionHtml = '';
    if (done) {
      actionHtml = '<button class="btn sm" type="button" disabled>今日已签到</button>';
    } else if (auto.authInvalid || autoState === 'auth_invalid') {
      actionHtml = '<span class="muted small">请先扫码续期恢复登录态</span>';
    } else if (claimable) {
      actionHtml = `<button class="btn sm primary" type="button" data-action="checkin-now" data-id="${esc(accId)}">立即签到</button>`;
    } else if (autoState === 'claim_rejected' || autoState === 'failed') {
      actionHtml = `<button class="btn sm" type="button" data-action="checkin-now" data-id="${esc(accId)}">重试签到</button>`;
    } else if (unavailable) {
      actionHtml = `<button class="btn sm" type="button" data-action="checkin-now" data-id="${esc(accId)}">立即检查</button>`;
    } else {
      actionHtml = `<button class="btn sm" type="button" data-action="checkin-now" data-id="${esc(accId)}">立即检查</button>`;
    }
    return `<div class="usage-section checkin-card">
      <div class="usage-section-head">
        <div><h3>每日签到</h3><div class="sub">每日签到赠送活动额度 · 后台自动脱机签到</div></div>
        <div class="row" style="gap:6px"><span class="badge ${badgeCls}">${esc(badgeText)}</span></div>
      </div>
      <div class="usage-kpis">
        <div class="usage-kpi"><div class="k">签到判断</div><div class="v" style="font-size:13.5px">${esc(auto.pillText)}</div></div>
        <div class="usage-kpi"><div class="k">本次奖励</div><div class="v">${fmtInt(rewardAmount)}<small> 额度</small></div></div>
        <div class="usage-kpi"><div class="k">连续签到</div><div class="v">${fmtInt(continuousDays)}<small> 天</small></div></div>
        <div class="usage-kpi"><div class="k">累计签到奖励</div><div class="v">${fmtInt(totalRewardAmount)}</div></div>
      </div>
      ${autoInfoHtml(auto)}
      ${claimable ? '<div class="alert" style="margin-top:12px">这个账号今天可签，后台会自动用纯 HTTP 脱机签名完成签到；也可以点下方「立即签到」马上触发一次。</div>' : ''}
      ${isError && auto.error ? `<div class="alert warn" style="margin-top:12px">${esc(auto.error)}</div>` : ''}
      <div class="checkin-actions">
        <span class="muted small">${ck?.lastCheckinDate ? '上次签到：' + esc(ck.lastCheckinDate) : '暂无签到记录'}</span>
        ${actionHtml}
      </div>
    </div>`;
  }

  function usageTokenHtml(usage, stats) {
    const totals = usage?.totals || {};
    const daily = (Array.isArray(usage?.daily) ? usage.daily : []).slice().reverse().slice(0, 7);
    const recent = (Array.isArray(usage?.recent) ? usage.recent : []).slice(0, 10);
    const dailyRows = daily.length ? daily.map((d) => `<tr><td>${esc(d.date)}</td><td>${fmtInt(d.requests)}</td><td>${fmtInt(d.promptTokens)}</td><td>${fmtInt(d.completionTokens)}</td><td><b>${fmtInt(d.totalTokens)}</b></td></tr>`).join('')
      : '<tr><td colspan="5" class="empty" style="padding:14px">暂无按日记录</td></tr>';
    const recentRows = recent.length ? recent.map((r) => `<tr><td>${esc(fmtTime(r.at))}</td><td>${esc(r.model || '—')}</td><td>${fmtInt(r.promptTokens)}</td><td>${fmtInt(r.completionTokens)}</td><td><b>${fmtInt(r.totalTokens)}</b></td><td>${esc(fmtDuration(r.durationMs))}</td></tr>`).join('')
      : '<tr><td colspan="6" class="empty" style="padding:14px">暂无调用记录，等下一次请求完成后会自动累计</td></tr>';
    return `<div class="usage-section">
      <div class="usage-section-head">
        <div><h3>Token 消耗</h3><div class="sub">按账号累计的成功请求；上游不返回精确 usage，以下为文本长度估算</div></div>
        <span class="badge">估算</span>
      </div>
      <div class="usage-kpis">
        <div class="usage-kpi"><div class="k">成功请求</div><div class="v">${fmtInt(totals.requests)}<small> 次</small></div></div>
        <div class="usage-kpi"><div class="k">输入 Token</div><div class="v">${fmtInt(totals.promptTokens)}</div></div>
        <div class="usage-kpi"><div class="k">输出 Token</div><div class="v">${fmtInt(totals.completionTokens)}</div></div>
        <div class="usage-kpi"><div class="k">合计 Token</div><div class="v">${fmtInt(totals.totalTokens)}</div></div>
      </div>
      <div class="muted small" style="margin-top:8px">最近使用：${esc(fmtTime(totals.lastUsedAt))}${totals.lastModel ? ' · 模型 ' + esc(totals.lastModel) : ''}${stats ? ' · 请求失败 ' + fmtInt(stats.failures || 0) + ' 次' : ''}</div>
      <div style="margin-top:14px"><div class="usage-subtitle">近 7 天</div><div class="table-wrap"><table><thead><tr><th>日期</th><th>请求</th><th>输入</th><th>输出</th><th>合计</th></tr></thead><tbody>${dailyRows}</tbody></table></div></div>
      <div style="margin-top:14px"><div class="usage-subtitle">最近调用</div><div class="table-wrap"><table><thead><tr><th>时间</th><th>模型</th><th>输入</th><th>输出</th><th>合计</th><th>耗时</th></tr></thead><tbody>${recentRows}</tbody></table></div></div>
    </div>`;
  }

  function renderAccountUsage(data) {
    const body = $('#accountUsageBody'); if (!body) return;
    body.innerHTML = usageQuotaHtml(data.quota, data.checkin, data.account, data.quotaOverview) + usageTokenHtml(data.usage, data.stats);
  }

  async function loadAccountUsage(id, { refresh = false } = {}) {
    const body = $('#accountUsageBody'); if (!body) return;
    body.innerHTML = '<div class="usage-loading"><span class="spinner"></span> ' + (refresh ? '正在刷新额度与签到状态…' : '正在读取本地缓存与 Token 统计…') + '</div>';
    const btn = $('#accountUsageRefreshBtn'); if (btn) btn.disabled = true;
    try {
      const data = await api('/accounts/' + encodeURIComponent(id) + '/usage' + (refresh ? '?refresh=1' : ''));
      if (usageDialogState.accountId !== id) return;
      usageDialogState.data = data;
      renderAccountUsage(data);
    } catch (err) {
      body.innerHTML = `<div class="alert danger">读取失败：${esc(String(err?.message || err))}</div>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // 手动触发一次签到状态读取 + 可签时脱机领取：账号卡片与「立即签到/重试签到」按钮共用。
  async function triggerCheckinNow(id, btn) {
    if (!id) return null;
    const oldHtml = btn ? btn.innerHTML : '';
    const oldDisabled = btn ? btn.disabled : false;
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 处理中'; }
    try {
      const r = await api('/accounts/' + encodeURIComponent(id) + '/checkin', { method: 'POST', body: {} });
      const st = r?.state || r?.result?.state || '';
      const errText = r?.error || r?.result?.error || '';
      const reward = r?.rewardAmount ?? r?.auto?.rewardAmount ?? r?.result?.rewardAmount;
      if (r?.ok === true) {
        toast((st === 'already' ? '今日已签到' : '签到成功') + (reward != null ? '（+' + fmtInt(reward) + ' 额度）' : ''));
      } else if (st === 'unavailable') {
        toast('今日暂不可领，已更新签到状态');
      } else if (st === 'no_activity') {
        toast('该账号当前没有签到活动');
      } else if (st === 'claim_capped') {
        toast('今日签到提交已达 2 次上限，明天自动重试', true);
      } else if (st === 'paused' && r?.reason === 'account_cooling') {
        toast('账号冷却中，稍后自动重试', true);
      } else if (st === 'auth_invalid') {
        toast('登录态已失效：' + (errText || '请重新扫码续期'), true);
      } else if (st === 'inflight') {
        toast('签到处理中，请稍候', true);
      } else {
        toast('签到未成功：' + (errText || st || '未知错误'), true);
      }
      if (usageDialogState.accountId === id) {
        await loadAccountUsage(id);
      }
      if (state.tab === 'accounts') {
        try { await loadTab('accounts'); } catch { /* 列表局部刷新失败不影响手动签到结果 */ }
      }
      return r;
    } catch (err) {
      showToastError(err);
      return null;
    } finally {
      if (btn && document.body.contains(btn)) { btn.disabled = oldDisabled; btn.innerHTML = oldHtml; }
    }
  }

  function openAccountUsageDialog(account) {
    usageDialogState.accountId = account.id;
    usageDialogState.data = null;
    $('#accountUsageTitle').textContent = '账号用量 · ' + account.label + (account.nickname && account.nickname !== account.label ? '（' + account.nickname + '）' : '');
    $('#accountUsageFoot').textContent = 'Token 为网关按文本长度估算；签到由后台通过纯 HTTP 脱机签名自动完成（不启动浏览器、不依赖客户端），定时调度不会重复请求已出结论账号；「立即签到/立即检查」会马上触发一次';
    if (!accountUsageDialog.open) accountUsageDialog.showModal();
    loadAccountUsage(account.id);
  }
  $('#accountUsageCloseBtn').addEventListener('click', () => accountUsageDialog.close());
  $('#accountUsageDoneBtn').addEventListener('click', () => accountUsageDialog.close());
  $('#accountUsageRefreshBtn').addEventListener('click', () => { if (usageDialogState.accountId) loadAccountUsage(usageDialogState.accountId, { refresh: true }); });
  $('#accountUsageBody').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action="checkin-now"]'); if (!btn) return;
    await triggerCheckinNow(btn.dataset.id || usageDialogState.accountId, btn);
  });
  accountUsageDialog.addEventListener('close', () => { usageDialogState.accountId = ''; usageDialogState.data = null; });


export { openAccountUsageDialog, triggerCheckinNow };
