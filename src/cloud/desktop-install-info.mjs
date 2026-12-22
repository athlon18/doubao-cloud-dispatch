// 本机官方桌面客户端安装元数据读取：只返回版本/构建号等公开元数据。
// 说明：
//   - macOS 以 `Contents/Resources/manifest.json` 为主来源，Info.plist 兜底；
//     热更新/内置 worklet 的扫描仍由 samantha-runtime.mjs 负责。
//   - Windows 以 `%LOCALAPPDATA%/Doubao/Application/app/manifest.json` 为主来源。
//   - 不读取 Cookie、device_id、iid、fp 或账号凭据；调用方输出时不要打印本机路径。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const VERSION_RE = /^\d{1,3}\.\d{1,2}\.\d{1,5}(?:\.\d{1,5})?$/;

function cleanVersion(value) {
  const s = String(value ?? '').trim();
  return VERSION_RE.test(s) ? s : '';
}

function cleanText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function readJson(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function highestSemver(values) {
  const clean = values.map(cleanVersion).filter(Boolean);
  if (!clean.length) return '';
  const cmp = (a, b) => {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  return clean.sort(cmp).pop();
}

export function readPlistValue(xml, key) {
  const escaped = String(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<key>\\s*${escaped}\\s*</key>\\s*<(string|integer)>([^<]*)</\\1>`);
  const m = String(xml || '').match(re);
  return m ? m[2].trim() : '';
}

function plutilRead(file, key) {
  if (process.platform !== 'darwin') return '';
  try {
    const res = spawnSync('plutil', ['-extract', key, 'raw', '-o', '-', file], { encoding: 'utf8', timeout: 2000 });
    return res.status === 0 ? String(res.stdout || '').trim() : '';
  } catch {
    return '';
  }
}

function readInfoPlist(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return {}; }
  const shortVersion = readPlistValue(text, 'CFBundleShortVersionString') || plutilRead(file, 'CFBundleShortVersionString');
  const bundleVersion = readPlistValue(text, 'CFBundleVersion') || plutilRead(file, 'CFBundleVersion');
  const bundleIdentifier = readPlistValue(text, 'CFBundleIdentifier') || plutilRead(file, 'CFBundleIdentifier');
  return { shortVersion, bundleVersion, bundleIdentifier };
}

function isMacAppDir(dir) {
  try {
    return fs.statSync(path.join(dir, 'Contents', 'Info.plist')).isFile()
      || fs.statSync(path.dirname(path.join(dir, 'Contents', 'Resources', 'manifest.json'))).isDirectory();
  } catch {
    return false;
  }
}

/** 找到当前主用的 macOS 豆包客户端目录（优先 Doubao 2.app，旧 Doubao.app 不作为主来源）。 */
export function findMacAppDir(env = process.env) {
  const configured = cleanText(env?.DCD_MAC_APP_DIR, 500);
  if (configured) {
    if (isMacAppDir(configured)) return configured;
    try {
      for (const name of ['Doubao 2.app', 'Doubao.app']) {
        const candidate = path.join(configured, name);
        if (isMacAppDir(candidate)) return candidate;
      }
      const matches = fs.readdirSync(configured, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^Doubao.*\.app$/i.test(e.name))
        .map((e) => path.join(configured, e.name))
        .filter(isMacAppDir)
        .sort();
      return matches[0] || '';
    } catch {
      return '';
    }
  }
  for (const name of ['Doubao 2.app', 'Doubao.app']) {
    const candidate = path.join('/Applications', name);
    if (isMacAppDir(candidate)) return candidate;
  }
  return '';
}

function detectMacChromiumVersion(appDir) {
  const helpersDir = path.join(appDir, 'Contents', 'Helpers');
  const found = new Set();
  try {
    for (const helper of fs.readdirSync(helpersDir, { withFileTypes: true })) {
      if (!helper.isDirectory()) continue;
      const frameworksDir = path.join(helpersDir, helper.name, 'Contents', 'Frameworks');
      let frameworks = [];
      try { frameworks = fs.readdirSync(frameworksDir, { withFileTypes: true }); } catch { continue; }
      for (const fw of frameworks) {
        if (!fw.isDirectory()) continue;
        const versionsDir = path.join(frameworksDir, fw.name, 'Versions');
        let versions = [];
        try { versions = fs.readdirSync(versionsDir, { withFileTypes: true }); } catch { continue; }
        for (const ver of versions) {
          if (ver.isDirectory() && cleanVersion(ver.name)) found.add(ver.name);
        }
      }
    }
  } catch { /* 非标准布局 */ }
  return highestSemver([...found]);
}

/** 读取 macOS 官方客户端安装信息（无敏感字段，appDir 仅供内部使用，不要直接输出）。 */
export function readMacInstallInfo(env = process.env) {
  const appDir = findMacAppDir(env);
  if (!appDir) {
    return {
      found: false, appDir: '', appVersion: '', build: '', commitId: '', appChannel: '', bundleId: '',
      chromiumVersion: '', versionSource: '',
    };
  }
  const manifest = readJson(path.join(appDir, 'Contents', 'Resources', 'manifest.json')) || {};
  const plist = readInfoPlist(path.join(appDir, 'Contents', 'Info.plist'));
  const manifestVersion = cleanVersion(manifest.version);
  const plistVersion = cleanVersion(plist.shortVersion);
  const appVersion = manifestVersion || plistVersion;
  const plistBuild = cleanVersion(plist.bundleVersion) || cleanText(plist.bundleVersion, 40);
  const build = plistBuild || cleanVersion(manifest.build) || '';
  return {
    found: Boolean(appVersion || build),
    appDir,
    appVersion,
    build,
    commitId: cleanText(manifest.commitId, 80),
    appChannel: cleanText(manifest.updateChannel || manifest.stable, 40),
    bundleId: cleanText(plist.bundleIdentifier, 120),
    chromiumVersion: detectMacChromiumVersion(appDir),
    versionSource: manifestVersion ? 'app-manifest' : (plistVersion ? 'info-plist' : ''),
  };
}

function windowsLocalAppData(env, home) {
  const hostLocal = env === process.env && process.platform === 'win32' ? process.env.LOCALAPPDATA : '';
  return env.LOCALAPPDATA || hostLocal || path.join(home, 'AppData', 'Local');
}

function detectWindowsChromiumVersion(appDir) {
  const found = [];
  try {
    for (const name of fs.readdirSync(appDir)) {
      const m = String(name).match(/^(\d+\.\d+\.\d+\.\d+)\.manifest$/i);
      if (m) found.push(m[1]);
    }
  } catch { /* ignore */ }
  return highestSemver(found);
}

/** 读取 Windows 官方客户端安装信息（无敏感字段，appDir 仅供内部使用，不要直接输出）。 */
export function readWindowsInstallInfo(env = process.env, homeArg = '') {
  const home = homeArg || env?.HOME || env?.USERPROFILE || '';
  const appDir = path.join(windowsLocalAppData(env || {}, home), 'Doubao', 'Application', 'app');
  const manifest = readJson(path.join(appDir, 'manifest.json')) || {};
  const appVersion = cleanVersion(manifest.version);
  if (!appVersion) {
    return {
      found: false, appDir: '', appVersion: '', build: '', commitId: '', appChannel: '', bundleId: '',
      chromiumVersion: '', versionSource: '',
    };
  }
  return {
    found: true,
    appDir,
    appVersion,
    build: '',
    commitId: cleanText(manifest.commitId, 80),
    appChannel: '',
    bundleId: '',
    chromiumVersion: detectWindowsChromiumVersion(appDir),
    versionSource: 'app-manifest',
  };
}