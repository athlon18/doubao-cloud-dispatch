// 纯 Node 的 a_bogus 签名器：jsdom 里加载豆包页面引用的 bdms-sdk.js，
// 调 bdms.init(...) 后它的 fetch 钩子会按真实算法给 URL 追加 a_bogus。
// 不启动浏览器、不用 CDP，也不需要 msToken。
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import { ensureBdmsSdk } from './sdk.mjs';

export const WINDOWS_PC_VERSION = '2.41.16';
export const MAC_PC_VERSION = '2.42.12';
export const WINDOWS_CHROMIUM_VERSION = '147.0.7727.149';
export const MAC_CHROMIUM_VERSION = '147.0.7727.149';
// 2026-12-26 基线对齐已升级客户端：
//   - Mac 2.42.12（bundle com.bot.pc.doubao，lark 8.13.0，内置 worklet/entry-main=3.51.3）；
//   - Windows 2.41.16（lark 8.12.0，内置 entry-main=3.50.7）；Chromium 均仍为 147.0.7727.149；
// UA 仍为 Chrome/147.0.0.0 reduced major 形态 + SamanthaDoubao/<pcVersion>。
// 验证等级见 client-versions.mjs 基线（resource-inspected，待真机实发验收后再升 live-verified）。
export const DEFAULT_UA =
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/${WINDOWS_PC_VERSION}`;
export const MAC_UA =
  `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/${MAC_PC_VERSION}`;
export const CLIENT_VERSION_DEFAULTS = Object.freeze({
  mac: Object.freeze({
    pcVersion: MAC_PC_VERSION,
    chromiumVersion: MAC_CHROMIUM_VERSION,
    runtimeVersion: '3.51.3',
    channel: 'mac_official',
    userAgent: MAC_UA,
  }),
  windows: Object.freeze({
    pcVersion: WINDOWS_PC_VERSION,
    chromiumVersion: WINDOWS_CHROMIUM_VERSION,
    runtimeVersion: '3.50.7',
    channel: 'win',
    userAgent: DEFAULT_UA,
  }),
});

/** 按 surface / 版本号生成 Samantha 桌面客户端 UA（Chrome 使用 reduced major 形态）。 */
export function samanthaUserAgentFor(surface, { pcVersion, chromiumVersion } = {}) {
  const isMac = surface === 'mac-client';
  const defaults = isMac ? CLIENT_VERSION_DEFAULTS.mac : CLIENT_VERSION_DEFAULTS.windows;
  const pc = String(pcVersion || defaults.pcVersion || '').trim();
  const chromium = String(chromiumVersion || defaults.chromiumVersion || '').trim();
  const major = (chromium.match(/^(\d+)/) || [])[1] || '147';
  const platform = isMac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64';
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 SamanthaDoubao/${pc}`;
}

// 和 chat.js 里调用 window.bdms.init 的参数保持一致（pageId/paths/ic/ddrt 是页面里的真实值）
export const BDMS_INIT = {
  aid: 582478,
  pageId: 26930,
  paths: {
    include: ['/alice', '/samantha', '/passport', '/biz', '/chat/completion', '/chat/async/chunk_stream', '/creativity/canvas_workspace/tool/exec'],
    exclude: ['/samantha/notice/info', '/samantha/user/preference/get', '/samantha/user/ab/get', '/samantha/plugin/recommend/webtodesktop', '/samantha/guidance/get_task', '/samantha/guidance/draw_result'],
  },
  ic: 13,
  ddrt: 13,
};

function def(obj, key, value) {
  try { Object.defineProperty(obj, key, { value, configurable: true, writable: true }); } catch { /* ignore */ }
}

function extractVyeBody(code) {
  const i0 = code.indexOf('Vye:function(');
  if (i0 < 0) throw new Error('bdms-sdk: Vye module not found (unexpected SDK build?)');
  const bs = code.indexOf('{', i0);
  let depth = 0, j = bs;
  for (; j < code.length; j++) {
    const c = code[j];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) break; }
  }
  if (depth !== 0) throw new Error('bdms-sdk: failed to locate Vye module body');
  return code.slice(bs + 1, j);
}

/**
 * @param {{sdkPath?: string, ua?: string}} options
 * @returns {Promise<{sign: (pathAndQuery: string, init?: {method?: string, headers?: Record<string,string>, body?: string}) => Promise<{url: string, method: string, headers: Record<string,string>, body: string|undefined}>, close: () => void, window: any, ua: string}>}
 */
