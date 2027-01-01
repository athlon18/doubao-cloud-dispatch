// Qoder 执行器：串行账号间隔、凭证自动续期回写、状态幂等记录、失败重试链与通知。
import { QODER_STATUS } from './constants.mjs';
import { buildAuthComponents } from './client.mjs';
import { accountMode, isDeviceAccount, normalizeAccount } from './store.mjs';
import { formatSummary, localDateKey, localDateTimeString, pendingNamesAt } from './schedule.mjs';
import { safeSnippet } from './redact.mjs';
import { sendNotification } from './notify.mjs';

const sleep = (ms) => new Promise((resolve) => { const timer = setTimeout(resolve, ms); timer.unref?.(); });

export class QoderRunner {
  constructor({ cfg, registry, stateStore, logger, fetchImpl, now = Date.now, sleepImpl = sleep }) {
    this.cfg = cfg;
    this.registry = registry;
    this.stateStore = stateStore;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.sleepImpl = sleepImpl;
    this.running = false;
    this.lastRound = [];
  }

  isRunning() { return this.running; }

  lastResults() { return this.lastRound.map((r) => ({ ...r })); }

  today() { return localDateKey(this.now(), this.cfg.timezone); }

  stamp() { return localDateTimeString(this.now(), this.cfg.timezone); }

