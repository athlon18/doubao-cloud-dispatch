// samantha 普通聊天通道的 runtime_version / web_tab_id 解析。
//
// 2026-12-26 官方桌面客户端实机资源核对结论：
//   - Mac 2.42.12：`/Applications/Doubao 2.app` manifest=2.42.12，entry-main 与新增 entry-chat-app
//     的 web_package_version 均为 3.51.3；本机遗留 gecko 缓存仍是旧值 3.51.2，不能反过来覆盖内置 3.51.3。
//   - Windows 2.41.16：3080 已升级并运行，内置 entry-main=3.50.7。
//   - 历史：Mac 2.41.16（内置 3.50.7 / gecko 3.51.0）、Windows 2.40.20（内置 3.49.14 / gecko 3.50.3）。
//   - 两个平台的普通聊天入口均由 entry-main worklet 承载；版本画像不再只针对 Mac。
//   - gecko flow_web_entries 里的 2.22.3 是旧的 www.doubao.com/main 页面资源，
//     不再作为主来源；仅在没有任何新来源时作为旧缓存兜底。
//   - web_tab_id 是进程/标签页级随机值，不是账号级持久身份；这里按进程内每个账号稳定生成，
//     网关重启自动轮换。
//
// runtime_version 解析顺序（按 surface 隔离，避免 Mac/Windows 画像互相串用）：
//   1) 调用方显式传入 / DCD_SAMANTHA_RUNTIME_VERSION 环境变量（人工覆盖优先）
//   2) DCD_SAMANTHA_HOTUPDATE_MANIFEST 显式清单
//   3) 配置目录同步副本：samantha-hotupdate-<surface>.json（通用旧文件只兼容 Mac）
//   4) 本机官方客户端入口：Mac local_webcontents / hot_fix / gecko，Windows local_webcontents / gecko
//   5) 账号身份上记录的 samanthaRuntimeVersion
//   6) 按 surface 的静态兜底基线（Mac 3.51.3，Windows 3.50.7）
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readMacInstallInfo, readWindowsInstallInfo } from './desktop-install-info.mjs';

export const SAMANTHA_RUNTIME_FALLBACK = '3.51.3';
export const SAMANTHA_RUNTIME_FALLBACKS = Object.freeze({
  'mac-client': '3.51.3',
  'windows-client': '3.50.7',
});
const VERSION_RE = /^\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;
const HOTUPDATE_CACHE_MS = 30 * 1000;
let runtimeCaches = new Map();
let profileCaches = new Map();
const webTabIds = new Map();

function normalizeSurface(value) {
  const s = String(value || '').trim().toLowerCase();
  if (['windows-client', 'windows', 'desktop', 'win'].includes(s)) return 'windows-client';
  return 'mac-client';
}

function resolveSurface(explicit, identity = null, env = null) {
  const direct = String(explicit || identity?.surface || '').trim().toLowerCase();
  if (direct === 'windows-client') return 'windows-client';
  if (direct === 'mac-client') return 'mac-client';
  const platform = String(identity?.platform || identity?.profile || env?.DCD_DESKTOP_PLATFORM || '').trim().toLowerCase();
  if (['windows', 'desktop', 'win'].includes(platform)) return 'windows-client';
  return 'mac-client';
}

function cleanVersion(value) {
  const s = String(value ?? '').trim();
  return VERSION_RE.test(s) ? s : '';
}

function versionParts(value) {
  const v = cleanVersion(value);
  return v ? v.split('.').map((n) => Number.parseInt(n, 10) || 0) : [];
}

