// WorkBuddy 浏览器授权登录：申请 state/authUrl → 轮询 token → 读取账号信息 → 回调入库。
// 不依赖桌面客户端或本机浏览器；管理后台展示二维码与授权链接并轮询会话状态。
import QRCode from 'qrcode';
import {
  WORKBUDDY_CODES, productForRegion,
} from './constants.mjs';
import {
  decorateWorkBuddyAuthUrl, fetchWorkBuddyLoginAccount, pollWorkBuddyToken, requestWorkBuddyAuthState,
} from './client.mjs';
import { safeSnippet } from './redact.mjs';

const LOGIN_TTL_MS = 5 * 60 * 1000;
const MAX_SESSIONS = 40;

export class WorkBuddyLoginManager {
  constructor({
    fetchImpl = globalThis.fetch, logger = null, onGranted = null,
    pollIntervalMs = 2000, now = Date.now, timeoutMs = 300000,
  } = {}) {
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.onGranted = onGranted;
    this.pollIntervalMs = pollIntervalMs;
    this.now = now;
    this.ttlMs = timeoutMs;
    this.sessions = new Map();
  }

  snapshot(s) {
    if (!s) return null;
    const out = {
      id: s.id,
      region: s.region,
      region_name: s.product.name,
      name: s.name,
      auth_url: s.authUrl,
      status: s.status,
      message: s.message,
      created: s.created,
      expires_at: s.expiresAt,
    };
    if (s.accountName) out.account_name = s.accountName;
    if (s.nickname) out.nickname = s.nickname;
    return out;
  }

