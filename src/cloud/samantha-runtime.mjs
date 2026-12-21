// samantha 普通聊天通道的 runtime_version / web_tab_id 解析。
//
// 2026-12-21 官方 Mac 2.41.14 实机核对结论：
//   - 普通聊天页已由 chrome://doubao-chat/chat 的内置 worklet 承载；
//     local_webcontents/apps/entry-main/main.js 中 web_package_version = 3.50.6，
//     runtime_version() = "3.50.6"；实机前端日志同样上报 runtime_version=3.50.6。
//   - gecko flow_web_entries 缓存里的 2.22.3 是旧的 www.doubao.com/main 页面资源，
//     不再作为主来源；仅在没有任何新来源时作为旧缓存兜底。
//   - web_tab_id 在实机重启后从 67657088-... 变为 5878e983-...，是进程/标签页级随机值，
//     不是账号级持久身份；这里按进程内每个账号稳定生成，网关重启自动轮换。
//
// runtime_version 解析顺序：
//   1) 调用方显式传入 / DCD_SAMANTHA_RUNTIME_VERSION 环境变量（人工覆盖优先）
//   2) 客户端热更新清单（DCD_SAMANTHA_HOTUPDATE_MANIFEST 或配置目录同步副本）
//   3) macOS 实机 local_webcontents / desktop2_web_resource 的 entry-main 版本
//   4) gecko flow_web 旧缓存 webVersion（legacy）
//   5) 账号身份上记录的 samanthaRuntimeVersion
//   6) 兜底 SAMANTHA_RUNTIME_FALLBACK（3.50.6）
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SAMANTHA_RUNTIME_FALLBACK = '3.50.6';
const VERSION_RE = /^\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;
const HOTUPDATE_CACHE_MS = 30 * 1000;
let cache = { key: '', at: 0, version: '', path: '' };
let profileCache = { key: '', at: 0, profile: null };
const webTabIds = new Map();

