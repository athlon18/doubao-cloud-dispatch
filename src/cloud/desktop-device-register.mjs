// 官方桌面客户端设备初始化与上报协议（Doubao Desktop DeviceService）：
//   1) POST https://api-normal.doubao.com/service/2/desktop/device_register/
//      - query 携带 aid / channel / os / os_version / device_platform / version_code / 硬件标识
//      - body 为 ss_app_log JSON（header + magic_tag + _gen_time）
//      - 服务端签发 device_id_str / install_id_str / device_token
//   2) POST https://api-normal.doubao.com/service/2/app_alert_check/ 激活设备
// 每个账号独立生成一套合成 Mac/Windows 硬件画像并向官方设备服务注册，拿到服务端签发 DID/IID；
// 禁止本地随机伪造 deviceId/iid，也禁止多个账号复用同一个物理设备 DID。
import crypto from 'node:crypto';
import { CLIENT_SURFACES, freshClientIdentity, normalizeAccountIdentity } from './identity.mjs';
import { readSamanthaVersionProfile } from './samantha-runtime.mjs';

export const DEVICE_REGISTER_URL = 'https://api-normal.doubao.com/service/2/desktop/device_register/';
export const DEVICE_ACTIVATE_URL = 'https://api-normal.doubao.com/service/2/app_alert_check/';
const DEVICE_API_HOST = 'https://api-normal.doubao.com';
const APP_NAME = 'Doubao';
const APP_PACKAGE = 'com.bot.pc.doubao';
const SDK_VERSION = '2.0.1';
const DEVICE_ID_RE = /^[1-9]\d{8,24}$/;
const MAC_MODELS = Object.freeze([
  Object.freeze({ model: 'MacBookPro17,1', resolution: '2880x1800', skuPrefix: 'Mac-63001698E7A22894' }),
  Object.freeze({ model: 'MacBookPro18,3', resolution: '3024x1964', skuPrefix: 'Mac-6F1B3B8D58B0E8C7' }),
  Object.freeze({ model: 'MacBookAir10,1', resolution: '2560x1600', skuPrefix: 'Mac-0A4F2D6E8C1B7A93' }),
]);

function hex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomMac() {
  const tail = Array.from(crypto.randomBytes(5), (b) => b.toString(16).padStart(2, '0').toUpperCase());
  return ['02', ...tail].join(':');
}

function randomUuidUpper() {
  return crypto.randomUUID().toUpperCase();
}

function randomMacSerial() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
  let out = 'C02';
  for (let i = 0; i < 8; i++) out += alphabet[crypto.randomInt(0, alphabet.length)];
  return out;
}

/** 生成一台合成但字段完整的 Mac/Windows 设备画像；仅用于向官方设备服务注册。 */
export function syntheticDesktopHardware(surface = 'mac-client') {
  const meta = CLIENT_SURFACES[surface];
  if (!meta) throw new Error(`unsupported desktop surface: ${surface}`);
  if (surface === 'windows-client') {
    return {
      platform: 'windows',
      os: 'Windows',
      osVersion: '10.0.22631',
      devicePlatform: 'windows',
      deviceModel: 'PC',
      uuid: randomUuidUpper(),
      serial: hex(8).toUpperCase(),
      sku: '',
      macAddress: randomMac(),
      resolution: '1920x1080',
      timeZone: 8,
      tzName: 'Asia/Shanghai',
      tzOffset: 28800,
      language: 'zh-CN',
      region: 'CN',
    };
  }
  const picked = MAC_MODELS[crypto.randomInt(0, MAC_MODELS.length)];
  return {
    platform: 'macos',
    os: 'MacOS',
    osVersion: '26.6.2',
    devicePlatform: 'MacOS',
    deviceModel: picked.model,
    uuid: randomUuidUpper(),
    serial: randomMacSerial(),
    sku: picked.skuPrefix,
    macAddress: randomMac(),
    resolution: picked.resolution,
    timeZone: 8,
    tzName: 'Asia/Shanghai',
    tzOffset: 28800,
    language: 'zh-CN',
    region: 'CN',
  };
}