  async start(regionInput, name = '') {
    const region = String(regionInput || '').toLowerCase() === 'intl' ? 'intl' : 'cn';
    const product = productForRegion(region);
    const { state: upstreamState, authUrl } = await requestWorkBuddyAuthState(product, { fetchImpl: this.fetchImpl });
    const decoratedUrl = decorateWorkBuddyAuthUrl(authUrl, product);
    const nowMs = this.now();
    const id = `wb-${cryptoRandomId()}`;
    const s = {
      id,
      region,
      product,
      name: String(name || '').trim(),
      upstreamState,
      authUrl: decoratedUrl,
      status: 'pending',
      message: '等待网页登录授权',
      created: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + this.ttlMs).toISOString(),
      createdMs: nowMs,
      expiresMs: nowMs + this.ttlMs,
      timer: null,
      cancelled: false,
      token: null,
      accountWaitCount: 0,
      consecutiveErrors: 0,
    };
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const [key, old] of this.sessions) {
        if (this.now() - old.createdMs > this.ttlMs) this.cancel(key);
      }
    }
    this.sessions.set(id, s);
    this.schedulePoll(s, this.pollIntervalMs);
    return s;
  }

  async startResponse(region, name) {
    const s = await this.start(region, name);
    return {
      ok: true,
      state: s.id,
      region: s.region,
      region_name: s.product.name,
      auth_url: s.authUrl,
      qrcode: await this.qrDataUrl(s.id),
      expires_at: s.expires_at,
    };
  }

  status(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) return { status: 'unknown', message: '会话不存在或已过期，请重新生成授权链接' };
    return this.snapshot(s);
  }

  cancel(id) {
    const key = String(id || '');
    const s = this.sessions.get(key);
    if (!s) return false;
    s.cancelled = true;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.status === 'pending') { s.status = 'cancelled'; s.message = '登录已取消'; }
    this.sessions.delete(key);
    return true;
  }

  stopAll() {
    for (const id of [...this.sessions.keys()]) this.cancel(id);
  }

  async qrDataUrl(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) throw new Error('登录会话不存在或已过期');
    if (!s.qrDataUrl) {
      s.qrDataUrl = await QRCode.toDataURL(s.authUrl, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
    }
    return s.qrDataUrl;
  }

  async qrBuffer(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) throw new Error('登录会话不存在或已过期');
    return QRCode.toBuffer(s.authUrl, { width: 280, margin: 2, errorCorrectionLevel: 'M', type: 'png' });
  }

  schedulePoll(s, delay) {
    if (s.cancelled) return;
    const timer = setTimeout(async () => {
      s.timer = null;
      if (s.cancelled) return;
      if (this.now() >= s.expiresMs) {
        this.finish(s, 'expired', '授权超时，请重新生成授权链接');
        return;
      }
      try {
        const outcome = await this.pollOnce(s);
        if (s.cancelled) return;
        if (outcome.status === 'pending') {
          s.status = 'pending';
          s.message = outcome.message || s.message;
          s.consecutiveErrors = 0;
        } else if (outcome.status === 'ok') {
          await this.complete(s, outcome.account);
          return;
        } else {
          this.finish(s, outcome.status || 'error', outcome.message || '授权失败');
          return;
        }
      } catch (err) {
        s.consecutiveErrors += 1;
        const network = err?.code === 'WORKBUDDY_LOGIN_NETWORK';
        if (!network || s.consecutiveErrors >= 5) {
          this.finish(s, 'error', safeSnippet(err?.message || err, 160));
          return;
        }
        s.message = '等待授权服务响应';
      }
      this.schedulePoll(s, this.pollIntervalMs);
    }, Math.max(1, delay));
    timer.unref?.();
    s.timer = timer;
  }

  finish(s, status, message) {
    s.status = status;
    s.message = message;
    s.token = null;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  }

  async complete(s, accountInfo = {}) {
    const token = s.token || {};
    const auth = {
      name: s.name,
      region: s.region,
      access_token: token.accessToken || '',
      refresh_token: token.refreshToken || '',
      access_expires_at: token.expiresAt || '',
      refresh_expires_at: token.refreshExpiresAt || '',
      domain: token.domain || s.product.apiDomain || '',
      token_type: token.tokenType || '',
      user_id: accountInfo.userId || '',
      enterprise_id: accountInfo.enterpriseId || '',
      enterprise_name: accountInfo.enterpriseName || '',
      nickname: accountInfo.nickname || '',
      account_type: accountInfo.accountType || '',
      phone_masked: accountInfo.phoneNumber || '',
      avatar_url: accountInfo.avatarUrl || '',
      uin: accountInfo.uin || '',
      last_login: accountInfo.lastLogin === true,
      source: 'oauth',
    };
    let finalName = s.name;
    if (typeof this.onGranted === 'function') {
      try {
        const savedName = await this.onGranted(auth);
        if (savedName) finalName = savedName;
      } catch (err) {
        this.finish(s, 'error', `账号保存失败：${safeSnippet(err?.message || err, 160)}`);
        this.logger?.warn?.(`WorkBuddy 登录账号入库失败: ${safeSnippet(err?.message || err, 160)}`);
        return;
      }
    }
    s.status = 'ok';
    s.message = '登录成功，账号已添加';
    s.accountName = finalName;
    if (accountInfo.nickname) s.nickname = accountInfo.nickname;
    s.token = null;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  }

  async pollOnce(s) {
    if (!s.token) {
      const tokenRes = await pollWorkBuddyToken(s.product, s.upstreamState, { fetchImpl: this.fetchImpl });
      if (tokenRes.status === 'pending') return { status: 'pending', message: '等待网页登录授权' };
      s.token = tokenRes.token;
    }
    let accRes;
    try {
      accRes = await fetchWorkBuddyLoginAccount(s.product, s.upstreamState, s.token, { fetchImpl: this.fetchImpl });
    } catch (err) {
      if (err?.code === 'WORKBUDDY_LOGIN_NETWORK') throw err;
      // 账号信息读取失败不致命：令牌已在手，先按无昵称账号入库。
      this.logger?.warn?.(`WorkBuddy 账号信息读取失败，使用令牌直接入库: ${safeSnippet(err?.message || err, 120)}`);
      return { status: 'ok', account: {} };
    }
    if (accRes.status === 'pending') {
      s.accountWaitCount += 1;
      if (s.accountWaitCount >= 15) return { status: 'ok', account: {} };
      return { status: 'pending', message: '已取得令牌，正在读取账号信息' };
    }
    return { status: 'ok', account: accRes.account || {} };
  }
}

function cryptoRandomId() {
  const bytes = new Uint8Array(8);
  globalThis.crypto?.getRandomValues?.(bytes);
  if (!bytes.some(Boolean)) {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export { WORKBUDDY_CODES };
