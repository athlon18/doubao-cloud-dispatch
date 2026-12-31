// Qoder PKCE 设备授权登录：生成授权链接 / 二维码，轮询 deviceToken，换取账号身份并入库。
// 全程使用 DCD 管理后台自身会话与本地持久化，不依赖桌面客户端或本机浏览器。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { QODER_SITES } from './constants.mjs';
import { normalizeRealm, atomicWrite } from './store.mjs';
import { requestJson, toNumber } from './client.mjs';
import { safeSnippet } from './redact.mjs';

const LOGIN_TTL_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 40;
const PKCE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

function makePkce() {
  const raw = crypto.randomBytes(64);
  let verifier = '';
  for (const b of raw) verifier += PKCE_ALPHABET[b % PKCE_ALPHABET.length];
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function uuid4() { return crypto.randomUUID(); }

function firstString(map, keys) {
  for (const key of keys) {
    const v = map?.[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function parseExpiry(data, nowMs = Date.now()) {
  const s = firstString(data, ['expires_at', 'expiresAt']);
  if (s) {
    let ms = Date.parse(s);
    if (!Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) ms = Date.parse(`${s.replace(' ', 'T')}Z`);
    if (Number.isFinite(ms)) return ms;
  }
  let n = toNumber(data?.expires_in);
  if (n === null) n = toNumber(data?.expiresIn);
  if (n === null || n <= 0) return nowMs + 30 * 24 * 3600 * 1000;
  if (n > 1e8) n /= 1000;
  return nowMs + n * 1000;
}

export class QoderLoginManager {
  constructor({ cfg, fetchImpl, dataDir, logger, onGranted = null, homeDir = '', pollIntervalMs = 1500, now = Date.now }) {
    this.cfg = cfg;
    this.fetchImpl = fetchImpl;
    this.dataDir = dataDir;
    this.logger = logger;
    this.onGranted = onGranted;
    this.homeDir = homeDir;
    this.pollIntervalMs = pollIntervalMs;
    this.now = now;
    this.sessions = new Map();
  }

  siteFor(realm) {
    const normalized = normalizeRealm(realm);
    const site = { ...QODER_SITES[normalized] };
    const override = normalized === 'intl' ? this.cfg.device?.intl_openapi : this.cfg.device?.cn_openapi;
    const website = normalized === 'intl' ? this.cfg.device?.intl_website : this.cfg.device?.cn_website;
    if (override) site.openapi = String(override).replace(/\/+$/, '');
    if (website) site.website = String(website).replace(/\/+$/, '');
    return site;
  }

  machineId(realm) {
    const home = this.homeDir || os.homedir();
    const dir = realm === 'intl' ? '.qoder' : '.qoder-cn';
    if (home) {
      try {
        const value = fs.readFileSync(path.join(home, dir, '.auth', 'machine_id'), 'utf8').trim();
        if (value) return value;
      } catch { /* 无本机客户端机器标识时使用本地持久化标识 */ }
    }
    const file = path.join(this.dataDir, `machine_id_${realm}`);
    try {
      const value = fs.readFileSync(file, 'utf8').trim();
      if (value) return value;
    } catch { /* 首次生成 */ }
    const value = uuid4();
    try { atomicWrite(file, value, 0o600); } catch { /* 不影响登录 */ }
    return value;
  }

  snapshot(s) {
    if (!s) return null;
    const out = {
      id: s.id, realm: s.realm, realm_name: s.realm_name, name: s.name, auth_url: s.auth_url,
      status: s.status, message: s.message, created: s.created, expires_at: s.expires_at,
    };
    if (s.account_name) out.account_name = s.account_name;
    if (s.nickname) out.nickname = s.nickname;
    return out;
  }

  async start(realmInput, name = '') {
    const realm = normalizeRealm(realmInput);
    const site = this.siteFor(realm);
    const { verifier, challenge } = makePkce();
    let nonce = uuid4();
    if (!site.nonceDashed) nonce = nonce.replaceAll('-', '');
    const q = new URLSearchParams();
    q.set('challenge', challenge);
    q.set('challenge_method', 'S256');
    q.set('nonce', nonce);
    if (site.sendRedirectUri && site.redirectUri) q.set('redirect_uri', site.redirectUri);
    q.set('client_id', site.clientId);
    q.set('machine_id', this.machineId(realm));
    const nowMs = this.now();
    const id = `qd-${uuid4().replaceAll('-', '').slice(0, 16)}`;
    const s = {
      id, realm: site.realm, realm_name: site.name, name: String(name || '').trim(),
      auth_url: `${site.website}/device/selectAccounts?${q.toString()}`,
      status: 'pending', message: '等待网页登录授权',
      created: new Date(nowMs).toISOString(), expires_at: new Date(nowMs + LOGIN_TTL_MS).toISOString(),
      createdMs: nowMs, expiresMs: nowMs + LOGIN_TTL_MS,
      verifier, challenge, nonce, site,
      timer: null, polling: false, cancelled: false,
    };
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const [key, old] of this.sessions) {
        if (this.now() - old.createdMs > LOGIN_TTL_MS) { this.cancel(key); }
      }
    }
    this.sessions.set(id, s);
    this.schedulePoll(s, this.pollIntervalMs);
    return s;
  }

  async startResponse(realm, name) {
    const s = await this.start(realm, name);
    return {
      ok: true, state: s.id, realm: s.realm, realm_name: s.realm_name,
      auth_url: s.auth_url, qrcode: await this.qrDataUrl(s.id),
      expires_at: s.expires_at,
    };
  }

  status(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) return { status: 'unknown', message: '会话不存在，请重新生成二维码' };
    return this.snapshot(s);
  }

  cancel(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) return false;
    s.cancelled = true;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.status === 'pending') { s.status = 'cancelled'; s.message = '登录已取消'; }
    this.sessions.delete(String(id));
    return true;
  }

  stopAll() {
    for (const id of [...this.sessions.keys()]) this.cancel(id);
  }

  async qrDataUrl(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) throw new Error('登录会话不存在或已过期');
    if (!s.qrDataUrl) s.qrDataUrl = await QRCode.toDataURL(s.auth_url, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
    return s.qrDataUrl;
  }

  async qrBuffer(id) {
    const s = this.sessions.get(String(id || ''));
    if (!s) throw new Error('登录会话不存在或已过期');
    return QRCode.toBuffer(s.auth_url, { width: 280, margin: 2, errorCorrectionLevel: 'M', type: 'png' });
  }

  schedulePoll(s, delay) {
    if (s.cancelled) return;
    const timer = setTimeout(async () => {
      s.timer = null;
      if (s.cancelled) return;
      if (this.now() >= s.expiresMs) { this.finish(s, 'expired', '授权超时，请重新生成二维码'); return; }
      try {
        const outcome = await this.pollOnce(s);
        if (s.cancelled) return;
        if (outcome.netErr) {
          s.consecutiveErrors = (s.consecutiveErrors || 0) + 1;
          if (s.consecutiveErrors >= 5) { this.finish(s, 'error', `连续多次无法连接授权服务：${outcome.message}`); return; }
        } else {
          s.consecutiveErrors = 0;
          if (outcome.status === 'pending') {
            s.status = 'pending'; s.message = outcome.message;
          } else if (outcome.status === 'ok') {
            await this.complete(s, outcome.account);
            return;
          } else {
            s.status = outcome.status; s.message = outcome.message;
            return;
          }
        }
      } catch (err) {
        s.consecutiveErrors = (s.consecutiveErrors || 0) + 1;
        if (s.consecutiveErrors >= 5) { this.finish(s, 'error', `连续多次无法连接授权服务：${safeSnippet(err?.message || err, 160)}`); return; }
      }
      this.schedulePoll(s, this.pollIntervalMs);
    }, Math.max(1, delay));
    timer.unref?.();
    s.timer = timer;
  }

  finish(s, status, message) {
    s.status = status;
    s.message = message;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  }

  async complete(s, acc) {
    let finalName = acc?.name || '';
    if (acc && typeof this.onGranted === 'function') {
      try {
        const name = await this.onGranted(acc);
        if (name) finalName = name;
      } catch (err) {
        this.finish(s, 'error', `账号保存失败：${err?.message || err}`);
        this.logger?.warn?.(`Qoder 登录账号入库失败: ${safeSnippet(err?.message || err, 160)}`);
        return;
      }
    }
    s.status = 'ok';
    s.message = '登录成功，账号已添加';
    s.account_name = finalName;
    if (acc?.nickname) s.nickname = acc.nickname;
    this.logger?.info?.(`Qoder 网页登录成功：${finalName}（${s.realm}）`);
  }

  async pollOnce(s) {
    const q = new URLSearchParams();
    q.set('nonce', s.nonce);
    q.set('verifier', s.verifier);
    q.set('challenge_method', 'S256');
    let res;
    try {
      res = await requestJson(this.fetchImpl, 'GET', `${s.site.openapi}/api/v1/deviceToken/poll?${q.toString()}`, {
        Accept: 'application/json', 'User-Agent': 'QoderWork',
      }, undefined, { timeoutMs: 20000 });
    } catch (err) {
      return { status: 'pending', message: '等待授权服务响应', netErr: true };
    }
    if (res.status === 404 || res.status === 202) return { status: 'pending', message: '等待网页登录授权' };
    if (res.status === 400) {
      let e = {};
      try { e = JSON.parse(res.data); } catch { /* ignore */ }
      const code = String(e.errorCode || '').toUpperCase();
      if (code === 'NOTFOUND' || code === 'INVALID_DEVICE_FLOW') return { status: 'pending', message: '等待网页登录授权' };
      return { status: 'error', message: `授权服务返回 HTTP 400: ${safeSnippet(res.data, 160)}` };
    }
    if (res.status < 200 || res.status >= 300) return { status: 'error', message: `授权服务返回 HTTP ${res.status}: ${safeSnippet(res.data, 160)}` };
    let data;
    try { data = JSON.parse(res.data); } catch { return { status: 'pending', message: '等待授权结果' }; }
    if (typeof data.nonce === 'string' && data.nonce !== s.nonce) return { status: 'error', message: '授权响应 nonce 不匹配，已拒绝采纳' };
    if (typeof data.code_challenge === 'string' && data.code_challenge !== s.challenge) return { status: 'error', message: '授权响应 challenge 不匹配，已拒绝采纳' };
    const token = firstString(data, ['token', 'device_token', 'access_token']);
    if (!token) return { status: 'pending', message: '等待令牌下发' };
    const refresh = firstString(data, ['refresh_token', 'refreshToken']);
    const expiresMs = parseExpiry(data, this.now());
    const info = await this.userInfo(s.site, token);
    const uid = info?.id || '';
    const nickname = info?.name || '';
    let name = s.name;
    if (!name) name = nickname;
    if (!name && uid) name = `Qoder-${uid.slice(0, 6)}`;
    if (!name) {
      const p = new Date(this.now());
      name = `扫码账号-${String(p.getHours()).padStart(2, '0')}${String(p.getMinutes()).padStart(2, '0')}`;
    }
    return {
      status: 'ok', message: '登录成功',
      account: { name, realm: s.realm, uid, nickname, token, refresh_token: refresh, expiresMs, source: 'oauth', api_base: s.site.openapi },
    };
  }

  async userInfo(site, token) {
    try {
      const res = await requestJson(this.fetchImpl, 'GET', `${site.openapi}/api/v1/userinfo`, {
        Accept: 'application/json', 'User-Agent': site.userAgent, Authorization: `Bearer ${token}`,
      }, undefined, { timeoutMs: 20000 });
      if (res.status < 200 || res.status >= 300) return null;
      const d = JSON.parse(res.data);
      return { id: firstString(d, ['id', 'uid', 'user_id']), name: firstString(d, ['name', 'nickname', 'display_name']), email: firstString(d, ['email', 'mail']) };
    } catch { return null; }
  }
}
