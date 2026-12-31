// 账号级客户端身份：扫码登录时生成/绑定，派发时原样复用。
// 每个账号只属于一个端，禁止把同一套 Cookie 拿去套桌面/Mac/移动等不同端身份。
import crypto from 'node:crypto';
import { CLIENT_VERSION_DEFAULTS } from './signer.mjs';
import { readSamanthaVersionProfile } from './samantha-runtime.mjs';

// 桌面客户端版本基线（2026-12-26 安装包资源核对）：
//   Mac 2.42.12：pc_version=2.42.12；bundle com.bot.pc.doubao；内置 entry-main/entry-chat-app runtime=3.51.3；
//     channel=mac_official；UA=... Chrome/147.0.0.0 ... SamanthaDoubao/2.42.12。
//   Windows 2.41.16：pc_version=2.41.16；内置 entry-main=3.50.7；
//     channel=win；UA=... Windows NT 10.0 ... SamanthaDoubao/2.41.16。
// 旧账号在 store 启动时会通过 backfillClientIdentity 同步到下列默认值或同步清单画像；
// 同步清单（samantha-hotupdate-mac/windows.json）如停留在旧版本，需要在部署时重新生成并覆盖。
export const LEGACY_MAC_CHANNEL = 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos';
export const LEGACY_MAC_PC_VERSION = '2.40.20';
export const LEGACY_MAC_RUNTIME_VERSION = '3.49.14';

export const CLIENT_SURFACES = Object.freeze({
  'mac-client': Object.freeze({
    surface: 'mac-client', label: 'Mac 客户端', profile: 'mac', platform: 'macos',
    channel: CLIENT_VERSION_DEFAULTS.mac.channel,
    runtimeVersion: CLIENT_VERSION_DEFAULTS.mac.runtimeVersion,
    pcVersion: CLIENT_VERSION_DEFAULTS.mac.pcVersion,
    chromiumVersion: CLIENT_VERSION_DEFAULTS.mac.chromiumVersion,
    appId: '582478', versionCode: '20800', osType: 3, terminalType: 1, userAgent: CLIENT_VERSION_DEFAULTS.mac.userAgent,
  }),
  'windows-client': Object.freeze({
    surface: 'windows-client', label: 'Windows 客户端', profile: 'desktop', platform: 'windows',
    channel: CLIENT_VERSION_DEFAULTS.windows.channel,
    runtimeVersion: CLIENT_VERSION_DEFAULTS.windows.runtimeVersion,
    pcVersion: CLIENT_VERSION_DEFAULTS.windows.pcVersion,
    chromiumVersion: CLIENT_VERSION_DEFAULTS.windows.chromiumVersion,
    appId: '582478', versionCode: '20800', osType: 1, terminalType: 1, userAgent: CLIENT_VERSION_DEFAULTS.windows.userAgent,
  }),
});

export const ACCOUNT_IDENTITY_SURFACES = Object.freeze([
  'mac-client', 'windows-client', 'web-macos', 'web-windows', 'web-linux',
  'ios', 'ipados', 'android',
]);

const VALID_PROFILES = ['', 'desktop', 'mac', 'ios', 'android'];
const SURFACE_LABELS = Object.freeze({
  'mac-client': 'Mac 客户端',
  'windows-client': 'Windows 客户端',
  'web-macos': 'Mac 网页版',
  'web-windows': 'Windows 网页版',
  'web-linux': 'Linux 网页版',
  ios: 'iOS 客户端',
  ipados: 'iPad 客户端',
  android: 'Android 客户端',
});

