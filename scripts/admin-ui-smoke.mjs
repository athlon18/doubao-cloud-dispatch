#!/usr/bin/env node
// 管理后台前端渲染冒烟：启动临时网关 + 无头 Chromium，逐页检查导航、主题切换、
// 版本中心面板挂载、弹窗与移动端布局，并捕获控制台/页面异常。
//
// 用法：
//   npm run smoke:admin                 # 有 Chromium 时执行真实渲染，否则只跑静态/HTTP 检查
//   npm run smoke:admin -- --no-render  # 只跑静态/HTTP 检查
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createAdminStore } from '../src/admin/store.mjs';
import { createGatewayServer } from '../src/gateway/server.mjs';

const args = new Set(process.argv.slice(2));
const skipRender = args.has('--no-render');
const TOKEN = 'admin-smoke-token';
const checks = [];
const failures = [];

function check(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
  console.log(`${ok ? 'ok' : 'FAIL'} - ${name}${ok || !detail ? '' : ` (${detail})`}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function findChromium() {
  const candidates = [
    process.env.CHROMIUM_BIN,
    process.env.CHROME_BIN,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
    for (const dir of pathDirs) candidates.push(path.join(dir, name));
  }
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return '';
}

function parseCookie(setCookieHeader) {
  if (!setCookieHeader) return '';
  const first = String(setCookieHeader).split(';')[0];
  return first.slice(first.indexOf('=') + 1);
}

class CdpConnection {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.seq = 0;
    this.pending = new Map();
    this.events = [];
    this.errors = [];
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
        return;
      }
      const method = msg.method || '';
      if (method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description
          || msg.params?.exceptionDetails?.text
          || 'unknown exception';
        this.errors.push(`EXC: ${desc}`);
      } else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.errors.push(`${msg.params.type.toUpperCase()}: ${text}`);
      } else if (method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry?.level)) {
        this.errors.push(`LOG ${msg.params.entry.level}: ${msg.params.entry.text}${msg.params.entry.url ? ` [${msg.params.entry.url}]` : ''}`);
      }
      this.events.push(method);
    };
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error('CDP WebSocket 连接失败'));
    });
    return this;
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    }
    return result.result?.value;
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchChromium(bin, profileDir) {
  const proc = spawn(bin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Chromium 启动超时: ${stderr.slice(-400)}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += String(chunk);
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium 提前退出 (${code}): ${stderr.slice(-400)}`));
    });
  });
  return { proc, wsUrl };
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-admin-smoke-'));
  const dataDir = path.join(tmpRoot, 'data');
  const profileDir = path.join(tmpRoot, 'chrome-profile');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const store = createAdminStore({ configDir: dataDir });
  store.setAdminToken(TOKEN);
  const logger = { log() {}, info() {}, warn() {}, error() {} };
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'smoke-model', profile: 'desktop' },
    logger,
    adminStore: store,
    chat: async () => { throw new Error('smoke stub'); },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  let browser;
  let page;
  try {
    // 静态与 HTTP 层检查
    const adminRes = await fetch(`${base}/admin`);
    const adminHtml = await adminRes.text();
    check('GET /admin 返回 200', adminRes.status === 200, `status=${adminRes.status}`);
    check('/admin 引入打包后的 ui.js/ui.css', adminHtml.includes('/api/admin/ui.js') && adminHtml.includes('/api/admin/ui.css'));
    check('/admin 不再内联旧业务脚本', !adminHtml.includes('/api/admin/desktop-adapters-ui.js') && !adminHtml.includes('version-monitor-ui.js'));

    const jsRes = await fetch(`${base}/api/admin/ui.js`);
    const jsBody = await jsRes.text();
    check('GET /api/admin/ui.js 返回 200', jsRes.status === 200, `status=${jsRes.status}`);
    check('ui.js 含组件化入口与版本中心页面', jsBody.includes('版本中心') && jsBody.includes('dcd_admin_theme'));

    const cssRes = await fetch(`${base}/api/admin/ui.css`);
    const cssBody = await cssRes.text();
    check('GET /api/admin/ui.css 返回 200', cssRes.status === 200, `status=${cssRes.status}`);
    check('ui.css 含深色主题覆盖', /:root\[data-theme=["']?dark["']?\]/.test(cssBody));

    const loginRes = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: TOKEN }),
    });
    const cookieVal = parseCookie(loginRes.headers.get('set-cookie'));
    check('管理员登录返回会话 Cookie', loginRes.ok && Boolean(cookieVal), `status=${loginRes.status}`);

    if (skipRender) {
      console.log('skip - 跳过真实浏览器渲染（--no-render）');
    } else {
      const chromiumBin = findChromium();
      if (!chromiumBin) {
        console.log('warn - 未找到 Chromium/Chrome，跳过真实渲染检查');
      } else {
        browser = await launchChromium(chromiumBin, profileDir);
        const debugPort = new URL(browser.wsUrl).port;
        const targetRes = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' });
        const target = await targetRes.json();
        page = await new CdpConnection(target.webSocketDebuggerUrl).open();
        await page.send('Page.enable');
        await page.send('Runtime.enable');
        await page.send('Log.enable');
        await page.send('Network.enable');
        await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
        await page.send('Network.setCookie', { name: 'dcd_admin', value: cookieVal, url: base, path: '/', httpOnly: true });
        await page.send('Page.navigate', { url: `${base}/admin` });
        await new Promise((r) => setTimeout(r, 1800));

        const settle = async (ms = 1200) => { await new Promise((r) => setTimeout(r, ms)); };
        const waitForTab = async (tab) => {
          for (let i = 0; i < 20; i += 1) {
            const active = await page.eval(`document.querySelector('#nav button.active')?.dataset.tab || ''`);
            if (active === tab) return true;
            await new Promise((r) => setTimeout(r, 150));
          }
          return false;
        };
        const pageDiag = () => page.eval(`(() => {
          const html = document.documentElement;
          const overflowing = [...document.querySelectorAll('#content *')].filter((el) => {
            const cs = getComputedStyle(el);
            return el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll';
          }).slice(0, 5).map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 40) }));
          return {
            theme: html.dataset.theme || '',
            title: document.querySelector('#pageTitle')?.textContent || '',
            tab: document.querySelector('#nav button.active')?.dataset.tab || '',
            scrollW: html.scrollWidth,
            clientW: html.clientWidth,
            overflowing,
            panels: [...document.querySelectorAll('[data-version-center] > .card')].map((e) => e.className),
            failedText: /加载失败|is not defined/.test(document.querySelector('#content')?.innerText || ''),
          };
        })()`);

        const initial = await pageDiag();
        check('概览页渲染完成且有主题属性', initial.tab === 'overview' && Boolean(initial.theme), JSON.stringify(initial));

        const tabs = [
          ['overview', '概览'],
          ['versions', '版本中心'],
          ['accounts', '账号池'],
          ['keys', 'API 密钥'],
          ['config', '网关配置'],
          ['models', '模型目录'],
          ['test', '快速测试'],
          ['risk', '风控中心'],
          ['status', '运行状态'],
        ];
        for (const [tab, title] of tabs) {
          const clicked = await page.eval(`(() => { const el = document.querySelector('#nav button[data-tab="${tab}"]'); if (!el) return false; el.click(); return true; })()`);
          assert(clicked, `导航缺少 ${tab}`);
          await waitForTab(tab);
          await settle(tab === 'risk' || tab === 'versions' ? 1500 : 1100);
          const diag = await pageDiag();
          check(`${title}页切换与渲染`, diag.tab === tab && diag.title === title, JSON.stringify({ tab: diag.tab, title: diag.title }));
          check(`${title}页无页面级横向溢出`, diag.scrollW <= diag.clientW + 2, `${diag.scrollW} > ${diag.clientW}`);
          check(`${title}页无加载失败文案`, !diag.failedText);
          if (tab === 'versions') {
            const expected = ['desktop-adapters-panel', 'client-versions-panel', 'client-packs-panel', 'version-monitor-panel'];
            const missing = expected.filter((cls) => !diag.panels.some((p) => p.includes(cls)));
            check('版本中心挂载四个子面板', missing.length === 0, missing.join(','));
          }
        }

        // 主题切换：点击顶栏按钮应切换 data-theme 并持久化，刷新后保持
        const beforeTheme = await page.eval(`document.documentElement.dataset.theme`);
        await page.eval(`document.querySelector('#themeBtn').click()`);
        await settle(350);
        const afterTheme = await page.eval(`({ attr: document.documentElement.dataset.theme, stored: localStorage.getItem('dcd_admin_theme') })`);
        check('主题按钮切换 data-theme 并持久化', afterTheme.attr !== beforeTheme && afterTheme.stored === afterTheme.attr, JSON.stringify({ beforeTheme, afterTheme }));
        await page.send('Page.reload');
        await settle(1600);
        const reloadedTheme = await page.eval(`document.documentElement.dataset.theme`);
        check('刷新后保持已选主题', reloadedTheme === afterTheme.attr, `${reloadedTheme} !== ${afterTheme.attr}`);

        // 扫码弹窗：打开/关闭不报错
        await page.eval(`document.querySelector('#nav button[data-tab="accounts"]').click()`);
        await waitForTab('accounts');
        await settle(1000);
        const qrOpened = await page.eval(`(() => { const btn = document.querySelector('#qrAddBtn'); if (!btn) return false; btn.click(); return true; })()`);
        await settle(400);
        const qrOpen = await page.eval(`Boolean(document.querySelector('#qrDialog')?.open)`);
        check('账号池扫码弹窗可打开', qrOpened && qrOpen);
        await page.eval(`document.querySelector('#qrDialog')?.close()`);

        // 配置页：复制 CLI 命令可用，且包含全部网关参数（含首包/流空闲超时与零额度权重）
        await page.eval(`document.querySelector('#nav button[data-tab="config"]').click()`);
        await waitForTab('config');
        await settle(1000);
        await page.eval(`(() => {
          window.__copiedText = '';
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: (t) => { window.__copiedText = String(t); return Promise.resolve(); } },
          });
          document.querySelector('#cfgCopyCli')?.click();
        })()`);
        await settle(250);
        const cliCopy = await page.eval(`({ text: window.__copiedText || '', hasCopyBtn: Boolean(document.querySelector('#cfgCopyCli')) })`);
        const requiredFlags = ['--host', '--port', '--timeout', '--stream-keepalive-ms', '--first-byte-timeout-sec', '--stream-idle-timeout-sec', '--zero-quota-weight', '--routing-strategy', '--enable-responses', '--max-body-mb'];
        const missingFlags = requiredFlags.filter((f) => !cliCopy.text.includes(f));
        check('配置页复制 CLI 命令可用且包含全部网关参数', cliCopy.hasCopyBtn && cliCopy.text.startsWith('dcd config set') && missingFlags.length === 0, missingFlags.join(',') || cliCopy.text.slice(0, 80));

        // 快速测试页：流式结果渲染、耗时/Token 统计、复制结果与 401 回登录页
        await page.eval(`document.querySelector('#nav button[data-tab="test"]').click()`);
        await waitForTab('test');
        await settle(1000);
        await page.eval(`(() => {
          window.__copiedText = '';
          window.__testMode = 'ok';
          window.__origFetch = window.fetch;
          window.fetch = async (url, opts) => {
            if (String(url).includes('/api/admin/test')) {
              if (window.__testMode === '401') return new Response(JSON.stringify({ error: { message: '登录已过期' } }), { status: 401, headers: { 'content-type': 'application/json' } });
              const events = [
                { type: 'start', protocol: 'openai-chat-completions', label: 'OpenAI Chat Completions', endpoint: '/v1/chat/completions' },
                { type: 'delta', text: '你好' },
                { type: 'done', ok: true, protocol: 'openai-chat-completions', label: 'OpenAI Chat Completions', endpoint: '/v1/chat/completions', stream: true, status: 200, model: 'smoke-model', text: '你好，我是测试响应', usage: { promptTokens: 1234, completionTokens: 56, totalTokens: 1290 }, durationMs: 2345, meta: { profile: 'desktop', accountLabel: 'smoke' }, raw: '{"ok":true}' },
              ];
              const body = events.map((e) => 'data: ' + JSON.stringify(e) + '\\n\\n').join('');
              return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
            }
            return window.__origFetch(url, opts);
          };
        })()`);
        await page.eval(`document.querySelector('#testForm')?.requestSubmit()`);
        await settle(700);
        const testResult = await page.eval(`({
          text: document.querySelector('#testResult')?.textContent || '',
          meta: document.querySelector('#testMeta')?.textContent || '',
          copyDisabled: document.querySelector('#testCopyBtn')?.disabled,
        })`);
        check('快速测试页可渲染流式结果与耗时/Token 统计', testResult.text.includes('你好，我是测试响应') && testResult.meta.includes('Token') && testResult.copyDisabled === false, JSON.stringify(testResult));
        await page.eval(`document.querySelector('#testCopyBtn')?.click()`);
        await settle(200);
        const testCopy = await page.eval(`window.__copiedText || ''`);
        check('快速测试页复制结果可用', testCopy === '你好，我是测试响应', testCopy.slice(0, 40));
        await page.eval(`(() => { window.__testMode = '401'; document.querySelector('#testMessage').value = '再来一次'; document.querySelector('#testForm').requestSubmit(); })()`);
        await settle(500);
        const unauthorized = await page.eval(`({
          loginVisible: !document.querySelector('#loginView')?.classList.contains('hidden'),
          appHidden: document.querySelector('#appView')?.classList.contains('hidden'),
        })`);
        check('快速测试页 401 会切回登录页', unauthorized.loginVisible && unauthorized.appHidden, JSON.stringify(unauthorized));

        // 移动端 390px：概览与账号池无横向溢出
        await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send('Page.navigate', { url: `${base}/admin` });
        await settle(1800);
        const mobileOverview = await pageDiag();
        check('移动端概览无横向溢出', mobileOverview.scrollW <= mobileOverview.clientW + 2, `${mobileOverview.scrollW} > ${mobileOverview.clientW}`);
        await page.eval(`document.querySelector('#nav button[data-tab="accounts"]')?.click()`);
        await waitForTab('accounts');
        await settle(1200);
        const mobileAccounts = await pageDiag();
        check('移动端账号池无横向溢出', mobileAccounts.scrollW <= mobileAccounts.clientW + 2, `${mobileAccounts.scrollW} > ${mobileAccounts.clientW}`);

        check('渲染过程中无控制台错误或未捕获异常', page.errors.length === 0, page.errors.slice(0, 5).join(' | '));
      }
    }
  } finally {
    page?.close();
    if (browser?.proc) {
      try { browser.proc.kill('SIGKILL'); } catch {}
    }
    try { server.closeAllConnections?.(); } catch {}
    await new Promise((resolve) => { server.close(() => resolve()); setTimeout(resolve, 500); });
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  if (failed.length) {
    console.error(`admin smoke failed:\n- ${failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ''}`).join('\n- ')}`);
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
