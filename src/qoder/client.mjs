// Qoder OpenAPI 客户端契约：PAT 兑换 / token 刷新 / 活动列表 / 领取分类 / 额度解析。
// 纯领域模块，不依赖 DCD admin、账号池或网关；fetchImpl 由调用方注入便于测试与验收。
import { QODER_DEVICE_UA, QODER_SITES, QODER_STATUS } from './constants.mjs';
import { safeSnippet } from './redact.mjs';
import { isDeviceAccount } from './store.mjs';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function normalizedKey(key) {
  return String(key || '').toLowerCase().replaceAll('_', '');
}

function flattenFields(value, out) {
  if (Array.isArray(value)) {
    for (const item of value) flattenFields(item, out);
  } else if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      out.push({ key, value: val });
      flattenFields(val, out);
    }
  }
}

export function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function parseDateTime(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === 'object') {
    if (typeof value.seconds === 'number') return value.seconds * 1000 + Math.floor((value.nanos || 0) / 1e6);
    if (typeof value.sec === 'number') return value.sec * 1000;
    return 0;
  }
  const s = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 1e12) return n;
    if (n > 1e9) return n * 1000;
    return 0;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const ms = Date.parse(`${s}T00:00:00Z`); return Number.isFinite(ms) ? ms : 0; }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) { const ms = Date.parse(`${s.replace(' ', 'T')}Z`); return Number.isFinite(ms) ? ms : 0; }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : 0;
}

export function parseTokenResponseNow(data, nowMs = Date.now()) {
  let root;
  try {
    if (Buffer.isBuffer(data)) root = JSON.parse(data.toString('utf8'));
    else if (typeof data === 'string') root = JSON.parse(data);
    else if (data && typeof data === 'object') root = data;
    else throw new Error('empty');
  } catch { throw new Error(`响应不是 JSON: ${safeSnippet(data, 160)}`); }
  const fields = [];
  flattenFields(root, fields);
  const tok = { access: '', refresh: '', expiresAt: 0 };
  for (const f of fields) {
    if (typeof f.value !== 'string' || f.value === '') continue;
    const s = f.value;
    const key = normalizedKey(f.key);
    if (s.startsWith('jt-')) { if (!tok.access) tok.access = s; }
    else if (s.startsWith('jrt-')) { if (!tok.refresh) tok.refresh = s; }
    else if (!tok.access && ['accesstoken', 'securityoauthtoken', 'token', 'jobtoken', 'devicetoken'].includes(key)) tok.access = s;
    else if (!tok.refresh && ['refreshtoken', 'securityoauthrefreshtoken'].includes(key)) tok.refresh = s;
    else if (!tok.access && s.startsWith('dt-')) tok.access = s;
    else if (!tok.refresh && s.startsWith('drt-')) tok.refresh = s;
  }
  for (const f of fields) {
    const key = normalizedKey(f.key);
    if (['expiresin', 'expirein', 'expiresinseconds', 'expiresinms'].includes(key)) {
      const n = toNumber(f.value);
      if (n !== null && n > 0) tok.expiresAt = nowMs + (n > 1e7 ? n / 1000 : n) * 1000;
    } else if (['expiresat', 'expireat', 'expiretime', 'expiration', 'expirytime'].includes(key)) {
      if (typeof f.value === 'string') {
        const s = f.value.trim();
        let parsed = 0;
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) parsed = Date.parse(`${s}T00:00:00Z`);
        else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) parsed = Date.parse(`${s.replace(' ', 'T')}Z`);
        else parsed = Date.parse(s);
        if (Number.isFinite(parsed)) tok.expiresAt = parsed;
        const n = Number(s);
        if (Number.isFinite(n) && n > 1e9 && /^\d+(?:\.\d+)?$/.test(s)) tok.expiresAt = n > 1e12 ? Math.trunc(n) : Math.trunc(n * 1000);
      } else {
        const n = toNumber(f.value);
        if (n !== null && n > 1e9) tok.expiresAt = n > 1e12 ? Math.trunc(n) : Math.trunc(n * 1000);
      }
    }
  }
  if (!tok.access) throw new Error(`响应中没有访问令牌: ${safeSnippet(data, 200)}`);
  if (!tok.expiresAt || tok.expiresAt < nowMs) tok.expiresAt = nowMs + 3600 * 1000;
  return tok;
}