/** 构造与官方 DeviceService 一致的注册请求 URL 与 JSON 体。 */
export function buildDesktopDeviceRegistration({ surface = 'mac-client', identity, hardware, now = Date.now() } = {}) {
  const meta = CLIENT_SURFACES[surface];
  if (!meta) throw new Error(`unsupported desktop registration surface: ${surface}`);
  const hw = hardware || syntheticDesktopHardware(surface);
  const aid = Number(meta.appId);
  const versionCode = Number(meta.versionCode);
  const appVersion = String(identity?.pcVersion || meta.pcVersion);
  const channel = String(identity?.channel || meta.channel);
  const query = new URLSearchParams({
    aid: String(aid),
    channel,
    os: hw.os,
    os_version: hw.osVersion,
    device_platform: hw.devicePlatform,
    version_code: String(versionCode),
    ...(hw.platform === 'macos'
      ? { macos_uuid: hw.uuid, macos_serial: hw.serial }
      : { pc_uuid: hw.uuid, pc_serial: hw.serial }),
  });
  const hardwareFields = hw.platform === 'macos'
    ? { macos_uuid: hw.uuid, macos_serial: hw.serial, sku: hw.sku }
    : { pc_uuid: hw.uuid, pc_serial: hw.serial };
  const body = {
    magic_tag: 'ss_app_log',
    header: {
      device_id: 0,
      install_id: 0,
      aid,
      app_name: APP_NAME,
      app_package: APP_PACKAGE,
      package: APP_PACKAGE,
      version_code: versionCode,
      app_version: appVersion,
      channel,
      os: hw.os,
      os_version: hw.osVersion,
      device_platform: hw.devicePlatform,
      device_model: hw.deviceModel,
      time_zone: hw.timeZone,
      tz_name: hw.tzName,
      tz_offset: hw.tzOffset,
      app_language: hw.language,
      app_region: hw.region.toLowerCase(),
      region: hw.region,
      mac_address: hw.macAddress,
      resolution: hw.resolution,
      sdk_version: SDK_VERSION,
      ...hardwareFields,
    },
    _gen_time: Number(now),
  };
  return {
    url: `${DEVICE_API_HOST}/service/2/desktop/device_register/?${query.toString()}`,
    body,
    hardware: hw,
    appVersion,
    versionCode,
    aid,
    channel,
  };
}

function parseId(value) {
  if (typeof value === 'string' && DEVICE_ID_RE.test(value.trim())) return value.trim();
  return '';
}

function responseTextSafe(value, limit = 300) {
  return String(value == null ? '' : value).replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f]/g, '').trim().slice(0, limit);
}

