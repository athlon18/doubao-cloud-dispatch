// 跨端客户端版本画像与版本态势感知（P0/P1）：
//   - 统一描述 macOS / Windows / Android / iOS 四端的应用版本、runtime / 签名画像、
//     协议入口、验证等级与漂移状态（schema: dcd.client-version/v1）。
//   - 只输出公开版本元数据；不返回 Cookie、device_id、iid、fp 或本机绝对路径。
//   - 采集本机客户端安装信息（桌面 manifest / Info.plist / hot_fix / gecko / local_webcontents，
//     移动端私有 manifest / 会话包中的版本字段），并与已登记基线比较。
import fs from 'node:fs';
import path from 'node:path';
import { surfaceLabel } from './identity.mjs';
import { CLIENT_VERSION_DEFAULTS } from './signer.mjs';
import {
  discoverDesktopBuildInfo,
  readSamanthaVersionProfile,
  resolveSamanthaRuntimeVersionInfo,
} from './samantha-runtime.mjs';
import { readMacInstallInfo, readWindowsInstallInfo } from './desktop-install-info.mjs';
import { IOS_GRACE_VERSION } from './ios-grace.mjs';
import { diffClientVersionProtocols } from './client-version-protocol.mjs';
import { registerCandidate, CANDIDATE_UNVERIFIED } from './version-lifecycle.mjs';
import {
  CLIENT_VERSION_SURFACES,
  CLIENT_VERSION_LABELS,
  CLIENT_VERSION_PLATFORMS,
  CLIENT_VERSION_BASELINES,
  normalizeVersionSurface,
  cleanClientVersion,
  cleanClientText,
  resolveClientConfigDir,
} from './client-version-baselines.mjs';
import {
  resolveClientProfilePack,
  getClientProfileCatalog,
  baselineFromClientProfilePack,
} from './client-profile-pack.mjs';

export {
  CLIENT_VERSION_SURFACES,
  CLIENT_VERSION_BASELINES,
  normalizeVersionSurface,
};
export const CLIENT_VERSION_SCHEMA = 'dcd.client-version/v1';
export const CLIENT_VERSION_OVERVIEW_SCHEMA = 'dcd.client-versions/v1';

const LABELS = CLIENT_VERSION_LABELS;
const PLATFORMS = CLIENT_VERSION_PLATFORMS;

const SEVERITY_RANK = Object.freeze({ none: 0, low: 1, medium: 2, high: 3 });

const cleanVersion = cleanClientVersion;
const cleanText = cleanClientText;