function isVersionGreater(a, b) {
  const pa = versionParts(a);
  const pb = versionParts(b);
  if (!pa.length) return false;
  if (!pb.length) return true;
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

function extractVersion(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = [
    payload.runtime_version,
    payload.runtimeVersion,
    payload.web_package_version,
    payload.webPackageVersion,
    payload.samantha_version,
    payload.samanthaVersion,
    payload.version,
    payload?.data?.runtime_version,
    payload?.data?.version,
  ];
  for (const value of candidates) {
    const v = cleanVersion(value);
    if (v) return v;
  }
  return '';
}

function payloadSurfaceAllowed(payload, surface, unscopedJsonAllowed) {
  const payloadSurface = String(payload?.surface || '').trim().toLowerCase();
  if (payloadSurface) return normalizeSurface(payloadSurface) === surface;
  return unscopedJsonAllowed === true;
}

function pickHotUpdateVersion(file, { surface = 'mac-client', unscopedJsonAllowed = true } = {}) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    let payload;
    try {
      payload = JSON.parse(raw);
      if (payload && typeof payload === 'object' && !Array.isArray(payload)
        && !payloadSurfaceAllowed(payload, surface, unscopedJsonAllowed)) return '';
    } catch {
      // entry-main/main.js：web_package_version:"3.50.7" / runtime_version:()=>"3.50.7"。
      const ver = '(\\d{1,3}\\.\\d{1,2}\\.\\d{1,5}(?:\\.\\d{1,5})?)';
      const pkgMatch = raw.match(new RegExp(`web_package_version\\s*:\\s*["']${ver}["']`));
      if (pkgMatch) return cleanVersion(pkgMatch[1]);
      const runtimeFnMatch = raw.match(new RegExp(`runtime_version\\s*[:=]\\s*\\([^)]*\\)\\s*=>\\s*["']${ver}["']`));
      if (runtimeFnMatch) return cleanVersion(runtimeFnMatch[1]);
      // 旧 gecko flow_web main：registerParams 内含 webVersion:"2.22.3"。
      const webMatch = raw.match(new RegExp(`webVersion\\s*:\\s*["']${ver}["']`));
      if (webMatch) return cleanVersion(webMatch[1]);
      const runtimeMatch = raw.match(new RegExp(`runtime_version\\s*["']?\\s*[:=]\\s*["']${ver}["']`));
      if (runtimeMatch) return cleanVersion(runtimeMatch[1]);
      payload = { version: raw.trim() };
    }
    return extractVersion(payload);
  } catch { return ''; }
}

function addCandidate(out, file, { source = 'local', unscopedJsonAllowed = true } = {}) {
  try {
    if (fs.statSync(file).isFile()) out.push({ file, source, unscopedJsonAllowed });
  } catch { /* ignore */ }
}

function collectMacAppLocalWebCandidates(out, env = process.env) {
  // `<appRoot>/Doubao 2.app/Contents/Helpers/<helper>.app/Contents/Frameworks/<fw>.framework/Versions/<ver>/Resources/local_webcontents/apps/entry-main/main.js`
  // appRoot 默认 `/Applications`；可用 DCD_MAC_APP_DIR 覆盖（自定义安装卷/测试隔离）。
  const appRoot = String(env?.DCD_MAC_APP_DIR || '/Applications');
  for (const appName of ['Doubao 2.app', 'Doubao.app']) {
    const helpersDir = path.join(appRoot, appName, 'Contents', 'Helpers');
    try {
      for (const helper of fs.readdirSync(helpersDir, { withFileTypes: true })) {
        if (!helper.isDirectory()) continue;
        const fwDir = path.join(helpersDir, helper.name, 'Contents', 'Frameworks');
        let frameworks = [];
        try { frameworks = fs.readdirSync(fwDir, { withFileTypes: true }); } catch { continue; }
        for (const fw of frameworks) {
          if (!fw.isDirectory()) continue;
          const versionsDir = path.join(fwDir, fw.name, 'Versions');
          let versions = [];
          try { versions = fs.readdirSync(versionsDir, { withFileTypes: true }); } catch { continue; }
          for (const ver of versions) {
            if (!ver.isDirectory()) continue;
            addCandidate(out, path.join(versionsDir, ver.name, 'Resources', 'local_webcontents', 'apps', 'entry-main', 'main.js'), { source: 'app' });
          }
        }
      }
    } catch { /* 非 macOS 或未安装该路径 */ }
  }
}

function readDesktop2Entries(dir, out, source) {
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.endsWith('_unzip')) continue;
      addCandidate(out, path.join(dir, entry.name, 'cn', 'apps', 'entry-main', 'main.js'), { source });
      addCandidate(out, path.join(dir, entry.name, 'apps', 'entry-main', 'main.js'), { source });
    }
  } catch { /* ignore */ }
}

function collectMacHotFixCandidates(out, home) {
  const hotFixRoot = path.join(home, 'Library', 'Application Support', 'Doubao', 'hot_fix');
  try {
    for (const versionDir of fs.readdirSync(hotFixRoot, { withFileTypes: true })) {
      if (!versionDir.isDirectory()) continue;
      readDesktop2Entries(path.join(hotFixRoot, versionDir.name, 'desktop2_web_resource'), out, 'hotfix');
    }
  } catch { /* ignore */ }
}