/** 调官方设备注册接口，拿到服务端签发的 DID/iid/device_token。 */
export async function registerDesktopDevice({
  surface = 'mac-client',
  identity,
  hardware,
  now = Date.now(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('device registration fetch is unavailable');
  const meta = CLIENT_SURFACES[surface];
  if (!meta) throw new Error(`unsupported desktop registration surface: ${surface}`);
  const registration = buildDesktopDeviceRegistration({ surface, identity, hardware, now });
  const ua = identity?.userAgent || meta.userAgent;
  const response = await fetchImpl(registration.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': ua,
    },
    body: JSON.stringify(registration.body),
    signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* handled below */ }
  if (!response.ok) {
    throw new Error(`官方设备注册 HTTP ${response.status}${parsed?.message ? `：${responseTextSafe(parsed.message)}` : ''}`);
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('官方设备注册返回了无法解析的响应');
  const deviceId = parseId(parsed.device_id_str) || parseId(parsed.device_id);
  const installId = parseId(parsed.install_id_str) || parseId(parsed.install_id);
  if (!deviceId || !installId) {
    throw new Error(`官方设备注册未签发有效 DID/iid（error_code=${parsed.error_code ?? parsed.status_code ?? 'none'}）`);
  }
  const deviceToken = typeof parsed.device_token === 'string' ? parsed.device_token.trim().slice(0, 1024) : '';
  return {
    deviceId,
    installId,
    deviceToken,
    hardware: registration.hardware,
    registration,
    response: parsed,
  };
}

/** 调官方 app_alert_check 接口激活刚注册的设备（与客户端 DeviceService active 流程一致）。 */
export async function activateDesktopDevice({
  surface = 'mac-client',
  deviceId,
  installId,
  identity,
  hardware,
  now = Date.now(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
} = {}) {
  if (!deviceId || !installId) throw new Error('激活设备缺少 DID/iid');
  const meta = CLIENT_SURFACES[surface];
  if (!meta) throw new Error(`unsupported desktop activation surface: ${surface}`);
  const hw = hardware || syntheticDesktopHardware(surface);
  const query = new URLSearchParams({
    aid: String(meta.appId),
    app_name: APP_NAME,
    app_package: APP_PACKAGE,
    version_code: String(meta.versionCode),
    channel: String(identity?.channel || meta.channel),
    os: hw.os,
    device_platform: hw.devicePlatform,
    device_id: deviceId,
    iid: installId,
  });
  const response = await fetchImpl(`${DEVICE_API_HOST}/service/2/app_alert_check/?${query.toString()}`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'User-Agent': identity?.userAgent || meta.userAgent,
    },
    signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* handled below */ }
  const activated = parsed?.message === 'success' || Number(parsed?.data?.is_activated) === 1;
  if (!response.ok || !activated) {
    const code = parsed?.error_code ?? parsed?.status_code ?? response.status;
    throw new Error(`官方设备激活未确认（error_code=${code}）`);
  }
  return parsed;
}

/**
 * 完整设备生命周期：每账号独立合成硬件画像 -> 官方 register 签发 DID/iid/device_token -> app_alert_check 激活。
 * 返回可直接持久化到账号 identity 的对象。
 */
export async function provisionClientIdentity(surface = 'mac-client', {
  env = process.env,
  now = Date.now(),
  fetchImpl = globalThis.fetch,
  logger = null,
  timeoutMs = 15000,
} = {}) {
  const meta = CLIENT_SURFACES[surface];
  if (!meta) throw new Error(`unsupported client identity surface: ${surface}`);
  const versionProfile = readSamanthaVersionProfile(env, now, { surface: meta.surface });
  const seedIdentity = normalizeAccountIdentity({
    ...meta,
    ...(versionProfile ? {
      pcVersion: versionProfile.pcVersion || meta.pcVersion,
      runtimeVersion: versionProfile.runtimeVersion || meta.runtimeVersion,
      chromiumVersion: versionProfile.chromiumVersion || meta.chromiumVersion,
      channel: versionProfile.channel || meta.channel,
      userAgent: versionProfile.userAgent || meta.userAgent,
    } : {}),
    surface: meta.surface,
    platform: meta.platform,
    profile: meta.profile,
  });
  const registered = await registerDesktopDevice({ surface, identity: seedIdentity, now, fetchImpl, timeoutMs });
  await activateDesktopDevice({
    surface,
    deviceId: registered.deviceId,
    installId: registered.installId,
    identity: seedIdentity,
    hardware: registered.hardware,
    now,
    fetchImpl,
    timeoutMs,
  });
  const base = freshClientIdentity(surface, {
    deviceId: registered.deviceId,
    iid: registered.installId,
    now,
    env,
  });
  const identity = normalizeAccountIdentity({
    ...base,
    surface: meta.surface,
    platform: meta.platform,
    profile: meta.profile,
    deviceId: registered.deviceId,
    iid: registered.installId,
    fp: 'verify_' + registered.deviceId,
    teaUuid: registered.deviceId,
    deviceToken: registered.deviceToken,
    deviceRegistered: true,
    registrationSource: 'desktop-device-register',
    registeredAt: new Date(now).toISOString(),
    deviceModel: registered.hardware.deviceModel,
    hardwareUuid: registered.hardware.uuid,
    hardwareSerial: registered.hardware.serial,
    hardwareSku: registered.hardware.sku,
    macAddress: registered.hardware.macAddress,
    osVersion: registered.hardware.osVersion,
    resolution: registered.hardware.resolution,
  });
  try {
    logger?.info?.(`[admin][device-register] registered surface=${surface} device=${registered.deviceId.slice(0, 4)}…${registered.deviceId.slice(-3)} model=${registered.hardware.deviceModel} token=${registered.deviceToken ? 'yes' : 'no'}`);
  } catch { /* logging is best-effort */ }
  return identity;
}