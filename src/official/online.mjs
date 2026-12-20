// 官方 CLI 账号在线检测（DCD 内置实现）：复用 headless 登录会话查询设备在线状态，
// 不调用仓库外脚本或 homelab 工具。
import fs from 'node:fs';

const DOUBAO_ORIGIN = 'https://www.doubao.com';
const HEADLESS_PROTOCOL_VERSION = '2.32.10';

export function readHeadlessSession(sessionFile) {
  let text;
  try {
    text = fs.readFileSync(sessionFile, 'utf8');
  } catch (error) {
    throw new Error(`cannot read headless session: ${sessionFile}: ${error.message}`);
  }
  let session;
  try {
    session = JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid headless session JSON: ${sessionFile}: ${error.message}`);
  }
  if (!session || typeof session !== 'object') throw new Error(`headless session is not an object: ${sessionFile}`);
  return session;
}

export function buildSessionCookieHeader(session, { nowMs = Date.now() } = {}) {
  const raw = Array.isArray(session?.cookies) ? session.cookies : [];
  const cookies = [];
  for (const cookie of raw) {
    if (!cookie || typeof cookie.name !== 'string' || typeof cookie.value !== 'string') continue;
    const domain = String(cookie.domain || 'www.doubao.com').replace(/^\./u, '').toLowerCase();
    if (domain !== 'doubao.com' && !domain.endsWith('.doubao.com')) continue;
    const expires = Number(cookie.expires);
    if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= nowMs) continue;
    cookies.push(`${cookie.name}=${cookie.value}`);
  }
  if (!cookies.length) throw new Error('headless session has no cookies');
  return cookies.join('; ');
}

export async function checkHeadlessDeviceOnline(account, {
  fetchImpl = fetch,
  nowMs = Date.now(),
} = {}) {
  const check = account.onlineCheck;
  const session = readHeadlessSession(check.sessionFile);
  const cookie = buildSessionCookieHeader(session, { nowMs });
  const csrf = cookie.split('; ').find((item) => item.startsWith('passport_csrf_token='))?.slice('passport_csrf_token='.length);
  const url = new URL('/alice/dispatch/all_devices', DOUBAO_ORIGIN);
  const params = {
    aid: check.aid || '1044603',
    device_platform: 'web',
    samantha_web: '1',
    pc_version: HEADLESS_PROTOCOL_VERSION,
    doubao_pc_version: HEADLESS_PROTOCOL_VERSION,
    version_code: '20800',
    language: 'zh',
    region: 'CN',
    sys_region: 'CN',
    ...(session.device?.web_id ? { web_id: String(session.device.web_id) } : {}),
    ...(session.device?.device_id ? { device_id: String(session.device.device_id) } : {}),
    all_pc: '1',
    all_pc_2: '1',
    aggregate_by_pc_uuid: '1',
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const headers = {
    accept: '*/*',
    'accept-language': 'zh-CN,zh;q=0.9',
    'agw-js-conv': 'str',
    'content-type': 'application/json',
    referer: 'https://www.doubao.com/chat/',
    'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
    cookie,
    ...(csrf ? { 'x-tt-passport-csrf-token': csrf } : {}),
  };
  const timeoutMs = Math.max(1000, Number(check.timeoutMs) || 20000);
  const response = await fetchImpl(url.href, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 401 || response.status === 403) {
    return { status: 'UNKNOWN', detail: `headless session rejected (HTTP ${response.status})` };
  }
  if (!response.ok) {
    return { status: 'UNKNOWN', detail: `device list request failed (HTTP ${response.status})` };
  }
  let data;
  try {
    data = await response.json();
  } catch {
    return { status: 'UNKNOWN', detail: 'device list returned invalid JSON' };
  }
  const devices = [...(data?.data?.devices || []), ...(data?.data?.extra_devices || [])];
  const device = devices.find((item) => {
    if (check.deviceId && String(item?.device_id) === check.deviceId) return true;
    return Boolean(check.deviceName) && item?.device_name === check.deviceName;
  });
  if (!device) {
    return { status: 'UNKNOWN', detail: `device not listed (${check.deviceId || check.deviceName})` };
  }
  const online = Boolean(device.is_online);
  return {
    status: online ? 'ONLINE' : 'OFFLINE',
    detail: `device ${String(device.device_id || check.deviceId || '')} ${online ? 'online' : 'offline'}`,
  };
}