function collectMacGeckoModernCandidates(out, home) {
  const geckoRoot = path.join(home, 'Library', 'Application Support', 'Doubao', 'gecko_cache');
  try {
    for (const cacheDir of fs.readdirSync(geckoRoot, { withFileTypes: true })) {
      if (!cacheDir.isDirectory()) continue;
      readDesktop2Entries(path.join(geckoRoot, cacheDir.name, 'desktop2_web_resource'), out, 'gecko');
    }
  } catch { /* 非 macOS 或目录不存在 */ }
}

function collectMacGeckoLegacyCandidates(out, home) {
  const geckoRoot = path.join(home, 'Library', 'Application Support', 'Doubao', 'gecko_cache');
  try {
    for (const cacheDir of fs.readdirSync(geckoRoot, { withFileTypes: true })) {
      if (!cacheDir.isDirectory()) continue;
      const entriesDir = path.join(geckoRoot, cacheDir.name, 'flow_web_entries');
      let entries = [];
      try { entries = fs.readdirSync(entriesDir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.endsWith('_unzip')) continue;
        addCandidate(out, path.join(entriesDir, entry.name, 'config.json'), { source: 'gecko-legacy' });
        addCandidate(out, path.join(entriesDir, entry.name, 'main'), { source: 'gecko-legacy' });
      }
    }
  } catch { /* 非 macOS 或目录不存在 */ }
}

function windowsLocalAppData(env, home) {
  const hostLocal = env === process.env && process.platform === 'win32' ? process.env.LOCALAPPDATA : '';
  return env.LOCALAPPDATA || hostLocal || path.join(home, 'AppData', 'Local');
}

function collectWindowsCandidates(out, env, home) {
  const localAppData = windowsLocalAppData(env, home);
  const doubaoRoot = path.join(localAppData, 'Doubao');
  const appRoot = path.join(doubaoRoot, 'Application', 'app');
  const geckoRoot = path.join(doubaoRoot, 'User Data', 'gecko_cache');

  // 热更新 gecko 资源优先于安装包内置 entry-main；旧 flow_web 仅作 legacy 兜底。
  try {
    for (const cacheDir of fs.readdirSync(geckoRoot, { withFileTypes: true })) {
      if (!cacheDir.isDirectory()) continue;
      readDesktop2Entries(path.join(geckoRoot, cacheDir.name, 'desktop2_web_resource'), out, 'gecko');
    }
  } catch { /* 非 Windows 或目录不存在 */ }

  addCandidate(out, path.join(appRoot, 'local_webcontents', 'apps', 'entry-main', 'main.js'), { source: 'app' });

  try {
    for (const cacheDir of fs.readdirSync(geckoRoot, { withFileTypes: true })) {
      if (!cacheDir.isDirectory()) continue;
      const entriesDir = path.join(geckoRoot, cacheDir.name, 'flow_web_entries');
      let entries = [];
      try { entries = fs.readdirSync(entriesDir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.endsWith('_unzip')) continue;
        addCandidate(out, path.join(entriesDir, entry.name, 'config.json'), { source: 'gecko-legacy' });
        addCandidate(out, path.join(entriesDir, entry.name, 'main'), { source: 'gecko-legacy' });
      }
    }
  } catch { /* ignore */ }
}

function configSurfaceToken(surface) {
  return surface === 'windows-client' ? 'windows' : 'mac';
}

function candidateManifests(env = process.env, surface = 'mac-client') {
  const normalized = normalizeSurface(surface);
  const out = [];
  if (env.DCD_SAMANTHA_HOTUPDATE_MANIFEST) {
    addCandidate(out, String(env.DCD_SAMANTHA_HOTUPDATE_MANIFEST), { source: 'env', unscopedJsonAllowed: true });
  }
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const configDir = env.DCD_CONFIG_DIR || path.join(home, '.config', 'doubao-cloud-dispatch');
  // 按端拆分的同步清单优先；通用旧文件只兼容 Mac，避免把 Mac 画像套到 Windows 账号上。
  addCandidate(out, path.join(configDir, `samantha-hotupdate-${configSurfaceToken(normalized)}.json`), { source: 'config', unscopedJsonAllowed: true });
  addCandidate(out, path.join(configDir, 'samantha-hotupdate.json'), {
    source: 'config',
    unscopedJsonAllowed: normalized === 'mac-client',
  });
  if (normalized === 'mac-client') {
    // 热更新资源 > 已应用 hot_fix > 安装包内置 > 旧 flow_web 缓存。
    collectMacGeckoModernCandidates(out, home);
    collectMacHotFixCandidates(out, home);
    collectMacAppLocalWebCandidates(out, env);
    collectMacGeckoLegacyCandidates(out, home);
  } else {
    collectWindowsCandidates(out, env, home);
  }
  return out;
}

