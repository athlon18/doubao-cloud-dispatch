// 桌面客户端适配器注册表：把 Windows / Mac 官方客户端的身份、通道、协议与动态版本画像收口到一处。
// 该模块只输出公开版本元数据，不包含任何账号 Cookie、device_id、iid、fp 或本地绝对路径。
import { CLIENT_SURFACES, surfaceLabel } from './identity.mjs';
import {
  discoverDesktopBuildInfo,
  readSamanthaVersionProfile,
  resolveSamanthaRuntimeVersionInfo,
} from './samantha-runtime.mjs';

export const DESKTOP_ADAPTER_IDS = Object.freeze(['windows-client', 'mac-client']);

const ADAPTER_DEFINITIONS = Object.freeze({
  'windows-client': Object.freeze({
    surface: 'windows-client',
    profile: 'desktop',
    os: 'Windows',
    channel: 'win:samantha',
    endpoint: '/samantha/chat/completion',
    transport: 'samantha',
    chatSigning: 'none (samantha)',
    legacyProfile: 'desktop',
    legacyChannel: 'desktop:work',
    legacyEndpoint: '/chat/completion',
    legacySigning: 'a_bogus',
    // Windows 2.41.16 / runtime 3.50.7 已做安装包资源核对（2026-12-26），待真机线上实发验收。
    verification: 'resource-inspected',
  }),
  'mac-client': Object.freeze({
    surface: 'mac-client',
    profile: 'mac',
    os: 'macOS',
    channel: 'mac:samantha',
    endpoint: '/samantha/chat/completion',
    transport: 'samantha',
    chatSigning: 'none (samantha)',
    legacyProfile: '',
    legacyChannel: '',
    legacyEndpoint: '',
    legacySigning: '',
    // Mac 2.42.12 / runtime 3.51.3 已做安装包资源核对（2026-12-26），待真机线上实发验收。
    verification: 'resource-inspected',
  }),
});

function publicBaseline(surface) {
  const meta = CLIENT_SURFACES[surface];
  if (!meta) return null;
  return {
    pcVersion: meta.pcVersion || '',
    runtimeVersion: meta.runtimeVersion || '',
    chromiumVersion: meta.chromiumVersion || '',
    channel: meta.channel || '',
  };
}

function adapterView(surface, { env = process.env, nowMs = Date.now() } = {}) {
  const definition = ADAPTER_DEFINITIONS[surface];
  const meta = CLIENT_SURFACES[surface];
  if (!definition || !meta) return null;
  const profile = readSamanthaVersionProfile(env, nowMs, { surface });
  const runtime = resolveSamanthaRuntimeVersionInfo({
    identity: { surface, platform: meta.platform, profile: meta.profile },
    env,
  });
  const local = discoverDesktopBuildInfo(env, surface);
  const localBuild = (local?.pcVersion || local?.bundledRuntimeVersion || local?.hotUpdateRuntimeVersion)
    ? {
        pcVersion: local.pcVersion || '',
        build: local.build || '',
        bundledRuntimeVersion: local.bundledRuntimeVersion || '',
        hotUpdateRuntimeVersion: local.hotUpdateRuntimeVersion || '',
        chromiumVersion: local.chromiumVersion || '',
        versionSource: local.versionSource || '',
      }
    : null;
  return {
    surface,
    label: surfaceLabel(surface) || meta.label || surface,
    platform: meta.platform,
    os: meta.os || definition.os,
    profile: meta.profile || definition.profile,
    appId: meta.appId || '',
    loginKind: 'desktop-official',
    channel: definition.channel,
    endpoint: definition.endpoint,
    transport: definition.transport,
    chatSigning: definition.chatSigning,
    legacy: definition.legacyProfile ? {
      profile: definition.legacyProfile,
      channel: definition.legacyChannel,
      endpoint: definition.legacyEndpoint,
      signing: definition.legacySigning,
    } : null,
    baseline: publicBaseline(surface),
    effective: {
      pcVersion: profile?.pcVersion || meta.pcVersion || '',
      runtimeVersion: runtime.version || '',
      runtimeSource: runtime.source || '',
      runtimeResource: runtime.resourceSource || '',
      chromiumVersion: profile?.chromiumVersion || meta.chromiumVersion || '',
      channel: profile?.channel || meta.channel || '',
      profileSource: profile?.source || '',
    },
    localBuild,
    verification: definition.verification,
  };
}

/** 供管理后台概览接口使用的公开适配器矩阵。 */
export function getDesktopAdapterOverview(opts = {}) {
  const adapters = DESKTOP_ADAPTER_IDS.map((surface) => adapterView(surface, opts)).filter(Boolean);
  return { adapters };
}

export function getDesktopAdapter(surface, opts = {}) {
  const id = String(surface || '').trim().toLowerCase();
  if (!DESKTOP_ADAPTER_IDS.includes(id)) return null;
  return adapterView(id, opts);
}
