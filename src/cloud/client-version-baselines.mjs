// 跨端客户端版本基线共享常量：供版本态势（client-versions）与客户端画像包（client-profile-pack）共用，
// 避免画像包模块与态势模块互相引用形成循环依赖。
import os from 'node:os';
import path from 'node:path';
import { CLIENT_VERSION_DEFAULTS } from './signer.mjs';
import { IOS_GRACE_VERSION } from './ios-grace.mjs';

export const CLIENT_VERSION_SURFACES = Object.freeze(['mac-client', 'windows-client', 'android', 'ios']);

export const CLIENT_VERSION_LABELS = Object.freeze({
  'mac-client': 'Mac 客户端',
  'windows-client': 'Windows 客户端',
  android: 'Android 客户端',
  ios: 'iOS 客户端',
});

export const CLIENT_VERSION_PLATFORMS = Object.freeze({
  'mac-client': 'macos',
  'windows-client': 'windows',
  android: 'android',
  ios: 'ios',
});

const VERSION_RE = /^\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;

export function cleanClientVersion(value) {
  const s = String(value ?? '').trim();
  return VERSION_RE.test(s) ? s : '';
}

export function cleanClientText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

/** 配置目录解析：DCD_CONFIG_DIR 优先，其次 ~/.config/doubao-cloud-dispatch。 */
export function resolveClientConfigDir(env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return env.DCD_CONFIG_DIR || path.join(home, '.config', 'doubao-cloud-dispatch');
}

/** 规范化版本态势 surface；ipados 归并到 ios 版本线，未知值返回空串。 */
export function normalizeVersionSurface(value) {
  const s = cleanClientText(value, 40).toLowerCase();
  if (['mac-client', 'mac', 'macos', 'darwin'].includes(s)) return 'mac-client';
  if (['windows-client', 'windows', 'win', 'desktop'].includes(s)) return 'windows-client';
  if (['android', 'and'].includes(s)) return 'android';
  if (['ios', 'ipados', 'ipad'].includes(s)) return 'ios';
  return '';
}

// 2026-12-26 基线登记（安装包资源核对，待新版本真机线上实发验收）：
//   - Mac 2.42.12：/Applications/Doubao 2.app manifest=2.42.12、bundle com.bot.pc.doubao、
//     lark 8.13.0、内置 entry-main/entry-chat-app web_package_version=3.51.3；Chromium=147.0.7727.149。
//     注意旧 gecko 缓存仍为 3.51.2，探测时不能覆盖更高的内置 3.51.3。
//   - Windows 2.41.16：3080 已升级并运行（lark 8.12.0，commit e6b3fe72ae0b1e5f8537dcb9085043917e6181ac），
//     内置 entry-main=3.50.7；Chromium=147.0.7727.149。
//   - 上次真机线上验收版本仍是 Mac 2.41.16 / Windows 2.40.20；新版本先登记 resource-inspected。
//   - Android 16.2.0 / iOS Grace 16.2.1：按移动端版本矩阵（mobile-offline-overview.md）登记，
//     状态为 verified-live。
export const CLIENT_VERSION_BASELINES = Object.freeze({
  'mac-client': Object.freeze({
    appVersion: '2.42.12',
    build: '2.42.12',
    runtimeVersion: '3.51.3',
    chromiumVersion: '147.0.7727.149',
    channel: 'mac_official',
    signerProfile: 'samantha',
    signerVersion: '',
    protocolProfile: 'mac',
    endpoint: '/samantha/chat/completion',
    transport: 'samantha',
    signing: 'none (samantha)',
    verification: 'resource-inspected',
    verifiedAt: '2026-12-26',
    lastVerifiedVersion: '2.41.16',
    lastVerifiedAt: '2026-12-22',
  }),
  'windows-client': Object.freeze({
    appVersion: '2.41.16',
    build: '',
    runtimeVersion: '3.50.7',
    chromiumVersion: '147.0.7727.149',
    channel: 'win',
    signerProfile: 'samantha',
    signerVersion: '',
    protocolProfile: 'desktop',
    endpoint: '/samantha/chat/completion',
    transport: 'samantha',
    signing: 'none (samantha)',
    verification: 'resource-inspected',
    verifiedAt: '2026-12-26',
    lastVerifiedVersion: '2.40.20',
    lastVerifiedAt: '2026-12-21',
  }),
  android: Object.freeze({
    appVersion: '16.2.0',
    build: '',
    versionCode: '16020040',
    packageName: 'com.larus.nova',
    runtimeVersion: '',
    chromiumVersion: '',
    channel: '',
    signerProfile: 'dcd.android-dynamic-profile/v1',
    signerVersion: '16.2.0',
    protocolProfile: 'android',
    endpoint: '/chat/completion',
    transport: 'mobile-offline',
    signing: 'android-dynamic-native',
    verification: 'verified-live',
    verifiedAt: '2026-12-21',
    lastVerifiedVersion: '16.2.0',
    lastVerifiedAt: '2026-12-21',
  }),
  ios: Object.freeze({
    appVersion: '16.2.1',
    build: '16020101',
    versionCode: '16.2.1',
    packageName: '',
    runtimeVersion: '',
    chromiumVersion: '',
    channel: '',
    signerProfile: 'ios-grace',
    signerVersion: IOS_GRACE_VERSION,
    protocolProfile: 'ios',
    endpoint: '/chat/completion',
    transport: 'mobile-offline',
    signing: 'ios-grace',
    verification: 'verified-live',
    verifiedAt: '2026-12-21',
    lastVerifiedVersion: '16.2.1',
    lastVerifiedAt: '2026-12-21',
  }),
});

/** 桌面端静态缺省 UA 画像（供画像包生成公开 UA；不含任何账号凭据）。 */
export function clientVersionDefaultsFor(surface) {
  if (surface === 'mac-client') return CLIENT_VERSION_DEFAULTS.mac;
  if (surface === 'windows-client') return CLIENT_VERSION_DEFAULTS.windows;
  return null;
}