function readHotUpdateRuntimeVersionInfo(env = process.env, nowMs = Date.now(), opts = {}) {
  const surface = normalizeSurface(opts.surface);
  const entries = candidateManifests(env, surface);
  const key = entries.map((x) => `${x.file}|${x.unscopedJsonAllowed ? 1 : 0}`).join('\0');
  const cached = runtimeCaches.get(surface);
  if (cached && cached.key === key && nowMs - cached.at < HOTUPDATE_CACHE_MS) return cached;
  let version = '';
  let foundPath = '';
  let foundSource = '';
  for (const entry of entries) {
    version = pickHotUpdateVersion(entry.file, { surface, unscopedJsonAllowed: entry.unscopedJsonAllowed });
    if (version) { foundPath = entry.file; foundSource = entry.source; break; }
  }
  // 本机安装包已升级到更高内置 runtime 时，旧 gecko/hot_fix 缓存不能把版本号往回拉；
  // 同步配置（config/env）仍保持最高优先级，供服务器/多机统一画像使用。
  if (version && ['hotfix', 'gecko', 'gecko-legacy', 'local'].includes(foundSource)) {
    const localBuild = readLocalDesktopBuildInfo(env, surface);
    if (isVersionGreater(localBuild.bundledRuntimeVersion, version)) {
      version = localBuild.bundledRuntimeVersion;
      foundPath = localBuild.bundledPath || localBuild.resourcePath || foundPath;
      foundSource = 'bundled';
    }
  }
  const next = { key, at: nowMs, version, path: foundPath, source: foundSource, surface };
  runtimeCaches.set(surface, next);
  return next;
}

/** 从客户端热更新元数据中读取当前 runtime_version（带 30s 缓存，按端隔离）。 */
export function readHotUpdateRuntimeVersion(env = process.env, nowMs = Date.now(), opts = {}) {
  return readHotUpdateRuntimeVersionInfo(env, nowMs, opts).version;
}

function readLocalDesktopBuildInfo(env = process.env, surface = 'mac-client') {
  const normalized = normalizeSurface(surface);
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const entries = candidateManifests(env, normalized);
  const install = normalized === 'windows-client'
    ? readWindowsInstallInfo(env, home)
    : readMacInstallInfo(env);
  const pcVersion = cleanVersion(install.appVersion);
  const appEntry = entries.find((e) => e.source === 'app');
  const bundledRuntimeVersion = appEntry
    ? pickHotUpdateVersion(appEntry.file, { surface: normalized, unscopedJsonAllowed: true })
    : '';
  const hotEntry = entries.find((e) => e.source === 'hotfix' || e.source === 'gecko');
  const rawHotUpdateRuntimeVersion = hotEntry
    ? pickHotUpdateVersion(hotEntry.file, { surface: normalized, unscopedJsonAllowed: true })
    : '';
  // 只有比安装包内置 runtime 更高的热更新缓存才视为有效 runtime；旧缓存（例如 Mac 的
  // gecko 3.51.2 对新包内置 3.51.3）不覆盖新包。
  const hotUpdateRuntimeVersion = rawHotUpdateRuntimeVersion && (!bundledRuntimeVersion || isVersionGreater(rawHotUpdateRuntimeVersion, bundledRuntimeVersion))
    ? rawHotUpdateRuntimeVersion
    : '';
  return {
    surface: normalized,
    pcVersion: pcVersion || '',
    build: cleanVersion(install.build) || '',
    commitId: install.commitId || '',
    appChannel: install.appChannel || '',
    versionSource: install.versionSource || '',
    bundledRuntimeVersion: bundledRuntimeVersion || '',
    hotUpdateRuntimeVersion: hotUpdateRuntimeVersion || '',
    hotUpdateSource: hotUpdateRuntimeVersion ? (hotEntry?.source || '') : '',
    bundledSource: appEntry?.source || '',
    bundledPath: appEntry?.file || '',
    chromiumVersion: cleanVersion(install.chromiumVersion) || '',
    resourcePath: (hotUpdateRuntimeVersion && hotEntry && hotEntry.file) || (appEntry && appEntry.file) || '',
  };
}