export function parseTokenResponse(data) {
  return parseTokenResponseNow(data, Date.now());
}

export function tokenValid(tok, nowMs = Date.now()) {
  return Boolean(tok && tok.access && Number(tok.expiresAt || 0) - nowMs > 2 * 60 * 1000);
}

function firstString(map, keys) {
  for (const key of keys) {
    const v = map?.[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function parseExpiryNow(map, nowMs = Date.now()) {
  const s = firstString(map || {}, ['expires_at', 'expiresAt']);
  if (s) {
    let ms = Date.parse(s);
    if (!Number.isFinite(ms) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) ms = Date.parse(`${s.replace(' ', 'T')}Z`);
    if (Number.isFinite(ms)) return ms;
  }
  let n = toNumber(map?.expires_in);
  if (n === null) n = toNumber(map?.expiresIn);
  if (n === null || n <= 0) return nowMs + 30 * 24 * 3600 * 1000;
  if (n > 1e8) n /= 1000;
  return nowMs + n * 1000;
}

export async function requestJson(fetchImpl, method, url, headers, body, { timeoutMs = 20000 } = {}) {
  const h = new Headers(headers || {});
  if (body !== undefined && body !== null && !h.has('content-type')) h.set('content-type', 'application/json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  timer.unref?.();
  try {
    const init = { method, headers: h, signal: controller.signal };
    if (body !== undefined && body !== null) init.body = Buffer.isBuffer(body) ? body : String(body);
    const resp = await fetchImpl(url, init);
    const ab = await resp.arrayBuffer();
    const buf = Buffer.from(ab);
    const data = (buf.length > MAX_RESPONSE_BYTES ? buf.subarray(0, MAX_RESPONSE_BYTES) : buf).toString('utf8');
    const responseHeaders = {};
    resp.headers?.forEach?.((v, k) => { responseHeaders[String(k).toLowerCase()] = v; });
    return { status: resp.status, headers: responseHeaders, data };
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error(`请求超时（${Math.max(1, Math.round(timeoutMs / 1000))}s）`);
    throw new Error(`请求失败: ${err?.message || err}`);
  } finally {
    clearTimeout(timer);
  }
}

function endpoint(base, pathname) {
  return `${String(base || '').replace(/\/+$/, '')}${pathname}`;
}

function httpError(what, code, data) {
  return new Error(`${what} 返回 HTTP ${code}: ${safeSnippet(data, 240)}`);
}

export async function deviceRefresh({ fetchImpl, openapi, refreshToken, timeoutMs = 20000, realm = 'cn' }) {
  let base = String(openapi || '').replace(/\/+$/, '');
  if (!base) base = QODER_SITES.cn.openapi;
  const body = JSON.stringify({ refresh_token: refreshToken });
  let res;
  try {
    res = await requestJson(fetchImpl, 'POST', `${base}/api/v1/deviceToken/refresh`, {
      'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': QODER_DEVICE_UA,
    }, body, { timeoutMs });
  } catch (err) {
    throw new Error(`deviceToken/refresh 请求失败: ${err.message}`);
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`deviceToken/refresh HTTP ${res.status}: ${safeSnippet(res.data, 160)}`);
  let data;
  try { data = JSON.parse(res.data); } catch (err) { throw new Error(`刷新响应解析失败: ${err.message}`); }
  const token = firstString(data, ['device_token', 'token', 'access_token']);
  if (!token) throw new Error('刷新响应中没有访问令牌');
  const newRefresh = firstString(data, ['refresh_token', 'refreshToken']) || refreshToken;
  return { accessToken: token, refreshToken: newRefresh, expiresAt: parseExpiryNow(data, Date.now()) };
}

export class QoderAuthResolver {
  constructor({ base, fetchImpl, logger = null, clientType = '10', cosyVersion = '0.6.1', userAgent = 'Qoder', deviceOpenApi = '', realm = 'cn', machine = {}, timeoutMs = 20000, now = Date.now }) {
    this.base = String(base || '').replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.clientType = String(clientType || '10');
    this.cosyVersion = String(cosyVersion || '0.6.1');
    this.userAgent = String(userAgent || 'Qoder');
    this.deviceOpenApi = String(deviceOpenApi || '').replace(/\/+$/, '');
    this.realm = realm;
    this.machine = machine || {};
    this.timeoutMs = timeoutMs;
    this.now = now;
  }

  isIntl() {
    const realm = String(this.realm || '').toLowerCase();
    return realm === 'intl' || realm === 'global' || this.base.includes('qoder.sh');
  }

  origin() {
    if (this.isIntl()) return 'https://qoder.com';
    if (this.base.includes('.com.cn') || this.base.includes('.cn/')) return 'https://qoder.com.cn';
    return 'https://qoder.com';
  }

  nonEmpty(v, fallback) { return String(v || '').trim() ? String(v) : fallback; }

  applyMachineHeaders(h) {
    if (!this.isIntl()) return;
    const m = this.machine || {};
    const pairs = [
      ['Cosy-MachineToken', m.machine_token], ['Cosy-MachineCode', m.machine_code],
      ['Cosy-MachineType', m.machine_type], ['Cosy-MachineId', m.machine_id], ['Cosy-MachineOS', m.machine_os],
    ];
    for (const [key, val] of pairs) if (val && !h.get(key)) h.set(key, String(val));
  }

  commonHeaders(token) {
    const h = new Headers();
    h.set('Accept', 'application/json');
    h.set('Accept-Language', 'zh-CN');
    h.set('Content-Type', 'application/json');
    h.set('User-Agent', this.nonEmpty(this.userAgent, 'Qoder'));
    h.set('Cosy-ClientType', this.nonEmpty(this.clientType, '10'));
    h.set('Cosy-Version', this.nonEmpty(this.cosyVersion, '0.6.1'));
    h.set('Origin', this.origin());
    h.set('Referer', `${this.origin()}/`);
    if (token) h.set('Authorization', `Bearer ${token}`);
    this.applyMachineHeaders(h);
    return h;
  }

  desktopHeaders(token) {
    const h = new Headers();
    h.set('Accept', 'application/json');
    let ua = this.nonEmpty(this.userAgent, 'Qoder');
    if (this.isIntl() && ua === 'Qoder') ua = QODER_SITES.intl.userAgent;
    h.set('User-Agent', ua);
    h.set('Authorization', `Bearer ${token}`);
    h.set('Cosy-ClientType', this.nonEmpty(this.clientType, '10'));
    h.set('Cosy-Version', this.nonEmpty(this.cosyVersion, '0.6.1'));
    this.applyMachineHeaders(h);
    return h;
  }

  ensureHeaders(input) {
    const h = input instanceof Headers ? new Headers(input) : new Headers(input || {});
    const setIfAbsent = (k, v) => { if (!h.get(k) && v) h.set(k, v); };
    setIfAbsent('Accept', 'application/json');
    setIfAbsent('Accept-Language', 'zh-CN');
    setIfAbsent('Content-Type', 'application/json');
    setIfAbsent('User-Agent', this.nonEmpty(this.userAgent, 'Qoder'));
    setIfAbsent('Cosy-ClientType', this.nonEmpty(this.clientType, '10'));
    setIfAbsent('Cosy-Version', this.nonEmpty(this.cosyVersion, '0.6.1'));
    setIfAbsent('Origin', this.origin());
    setIfAbsent('Referer', `${this.origin()}/`);
    this.applyMachineHeaders(h);
    return h;
  }

  async exchange(pat) {
    const res = await requestJson(this.fetchImpl, 'POST', endpoint(this.base, '/api/v1/jobToken/exchange'), this.commonHeaders(''), JSON.stringify({ personal_token: pat }), { timeoutMs: this.timeoutMs }).catch((err) => { throw new Error(`PAT 兑换请求失败: ${err.message}`); });
    if (res.status < 200 || res.status >= 300) throw httpError('PAT 兑换', res.status, res.data);
    try { return parseTokenResponseNow(res.data, this.now()); } catch (err) { throw new Error(`PAT 兑换响应解析失败: ${err.message}`); }
  }

  async refresh(refreshToken) {
    if (!refreshToken) throw new Error('没有 refresh token，无法自动续期');
    if (refreshToken.startsWith('drt-')) {
      const r = await deviceRefresh({ fetchImpl: this.fetchImpl, openapi: this.deviceOpenApi || this.base, refreshToken, timeoutMs: this.timeoutMs, realm: this.realm });
      return { access: r.accessToken, refresh: r.refreshToken, expiresAt: r.expiresAt };
    }
    const variants = [{ refreshToken }, { refresh_token: refreshToken }];
    let lastErr = null;
    for (const payload of variants) {
      let res;
      try { res = await requestJson(this.fetchImpl, 'POST', endpoint(this.base, '/api/v1/jobToken/refresh'), this.commonHeaders(''), JSON.stringify(payload), { timeoutMs: this.timeoutMs }); }
      catch (err) { lastErr = err; continue; }
      if (res.status < 200 || res.status >= 300) { lastErr = httpError('token 刷新', res.status, res.data); continue; }
      try {
        const tok = parseTokenResponseNow(res.data, this.now());
        if (!tok.refresh) tok.refresh = refreshToken;
        return tok;
      } catch (err) { lastErr = err; }
    }
    throw new Error(`token 刷新失败: ${lastErr?.message || lastErr}`);
  }

  async resolve(acc, cached) {
    if (String(acc.pat || '').trim()) {
      let tok = cached;
      if (!tokenValid(tok, this.now())) {
        tok = await this.exchange(acc.pat);
        this.logger?.info?.(`PAT 已兑换 job token（${acc.name}）`);
      }
      return { token: tok, headers: this.commonHeaders(tok.access) };
    }
    if (isDeviceAccount(acc)) {
      let tok = cached;
      if (!tokenValid(tok, this.now()) && acc.refresh_token) {
        try {
          const r = await deviceRefresh({ fetchImpl: this.fetchImpl, openapi: this.deviceOpenApi || this.base, refreshToken: acc.refresh_token, timeoutMs: this.timeoutMs, realm: this.realm });
          tok = { access: r.accessToken, refresh: r.refreshToken, expiresAt: r.expiresAt };
        } catch (err) {
          this.logger?.warn?.(`扫码账号令牌刷新失败，尝试使用现有令牌（${acc.name}）: ${safeSnippet(err.message, 160)}`);
        }
      }
      if (!tok || !tok.access) tok = { access: acc.token, refresh: acc.refresh_token || '', expiresAt: this.now() + 3600 * 1000 };
      return { token: tok, headers: this.desktopHeaders(tok.access) };
    }
    if (String(acc.token || '').trim()) {
      let tok = { access: acc.token, refresh: acc.refresh_token || '', expiresAt: this.now() + 3600 * 1000 };
      if (cached && cached.access) tok = cached;
      return { token: tok, headers: this.commonHeaders(tok.access) };
    }
    if (acc.request && typeof acc.request === 'object' && Object.keys(acc.request).length) {
      const headers = new Headers();
      for (const [k, v] of Object.entries(acc.request.headers || {})) {
        if (v !== undefined && v !== null && String(v) !== '') headers.set(k, String(v));
      }
      const cookie = acc.request.cookies;
      if (cookie) {
        const cookieText = typeof cookie === 'string' ? cookie : (typeof cookie === 'object' ? Object.entries(cookie).map(([k, v]) => `${k}=${v}`).join('; ') : '');
        if (cookieText && !headers.get('cookie')) headers.set('Cookie', cookieText);
      }
      return { token: null, headers: this.ensureHeaders(headers) };
    }
    throw new Error(`账号 ${JSON.stringify(acc.name)} 未配置凭证：请先添加 PAT 或通过网页登录添加账号`);
  }
}

function decodeCampaign(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const startAt = parseDateTime(raw.startAt);
  const rawEnd = parseDateTime(raw.endAt);
  const cp = {
    campaignId: String(raw.campaignId ?? raw.id ?? ''),
    id: String(raw.id ?? ''),
    campaignKey: String(raw.campaignKey ?? ''),
    actionType: String(raw.actionType ?? ''),
    claimStatus: String(raw.claimStatus ?? ''),
    status: String(raw.status ?? ''),
    startAt,
    endAt: rawEnd || (startAt ? startAt + 24 * 3600 * 1000 : 0),
    benefit: { kind: String(raw.benefit?.kind ?? '').trim(), amount: toNumber(raw.benefit?.amount) ?? 0 },
    title: findStringKey(raw, ['title', 'campaignName', 'name', 'subject']),
    modelKey: String(raw.benefit?.modelScope?.modelSeries?.key ?? '').trim(),
  };
  return cp;
}

function looksLikeCampaigns(arr) {
  if (!Array.isArray(arr)) return false;
  return arr.some((item) => item && typeof item === 'object' && ('campaignId' in item || 'claimStatus' in item || 'actionType' in item));
}

export function findCampaigns(v) {
  if (Array.isArray(v)) {
    if (looksLikeCampaigns(v)) return v.map(decodeCampaign).filter(Boolean);
    for (const item of v) { const found = findCampaigns(item); if (found.length) return found; }
    return [];
  }
  if (v && typeof v === 'object') {
    if (Array.isArray(v.campaigns) && looksLikeCampaigns(v.campaigns)) return v.campaigns.map(decodeCampaign).filter(Boolean);
    for (const val of Object.values(v)) {
      if (val && typeof val === 'object') {
        const found = findCampaigns(val);
        if (found.length) return found;
      }
    }
  }
  return [];
}

// 先查当前层的候选键（按优先级），再逐层递归，避免拿到嵌套的无关键名。
export function findStringKey(v, keys, seen = new Set()) {
  if (!v || typeof v !== 'object' || seen.has(v)) return '';
  if (Array.isArray(v)) {
    for (const item of v) { const found = findStringKey(item, keys, seen); if (found) return found; }
    return '';
  }
  for (const key of keys) {
    const val = v[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  for (const val of Object.values(v)) {
    if (val && typeof val === 'object') { const found = findStringKey(val, keys, seen); if (found) return found; }
  }
  return '';
}

export function campaignState(cp) {
  return String(cp.claimStatus || cp.status || '').trim().toUpperCase();
}

export function isRewardCampaign(cp) {
  if (!cp) return false;
  const action = String(cp.actionType || '').trim().toUpperCase();
  const isBenefit = action === 'CLAIM_BENEFIT' || (!action && cp.benefit.amount > 0);
  if (!isBenefit) return false;
  if (cp.benefit.amount <= 0) return false;
  const kind = String(cp.benefit.kind || '').trim().toUpperCase();
  if (kind && kind !== 'CREDITS') return false;
  const key = `${cp.modelKey || ''} ${cp.campaignKey || ''} ${cp.campaignId || ''}`.toLowerCase();
  if (key.includes('qbot')) return true;
  const title = String(cp.title || '').toLowerCase();
  if (cp.benefit.amount <= 0) return false;
  const bad = ['sonus', 'sota', 'flova', '创作积分', '首购', '翻倍', '订阅', '会员卡'];
  if (bad.some((word) => title.includes(word))) return false;
  if (cp.benefit.amount === 100) return true;
  return title.includes('100 credits') || title.includes('每日领取') || title.includes('每天领');
}

export function findClaimable(campaigns) {
  return campaigns.find((cp) => cp.claimStatus.toUpperCase() === 'CLAIMABLE') || null;
}

export function classifyClaim(code, data) {
  if (code === 409) return { status: QODER_STATUS.ALREADY_CLAIMED, credits: 0, message: '服务端返回 409（已领取）' };
  let obj;
  try {
    obj = data && typeof data === 'object' ? data : JSON.parse(data);
  } catch {
    if (code >= 200 && code < 300) return { status: QODER_STATUS.CLAIMED, credits: 0, message: 'HTTP 2xx，响应非 JSON' };
    return { status: QODER_STATUS.FAILED, credits: 0, message: httpError('领取', code, data).message };
  }
  const fields = [];
  flattenFields(obj, fields);
  let state = '';
  let failureCode = '';
  let message = '';
  let credits = 0;
  let grant = false;
  let replayed = false;
  for (const f of fields) {
    const key = normalizedKey(f.key);
    if (typeof f.value === 'string') {
      if (['status', 'result', 'claimstatus'].includes(key) && !state) state = f.value.trim().toUpperCase();
      else if (key === 'failurecode' && !failureCode) failureCode = f.value.trim().toUpperCase();
      else if (['message', 'msg', 'errormessage'].includes(key) && !message) message = f.value.trim();
      else if (key === 'grantid') grant = true;
    } else if (typeof f.value === 'boolean') {
      if (key === 'replayed' && f.value) replayed = true;
    } else if (typeof f.value === 'number') {
      if (key === 'amount' && credits === 0) credits = f.value;
    }
  }
  const blocked = state === 'BLOCKED' || failureCode === 'SAME_PERSON_ALREADY_CLAIMED';
  if (blocked) return { status: QODER_STATUS.BLOCKED, credits: 0, message: '同一设备身份下今日已有其他账号领取（服务端未发放）' };
  if (code < 200 || code >= 300) {
    if (state === 'ALREADY_CLAIMED' || replayed) return { status: QODER_STATUS.ALREADY_CLAIMED, credits, message: '已领取' };
    return { status: QODER_STATUS.FAILED, credits: 0, message: httpError('领取', code, data).message };
  }
  if (state === 'CLAIMED' || state === 'SUCCESS' || state === 'OK' || grant) return { status: QODER_STATUS.CLAIMED, credits, message: '领取成功' };
  if (replayed || state === 'ALREADY_CLAIMED' || state === 'ALREADYCLAIMED') return { status: QODER_STATUS.ALREADY_CLAIMED, credits, message: '今日已领取' };
  if (state && state.includes('FAIL')) return { status: QODER_STATUS.FAILED, credits: 0, message };
  return { status: QODER_STATUS.CLAIMED, credits, message: 'HTTP 2xx（响应结构未识别，已按成功处理）' };
}

function findMapByKey(v, key) {
  if (!v || typeof v !== 'object') return null;
  if (Array.isArray(v)) {
    for (const item of v) { const found = findMapByKey(item, key); if (found) return found; }
    return null;
  }
  if (v[key] && typeof v[key] === 'object' && !Array.isArray(v[key])) return v[key];
  for (const val of Object.values(v)) {
    if (val && typeof val === 'object') { const found = findMapByKey(val, key); if (found) return found; }
  }
  return null;
}

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function formatQuotaPart(label, map) {
  if (!map) return '';
  const remaining = toNumber(map.remaining) ?? 0;
  const total = toNumber(map.total) ?? 0;
  if (total === 0 && remaining === 0) return '';
  return `${label}剩余 ${formatNumber(remaining)}/${formatNumber(total)}`;
}

export function formatQuota(root) {
  const userQuota = findMapByKey(root, 'userQuota');
  const addon = findMapByKey(root, 'addOnQuota');
  const parts = [];
  const a = formatQuotaPart('套餐', userQuota);
  const b = formatQuotaPart('资源包', addon);
  if (a) parts.push(a);
  if (b) parts.push(b);
  return parts.join(' / ');
}

export class QoderChecker {
  constructor({ base, fetchImpl, logger = null, clientType = '10', userAgent = 'Qoder', timeoutMs = 20000, claimBody = '', now = Date.now }) {
    this.base = String(base || '').replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.clientType = String(clientType || '10');
    this.userAgent = String(userAgent || 'Qoder');
    this.timeoutMs = timeoutMs;
    this.claimBody = claimBody === undefined || claimBody === null ? '' : String(claimBody);
    this.now = now;
  }

  async list(headers) {
    const params = new URLSearchParams();
    params.set('forceRefresh', 'true');
    if (this.clientType) params.set('clientType', this.clientType);
    const res = await requestJson(this.fetchImpl, 'GET', endpoint(this.base, `/sash/api/v1/me/campaigns?${params.toString()}`), headers, undefined, { timeoutMs: this.timeoutMs });
    let root;
    try { root = JSON.parse(res.data); }
    catch { return { code: res.status, campaigns: [], raw: res.data, error: new Error(`活动列表响应不是 JSON: ${safeSnippet(res.data, 160)}`) }; }
    return { code: res.status, campaigns: findCampaigns(root), raw: res.data, error: null };
  }

  async claim(headers, id) {
    const res = await requestJson(this.fetchImpl, 'POST', endpoint(this.base, `/sash/api/v1/me/campaigns/${encodeURIComponent(id)}/claim`), headers, this.claimBody, { timeoutMs: this.timeoutMs });
    return classifyClaim(res.status, res.data);
  }

  async quota(headers) {
    try {
      const res = await requestJson(this.fetchImpl, 'GET', endpoint(this.base, '/api/v2/quota/usage'), headers, undefined, { timeoutMs: this.timeoutMs });
      if (res.status < 200 || res.status >= 300) return '';
      return formatQuota(JSON.parse(res.data));
    } catch { return ''; }
  }

  async run({ headers, dryRun = false, refresh = null }) {
    const out = { status: '', message: '', credits: 0, quota: '', raw: '', campaignKey: '', campaigns: 0 };
    let h = headers;
    let listed = await this.list(h);
    if (!listed.error && (listed.code === 401 || listed.code === 403) && typeof refresh === 'function') {
      try {
        const refreshed = await refresh();
        if (refreshed) { h = refreshed; listed = await this.list(h); }
      } catch (err) { this.logger?.warn?.(`token 刷新失败，继续使用原凭证: ${safeSnippet(err.message, 160)}`); }
    }
    if (listed.error) { out.status = QODER_STATUS.FAILED; out.message = `活动列表请求失败: ${listed.error.message}`; return out; }
    if (listed.code < 200 || listed.code >= 300) { out.status = QODER_STATUS.FAILED; out.message = httpError('活动列表', listed.code, listed.raw).message; return out; }
    const campaigns = listed.campaigns;
    out.campaigns = campaigns.length;
    out.raw = safeSnippet(listed.raw, 500);
    const targets = [];
    let latestClaimed = null;
    let blockedCampaign = false;
    for (const cp of campaigns) {
      if (!isRewardCampaign(cp)) continue;
      const state = campaignState(cp);
      if (state === 'CLAIMABLE') targets.push(cp);
      else if (state === 'CLAIMED') {
        if (!latestClaimed || cp.startAt > latestClaimed.startAt) latestClaimed = cp;
      } else if (state === 'BLOCKED') blockedCampaign = true;
    }
    if (!targets.length) {
      if (blockedCampaign) {
        out.status = QODER_STATUS.BLOCKED;
        out.message = '同一设备身份下今日已有其他账号领取（服务端未发放）';
        out.quota = await this.quota(h);
        return out;
      }
      if (latestClaimed) {
        out.campaignKey = latestClaimed.campaignKey;
        if (!latestClaimed.endAt || this.now() < latestClaimed.endAt) {
          out.status = QODER_STATUS.ALREADY_CLAIMED;
          out.message = '今日额度已领取';
        } else {
          out.status = QODER_STATUS.NO_CAMPAIGN;
          out.message = '当前只有已过期的活动，新的签到活动尚未放出';
        }
      } else {
        out.status = QODER_STATUS.NO_CAMPAIGN;
        out.message = '活动列表中没有可领取的每日 Credits / QBot 活动';
      }
      out.quota = await this.quota(h);
      return out;
    }
    out.campaignKey = targets[0].campaignKey;
    if (dryRun) {
      out.status = QODER_STATUS.DRY_RUN;
      out.message = `将领取 ${targets.length} 个活动（未实际提交）`;
      out.credits = targets[0].benefit.amount;
      out.quota = await this.quota(h);
      return out;
    }
    const messages = [];
    let claimed = 0;
    let already = 0;
    for (const cp of targets) {
      let status; let credits; let msg; let raw;
      const id = cp.campaignId || cp.id;
      try {
        const res = await this.claimOneRaw(h, id);
        out.raw = safeSnippet(res.raw, 500);
        ({ status, credits, message: msg } = res.result);
      } catch (err) {
        status = QODER_STATUS.FAILED; credits = 0; msg = err.message; raw = '';
      }
      if (status === QODER_STATUS.CLAIMED) { claimed += 1; out.credits += credits; }
      else if (status === QODER_STATUS.ALREADY_CLAIMED) already += 1;
      else messages.push(`${id}: ${msg}`);
    }
    if (claimed > 0) { out.status = QODER_STATUS.CLAIMED; out.message = `领取成功（新建 ${claimed} 项，已领 ${already} 项）`; }
    else if (already > 0) { out.status = QODER_STATUS.ALREADY_CLAIMED; out.message = '今日额度已领取（服务端幂等返回）'; }
    else { out.status = QODER_STATUS.FAILED; out.message = `领取失败: ${messages.join('; ')}`; }
    if (out.status === QODER_STATUS.CLAIMED || out.status === QODER_STATUS.ALREADY_CLAIMED) out.quota = await this.quota(h);
    return out;
  }

  async claimOneRaw(headers, id) {
    const res = await requestJson(this.fetchImpl, 'POST', endpoint(this.base, `/sash/api/v1/me/campaigns/${encodeURIComponent(id)}/claim`), headers, this.claimBody, { timeoutMs: this.timeoutMs });
    return { result: classifyClaim(res.status, res.data), raw: res.data };
  }
}

export function buildApiBaseForRealm(cfg, realm) {
  const r = String(realm || '').toLowerCase() === 'intl' ? 'intl' : 'cn';
  const override = r === 'intl' ? cfg?.device?.intl_openapi : cfg?.device?.cn_openapi;
  if (override) return String(override).replace(/\/+$/, '');
  const base = String(cfg?.api_base || '');
  if (!base.includes('qoder')) return '';
  return QODER_SITES[r].openapi;
}

export function buildAuthComponents({ cfg, acc, fetchImpl, logger = null, now = Date.now }) {
  const realm = acc.realm === 'intl' ? 'intl' : 'cn';
  const base = String(acc.api_base || cfg.api_base || QODER_SITES[realm].openapi).replace(/\/+$/, '');
  const timeoutMs = Math.max(1, Number(cfg.http?.timeout_seconds || 20)) * 1000;
  const resolver = new QoderAuthResolver({
    base, fetchImpl, logger, clientType: cfg.client_type, cosyVersion: cfg.cosy_version,
    userAgent: cfg.http?.user_agent || 'Qoder', deviceOpenApi: base, realm,
    machine: cfg.intl?.machine || {}, timeoutMs, now,
  });
  const checker = new QoderChecker({
    base, fetchImpl, logger, clientType: cfg.client_type, userAgent: cfg.http?.user_agent || 'Qoder',
    timeoutMs, claimBody: realm === 'intl' ? '{}' : '', now,
  });
  return { realm, base, resolver, checker };
}