function readJson(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function configDirOf(env = process.env) {
  return resolveClientConfigDir(env);
}

function readMobileBundle(profile, env = process.env) {
  const direct = cleanText(env[`DCD_${profile.toUpperCase()}_OFFLINE_PROFILE`], 500)
    || cleanText(env.DCD_MOBILE_OFFLINE_PROFILE, 500);
  const file = direct || path.join(configDirOf(env), `mobile-${profile}.json`);
  return { file, bundle: readJson(file) };
}

function queryVersionMeta(bundle) {
  const out = {};
  try {
    const u = new URL(String(bundle?.url || ''));
    const q = u.searchParams;
    out.versionName = q.get('version_name') || q.get('app_version') || '';
    out.versionCode = q.get('version_code') || '';
    out.manifestVersionCode = q.get('manifest_version_code') || '';
    out.updateVersionCode = q.get('update_version_code') || '';
    out.buildNumber = q.get('build_number') || q.get('update_version_code') || '';
    out.buildBranch = q.get('flow_build_branch') || '';
    out.commitId = q.get('flow_git_commit_id') || '';
  } catch { /* 无 url 或非标准 */ }
  return out;
}

function resolveAndroidManifestFile(env, bundle) {
  const direct = cleanText(env.DCD_ANDROID_DYNAMIC_MANIFEST || env.DCD_ANDROID_MANIFEST, 500);
  if (direct) return direct;
  const candidates = [];
  if (bundle?.android?.manifest) candidates.push(String(bundle.android.manifest));
  const args = bundle?.android?.signer?.args;
  if (Array.isArray(args)) {
    const i = args.indexOf('--manifest');
    if (i >= 0 && args[i + 1]) candidates.push(String(args[i + 1]));
  }
  candidates.push(path.join(configDirOf(env), 'android-dynamic-manifest.json'));
  for (const file of candidates) {
    try { if (fs.statSync(file).isFile()) return file; } catch { /* ignore */ }
  }
  return '';
}

function mobileSnapshot(surface, { env, baseline, observedAt }) {
  if (surface === 'android') {
    const { bundle } = readMobileBundle('android', env);
    const q = bundle ? queryVersionMeta(bundle) : {};
    const manifestFile = resolveAndroidManifestFile(env, bundle);
    const manifest = manifestFile ? readJson(manifestFile) : null;
    const app = manifest?.app && typeof manifest.app === 'object' ? manifest.app : null;
    const appVersion = cleanVersion(app?.versionName) || cleanVersion(q.versionName) || cleanVersion(bundle?.appVersion) || cleanVersion(bundle?.versionName);
    const versionCode = cleanText(app?.versionCode ?? q.manifestVersionCode ?? q.versionCode ?? bundle?.versionCode ?? '', 40);
    const build = cleanText(q.updateVersionCode || '', 40);
    const detected = Boolean(appVersion || versionCode || build);
    const signerProfile = cleanText(manifest?.schema || baseline.signerProfile, 80);
    const signerVersion = appVersion || baseline.signerVersion;
    return {
      schema: CLIENT_VERSION_SCHEMA,
      surface,
      label: LABELS[surface],
      platform: PLATFORMS[surface],
      detected,
      source: detected ? (app ? 'android-manifest' : 'mobile-bundle') : 'baseline',
      appVersion: detected ? (appVersion || baseline.appVersion) : baseline.appVersion,
      build: detected ? (build || '') : baseline.build,
      versionCode: detected ? (versionCode || baseline.versionCode) : baseline.versionCode,
      packageName: cleanText(app?.package || baseline.packageName, 120),
      appId: '',
      commitId: cleanText(q.commitId || '', 80),
      appChannel: '',
      runtimeVersion: '',
      runtimeSource: '',
      bundledRuntimeVersion: '',
      hotUpdateRuntimeVersion: '',
      chromiumVersion: '',
      channel: '',
      signerProfile,
      signerVersion,
      protocol: {
        profile: baseline.protocolProfile,
        endpoint: baseline.endpoint,
        transport: baseline.transport,
        signing: baseline.signing,
      },
      compatibility: 'baseline',
      verification: baseline.verification,
      verifiedAt: baseline.verifiedAt,
      lastVerifiedVersion: baseline.lastVerifiedVersion,
      lastVerifiedAt: baseline.lastVerifiedAt,
      baseline: baselineView(baseline),
      observedAt,
    };
  }

  // ios
  const { bundle } = readMobileBundle('ios', env);
  const q = bundle ? queryVersionMeta(bundle) : {};
  const appVersion = cleanVersion(q.versionName || q.versionCode)
    || cleanVersion(bundle?.appVersion || bundle?.versionName || bundle?.identity?.versionName || bundle?.identity?.appVersion);
  const versionCode = cleanText(q.versionCode || bundle?.versionCode || bundle?.identity?.versionCode || '', 40);
  const build = cleanText(q.buildNumber || bundle?.buildNumber || bundle?.identity?.buildNumber || '', 40);
  const detected = Boolean(appVersion || versionCode || build);
  const signerVersion = IOS_GRACE_VERSION;
  return {
    schema: CLIENT_VERSION_SCHEMA,
    surface,
    label: LABELS[surface],
    platform: PLATFORMS[surface],
    detected,
    source: detected ? 'mobile-bundle' : 'baseline',
    appVersion: detected ? (appVersion || baseline.appVersion) : baseline.appVersion,
    build: detected ? (build || '') : baseline.build,
    versionCode: detected ? (versionCode || baseline.versionCode) : baseline.versionCode,
    packageName: '',
    appId: '',
    commitId: cleanText(q.commitId || '', 80),
    appChannel: '',
    runtimeVersion: '',
    runtimeSource: '',
    bundledRuntimeVersion: '',
    hotUpdateRuntimeVersion: '',
    chromiumVersion: '',
    channel: '',
    signerProfile: baseline.signerProfile,
    signerVersion,
    protocol: {
      profile: baseline.protocolProfile,
      endpoint: baseline.endpoint,
      transport: baseline.transport,
      signing: baseline.signing,
    },
    compatibility: 'baseline',
    verification: baseline.verification,
    verifiedAt: baseline.verifiedAt,
    lastVerifiedVersion: baseline.lastVerifiedVersion,
    lastVerifiedAt: baseline.lastVerifiedAt,
    baseline: baselineView(baseline),
    observedAt,
  };
}

function baselineView(baseline) {
  return {
    appVersion: baseline.appVersion || '',
    build: baseline.build || '',
    versionCode: baseline.versionCode || '',
    runtimeVersion: baseline.runtimeVersion || '',
    chromiumVersion: baseline.chromiumVersion || '',
    channel: baseline.channel || '',
    signerProfile: baseline.signerProfile || '',
    signerVersion: baseline.signerVersion || '',
    verification: baseline.verification || '',
    verifiedAt: baseline.verifiedAt || null,
    lastVerifiedVersion: baseline.lastVerifiedVersion || '',
    lastVerifiedAt: baseline.lastVerifiedAt || null,
    ...(baseline.packId ? { packId: baseline.packId } : {}),
    ...(baseline.fingerprintId ? { fingerprintId: baseline.fingerprintId } : {}),
  };
}

// 桌面端用 live-verified，移动端（Android / iOS）沿用 verified-live，两者都代表已真机实发验收。
const VERIFIED_BASELINE_TIERS = new Set(['live-verified', 'verified-live']);

function pushDrift(fields, field, expected, actual, severity = 'medium') {
  const e = cleanText(expected, 160);
  const a = cleanText(actual, 160);
  if (!a && !e) return;
  if (e === a) return;
  fields.push({ field, expected: e, actual: a, severity });
}

function desktopSnapshot(surface, { env, nowMs, baseline, observedAt }) {
  const meta = surface === 'mac-client' ? CLIENT_VERSION_DEFAULTS.mac : CLIENT_VERSION_DEFAULTS.windows;
  const install = surface === 'mac-client' ? readMacInstallInfo(env) : readWindowsInstallInfo(env, env.HOME || env.USERPROFILE || os.homedir());
  const local = discoverDesktopBuildInfo(env, surface);
  const appVersion = cleanVersion(local.pcVersion) || cleanVersion(install.appVersion);
  const runtimeVersion = cleanVersion(local.hotUpdateRuntimeVersion) || cleanVersion(local.bundledRuntimeVersion);
  const bundledRuntimeVersion = cleanVersion(local.bundledRuntimeVersion);
  const hotUpdateRuntimeVersion = cleanVersion(local.hotUpdateRuntimeVersion);
  const chromiumVersion = cleanVersion(local.chromiumVersion) || cleanVersion(install.chromiumVersion) || baseline.chromiumVersion || meta.chromiumVersion;
  const detected = Boolean(appVersion || runtimeVersion || install.chromiumVersion);
  const source = !detected ? 'baseline' : (install.versionSource || 'local-resource');
  const runtimeSource = !detected ? '' : (runtimeVersion ? (hotUpdateRuntimeVersion ? 'hot-update' : 'bundled') : '');
  const runtimeResource = !detected ? '' : (hotUpdateRuntimeVersion ? (local.hotUpdateSource || '') : (local.bundledSource || ''));
  const profile = readSamanthaVersionProfile(env, nowMs, { surface });
  const configured = profile && profile.source !== 'local-resource' ? profile : null;
  const runtimeInfo = resolveSamanthaRuntimeVersionInfo({ env, surface });

  const snapshot = {
    schema: CLIENT_VERSION_SCHEMA,
    surface,
    label: LABELS[surface],
    platform: PLATFORMS[surface],
    detected,
    source,
    appVersion: detected ? (appVersion || baseline.appVersion) : baseline.appVersion,
    build: detected ? (cleanText(local.build || install.build, 40) || '') : baseline.build,
    versionCode: '',
    packageName: '',
    appId: '582478',
    commitId: detected ? cleanText(install.commitId || '', 80) : '',
    appChannel: detected ? cleanText(install.appChannel || '', 40) : '',
    runtimeVersion: detected ? (runtimeVersion || baseline.runtimeVersion) : baseline.runtimeVersion,
    runtimeSource: runtimeSource || (detected ? '' : 'baseline'),
    bundledRuntimeVersion: detected ? bundledRuntimeVersion : baseline.runtimeVersion,
    hotUpdateRuntimeVersion: detected ? hotUpdateRuntimeVersion : '',
    chromiumVersion,
    channel: baseline.channel,
    signerProfile: baseline.signerProfile,
    signerVersion: baseline.signerVersion,
    protocol: {
      profile: baseline.protocolProfile,
      endpoint: baseline.endpoint,
      transport: baseline.transport,
      signing: baseline.signing,
    },
    verification: baseline.verification,
    verifiedAt: baseline.verifiedAt,
    lastVerifiedVersion: baseline.lastVerifiedVersion,
    lastVerifiedAt: baseline.lastVerifiedAt,
    baseline: baselineView(baseline),
    observedAt,
  };

  const fields = [];
  if (detected) {
    pushDrift(fields, 'appVersion', baseline.appVersion, snapshot.appVersion, 'high');
    if (baseline.build) pushDrift(fields, 'build', baseline.build, snapshot.build, 'low');
    if (baseline.runtimeVersion) pushDrift(fields, 'runtimeVersion', baseline.runtimeVersion, snapshot.runtimeVersion, 'high');
    if (baseline.chromiumVersion && install.chromiumVersion) {
      pushDrift(fields, 'chromiumVersion', baseline.chromiumVersion, chromiumVersion, 'medium');
    }
    if (configured) {
      if (configured.pcVersion) pushDrift(fields, 'configuredPcVersion', snapshot.appVersion, configured.pcVersion, 'medium');
      if (configured.runtimeVersion && runtimeVersion) {
        pushDrift(fields, 'configuredRuntimeVersion', snapshot.runtimeVersion, configured.runtimeVersion, 'medium');
      }
      if (configured.chromiumVersion && install.chromiumVersion) {
        pushDrift(fields, 'configuredChromiumVersion', chromiumVersion, configured.chromiumVersion, 'medium');
      }
      if (configured.channel) pushDrift(fields, 'configuredChannel', baseline.channel, configured.channel, 'low');
    } else if (runtimeVersion && runtimeInfo?.version && runtimeInfo.version !== runtimeVersion) {
      pushDrift(fields, 'gatewayRuntimeVersion', snapshot.runtimeVersion, runtimeInfo.version, 'medium');
    }
  }
  snapshot.drift = { isDrifted: fields.length > 0, fields };
  if (!detected) snapshot.compatibility = 'baseline';
  else if (fields.length > 0) snapshot.compatibility = 'candidate_unverified';
  else snapshot.compatibility = VERIFIED_BASELINE_TIERS.has(baseline.verification) ? 'verified' : 'candidate_unverified';
  return snapshot;
}

/** 采集单个端的统一版本画像（schema dcd.client-version/v1）。 */
export function getClientVersion(surface, { env = process.env, nowMs = Date.now() } = {}) {
  const normalized = normalizeVersionSurface(surface);
  if (!normalized) return null;
  const packResolution = resolveClientProfilePack({ surface: normalized, env });
  const activePack = packResolution.ok ? packResolution.pack : null;
  const baseline = activePack
    ? baselineFromClientProfilePack(activePack)
    : CLIENT_VERSION_BASELINES[normalized];
  const observedAt = new Date(nowMs).toISOString();
  const attachPack = (snapshot) => ({
    ...snapshot,
    clientPack: activePack ? {
      id: activePack.id,
      source: activePack.source,
      state: activePack.state,
      selection: packResolution.selection,
      fingerprint: activePack.fingerprint,
      capabilities: activePack.capabilities || {},
    } : {
      id: `${normalized}@${CLIENT_VERSION_BASELINES[normalized].appVersion}`,
      source: 'builtin',
      state: 'supported',
      selection: { mode: 'fallback', requestedPackId: '', activePackId: '', fallbackReason: packResolution.code || 'pack_resolution_failed' },
      fingerprint: null,
      capabilities: {},
    },
  });
  if (normalized === 'android' || normalized === 'ios') {
    const snapshot = mobileSnapshot(normalized, { env, baseline, observedAt });
    const fields = [];
    if (snapshot.detected) {
      pushDrift(fields, 'appVersion', baseline.appVersion, snapshot.appVersion, 'high');
      if (baseline.build && snapshot.build) pushDrift(fields, 'build', baseline.build, snapshot.build, 'medium');
      if (baseline.versionCode) pushDrift(fields, 'versionCode', baseline.versionCode, snapshot.versionCode, 'high');
      if (baseline.signerProfile) pushDrift(fields, 'signerProfile', baseline.signerProfile, snapshot.signerProfile, 'medium');
      if (baseline.signerVersion) pushDrift(fields, 'signerVersion', baseline.signerVersion, snapshot.signerVersion, 'high');
    }
    snapshot.drift = { isDrifted: fields.length > 0, fields };
    if (!snapshot.detected) snapshot.compatibility = 'baseline';
    else if (fields.length > 0) snapshot.compatibility = 'candidate_unverified';
    else snapshot.compatibility = VERIFIED_BASELINE_TIERS.has(baseline.verification) ? 'verified' : 'candidate_unverified';
    return attachPack(snapshot);
  }
  return attachPack(desktopSnapshot(normalized, { env, nowMs, baseline, observedAt }));
}

/** 跨端版本态势总览：四端统一画像 + 汇总 + client 级漂移列表。 */
export function getClientVersionOverview({ env = process.env, nowMs = Date.now(), surfaces = CLIENT_VERSION_SURFACES } = {}) {
  const requested = (Array.isArray(surfaces) ? surfaces : [surfaces])
    .map(normalizeVersionSurface)
    .filter(Boolean);
  const list = [...new Set(requested.length ? requested : CLIENT_VERSION_SURFACES)];
  const snapshots = list.map((surface) => getClientVersion(surface, { env, nowMs })).filter(Boolean);
  // P3：采集器探测到新版本（漂移 / 基线未验收）时自动登记为 candidate_unverified 并留事件；
  // 账本不可写不阻断态势采集。
  for (const s of snapshots) {
    if (s.detected && s.compatibility === CANDIDATE_UNVERIFIED) {
      try { registerCandidate(s, { env, nowMs, source: 'overview' }); } catch { /* 账本不可写时忽略 */ }
    }
  }
  const drifts = [];
  for (const s of snapshots) {
    for (const f of s.drift?.fields || []) {
      drifts.push({
        scope: 'client',
        accountId: `client:${s.surface}`,
        label: s.label,
        surface: s.surface,
        field: f.field,
        expected: f.expected,
        actual: f.actual,
        severity: f.severity || 'medium',
      });
    }
  }
  const summary = {
    total: snapshots.length,
    detected: snapshots.filter((s) => s.detected).length,
    verified: snapshots.filter((s) => s.compatibility === 'verified').length,
    candidateUnverified: snapshots.filter((s) => s.compatibility === 'candidate_unverified').length,
    baselineOnly: snapshots.filter((s) => s.compatibility === 'baseline').length,
    drifted: snapshots.filter((s) => s.drift?.isDrifted).length,
  };
  const clientProfilePacks = getClientProfileCatalog({ env, nowMs, surfaces: list });
  return {
    schema: CLIENT_VERSION_OVERVIEW_SCHEMA,
    generatedAt: new Date(nowMs).toISOString(),
    hostPlatform: process.platform,
    summary,
    drifts,
    surfaces: snapshots,
    clientProfilePacks,
  };
}

/**
 * 比较两份版本画像（当前/后续用于版本差异分析与态势面板）。
 * 字段级结果保持向后兼容：`{ changed, impact, changes }` 结构不变；
 * 新增 `protocol` 为协议/参数级 diff（endpoint/query/body/headers/signing 锚点增删改 + 影响等级）。
 */
export function diffClientVersions(previous, current) {
  const fields = [
    ['appVersion', 'high'],
    ['build', 'low'],
    ['versionCode', 'high'],
    ['runtimeVersion', 'high'],
    ['chromiumVersion', 'medium'],
    ['channel', 'medium'],
    ['signerProfile', 'high'],
    ['signerVersion', 'high'],
    ['protocol.profile', 'high'],
    ['protocol.endpoint', 'high'],
    ['protocol.signing', 'high'],
  ];
  const valueAt = (obj, dotted) => dotted.split('.').reduce((acc, key) => (acc && typeof acc === 'object' ? acc[key] : undefined), obj);
  const changes = [];
  let impact = 'none';
  for (const [field, severity] of fields) {
    const from = cleanText(valueAt(previous || {}, field), 160);
    const to = cleanText(valueAt(current || {}, field), 160);
    if (from === to) continue;
    changes.push({ field, from, to, severity });
    if (SEVERITY_RANK[severity] > SEVERITY_RANK[impact]) impact = severity;
  }
  const protocol = diffClientVersionProtocols(previous, current);
  return { changed: changes.length > 0, impact, changes, protocol };
}