export async function createSigner(options = {}) {
  const platform = String(options.platform || process.env.DCD_DESKTOP_PLATFORM || 'windows').toLowerCase();
  const isMac = platform === 'mac' || platform === 'macos';
  const ua = options.ua || (isMac ? MAC_UA : DEFAULT_UA);
  const sdkPath = await ensureBdmsSdk(options);
  const sdkCode = fs.readFileSync(sdkPath, 'utf8');

  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://www.doubao.com/chat/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const w = dom.window;

  // --- browser shims (与请求头 UA 匹配的 Chrome/Windows 环境) ---
  def(w, 'crypto', globalThis.crypto);
  w.Response = globalThis.Response;
  w.Headers = globalThis.Headers;
  w.Request = globalThis.Request;
  w.TextEncoder = globalThis.TextEncoder;
  w.TextDecoder = globalThis.TextDecoder;

  def(w.navigator, 'userAgent', ua);
  def(w.navigator, 'platform', isMac ? 'MacIntel' : 'Win32');
  def(w.navigator, 'language', 'zh-CN');
  def(w.navigator, 'languages', ['zh-CN', 'zh']);
  def(w.navigator, 'hardwareConcurrency', 8);
  def(w.navigator, 'deviceMemory', 8);
  def(w.navigator, 'maxTouchPoints', 0);
  def(w.navigator, 'webdriver', false);
  def(w.navigator, 'vendor', 'Google Inc.');
  def(w.navigator, 'userAgentData', { brands: [{ brand: 'Chromium', version: '147' }, { brand: 'Google Chrome', version: '147' }], mobile: false, platform: isMac ? 'macOS' : 'Windows', getHighEntropyValues: async () => ({}) });
  def(w.navigator, 'connection', { effectiveType: '4g', rtt: 50, downlink: 10, saveData: false, type: 'wifi' });
  def(w, 'chrome', { runtime: {}, loadTimes() {}, csi() {} });
  def(w, 'isSecureContext', true);
  def(w, 'devicePixelRatio', 1);
  def(w, 'innerWidth', 1920); def(w, 'innerHeight', 945);
  def(w, 'outerWidth', 1920); def(w, 'outerHeight', 1040);
  try {
    def(w.screen, 'width', 1920); def(w.screen, 'height', 1080);
    def(w.screen, 'availWidth', 1920); def(w.screen, 'availHeight', 1040);
    def(w.screen, 'colorDepth', 24); def(w.screen, 'pixelDepth', 24);
    def(w.screen, 'orientation', { type: 'landscape-primary', angle: 0 });
  } catch { /* ignore */ }
  try {
    def(w.performance, 'memory', { jsHeapSizeLimit: 2172649472, totalJSHeapSize: 2e7, usedJSHeapSize: 1e7 });
  } catch { /* ignore */ }

  // 拦截钩子改写后的 fetch 调用（不真的发网络请求）
  const calls = [];
  w.fetch = async (...args) => { calls.push(args); return new Response('', { status: 200 }); };

  // --- 在 jsdom realm 里加载 bdms 的 Vye 模块 ---
  const body = extractVyeBody(sdkCode);
  const fakeProcess = { env: {}, platform: 'linux', versions: {}, nextTick: (f) => setTimeout(f, 0) };
  const factory = w.eval('(function(__webpack_module, __webpack_exports__, __webpack_require__){' + body + '})');
  factory({}, {}, (id) => (id === 'KYu' ? fakeProcess : {}));
  if (!w.bdms || typeof w.bdms.init !== 'function') throw new Error('bdms-sdk: window.bdms.init not found after load');
  w.bdms.init(options.bdmsInit || BDMS_INIT);

  async function sign(pathAndQuery, init = {}) {
    const before = calls.length;
    let thrown = null;
    try {
      const p = w.fetch(pathAndQuery, init);
      if (p && typeof p.then === 'function') p.catch(() => {});
    } catch (e) { thrown = e; }
    const deadline = Date.now() + 3000;
    while (calls.length === before && Date.now() < deadline && !thrown) {
      await new Promise((r) => setTimeout(r, 10));
    }
    if (thrown) throw thrown;
    if (calls.length === before) throw new Error('bdms fetch hook did not fire for: ' + String(pathAndQuery).slice(0, 120));
    const args = calls[calls.length - 1];
    const o = args[1] || {};
    return {
      url: String(args[0]),
      method: (o.method || init.method || 'GET').toUpperCase(),
      headers: { ...(init.headers || {}), ...(o.headers || {}) },
      body: o.body !== undefined ? o.body : init.body,
    };
  }

  return { sign, window: w, ua, platform: isMac ? 'mac' : 'windows', close: () => { try { w.close(); } catch { /* ignore */ } } };
}