function cleanVersion(value) {
  const s = String(value ?? '').trim();
  return VERSION_RE.test(s) ? s : '';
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

function pickHotUpdateVersion(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    let payload;
    try { payload = JSON.parse(raw); } catch {
      // entry-main/main.js：web_package_version:"3.50.6" / runtime_version:()=>"3.50.6"。
      const pkgMatch = raw.match(/web_package_version\s*:\s*["'](\d{1,3}\.\d{1,2}\.\d{1,3})["']/);
      if (pkgMatch) return cleanVersion(pkgMatch[1]);
      const runtimeFnMatch = raw.match(/runtime_version\s*[:=]\s*\([^)]*\)\s*=>\s*["'](\d{1,3}\.\d{1,2}\.\d{1,3})["']/);
      if (runtimeFnMatch) return cleanVersion(runtimeFnMatch[1]);
      // 旧 gecko flow_web main：registerParams 内含 webVersion:"2.22.3"。
      const webMatch = raw.match(/webVersion\s*:\s*["'](\d{1,3}\.\d{1,2}\.\d{1,3})["']/);
      if (webMatch) return cleanVersion(webMatch[1]);
      const runtimeMatch = raw.match(/runtime_version\s*["']?\s*[:=]\s*["'](\d{1,3}\.\d{1,2}\.\d{1,3})["']/);
      if (runtimeMatch) return cleanVersion(runtimeMatch[1]);
      payload = { version: raw.trim() };
    }
    return extractVersion(payload);
  } catch { return ''; }
}

function addIfFile(out, file) {
  try { if (fs.statSync(file).isFile()) out.push(file); } catch { /* ignore */ }
}

function collectMacAppLocalWebCandidates(out) {
  // `/Applications/Doubao 2.app/Contents/Helpers/<helper>.app/Contents/Frameworks/<fw>.framework/Versions/<ver>/Resources/local_webcontents/apps/entry-main/main.js`
  const helpersDir = '/Applications/Doubao 2.app/Contents/Helpers';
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
          addIfFile(out, path.join(versionsDir, ver.name, 'Resources', 'local_webcontents', 'apps', 'entry-main', 'main.js'));
        }
      }
    }
  } catch { /* 非 macOS 或未安装该路径 */ }
}

function collectGeckoCandidates(out, home) {
  const geckoRoot = path.join(home, 'Library', 'Application Support', 'Doubao', 'gecko_cache');
  try {
    for (const cacheDir of fs.readdirSync(geckoRoot, { withFileTypes: true })) {
      if (!cacheDir.isDirectory()) continue;
      const cachePath = path.join(geckoRoot, cacheDir.name);

      // 当前桌面 worklet 热更新资源（desktop2_web_resource）优先于旧 flow_web 页面。
      const desktopDir = path.join(cachePath, 'desktop2_web_resource');
      try {
        for (const entry of fs.readdirSync(desktopDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || !entry.name.endsWith('_unzip')) continue;
          addIfFile(out, path.join(desktopDir, entry.name, 'cn', 'apps', 'entry-main', 'main.js'));
          addIfFile(out, path.join(desktopDir, entry.name, 'apps', 'entry-main', 'main.js'));
          addIfFile(out, path.join(desktopDir, entry.name, 'manifest.json'));
        }
      } catch { /* ignore */ }

      // 旧 flow_web 缓存放最后，仅作 legacy 兜底。
      const entriesDir = path.join(cachePath, 'flow_web_entries');
      let entries = [];
      try { entries = fs.readdirSync(entriesDir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.endsWith('_unzip')) continue;
        addIfFile(out, path.join(entriesDir, entry.name, 'manifest.json'));
        addIfFile(out, path.join(entriesDir, entry.name, 'config.json'));
        addIfFile(out, path.join(entriesDir, entry.name, 'main'));
      }
    }
  } catch { /* 非 macOS 或目录不存在 */ }
}

function candidateManifests(env = process.env) {
  const out = [];
  if (env.DCD_SAMANTHA_HOTUPDATE_MANIFEST) out.push(String(env.DCD_SAMANTHA_HOTUPDATE_MANIFEST));
  const home = env.HOME || os.homedir();
  const configDir = env.DCD_CONFIG_DIR || path.join(home, '.config', 'doubao-cloud-dispatch');
  // 网关所在机器与客户端不同机时，把客户端热更新清单同步到这里即可动态跟随。
  out.push(path.join(configDir, 'samantha-hotupdate.json'));
  collectMacAppLocalWebCandidates(out);
  collectGeckoCandidates(out, home);
  return out;
}

function readHotUpdateRuntimeVersionInfo(env = process.env, nowMs = Date.now()) {
  const files = candidateManifests(env);
  const key = files.join('\0');
  if (cache.key === key && nowMs - cache.at < HOTUPDATE_CACHE_MS) return cache;
  let version = '';
  let foundPath = '';
  for (const file of files) {
    version = pickHotUpdateVersion(file);
    if (version) { foundPath = file; break; }
  }
  cache = { key, at: nowMs, version, path: foundPath };
  return cache;
}

/** 从客户端热更新元数据中读取当前 runtime_version（带 30s 缓存）。 */
export function readHotUpdateRuntimeVersion(env = process.env, nowMs = Date.now()) {
  return readHotUpdateRuntimeVersionInfo(env, nowMs).version;
}

/** 读取同步清单中的完整客户端版本画像（runtime/pc/chromium/channel/UA），30s 缓存。 */
export function readSamanthaVersionProfile(env = process.env, nowMs = Date.now()) {
  const files = candidateManifests(env);
  const key = files.join('\0');
  if (profileCache.key === key && nowMs - profileCache.at < HOTUPDATE_CACHE_MS) return profileCache.profile;
  let profile = null;
  for (const file of files) {
    try {
      const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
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
        path: file,
      };
      break;
    } catch { /* 非 JSON 清单（或 JS 资源）跳过 */ }
  }
  profileCache = { key, at: nowMs, profile };
  return profile;
}

export function resolveSamanthaRuntimeVersion({ explicit, identity, env = process.env } = {}) {
  return resolveSamanthaRuntimeVersionInfo({ explicit, identity, env }).version;
}

export function resolveSamanthaRuntimeVersionInfo({ explicit, identity, env = process.env } = {}) {
  const direct = cleanVersion(explicit);
  if (direct) return { version: direct, source: 'explicit' };
  const fromEnv = cleanVersion(env.DCD_SAMANTHA_RUNTIME_VERSION);
  if (fromEnv) return { version: fromEnv, source: 'env' };
  const hot = readHotUpdateRuntimeVersionInfo(env);
  if (hot.version) return { version: hot.version, source: 'hot-update', path: hot.path };
  const pinned = cleanVersion(identity?.samanthaRuntimeVersion);
  if (pinned) return { version: pinned, source: 'identity' };
  return { version: SAMANTHA_RUNTIME_FALLBACK, source: 'fallback' };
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
  cache = { key: '', at: 0, version: '', path: '' };
  profileCache = { key: '', at: 0, profile: null };
  webTabIds.clear();
}

export function clearSamanthaWebTabCache() {
  webTabIds.clear();
}