/** 读取同步清单中的完整客户端版本画像（runtime/pc/chromium/channel/UA），30s 缓存；按 surface 隔离。 */
export function readSamanthaVersionProfile(env = process.env, nowMs = Date.now(), opts = {}) {
  const surface = normalizeSurface(typeof opts === 'string' ? opts : opts?.surface);
  const entries = candidateManifests(env, surface);
  const key = entries.map((x) => `${x.file}|${x.unscopedJsonAllowed ? 1 : 0}`).join('\0');
  const cached = profileCaches.get(surface);
  if (cached && cached.key === key && nowMs - cached.at < HOTUPDATE_CACHE_MS) return cached.profile;
  let profile = null;
  for (const entry of entries) {
    try {
      const payload = JSON.parse(fs.readFileSync(entry.file, 'utf8'));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
      if (!payloadSurfaceAllowed(payload, surface, entry.unscopedJsonAllowed)) continue;
      const runtimeVersion = extractVersion(payload);
      const pcVersion = cleanVersion(payload.pc_version ?? payload.pcVersion);
      const chromiumVersion = cleanVersion(payload.chromium_version ?? payload.chromiumVersion);
      const channel = String(payload.channel ?? '').trim();
      const userAgent = String(payload.user_agent ?? payload.userAgent ?? '').trim();
      if (!runtimeVersion && !pcVersion) continue;
      profile = {
        runtimeVersion: runtimeVersion || '',
        pcVersion: pcVersion || '',
        chromiumVersion: chromiumVersion || '',
        channel,
        userAgent,
        path: entry.file,
        source: entry.source,
      };
      break;
    } catch { /* 非 JSON 清单（或 JS 资源）跳过 */ }
  }
  if (!profile) {
    const local = readLocalDesktopBuildInfo(env, surface);
    const runtimeVersion = local.hotUpdateRuntimeVersion || local.bundledRuntimeVersion;
    if (local.pcVersion || runtimeVersion) {
      profile = {
        runtimeVersion: runtimeVersion || '',
        pcVersion: local.pcVersion || '',
        chromiumVersion: local.chromiumVersion || '',
        channel: '',
        userAgent: '',
        path: local.resourcePath || '',
        source: 'local-resource',
      };
    }
  }
  profileCaches.set(surface, { key, at: nowMs, profile });
  return profile;
}

/** 本机官方客户端资源盘点（不回传任何账号/设备信息）。 */
export function discoverDesktopBuildInfo(env = process.env, surface = 'mac-client') {
  return readLocalDesktopBuildInfo(env, surface);
}

export function resolveSamanthaRuntimeVersion({ explicit, identity, env = process.env, surface } = {}) {
  return resolveSamanthaRuntimeVersionInfo({ explicit, identity, env, surface }).version;
}

export function resolveSamanthaRuntimeVersionInfo({ explicit, identity, env = process.env, surface } = {}) {
  const normalizedSurface = resolveSurface(surface, identity, env);
  const direct = cleanVersion(explicit);
  if (direct) return { version: direct, source: 'explicit', surface: normalizedSurface };
  const fromEnv = cleanVersion(env.DCD_SAMANTHA_RUNTIME_VERSION);
  if (fromEnv) return { version: fromEnv, source: 'env', surface: normalizedSurface };
  const hot = readHotUpdateRuntimeVersionInfo(env, Date.now(), { surface: normalizedSurface });
  if (hot.version) {
    return {
      version: hot.version,
      source: hot.source === 'bundled' ? 'bundled' : 'hot-update',
      path: hot.path,
      resourceSource: hot.source,
      surface: normalizedSurface,
    };
  }
  const pinned = cleanVersion(identity?.samanthaRuntimeVersion);
  if (pinned) return { version: pinned, source: 'identity', surface: normalizedSurface };
  return {
    version: SAMANTHA_RUNTIME_FALLBACKS[normalizedSurface] || SAMANTHA_RUNTIME_FALLBACK,
    source: 'fallback',
    surface: normalizedSurface,
  };
}

/** 进程/标签页级 web_tab_id：同一账号在本次网关进程内稳定，重启后自动换新。 */
export function resolveWebTabId({ explicit, identity, deviceId } = {}) {
  const direct = String(explicit ?? '').trim().slice(0, 64);
  if (direct) return direct;
  const key = [identity?.surface || '', identity?.deviceId || deviceId || 'default'].join(':');
  let id = webTabIds.get(key);
  if (!id) {
    id = crypto.randomUUID();
    webTabIds.set(key, id);
  }
  return id;
}

/** 测试辅助：清空热更新版本缓存与 web_tab_id 进程缓存。 */
export function clearSamanthaRuntimeCache() {
  runtimeCaches = new Map();
  profileCaches = new Map();
  webTabIds.clear();
}

export function clearSamanthaWebTabCache() {
  webTabIds.clear();
}