  async runAll({ filter = '', force = false, dryRun = false } = {}) {
    if (this.running) {
      return [{ account: '*', status: QODER_STATUS.FAILED, message: '上一轮签到尚未结束，请稍后再试', credits: 0, quota: '', mode: 'none', at: this.stamp() }];
    }
    this.running = true;
    try {
      const wanted = new Set(String(filter || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
      const results = [];
      let executed = 0;
      for (const acc of this.registry.list()) {
        if (acc.disabled === true) continue;
        if (wanted.size && !wanted.has(acc.name.toLowerCase())) continue;
        if (executed > 0 && Number(this.cfg.schedule.account_gap_seconds) > 0) {
          await this.sleepImpl(Number(this.cfg.schedule.account_gap_seconds) * 1000);
        }
        executed += 1;
        const res = await this.runAccount(acc, { force, dryRun });
        results.push(res);
        const line = `${acc.name} ${res.status}${res.credits > 0 ? ` +${res.credits}` : ''} ${safeSnippet(res.message, 200)}`;
        if ([QODER_STATUS.CLAIMED, QODER_STATUS.ALREADY_CLAIMED].includes(res.status)) this.logger?.info?.(`签到完成：${line}`);
        else this.logger?.warn?.(`签到未成功：${line}`);
      }
      this.lastRound = results.map((r) => ({ ...r }));
      return results;
    } finally {
      this.running = false;
    }
  }

  async runAccount(acc, { force = false, dryRun = false } = {}) {
    void force;
    const baseRes = {
      account: acc.name, status: QODER_STATUS.FAILED, message: '', credits: 0, quota: '',
      mode: accountMode(acc), at: this.stamp(),
    };
    const st = this.stateStore.get(acc.name) || {};
    let base = this.cfg.api_base;
    if (acc.api_base) base = acc.api_base;
    if (acc.request?.base_url) base = acc.request.base_url;
    base = String(base || '').replace(/\/+$/, '');
    const realm = acc.realm === 'intl' ? 'intl' : 'cn';
    const { resolver, checker } = buildAuthComponents({ cfg: { ...this.cfg, api_base: base }, acc: { ...acc, api_base: base }, fetchImpl: this.fetchImpl, logger: this.logger, now: this.now });
    // buildAuthComponents 需要原账号 realm；保留账号自身 realm 避免自定义 base 时串区
    void realm;
    const cached = st.token && st.token.access ? { access: st.token.access, refresh: st.token.refresh || '', expiresAt: Number(st.token.expires_at || 0) * 1000 } : null;
    let tok; let headers;
    try {
      const resolved = await resolver.resolve(acc, cached);
      tok = resolved.token; headers = resolved.headers;
    } catch (err) {
      baseRes.message = err.message;
      this.record(acc, baseRes, null);
      return baseRes;
    }
    // 扫码账号的 deviceToken/refresh 是一次性轮换：resolve 内自动续期后必须立刻回写 accounts.json。
    if (accountMode(acc) === 'device' && tok && tok.access && (tok.access !== acc.token || (tok.refresh || '') !== (acc.refresh_token || ''))) {
      this.persistRefreshed(acc, tok);
    }
    const headersFor = (t) => (isDeviceAccount(acc) ? resolver.desktopHeaders(t) : resolver.commonHeaders(t));
    const refresh = async () => {
      // 1) PAT 长期有效，直接重新兑换最稳
      if (String(acc.pat || '').trim()) {
        const nt = await resolver.exchange(acc.pat);
        tok = nt;
        return headersFor(nt.access);
      }
      // 2) 标准 token / 扫码设备令牌，用 refresh token 续期并立即回写（一次性轮换）
      if (tok && tok.refresh) {
        const nt = await resolver.refresh(tok.refresh);
        tok = nt;
        this.persistRefreshed(acc, nt);
        return headersFor(nt.access);
      }
      // 3) 浏览器抓包模式：用附带 refresh_token 续期，并回写请求模板
      if (acc.request && acc.refresh_token) {
        const nt = await resolver.refresh(acc.refresh_token);
        const h = new Headers(headers);
        h.set('Authorization', `Bearer ${nt.access}`);
        const updated = normalizeAccount({ ...acc, request: { ...acc.request, headers: { ...(acc.request.headers || {}), Authorization: `Bearer ${nt.access}` } }, refresh_token: nt.refresh || acc.refresh_token });
        this.replaceAccount(updated);
        return h;
      }
      throw new Error('凭证已失效且没有可用的续期方式，请改用 PAT 或重新导入凭证');
    };
    let out;
    try {
      out = await checker.run({ headers, dryRun, refresh });
    } catch (err) {
      out = { status: QODER_STATUS.FAILED, message: `活动列表请求失败: ${err.message}`, credits: 0, quota: '', raw: '', campaignKey: '' };
    }
    baseRes.status = out.status;
    baseRes.message = out.message;
    baseRes.credits = Number(out.credits || 0);
    baseRes.quota = out.quota || '';
    if (out.campaignKey) baseRes.campaign_key = out.campaignKey;
    if (out.raw && ![QODER_STATUS.CLAIMED, QODER_STATUS.ALREADY_CLAIMED, QODER_STATUS.DRY_RUN].includes(out.status)) {
      this.logger?.info?.(`接口响应片段（${acc.name}）: ${safeSnippet(out.raw, 300)}`);
    }
    let savedTok = null;
    if (accountMode(acc) !== 'request' && tok && tok.access) savedTok = tok;
    this.record(acc, baseRes, savedTok);
    return baseRes;
  }

  replaceAccount(updated) {
    if (typeof this.registry.update === 'function') {
      this.registry.update((accounts) => {
        const i = accounts.findIndex((a) => a.name.toLowerCase() === updated.name.toLowerCase());
        if (i >= 0) accounts[i] = normalizeAccount({ ...updated });
      });
    }
  }

  persistRefreshed(acc, tok) {
    if (!tok || !tok.access) return;
    if (String(acc.pat || '').trim()) return;
    const updated = normalizeAccount({ ...acc, token: tok.access, refresh_token: tok.refresh || acc.refresh_token });
    try { this.replaceAccount(updated); }
    catch (err) { this.logger?.warn?.(`刷新后的凭证回写失败（${acc.name}）: ${safeSnippet(err.message, 160)}`); }
  }

  record(acc, res, tok) {
    const date = this.today();
    this.stateStore.update(acc.name, (st) => {
      st.last_attempt = res.at;
      st.last_status = res.status;
      st.last_message = res.message;
      if (res.quota) st.last_quota = res.quota;
      if (tok && tok.access) st.token = { access: tok.access, refresh: tok.refresh || '', expires_at: Math.floor(Number(tok.expiresAt || 0) / 1000) };
      if (res.status === QODER_STATUS.CLAIMED) {
        st.last_success_date = date;
        st.last_claim_at = res.at;
        if (res.campaign_key) st.last_campaign_key = res.campaign_key;
        if (Number(res.credits || 0) > 0) st.last_reward = Number(res.credits);
        st.total_success = Number(st.total_success || 0) + 1;
        st.consecutive_failures = 0;
      } else if (res.status === QODER_STATUS.ALREADY_CLAIMED || res.status === QODER_STATUS.BLOCKED) {
        st.consecutive_failures = 0;
      } else if (res.status === QODER_STATUS.NO_CAMPAIGN) {
        // 活动未下发是中性状态，不计入失败。
      } else if (![QODER_STATUS.SKIPPED, QODER_STATUS.DRY_RUN].includes(res.status)) {
        st.consecutive_failures = Number(st.consecutive_failures || 0) + 1;
      }
      return st;
    });
  }

  pendingNames(results) {
    return pendingNamesAt(results, { nowMs: this.now(), timezone: this.cfg.timezone, campaignWindowMinutes: this.cfg.schedule.campaign_window_minutes });
  }

  async scheduled(reason = '每日签到', quiet = false) {
    if (this.scheduledRunning) { this.logger?.warn?.('上一轮定时签到仍在执行，跳过本次触发'); return []; }
    this.scheduledRunning = true;
    try {
      const jitter = Math.max(0, Number(this.cfg.schedule.jitter_seconds) || 0);
      if (jitter > 0) await this.sleepImpl(Math.floor(Math.random() * (jitter + 1)) * 1000);
      this.logger?.info?.(`开始执行（${reason}）`);
      const results = await this.runAll({ force: false });
      let pending = this.pendingNames(results);
      for (const raw of this.cfg.schedule.retry_intervals || []) {
        if (!pending.length) break;
        const ms = parseRetryMs(raw);
        if (ms > 0) {
          this.logger?.info?.(`等待重试 ${raw}：${pending.join(', ')}`);
          await this.sleepImpl(ms);
        }
        const more = [];
        for (const name of pending) more.push(...await this.runAll({ filter: name, force: false }));
        pending = this.pendingNames(more);
      }
      if (quiet && !pending.length) return results;
      const suffix = quiet ? '（仍有账号未成功）' : '';
      const { title, content } = formatSummary(`${reason}${suffix}`, this.today(), results, this.cfg.notify?.on_skip === true);
      try {
        await sendNotification({ cfg: this.cfg, fetchImpl: this.fetchImpl, title, content });
      } catch (err) {
        this.logger?.warn?.(`通知发送失败: ${safeSnippet(err.message, 160)}`);
      }
      return results;
    } finally {
      this.scheduledRunning = false;
    }
  }
}

function parseRetryMs(text) {
  const value = String(text || '').trim();
  if (!value) return 0;
  let total = 0;
  const re = /(\d+(?:\.\d+)?)\s*(ms|s|m|h)?/gi;
  let consumed = '';
  for (const m of value.matchAll(re)) {
    consumed += m[0];
    const n = Number(m[1]);
    const unit = String(m[2] || 's').toLowerCase();
    total += unit === 'h' ? n * 3600 : unit === 'm' ? n * 60 : unit === 'ms' ? n / 1000 : n;
  }
  if (!consumed || consumed.replace(/\s+/g, '').length !== value.replace(/\s+/g, '').length) return 0;
  return Math.round(total * 1000);
}