function clean(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function normalizeSurface(value, raw = {}) {
  const explicit = clean(value, 32).toLowerCase();
  if (explicit) {
    if (!ACCOUNT_IDENTITY_SURFACES.includes(explicit)) throw new Error(`invalid identity surface: ${explicit} (allowed: ${ACCOUNT_IDENTITY_SURFACES.join(', ')})`);
    return explicit;
  }
  const platform = clean(raw.platform, 20).toLowerCase();
  const profile = clean(raw.profile, 20).toLowerCase();
  if (profile === 'mac' || platform === 'macos') return 'mac-client';
  if (profile === 'desktop' || platform === 'windows') return 'windows-client';
  if (profile === 'android' || platform === 'android') return 'android';
  if (profile === 'ios' || platform === 'ios' || platform === 'ipados') return platform === 'ipados' ? 'ipados' : 'ios';
  if (platform === 'web') return 'web-windows';
  return '';
}

export function profileForSurface(surface) {
  if (surface === 'mac-client') return 'mac';
  if (surface === 'windows-client') return 'desktop';
  if (surface === 'ios' || surface === 'ipados') return 'ios';
  if (surface === 'android') return 'android';
  return '';
}

export function platformForSurface(surface) {
  if (surface === 'mac-client') return 'macos';
  if (surface === 'windows-client') return 'windows';
  if (surface === 'ios') return 'ios';
  if (surface === 'ipados') return 'ipados';
  if (surface === 'android') return 'android';
  if (surface === 'web-macos') return 'web';
  if (surface === 'web-linux') return 'web';
  return 'web';
}

export function surfaceLabel(surface) {
  return SURFACE_LABELS[surface] || surface || '';
}

function genNumericId(length = 16) {
  const n = Math.max(1, Math.trunc(Number(length) || 16));
  let out = String(crypto.randomInt(1, 10));
  for (let i = 1; i < n; i++) out += String(crypto.randomInt(0, 10));
  return out;
}

/** 判断一个客户端身份是否已通过官方 desktop/device_register 注册并带服务端签发的 DID/iid。 */
export function isRegisteredClientIdentity(raw) {
  let identity;
  try { identity = normalizeAccountIdentity(raw); } catch { return false; }
  if (!identity || !String(identity.surface || '').endsWith('-client')) return false;
  return Boolean(
    identity.deviceId
    && identity.iid
    && (identity.deviceRegistered === true || identity.registrationSource === 'desktop-device-register')
  );
}

/** 生成一套全新的客户端身份；每次新扫码独立生成，绝不按宿主机或其它账号复用设备标识。 */
export function freshClientIdentity(surface = 'mac-client', { deviceId, iid, webId, teaUuid, webTabId, browserLanguage, now = Date.now(), env = null } = {}) {
  const meta = CLIENT_SURFACES[surface];
  if (!meta) throw new Error(`unsupported client login surface: ${surface}`);
  const hotProfile = env ? readSamanthaVersionProfile(env, now, { surface: meta.surface }) : null;
  const target = hotProfile ? {
    pcVersion: hotProfile.pcVersion || meta.pcVersion,
    runtimeVersion: hotProfile.runtimeVersion || meta.runtimeVersion,
    chromiumVersion: hotProfile.chromiumVersion || meta.chromiumVersion,
    channel: hotProfile.channel || meta.channel,
    userAgent: hotProfile.userAgent || meta.userAgent,
  } : meta;
  const dev = clean(deviceId, 64) || genNumericId(16);
  const ins = clean(iid, 64) || genNumericId(16);
  // 2026-12-21 官方 Mac 2.41.14 页面日志/SDK 核对：
  //   web_id 是独立且长期稳定的 19 位数字标识（主要供登录/旧协议）；
  //   PC 客户端公共参数里的 tea_uuid 与 device_id 同源（实机日志两者相等）。
  // 两者随账号身份一起持久化，绝不能每次请求临时生成。
  const webid = clean(webId, 64) || genNumericId(19);
  const tea = clean(teaUuid, 64) || dev;
  return normalizeAccountIdentity({
    surface: meta.surface,
    platform: meta.platform,
    profile: meta.profile,
    deviceId: dev,
    iid: ins,
    webId: webid,
    teaUuid: tea,
    webTabId: clean(webTabId, 64) || crypto.randomUUID(),
    browserLanguage: clean(browserLanguage, 20) || 'zh-CN',
    fp: 'verify_' + dev,
    userAgent: target.userAgent,
    channel: target.channel,
    runtimeVersion: target.runtimeVersion,
    samanthaRuntimeVersion: target.runtimeVersion,
    pcVersion: target.pcVersion,
    chromiumVersion: target.chromiumVersion,
    appId: meta.appId,
    versionCode: meta.versionCode,
    osType: meta.osType,
    terminalType: meta.terminalType,
    capturedAt: new Date(now).toISOString(),
  });
}

/** 规范化账号身份对象；空对象返回 null，非法 surface 抛错。 */
export function normalizeAccountIdentity(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('account identity must be an object');
  const surface = normalizeSurface(raw.surface, raw);
  const fields = {
    surface,
    platform: clean(raw.platform, 20).toLowerCase() || (surface ? platformForSurface(surface) : ''),
    profile: clean(raw.profile, 20).toLowerCase() || (surface ? profileForSurface(surface) : ''),
    deviceId: clean(raw.deviceId || raw.device_id, 64),
    iid: clean(raw.iid, 64),
    fp: clean(raw.fp || raw.verifyFp, 160),
    userAgent: clean(raw.userAgent || raw.ua, 400),
    channel: clean(raw.channel, 160),
    runtimeVersion: clean(raw.runtimeVersion, 40),
    pcVersion: clean(raw.pcVersion, 40),
    chromiumVersion: clean(raw.chromiumVersion, 40),
    appId: clean(raw.appId, 32),
    versionCode: clean(raw.versionCode, 20),
    osType: Number.isFinite(Number(raw.osType)) ? Math.round(Number(raw.osType)) : undefined,
    terminalType: Number.isFinite(Number(raw.terminalType)) ? Math.round(Number(raw.terminalType)) : undefined,
    webId: clean(raw.webId || raw.web_id, 128),
    teaUuid: clean(raw.teaUuid || raw.tea_uuid, 64),
    webTabId: clean(raw.webTabId || raw.web_tab_id, 64),
    browserLanguage: clean(raw.browserLanguage || raw.browser_language, 20),
    acceptLanguage: clean(raw.acceptLanguage || raw.accept_language, 80),
    samanthaRuntimeVersion: clean(raw.samanthaRuntimeVersion || raw.samanthaRuntime, 40),
    msToken: clean(raw.msToken, 512),
    offlineFile: clean(raw.offlineFile || raw.mobileBundleFile, 512),
    clientPack: clean(raw.clientPack || raw.clientPackId, 120),
    capturedAt: clean(raw.capturedAt, 40),
    // 官方 desktop/device_register 签发与硬件画像留档；用于审计每账号独立设备身份。
    deviceToken: clean(raw.deviceToken, 1024),
    deviceRegistered: raw.deviceRegistered === true ? true : undefined,
    registrationSource: clean(raw.registrationSource, 40),
    registeredAt: clean(raw.registeredAt, 40),
    deviceModel: clean(raw.deviceModel, 80),
    hardwareUuid: clean(raw.hardwareUuid || raw.macosUuid || raw.pcUuid, 80),
    hardwareSerial: clean(raw.hardwareSerial || raw.macosSerial || raw.pcSerial, 80),
    hardwareSku: clean(raw.hardwareSku || raw.sku, 80),
    macAddress: clean(raw.macAddress || raw.mac, 40),
    osVersion: clean(raw.osVersion, 40),
    resolution: clean(raw.resolution, 40),
  };
  if (!fields.profile) fields.profile = profileForSurface(fields.surface);
  if (!VALID_PROFILES.includes(fields.profile)) throw new Error(`invalid identity profile: ${fields.profile}`);
  const expectedProfile = profileForSurface(fields.surface);
  if (expectedProfile && fields.profile !== expectedProfile) {
    throw new Error(`identity surface ${fields.surface} requires profile ${expectedProfile}, got ${fields.profile}`);
  }
  if (surface?.endsWith('-client') && fields.deviceId && !fields.fp) fields.fp = 'verify_' + fields.deviceId;
  for (const [k, v] of Object.entries(fields)) {
    if (v === '' || v === undefined) delete fields[k];
  }
  if (!Object.keys(fields).length) return null;
  return fields;
}

export function maskIdentityValue(value, keepStart = 3, keepEnd = 3) {
  const s = String(value || '');
  if (!s) return '';
  if (s.length <= keepStart + keepEnd + 2) return s.slice(0, 1) + '***';
  return `${s.slice(0, keepStart)}…${s.slice(-keepEnd)}`;
}

/** 给管理后台安全展示的身份摘要（不回传完整 deviceId / fp / iid）。 */
export function publicIdentity(raw) {
  let identity;
  try { identity = normalizeAccountIdentity(raw); } catch { return null; }
  if (!identity) return null;
  return {
    surface: identity.surface || '',
    label: surfaceLabel(identity.surface),
    platform: identity.platform || '',
    profile: identity.profile || '',
    deviceIdMasked: maskIdentityValue(identity.deviceId),
    fpMasked: maskIdentityValue(identity.fp, 7, 3),
    hasIid: Boolean(identity.iid),
    hasWebId: Boolean(identity.webId),
    hasTeaUuid: Boolean(identity.teaUuid),
    hasWebTabId: Boolean(identity.webTabId),
    webIdMasked: maskIdentityValue(identity.webId),
    channel: identity.channel || '',
    appId: identity.appId || '',
    capturedAt: identity.capturedAt || '',
    offlineFile: identity.offlineFile || '',
    clientPack: identity.clientPack || '',
    deviceRegistered: identity.deviceRegistered === true,
    hasDeviceToken: Boolean(identity.deviceToken),
    registrationSource: identity.registrationSource || '',
    registeredAt: identity.registeredAt || '',
    deviceModel: identity.deviceModel || '',
  };
}

/**
 * 给旧账号补全持久化的 web_id / tea_uuid / 设备标识（只补一次，由 store 落盘）。
 * 每个账号必须各用一套独立的 deviceId/iid/fp，禁止按宿主机全局身份覆盖。
 * 返回 { identity, changed }，不修改原对象。
 */
export function backfillClientIdentity(raw, { env = process.env } = {}) {
  let identity;
  try { identity = normalizeAccountIdentity(raw); } catch { return { identity: null, changed: false }; }
  if (!identity) return { identity: null, changed: false };
  let changed = false;
  const set = (key, value) => {
    if (identity[key] !== value) { identity[key] = value; changed = true; }
  };
  if (String(identity.surface || '').endsWith('-client')) {
    // 不再本地随机生成 deviceId/iid：客户端 DID/iid 必须由官方 desktop/device_register 签发，
    // 缺失时由扫码/设备初始化流程重新向官方注册，杜绝假 ID 与共享单机 ID。
    if (!identity.webId) set('webId', genNumericId(19));
    // PC 客户端 tea_uuid 与 device_id 同源；旧回填曾把 tea_uuid 设成 iid，这里一并纠正。
    if (identity.deviceId) set('teaUuid', identity.deviceId);
    // 保留真实 s_v_web_id（verify_mx...）；只有缺失时才用设备号兜底，禁止每次启动覆盖真实指纹。
    if (identity.deviceId && identity.surface === 'mac-client' && !identity.fp) set('fp', 'verify_' + identity.deviceId);
    if (!identity.webTabId) set('webTabId', crypto.randomUUID());
    if (!identity.browserLanguage) set('browserLanguage', 'zh-CN');
    const meta = CLIENT_SURFACES[identity.surface];
    if (meta) {
      // 以按端同步的热更新画像为最高优先级（未来 2.41.15 / 2.40.21 等只需更新对应清单）；
      // 没有清单时用 CLIENT_SURFACES 静态基线，并自动纠正旧版 Mac 遗留默认值。
      const hotProfile = meta.surface.endsWith('-client')
        ? readSamanthaVersionProfile(env, Date.now(), { surface: meta.surface })
        : null;
      const target = hotProfile ? {
        pcVersion: hotProfile.pcVersion || meta.pcVersion,
        runtimeVersion: hotProfile.runtimeVersion || meta.runtimeVersion,
        chromiumVersion: hotProfile.chromiumVersion || meta.chromiumVersion,
        channel: hotProfile.channel || meta.channel,
        userAgent: hotProfile.userAgent || meta.userAgent,
      } : meta;
      if (hotProfile) {
        // 同步清单是对应登录端的可验证来源：该端账号身份全部跟随，升级客户端只需更新清单+重启网关。
        set('pcVersion', target.pcVersion);
        set('runtimeVersion', target.runtimeVersion);
        set('samanthaRuntimeVersion', target.runtimeVersion);
        set('chromiumVersion', target.chromiumVersion);
        set('channel', target.channel);
        set('userAgent', target.userAgent);
      } else {
        if (!identity.pcVersion || identity.pcVersion === LEGACY_MAC_PC_VERSION) set('pcVersion', target.pcVersion);
        if (!identity.runtimeVersion || identity.runtimeVersion === LEGACY_MAC_RUNTIME_VERSION) set('runtimeVersion', target.runtimeVersion);
        if (!identity.samanthaRuntimeVersion || identity.samanthaRuntimeVersion === LEGACY_MAC_RUNTIME_VERSION) set('samanthaRuntimeVersion', target.runtimeVersion);
        if (!identity.chromiumVersion) set('chromiumVersion', target.chromiumVersion);
        if (!identity.channel || (identity.surface === 'mac-client' && identity.channel === LEGACY_MAC_CHANNEL)) set('channel', target.channel);
        if (!identity.userAgent || /SamanthaDoubao\//.test(identity.userAgent)) set('userAgent', target.userAgent);
      }
      if (identity.deviceId && !identity.fp) set('fp', 'verify_' + identity.deviceId);
    }
  }
  return { identity, changed };
}

/** 从账号 profile 推断默认登录端；用于旧账号无身份时选择扫码端。 */
export function defaultSurfaceForProfile(profile) {
  if (profile === 'mac') return 'mac-client';
  if (profile === 'desktop') return 'windows-client';
  return 'mac-client';
}
