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
import { createCheckinHub } from '../src/checkin/hub.mjs';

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
  // 预置一个「公开 Release 低于当前运行版本」的新鲜缓存，验证概览不会卡在待检查且正确显示当前高于公开版。
  fs.writeFileSync(path.join(dataDir, 'release-version-cache.json'), JSON.stringify({
    repo: 'athlon18/doubao-cloud-dispatch', tagName: 'v0.1.0', latestVersion: '0.1.0', releaseName: 'v0.1.0',
    releaseUrl: 'https://github.com/athlon18/doubao-cloud-dispatch/releases/tag/v0.1.0',
    publishedAt: '2026-01-01T00:00:00Z', checkedAt: new Date().toISOString(),
  }));
  const logger = { log() {}, info() {}, warn() {}, error() {} };
  // WorkBuddy 外部接口在冒烟里用进程内 mock，避免依赖外网与真实账号；登录二维码/轮询/签到流程仍走真实前后端代码。
  let smokeWbChecked = false;
  let smokeRedeemPayload = null;
  const smokeJson = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  const smokeFetch = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === '/v2/plugin/auth/state') {
      return smokeJson({ code: 0, data: { state: `smoke-${Date.now()}`, authUrl: 'https://www.workbuddy.cn/login?state=smoke' } });
    }
    if (pathname === '/v2/plugin/auth/token') return smokeJson({ code: 11217 });
    if (pathname === '/v2/billing/meter/get-user-resource') {
      return smokeJson({ code: 0, data: { Response: { Data: { TotalDosage: 120, Accounts: [{
        PackageName: 'Buddy AI个人体验版', CycleCapacityRemain: 500, CycleCapacitySize: 500, CycleCapacityUsed: 0,
        CycleStartTime: '2027-01-01', CycleEndTime: '2027-02-01', Status: 'active',
      }] } } } });
    }
    if (pathname === '/v2/billing/meter/checkin-activity-status') {
      return smokeJson({
        code: 0,
        data: {
          active: true, today_checked_in: smokeWbChecked, streak_days: smokeWbChecked ? 1 : 0,
          cumulative_days: smokeWbChecked ? 1 : 0, daily_credit: 10,
          today_credit: smokeWbChecked ? 10 : 0, total_credits: smokeWbChecked ? 10 : 0,
          activity_name: 'Buddy应用', theme_name: 'Buddy加油站', season: 10,
          start_time: '2026-09-30 00:00:00', end_time: '2027-12-31 23:59:59',
          tomorrow_credit: 10, week_checkin_days: smokeWbChecked ? 1 : 0,
          week_progress: [smokeWbChecked, false, false, false, false, false, false],
          checkin_dates: smokeWbChecked ? ['2027-01-01'] : [], claim_button_text: '立即领取',
        },
      });
    }
    if (pathname === '/v2/billing/meter/daily-checkin') {
      smokeWbChecked = true;
      return smokeJson({ code: 0, data: { credit: 10, streak_days: 1 } });
    }
    // 活动中心三方接口 mock：保证活动页真实渲染不依赖外网与真实账号。
    if (pathname === '/activity/workbuddy/invitation/v2/my-code') {
      return smokeJson({ code: 0, data: { invite_code: 'WB-SMOKE', expires_at: 'never' } });
    }
    if (pathname === '/activity/workbuddy/invitation/v2/my-progress') {
      return smokeJson({ code: 0, data: { invite_code: 'WB-SMOKE', invite_count: 1, valid_invite_count: 1, total_credits: 50, inviter_reward_credits: 50, max_invite_count: 15, cap_value: 30000, cap_reached: false } });
    }
    if (pathname.endsWith('/me/invitationCode')) {
      return smokeJson({ code: 'QD-SMOKE', expires_at: 4900000000000, campaign_key: 'smoke' });
    }
    if (pathname.endsWith('/me/invitationRewards')) {
      return smokeJson({ campaign_key: 'smoke', total_invitations: 1, successful_invitations: 1, rewards: { base: 50, milestone: 0, total: 50 } });
    }
    if (pathname === '/alice/ug/campaign/onboarding/invite_code/create/') {
      return smokeJson({ code: 625002011, msg: '邀请码功能暂不可用' });
    }
    if (pathname === '/alice/ug/campaign/onboarding/invite_code/redeem/') {
      try { smokeRedeemPayload = JSON.parse(String(init.body || '{}')); } catch { smokeRedeemPayload = null; }
      return smokeJson({ code: 0, data: { success: true, resultCode: 'OK', rewardOfferVisible: false, msg: '兑换成功' } });
    }
    return smokeJson({ code: 404, msg: `smoke mock 未覆盖：${pathname}` }, 404);
  };
  const smokeHub = createCheckinHub({ configDir: dataDir, logger, fetchImpl: smokeFetch, context: { store } });
  const { server } = createGatewayServer({
    cfg: { host: '127.0.0.1', port: 0, defaultModel: 'smoke-model', profile: 'desktop' },
    logger,
    adminStore: store,
    chat: async () => { throw new Error('smoke stub'); },
    checkinHub: smokeHub,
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
    check('ui.js 含 WorkBuddy 签到页与弹窗组件', jsBody.includes('WorkBuddy 签到') && jsBody.includes('workbuddyAccountDialogTitle') && jsBody.includes('workbuddyLoginDialogTitle'));
    check('ui.js 含通用活动中心页面与事件卡片组件', jsBody.includes('活动中心') && jsBody.includes('data-event-card') && jsBody.includes('data-events-filter'));
    check('ui.js 含命令面板、哈希路由与骨架屏', jsBody.includes('commandDialog') && jsBody.includes('skeleton-page') && jsBody.includes('command-index'));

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
            const active = await page.eval(`document.querySelector('#nav [data-tab].active')?.dataset.tab || ''`);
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
            themePreference: html.dataset.themePreference || '',
            hash: location.hash || '',
            title: document.querySelector('#pageTitle')?.textContent || '',
            tab: document.querySelector('#nav [data-tab].active')?.dataset.tab || '',
            scrollW: html.scrollWidth,
            clientW: html.clientWidth,
            overflowing,
            panels: [...document.querySelectorAll('[data-version-center] > .card')].map((e) => e.className),
            failedText: /加载失败|is not defined/.test(document.querySelector('#content')?.innerText || ''),
          };
        })()`);

        const initial = await pageDiag();
        check('概览页渲染完成且有主题属性', initial.tab === 'overview' && Boolean(initial.theme), JSON.stringify(initial));
        await settle(500);
        const releaseUi = await page.eval(`({
          hint: document.querySelector('#versionHint')?.textContent || '',
          badge: document.querySelector('#versionBadge')?.textContent || '',
          side: document.querySelector('#sideReleaseVersion')?.textContent || '',
        })`);
        check('概览版本：当前高于公开版时显示已是最新而非待检查', releaseUi.hint.includes('当前 v') && releaseUi.hint.includes('已是最新（公开版 v0.1.0，当前更高）')
          && releaseUi.badge === '已是最新' && releaseUi.side.includes('已是最新（公开版 v0.1.0，当前更高）'), JSON.stringify(releaseUi));

        const tabs = [
          ['overview', '概览'],
          ['versions', '版本中心'],
          ['accounts', '账号池'],
          ['checkin', '自动签到'],
          ['events', '活动中心'],
          ['keys', 'API 密钥'],
          ['config', '网关配置'],
          ['models', '模型目录'],
          ['test', '快速测试'],
          ['risk', '风控中心'],
          ['status', '运行状态'],
        ];
        for (const [tab, title] of tabs) {
          const clicked = await page.eval(`(() => { const el = document.querySelector('#nav [data-tab="${tab}"]'); if (!el) return false; el.click(); return true; })()`);
          assert(clicked, `导航缺少 ${tab}`);
          await waitForTab(tab);
          await settle(tab === 'risk' || tab === 'versions' ? 1500 : 1100);
          const diag = await pageDiag();
          check(`${title}页切换与渲染`, diag.tab === tab && diag.title === title && diag.hash === `#/${tab}`, JSON.stringify({ tab: diag.tab, title: diag.title, hash: diag.hash }));
          check(`${title}页无页面级横向溢出`, diag.scrollW <= diag.clientW + 2, `${diag.scrollW} > ${diag.clientW}`);
          check(`${title}页无加载失败文案`, !diag.failedText);
          if (tab === 'versions') {
            const expected = ['desktop-adapters-panel', 'client-versions-panel', 'client-packs-panel', 'version-monitor-panel'];
            const missing = expected.filter((cls) => !diag.panels.some((p) => p.includes(cls)));
            check('版本中心挂载四个子面板', missing.length === 0, missing.join(','));
          }
          if (tab === 'events') {
            const ev = await page.eval(`({
              cards: document.querySelectorAll('[data-event-card]').length,
              stats: document.querySelectorAll('[data-events-stats] .stat-card').length,
              chips: document.querySelectorAll('[data-events-filter]').length,
              refresh: Boolean(document.querySelector('[data-events-refresh]')),
              search: Boolean(document.querySelector('[data-events-search]')),
              exportBtn: Boolean(document.querySelector('[data-events-export]')),
              text: document.querySelector('[data-events-page]')?.innerText || '',
            })`);
            check('活动中心三平台活动卡片与统计卡渲染完整', ev.cards === 3 && ev.stats === 4 && ev.chips === 4 && ev.refresh && ev.search && ev.exportBtn && ev.text.includes('小豆邀请') && ev.text.includes('邀请好友计划'), JSON.stringify({ cards: ev.cards, stats: ev.stats, chips: ev.chips, refresh: ev.refresh, search: ev.search, exportBtn: ev.exportBtn }));
          }
        }

        // 签到中心：通用提供方页签 + Qoder 提供方空态、添加 PAT 弹窗校验与脱敏渲染、扫码登录弹窗、停用/改名/删除
        await page.eval(`document.querySelector('#nav [data-tab="checkin"]').click()`);
        await waitForTab('checkin');
        await settle(900);
        const checkinHub = await page.eval(`({
          hub: Boolean(document.querySelector('[data-checkin-hub]')),
          tabs: [...document.querySelectorAll('[data-checkin-provider]')].map((b) => ({ id: b.dataset.checkinProvider, selected: b.getAttribute('aria-selected') })),
          page: Boolean(document.querySelector('[data-qoder-page]')),
        })`);
        check('签到中心提供方页签与 Qoder 提供方挂载', Boolean(checkinHub.hub) && Boolean(checkinHub.page) && checkinHub.tabs.some((t) => t.id === 'qoder' && t.selected === 'true') && checkinHub.tabs.some((t) => t.id === 'workbuddy'), JSON.stringify(checkinHub));
        const qoderEmpty = await page.eval(`({
          page: Boolean(document.querySelector('[data-qoder-page]')),
          empty: (document.querySelector('#content')?.innerText || '').includes('还没有 Qoder 账号'),
          cards: document.querySelectorAll('.qoder-stats .stat-card').length,
          hasLogBox: Boolean(document.querySelector('[data-qoder-logs]')),
        })`);
        check('Qoder 签到页空态渲染与统计卡完整', qoderEmpty.page && qoderEmpty.empty && qoderEmpty.cards === 4 && qoderEmpty.hasLogBox, JSON.stringify(qoderEmpty));

        // 签到中心：豆包提供方页签与 00:00 换日 / 00:05 执行调度提示
        const checkinTimes = await page.eval(`[...document.querySelectorAll('[data-checkin-provider] .checkin-provider-tab-time')].map((el) => el.textContent.trim())`);
        check('签到页签展示各平台调度时刻', checkinTimes.includes('10:00') && checkinTimes.includes('00:05'), JSON.stringify(checkinTimes));
        await page.eval(`document.querySelector('[data-checkin-provider="doubao"]').click()`);
        await settle(900);
        const doubaoPage = await page.eval(`({
          tabs: [...document.querySelectorAll('[data-checkin-provider]')].map((b) => ({ id: b.dataset.checkinProvider, selected: b.getAttribute('aria-selected') })),
          page: Boolean(document.querySelector('[data-doubao-page]')),
          empty: (document.querySelector('#content')?.innerText || '').includes('还没有豆包账号'),
          cards: document.querySelectorAll('.doubao-stats .stat-card').length,
          text: document.querySelector('[data-doubao-page]')?.innerText || '',
        })`);
        check('签到中心可切换到豆包提供方并展示调度计划', doubaoPage.page && doubaoPage.empty && doubaoPage.cards === 4 && doubaoPage.tabs.some((t) => t.id === 'doubao' && t.selected === 'true') && doubaoPage.text.includes('每日 00:05') && doubaoPage.text.includes('00:00 换日'), JSON.stringify({ page: doubaoPage.page, empty: doubaoPage.empty, cards: doubaoPage.cards, tabs: doubaoPage.tabs }));
        await page.eval(`document.querySelector('[data-checkin-provider="qoder"]').click()`);
        await waitForTab('checkin');
        await settle(900);

        await page.eval(`document.querySelector('[data-qoder-action="add"]').click()`);
        await settle(250);
        const qoderDialogOpen = await page.eval(`Boolean(document.querySelector('dialog.qoder-dialog[open]'))`);
        await page.eval(`document.querySelector('#qoderAccountSubmit')?.click()`);
        await settle(180);
        const qoderValidation = await page.eval(`({
          open: Boolean(document.querySelector('dialog.qoder-dialog[open]')),
          error: document.querySelector('#qoderAccountError')?.textContent || '',
        })`);
        check('Qoder 添加账号弹窗校验必填项', qoderDialogOpen && qoderValidation.open && qoderValidation.error.includes('请填写账号名称'), JSON.stringify(qoderValidation));

        await page.eval(`(() => {
          document.querySelector('#qoderAccName').value = 'smoke-qoder';
          document.querySelector('#qoderAccPat').value = 'pt-smoketest1234567890';
          document.querySelector('#qoderAccountSubmit').click();
        })()`);
        await settle(900);
        const qoderAdded = await page.eval(`({
          openDialogs: document.querySelectorAll('dialog[open]').length,
          row: Boolean(document.querySelector('[data-qoder-account="smoke-qoder"]')),
          text: document.querySelector('#content')?.innerText || '',
          html: document.querySelector('#content')?.innerHTML || '',
        })`);
        check('Qoder 添加 PAT 账号后列表渲染且凭证脱敏', qoderAdded.openDialogs === 0 && qoderAdded.row && qoderAdded.text.includes('PAT 令牌') && qoderAdded.text.includes('pt-smo***7890') && !qoderAdded.html.includes('pt-smoketest1234567890'), JSON.stringify({ openDialogs: qoderAdded.openDialogs, row: qoderAdded.row, masked: qoderAdded.text.includes('pt-smo***7890') }));

        await page.eval(`document.querySelector('[data-qoder-action="login"]').click()`);
        await settle(250);
        const qoderLoginOpen = await page.eval(`Boolean(document.querySelector('dialog.qoder-dialog[open] #qoderLoginStart'))`);
        await page.eval(`document.querySelector('#qoderLoginStart').click()`);
        await settle(800);
        const qoderLoginReady = await page.eval(`({
          panel: !document.querySelector('[data-login-panel]')?.classList.contains('hidden'),
          src: document.querySelector('#qoderLoginQr')?.getAttribute('src') || '',
          url: document.querySelector('[data-login-url]')?.textContent || '',
          badge: document.querySelector('[data-login-badge]')?.textContent || '',
          expire: document.querySelector('[data-login-expire]')?.textContent || '',
        })`);
        check('Qoder 扫码登录弹窗可生成二维码与授权链接', qoderLoginOpen && qoderLoginReady.panel && qoderLoginReady.src.startsWith('data:image/png;base64,') && qoderLoginReady.url.startsWith('https://qoder.com.cn/device/selectAccounts?') && qoderLoginReady.badge === '等待授权' && qoderLoginReady.expire.includes('有效期至'), JSON.stringify({ open: qoderLoginOpen, panel: qoderLoginReady.panel, qr: qoderLoginReady.src.slice(0, 22), badge: qoderLoginReady.badge }));
        await page.eval(`document.querySelector('dialog.qoder-dialog[open] [data-qoder-dialog-close]')?.click()`);
        await settle(300);
        check('Qoder 扫码登录弹窗可关闭', await page.eval(`document.querySelectorAll('dialog[open]').length === 0`));

        await page.eval(`document.querySelector('[data-qoder-account="smoke-qoder"] [data-qoder-action="toggle"]').click()`);
        await settle(800);
        const qoderDisabled = await page.eval(`Boolean(document.querySelector('[data-qoder-account="smoke-qoder"].qoder-row-off'))`);
        check('Qoder 账号可停用并刷新列表', qoderDisabled);

        await page.eval(`document.querySelector('[data-qoder-account="smoke-qoder"] [data-qoder-action="rename"]').click()`);
        await settle(250);
        await page.eval(`(() => { const dlg = document.querySelector('dialog[open]'); const input = dlg?.querySelector('input'); if (input) input.value = 'smoke-qoder-renamed'; dlg?.querySelector('form')?.requestSubmit(); })()`);
        await settle(800);
        const qoderRenamed = await page.eval(`Boolean(document.querySelector('[data-qoder-account="smoke-qoder-renamed"]')) && !document.querySelector('[data-qoder-account="smoke-qoder"]')`);
        check('Qoder 账号可重命名并刷新列表', qoderRenamed);

        await page.eval(`document.querySelector('[data-qoder-account="smoke-qoder-renamed"] [data-qoder-action="delete"]').click()`);
        await settle(250);
        await page.eval(`document.querySelector('dialog[open] [data-dialog-ok]')?.click()`);
        await settle(800);
        const qoderDeleted = await page.eval(`!document.querySelector('[data-qoder-account]') && (document.querySelector('#content')?.innerText || '').includes('还没有 Qoder 账号')`);
        check('Qoder 账号可删除并回到空态', qoderDeleted);

        // 签到中心：WorkBuddy 提供方页签、空态、统计卡、调度提示、添加令牌/网页登录/签到/启停/改名/删除
        await page.eval(`document.querySelector('[data-checkin-provider="workbuddy"]').click()`);
        await settle(1000);
        const wbEmpty = await page.eval(`({
          page: Boolean(document.querySelector('[data-workbuddy-page]')),
          empty: (document.querySelector('#content')?.innerText || '').includes('还没有 WorkBuddy 账号'),
          cards: document.querySelectorAll('.workbuddy-stats .stat-card').length,
          hasLogs: Boolean(document.querySelector('[data-workbuddy-logs]')),
          tabs: [...document.querySelectorAll('[data-checkin-provider]')].map((b) => ({ id: b.dataset.checkinProvider, selected: b.getAttribute('aria-selected') })),
          text: document.querySelector('[data-workbuddy-page]')?.innerText || '',
        })`);
        check('签到中心可切换到 WorkBuddy 提供方并展示调度计划', wbEmpty.page && wbEmpty.empty && wbEmpty.cards === 4 && wbEmpty.hasLogs && wbEmpty.tabs.some((t) => t.id === 'workbuddy' && t.selected === 'true') && wbEmpty.text.includes('每日 00:05') && wbEmpty.text.includes('00:00 换日') && wbEmpty.text.includes('Asia/Shanghai') && wbEmpty.text.includes('通用调度器'), JSON.stringify({ page: wbEmpty.page, empty: wbEmpty.empty, cards: wbEmpty.cards, tabs: wbEmpty.tabs }));

        await page.eval(`document.querySelector('[data-workbuddy-action="add"]').click()`);
        await settle(250);
        const wbDialogOpen = await page.eval(`Boolean(document.querySelector('dialog.workbuddy-dialog[open]'))`);
        await page.eval(`document.querySelector('#workbuddyAccountSubmit')?.click()`);
        await settle(180);
        const wbValidation = await page.eval(`({
          open: Boolean(document.querySelector('dialog.workbuddy-dialog[open]')),
          error: document.querySelector('#workbuddyAccountError')?.textContent || '',
        })`);
        check('WorkBuddy 添加令牌弹窗校验必填项', wbDialogOpen && wbValidation.open && wbValidation.error.includes('请填写账号名称'), JSON.stringify(wbValidation));

        await page.eval(`(() => {
          document.querySelector('#workbuddyAccName').value = 'smoke-workbuddy';
          document.querySelector('#workbuddyAccToken').value = 'tok-smoketest1234567890';
          document.querySelector('#workbuddyAccountSubmit').click();
        })()`);
        await settle(900);
        const wbAdded = await page.eval(`({
          openDialogs: document.querySelectorAll('dialog[open]').length,
          row: Boolean(document.querySelector('[data-workbuddy-account="smoke-workbuddy"]')),
          text: document.querySelector('#content')?.innerText || '',
          html: document.querySelector('#content')?.innerHTML || '',
        })`);
        check('WorkBuddy 添加令牌后列表渲染且凭证脱敏', wbAdded.openDialogs === 0 && wbAdded.row && wbAdded.text.includes('手动令牌') && wbAdded.text.includes('tok-sm***7890') && !wbAdded.html.includes('tok-smoketest1234567890'), JSON.stringify({ openDialogs: wbAdded.openDialogs, row: wbAdded.row, masked: wbAdded.text.includes('tok-sm***7890') }));

        await page.eval(`document.querySelector('[data-workbuddy-account="smoke-workbuddy"] [data-workbuddy-action="run"]').click()`);
        await settle(1900);
        const wbRun = await page.eval(`({
          page: Boolean(document.querySelector('[data-workbuddy-page]')),
          text: document.querySelector('#content')?.innerText || '',
          resultsHasClaim: [...document.querySelectorAll('.workbuddy-results-table tbody tr')].some((tr) => tr.textContent.includes('签到成功 +10 积分')),
        })`);
        check('WorkBuddy 立即签到后展示领取结果与今日已完成', wbRun.page && wbRun.resultsHasClaim && wbRun.text.includes('今日已完成') && wbRun.text.includes('+10 积分'), JSON.stringify({ page: wbRun.page, resultsHasClaim: wbRun.resultsHasClaim }));
        const wbDetails = await page.eval(`(() => {
          const details = document.querySelector('[data-workbuddy-details-row="smoke-workbuddy"] details');
          if (details) details.open = true;
          return {
            row: Boolean(document.querySelector('[data-workbuddy-details-row="smoke-workbuddy"]')),
            text: document.querySelector('[data-workbuddy-details-row="smoke-workbuddy"]')?.innerText || '',
            html: document.querySelector('[data-workbuddy-details-row="smoke-workbuddy"]')?.innerHTML || '',
          };
        })()`);
        check('WorkBuddy 账号详情展示活动/余额/令牌信息', wbDetails.row && wbDetails.text.includes('Buddy加油站') && wbDetails.text.includes('Buddy AI个人体验版') && wbDetails.text.includes('500 / 500') && wbDetails.text.includes('余额与资源包') && wbDetails.text.includes('令牌'), JSON.stringify({ row: wbDetails.row, len: wbDetails.text.length }));

        await page.eval(`document.querySelector('[data-workbuddy-action="login"]').click()`);
        await settle(250);
        const wbLoginOpen = await page.eval(`Boolean(document.querySelector('dialog.workbuddy-dialog[open] #workbuddyLoginStart'))`);
        await page.eval(`document.querySelector('#workbuddyLoginStart').click()`);
        await settle(1000);
        const wbLoginReady = await page.eval(`({
          panel: !document.querySelector('[data-login-panel]')?.classList.contains('hidden'),
          src: document.querySelector('#workbuddyLoginQr')?.getAttribute('src') || '',
          url: document.querySelector('[data-login-url]')?.textContent || '',
          badge: document.querySelector('[data-login-badge]')?.textContent || '',
          expire: document.querySelector('[data-login-expire]')?.textContent || '',
        })`);
        check('WorkBuddy 网页登录弹窗可生成二维码与授权链接', wbLoginOpen && wbLoginReady.panel && wbLoginReady.src.startsWith('data:image/png;base64,') && wbLoginReady.url.startsWith('https://www.workbuddy.cn/login?state=smoke&') && wbLoginReady.url.includes('version=5.14.2') && wbLoginReady.badge === '等待授权' && wbLoginReady.expire.includes('有效期至'), JSON.stringify({ open: wbLoginOpen, panel: wbLoginReady.panel, qr: wbLoginReady.src.slice(0, 22), badge: wbLoginReady.badge }));
        await page.eval(`document.querySelector('dialog.workbuddy-dialog[open] [data-wb-dialog-close]')?.click()`);
        await settle(300);
        check('WorkBuddy 网页登录弹窗可关闭', await page.eval(`document.querySelectorAll('dialog[open]').length === 0`));

        await page.eval(`document.querySelector('[data-workbuddy-account="smoke-workbuddy"] [data-workbuddy-action="toggle"]').click()`);
        await settle(800);
        const wbDisabled = await page.eval(`Boolean(document.querySelector('[data-workbuddy-account="smoke-workbuddy"].workbuddy-row-off'))`);
        check('WorkBuddy 账号可停用并刷新列表', wbDisabled);

        await page.eval(`document.querySelector('[data-workbuddy-account="smoke-workbuddy"] [data-workbuddy-action="rename"]').click()`);
        await settle(250);
        await page.eval(`(() => { const dlg = document.querySelector('dialog[open]'); const input = dlg?.querySelector('input'); if (input) input.value = 'smoke-workbuddy-renamed'; dlg?.querySelector('form')?.requestSubmit(); })()`);
        await settle(800);
        const wbRenamed = await page.eval(`Boolean(document.querySelector('[data-workbuddy-account="smoke-workbuddy-renamed"]')) && !document.querySelector('[data-workbuddy-account="smoke-workbuddy"]')`);
        check('WorkBuddy 账号可重命名并刷新列表', wbRenamed);

        await page.eval(`document.querySelector('[data-workbuddy-account="smoke-workbuddy-renamed"] [data-workbuddy-action="delete"]').click()`);
        await settle(250);
        await page.eval(`document.querySelector('dialog[open] [data-dialog-ok]')?.click()`);
        await settle(800);
        const wbDeleted = await page.eval(`!document.querySelector('[data-workbuddy-account]') && (document.querySelector('#content')?.innerText || '').includes('还没有 WorkBuddy 账号')`);
        check('WorkBuddy 账号可删除并回到空态', wbDeleted);
        // 为移动端溢出检查预置一个国际版账号（直接走真实管理 API，页面刷新后渲染表格）
        await page.eval(`fetch('/api/admin/checkin/workbuddy/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'smoke-mobile-wb', region: 'intl', access_token: 'tok-mobile-1234567890' }) }).then((r) => r.status)`);

        // 活动中心：预置一个未参与豆包账号，验证「填写邀请码」输入弹窗与提交流程。
        const doubaoAddRes = await fetch(`${base}/api/admin/accounts`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: `dcd_admin=${cookieVal}` },
          body: JSON.stringify({ label: 'smoke-doubao', cookie: 'sessionid=smoke-session', enabled: true, profile: 'mac' }),
        });
        check('活动中心冒烟预置豆包账号', doubaoAddRes.status === 201, `status=${doubaoAddRes.status}`);

        // 活动中心：刷新读取 WorkBuddy mock 邀请码，验证复制按钮、平台筛选与移动端之前的桌面渲染
        await page.eval(`document.querySelector('#nav [data-tab="events"]').click()`);
        await waitForTab('events');
        await settle(700);
        await page.eval(`document.querySelector('[data-events-refresh]')?.click()`);
        await settle(1200);
        const evLive = await page.eval(`(() => {
          const wb = document.querySelector('[data-event-card][data-event-provider="workbuddy"]');
          const copyBtn = wb?.querySelector('[data-event-op="copy"]');
          return {
            wbCode: wb?.querySelector('.event-code')?.textContent?.trim() || '',
            copy: Boolean(copyBtn),
            accountCount: wb ? wb.querySelectorAll('[data-event-account]').length : 0,
            chips: [...document.querySelectorAll('[data-events-filter]')].map((b) => b.dataset.eventsFilter),
            filterButtons: document.querySelectorAll('[data-events-filter]').length,
          };
        })()`);
        check('活动中心刷新后展示 WorkBuddy 邀请码与复制按钮', evLive.wbCode === 'WB-SMOKE' && evLive.copy && evLive.accountCount === 1, JSON.stringify(evLive));

        // 活动中心填写邀请码：未参与账号显示「填写邀请码」，点击后弹统一输入框并把输入作为 action input 提交。
        const redeemBtn = await page.eval(`Boolean(document.querySelector('[data-event-card][data-event-provider="doubao"] [data-event-op="account-action"][data-action-id="redeem"][data-action-input="1"]'))`);
        check('活动中心未参与账号展示填写邀请码入口', redeemBtn, '缺少 redeem 输入动作按钮');
        if (redeemBtn) {
          await page.eval(`document.querySelector('[data-event-card][data-event-provider="doubao"] [data-event-op="account-action"][data-action-id="redeem"]')?.click()`);
          await settle(250);
          const promptDiag = await page.eval(`(() => {
            const d = document.querySelector('dialog[open]');
            return {
              open: Boolean(d),
              label: d?.querySelector('label')?.textContent || '',
              placeholder: d?.querySelector('input')?.placeholder || '',
              message: d?.querySelector('.help')?.textContent || '',
            };
          })()`);
          check('活动中心填写邀请码弹出统一输入框', promptDiag.open && promptDiag.label === '小豆邀请码' && promptDiag.placeholder.includes('邀请码'), JSON.stringify(promptDiag));
          await page.eval(`(() => {
            const d = document.querySelector('dialog[open]');
            const i = d?.querySelector('input');
            if (!d || !i) return false;
            i.value = '邀请码：ab12cd';
            i.dispatchEvent(new Event('input', { bubbles: true }));
            d.querySelector('form').requestSubmit();
            return true;
          })()`);
          await settle(1300);
          check('活动中心填写邀请码提交归一化后的 input 并触发兑换', smokeRedeemPayload?.code === 'AB12CD', JSON.stringify(smokeRedeemPayload));
        }

        await page.eval(`document.querySelector('[data-events-filter="workbuddy"]')?.click()`);
        await settle(200);
        const evFiltered = await page.eval(`({
          wbVisible: !document.querySelector('[data-event-card][data-event-provider="workbuddy"]')?.classList.contains('hidden'),
          qoderHidden: document.querySelector('[data-event-card][data-event-provider="qoder"]')?.classList.contains('hidden'),
          doubaoHidden: document.querySelector('[data-event-card][data-event-provider="doubao"]')?.classList.contains('hidden'),
        })`);
        check('活动中心平台筛选只保留所选平台卡片', evFiltered.wbVisible && evFiltered.qoderHidden && evFiltered.doubaoHidden, JSON.stringify(evFiltered));

        // 活动中心搜索：统一按账号/邀请码过滤卡片与账号行，无结果显示统一空态。
        await page.eval(`(() => { document.querySelector('[data-events-filter="all"]')?.click(); const s = document.querySelector('[data-events-search]'); s.value = 'WB-SMOKE'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        await settle(200);
        const evSearch = await page.eval(`({
          wbVisible: !document.querySelector('[data-event-card][data-event-provider="workbuddy"]')?.classList.contains('hidden'),
          wbRows: [...document.querySelectorAll('[data-event-card][data-event-provider="workbuddy"] [data-event-account]')].filter((r) => !r.classList.contains('hidden')).length,
          qoderHidden: document.querySelector('[data-event-card][data-event-provider="qoder"]')?.classList.contains('hidden'),
          doubaoHidden: document.querySelector('[data-event-card][data-event-provider="doubao"]')?.classList.contains('hidden'),
          noMatchHidden: document.querySelector('[data-events-no-match]')?.classList.contains('hidden'),
        })`);
        check('活动中心搜索按账号或邀请码过滤活动卡片与账号行', evSearch.wbVisible && evSearch.wbRows === 1 && evSearch.qoderHidden && evSearch.doubaoHidden && evSearch.noMatchHidden, JSON.stringify(evSearch));
        await page.eval(`(() => { const s = document.querySelector('[data-events-search]'); s.value = '不存在的邀请码'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        await settle(200);
        const evNoMatch = await page.eval(`({
          cardsHidden: [...document.querySelectorAll('[data-event-card]')].every((c) => c.classList.contains('hidden')),
          noMatchVisible: !document.querySelector('[data-events-no-match]')?.classList.contains('hidden'),
        })`);
        check('活动中心搜索无结果时展示统一空态', evNoMatch.cardsHidden && evNoMatch.noMatchVisible, JSON.stringify(evNoMatch));
        await page.eval(`(() => { const s = document.querySelector('[data-events-search]'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-events-filter="all"]')?.click(); })()`);
        await settle(200);

        // 哈希深链：直接改 hash、刷新保持与浏览器后退
        await page.eval(`location.hash = '#/keys'`);
        await waitForTab('keys');
        await settle(900);
        const hashNav = await pageDiag();
        check('修改 hash 可直接深链到对应页', hashNav.tab === 'keys' && hashNav.title === 'API 密钥' && hashNav.hash === '#/keys', JSON.stringify(hashNav));
        await page.send('Page.reload');
        await settle(1700);
        const deepReload = await pageDiag();
        check('刷新后保持当前 hash 页面', deepReload.tab === 'keys' && deepReload.title === 'API 密钥', JSON.stringify({ tab: deepReload.tab, title: deepReload.title }));
        await page.eval(`location.hash = '#/risk'`);
        await waitForTab('risk');
        await settle(900);
        await page.eval(`window.history.back()`);
        await waitForTab('keys');
        await settle(700);
        const backDiag = await pageDiag();
        check('浏览器后退可回到上一页面', backDiag.tab === 'keys' && backDiag.hash === '#/keys', JSON.stringify({ tab: backDiag.tab, hash: backDiag.hash }));

        // 命令面板（⌘K / Ctrl+K）：打开、搜索并回车跳转
        await page.eval(`document.querySelector('#commandBtn').click()`);
        await settle(250);
        const paletteOpen = await page.eval(`Boolean(document.querySelector('#commandDialog')?.open)`);
        await page.eval(`(() => { const input = document.querySelector('#commandInput'); input.value = '账号池'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        await settle(180);
        const paletteInfo = await page.eval(`({
          count: document.querySelectorAll('#commandList .command-item').length,
          first: document.querySelector('#commandList .command-item .command-item-label')?.textContent || '',
        })`);
        check('命令面板可打开并搜索页面', paletteOpen && paletteInfo.count >= 1 && paletteInfo.first.includes('账号池'), JSON.stringify({ paletteOpen, paletteInfo }));
        await page.eval(`document.querySelector('#commandInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
        await waitForTab('accounts');
        await settle(900);
        const afterPalette = await pageDiag();
        check('命令面板回车跳转页面并同步 hash', afterPalette.tab === 'accounts' && afterPalette.hash === '#/accounts', JSON.stringify({ tab: afterPalette.tab, hash: afterPalette.hash }));

        // 主题菜单：浅色 / 深色 / 跟随系统三态，切换后持久化并在刷新后保持
        const beforeTheme = await page.eval(`document.documentElement.dataset.theme`);
        await page.eval(`document.querySelector('#themeBtn').click()`);
        await settle(180);
        const themeMenuOpen = await page.eval(`!document.querySelector('#themeMenu')?.classList.contains('hidden')`);
        await page.eval(`document.querySelector('[data-theme-choice="dark"]')?.click()`);
        await settle(220);
        const afterTheme = await page.eval(`({ attr: document.documentElement.dataset.theme, pref: document.documentElement.dataset.themePreference, stored: localStorage.getItem('dcd_admin_theme') })`);
        check('主题菜单可切换深浅主题并持久化', themeMenuOpen && afterTheme.attr === 'dark' && afterTheme.pref === 'dark' && afterTheme.stored === 'dark', JSON.stringify({ beforeTheme, themeMenuOpen, afterTheme }));
        await page.send('Page.reload');
        await settle(1700);
        const reloadedTheme = await page.eval(`({ attr: document.documentElement.dataset.theme, stored: localStorage.getItem('dcd_admin_theme') })`);
        check('刷新后保持已选主题', reloadedTheme.attr === 'dark' && reloadedTheme.stored === 'dark', JSON.stringify(reloadedTheme));
        await page.eval(`document.querySelector('#themeBtn').click()`);
        await settle(160);
        await page.eval(`document.querySelector('[data-theme-choice="system"]')?.click()`);
        await settle(220);
        const systemTheme = await page.eval(`({ pref: document.documentElement.dataset.themePreference, stored: localStorage.getItem('dcd_admin_theme') })`);
        check('主题菜单可切回跟随系统', systemTheme.pref === 'system' && systemTheme.stored === 'system', JSON.stringify(systemTheme));

        // 扫码弹窗：打开/关闭不报错
        await page.eval(`document.querySelector('#nav [data-tab="accounts"]').click()`);
        await waitForTab('accounts');
        await settle(1000);
        const qrOpened = await page.eval(`(() => { const btn = document.querySelector('#qrAddBtn'); if (!btn) return false; btn.click(); return true; })()`);
        await settle(400);
        const qrOpen = await page.eval(`Boolean(document.querySelector('#qrDialog')?.open)`);
        check('账号池扫码弹窗可打开', qrOpened && qrOpen);
        await page.eval(`document.querySelector('#qrDialog')?.close()`);

        // 账号池：停用最后一条线路，真实验证「已挂起 · 不接流量 / 仅后台」与签到页网关挂起标识，再恢复接流量。
        const parkedRouteClick = await page.eval(`(() => {
          const btn = document.querySelector('.account-card .route-toggle');
          if (!btn) return { clicked: false };
          btn.click();
          return { clicked: true, profile: btn.dataset.profile || '', nextEnabled: btn.dataset.enabled || '' };
        })()`);
        await settle(1400);
        const parkedUi = await page.eval(`(() => {
          const card = document.querySelector('.account-card');
          const btn = card?.querySelector('.route-toggle');
          const summary = document.querySelector('#accSummary')?.innerText || '';
          return { text: card?.innerText || '', disabled: Boolean(btn?.disabled), nextEnabled: btn?.dataset.enabled || '', label: btn?.textContent?.trim() || '', summary };
        })()`);
        check('账号池：停用最后一条线路后显示已挂起、仅后台且仍可恢复', parkedRouteClick.clicked && parkedRouteClick.profile === 'mac'
          && parkedUi.text.includes('已挂起 · 不接流量') && parkedUi.text.includes('仅后台')
          && parkedUi.disabled === false && parkedUi.nextEnabled === '1' && parkedUi.label === '启用线路', JSON.stringify({ parkedRouteClick, parkedUi }));

        await page.eval(`document.querySelector('#nav [data-tab="checkin"]').click()`);
        await waitForTab('checkin');
        await settle(500);
        await page.eval(`document.querySelector('[data-checkin-provider="doubao"]').click()`);
        await settle(900);
        const doubaoParked = await page.eval(`({
          text: document.querySelector('[data-doubao-page]')?.innerText || '',
          row: Boolean(document.querySelector('[data-doubao-account="smoke-doubao"]')),
        })`);
        check('签到页：挂起账号仍在列表且标记网关挂起·签到照常', doubaoParked.row && doubaoParked.text.includes('smoke-doubao') && doubaoParked.text.includes('网关挂起 · 签到照常'), JSON.stringify({ row: doubaoParked.row, hasBadge: doubaoParked.text.includes('网关挂起 · 签到照常') }));

        await page.eval(`document.querySelector('#nav [data-tab="accounts"]').click()`);
        await waitForTab('accounts');
        await settle(1000);
        const restoreRouteClick = await page.eval(`(() => {
          const btn = document.querySelector('.account-card .route-toggle');
          if (!btn) return { clicked: false };
          btn.click();
          return { clicked: true, label: btn.textContent?.trim() || '', nextEnabled: btn.dataset.enabled || '' };
        })()`);
        await settle(1400);
        const restoredUi = await page.eval(`(() => {
          const card = document.querySelector('.account-card');
          const btn = card?.querySelector('.route-toggle');
          return { text: card?.innerText || '', label: btn?.textContent?.trim() || '', nextEnabled: btn?.dataset.enabled || '' };
        })()`);
        check('账号池：重新启用线路后恢复已启用并重新承担流量', restoreRouteClick.clicked && restoreRouteClick.label === '启用线路'
          && restoredUi.text.includes('已启用') && restoredUi.label === '停用线路' && restoredUi.nextEnabled === '0', JSON.stringify({ restoreRouteClick, restoredUi }));

        // 统一确认/输入弹窗：直接走真实 API 密钥页的重命名（输入弹窗）与删除（确认弹窗）
        await page.eval(`document.querySelector('#nav [data-tab="keys"]').click()`);
        await waitForTab('keys');
        await settle(700);
        await page.eval(`(() => { const input = document.querySelector('#keyLabel'); input.value = 'smoke-dialog-key'; document.querySelector('#keyForm').requestSubmit(); return true; })()`);
        await settle(900);
        const dialogSeeded = await page.eval(`Boolean(document.querySelector('[data-key-action="rename"]'))`);
        check('API 密钥页可创建测试密钥', dialogSeeded);
        await page.eval(`(async () => {
          window.__dialogResult = null;
          document.querySelector('[data-key-action="rename"]').click();
          await new Promise((r) => setTimeout(r, 120));
          const promptDlg = document.querySelector('dialog[open]');
          const input = promptDlg?.querySelector('input');
          if (input) input.value = 'smoke-dialog-renamed';
          promptDlg?.querySelector('form')?.requestSubmit();
          await new Promise((r) => setTimeout(r, 800));
          const renamed = [...document.querySelectorAll('#content tbody tr')].some((tr) => tr.textContent.includes('smoke-dialog-renamed'));
          const deleteBtn = document.querySelector('[data-key-action="delete"]');
          deleteBtn?.click();
          await new Promise((r) => setTimeout(r, 120));
          const confirmDlg = document.querySelector('dialog[open]');
          const okText = confirmDlg?.querySelector('[data-dialog-ok]')?.textContent || '';
          confirmDlg?.querySelector('[data-dialog-ok]')?.click();
          await new Promise((r) => setTimeout(r, 800));
          const deleted = ![...document.querySelectorAll('#content tbody tr')].some((tr) => tr.textContent.includes('smoke-dialog-renamed'));
          window.__dialogResult = { renamed, deleted, okText, openDialogs: document.querySelectorAll('dialog[open]').length };
        })()`);
        await settle(300);
        const dialogResult = await page.eval(`window.__dialogResult`);
        check('统一确认/输入弹窗可正常确认并关闭', dialogResult && dialogResult.renamed && dialogResult.deleted && dialogResult.okText === '删除' && dialogResult.openDialogs === 0, JSON.stringify(dialogResult));

        // 配置页：复制 CLI 命令可用，且包含全部网关参数（含首包/流空闲超时与零额度权重）
        await page.eval(`document.querySelector('#nav [data-tab="config"]').click()`);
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
        const cfgSchema = await page.eval(`(async () => {
          const meta = await fetch('/api/admin/meta').then((r) => r.json());
          const fields = meta.gatewayConfig.sections.flatMap((s) => s.blocks).flatMap((b) => b.fields);
          return { total: fields.length, missing: fields.filter((f) => !document.getElementById(f.id)).map((f) => f.id), protocols: (meta.protocols || []).length };
        })()`);
        check('配置页字段由 /api/admin/meta schema 渲染且无遗漏', cfgSchema.total >= 25 && cfgSchema.missing.length === 0 && cfgSchema.protocols === 3, JSON.stringify(cfgSchema));

        const cfgOrig = await page.eval(`fetch('/api/admin/config').then((r) => r.json()).then((d) => d.gateway)`);
        await page.eval(`(() => {
          document.querySelector('[data-cfg-mode="advanced"]').click();
          const el = document.querySelector('#cfgKeepalive');
          el.value = '16000';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          document.querySelector('#configForm').requestSubmit();
        })()`);
        await settle(1100);
        const cfgSaved = await page.eval(`fetch('/api/admin/config').then((r) => r.json()).then((d) => ({
          keepalive: d.gateway.streamKeepaliveMs,
          shown: document.querySelector('#cfgKeepalive')?.value || '',
          toast: [...document.querySelectorAll('#toast div')].map((x) => x.textContent),
        }))`);
        check('配置页表单保存后接口与页面回显一致', cfgSaved.keepalive === 16000 && cfgSaved.shown === '16000' && cfgSaved.toast.some((t) => t.includes('配置已保存')), JSON.stringify(cfgSaved));

        const cfgInvalid = await page.eval(`(async () => {
          const port = document.querySelector('#cfgPort');
          const old = port.value;
          port.value = '0';
          port.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('#configForm').requestSubmit();
          await new Promise((r) => setTimeout(r, 650));
          const out = { disabled: document.querySelector('#cfgSaveBtn')?.disabled, toast: [...document.querySelectorAll('#toast div')].map((x) => x.textContent) };
          port.value = old;
          return out;
        })()`);
        check('配置页非法端口会被后端拒绝且按钮恢复可编辑', cfgInvalid.disabled === false && cfgInvalid.toast.some((t) => t.includes('port must be 1-65535')), JSON.stringify(cfgInvalid));
        // 本次校验故意提交非法端口，过滤浏览器为该 400 响应记录的网络日志，其余错误仍参与最终检查
        page.errors.splice(0, page.errors.length, ...page.errors.filter((e) => !(e.includes('/api/admin/config') && e.includes('400'))));
        await page.eval(`fetch('/api/admin/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gateway: ${JSON.stringify(cfgOrig)} }) }).then((r) => r.json())`);

        const clearPreview = await page.eval(`(() => {
          document.querySelector('#cfgModel').value = '';
          document.querySelector('#cfgFallbackModels').value = '';
          document.querySelectorAll('.cfgFallback').forEach((el) => { el.checked = false; });
          document.querySelector('#configForm').dispatchEvent(new Event('change', { bubbles: true }));
          const text = document.querySelector('#cfgCliPreview').textContent;
          return {
            model: text.includes("--default-model ''"),
            fallbackModels: text.includes("--fallback-models ''"),
            fallbackProfiles: text.includes("--fallback-profiles ''"),
          };
        })()`);
        check('配置页 CLI 预览保留清空项且与保存等效', clearPreview.model && clearPreview.fallbackModels && clearPreview.fallbackProfiles, JSON.stringify(clearPreview));

        // 风控页：策略表单由 meta schema 渲染，保存后接口回显一致，再恢复原策略
        await page.eval(`document.querySelector('#nav [data-tab="risk"]').click()`);
        await waitForTab('risk');
        await settle(1000);
        const riskMeta = await page.eval(`(async () => {
          const meta = await fetch('/api/admin/meta').then((r) => r.json());
          const ids = meta.riskPolicy.fields.map((f) => f.id);
          const orig = await fetch('/api/admin/risk?limit=1').then((r) => r.json()).then((d) => d.policy);
          window.__riskOrigPolicy = orig;
          const el = document.querySelector('#riskAutoClear');
          if (!el) return { total: ids.length, missing: ids, saved: false };
          el.checked = !el.checked;
          document.querySelector('#riskPolicyForm').requestSubmit();
          await new Promise((r) => setTimeout(r, 800));
          const saved = await fetch('/api/admin/risk?limit=1').then((r) => r.json()).then((d) => d.policy);
          await fetch('/api/admin/risk/policy', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ policy: orig }) });
          return { total: ids.length, missing: ids.filter((id) => !document.getElementById(id)), expected: !orig.autoClearAccountsOnShared, saved: saved.autoClearAccountsOnShared };
        })()`);
        check('风控策略表单由 /api/admin/meta schema 渲染并保存生效', riskMeta.total >= 13 && riskMeta.missing.length === 0 && riskMeta.saved === riskMeta.expected, JSON.stringify(riskMeta));

        // 快速测试页：流式结果渲染、耗时/Token 统计、复制结果与 401 回登录页
        await page.eval(`document.querySelector('#nav [data-tab="test"]').click()`);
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
        await page.eval(`document.querySelector('#nav [data-tab="accounts"]')?.click()`);
        await waitForTab('accounts');
        await settle(1200);
        const mobileAccounts = await pageDiag();
        check('移动端账号池无横向溢出', mobileAccounts.scrollW <= mobileAccounts.clientW + 2, `${mobileAccounts.scrollW} > ${mobileAccounts.clientW}`);
        await page.eval(`document.querySelector('#nav [data-tab="checkin"]')?.click()`);
        await waitForTab('checkin');
        await settle(1000);
        const mobileQoder = await pageDiag();
        check('移动端 Qoder 签到页无横向溢出', mobileQoder.tab === 'checkin' && mobileQoder.scrollW <= mobileQoder.clientW + 2, `${mobileQoder.scrollW} > ${mobileQoder.clientW}`);
        await page.eval(`document.querySelector('[data-checkin-provider="workbuddy"]').click()`);
        await settle(1100);
        const mobileWb = await pageDiag();
        const mobileWbPage = await page.eval(`({ page: Boolean(document.querySelector('[data-workbuddy-page]')), rows: document.querySelectorAll('[data-workbuddy-account]').length, hasIntl: (document.querySelector('#content')?.innerText || '').includes('WorkBuddy 国际版') })`);
        check('移动端 WorkBuddy 签到页渲染账号表格且无横向溢出', mobileWb.tab === 'checkin' && mobileWb.scrollW <= mobileWb.clientW + 2 && mobileWbPage.page && mobileWbPage.rows === 1 && mobileWbPage.hasIntl, `${mobileWb.scrollW} > ${mobileWb.clientW} ${JSON.stringify(mobileWbPage)}`);
        await page.eval(`document.querySelector('#nav [data-tab="events"]')?.click()`);
        await waitForTab('events');
        await settle(1300);
        const mobileEvents = await pageDiag();
        const mobileEventsPage = await page.eval(`({
          cards: document.querySelectorAll('[data-event-card]').length,
          wbRows: document.querySelectorAll('[data-event-card][data-event-provider="workbuddy"] [data-event-account]').length,
          wbCode: document.querySelector('[data-event-card][data-event-provider="workbuddy"] .event-code')?.textContent?.trim() || '',
          search: Boolean(document.querySelector('[data-events-search]')),
          exportBtn: Boolean(document.querySelector('[data-events-export]')),
        })`);
        check('移动端活动中心卡片渲染且无横向溢出', mobileEvents.tab === 'events' && mobileEvents.scrollW <= mobileEvents.clientW + 2 && mobileEventsPage.cards === 3 && mobileEventsPage.wbRows === 1 && mobileEventsPage.wbCode === 'WB-SMOKE' && mobileEventsPage.search && mobileEventsPage.exportBtn, `${mobileEvents.scrollW} > ${mobileEvents.clientW} ${JSON.stringify(mobileEventsPage)}`);
        const mobileHeader = await page.eval(`(() => {
          const h = document.querySelector('#pageTitle');
          const actions = document.querySelector('.top-actions');
          const label = document.querySelector('#logoutBtn .btn-label');
          const hr = h?.getBoundingClientRect();
          const ar = actions?.getBoundingClientRect();
          return {
            text: h?.textContent?.trim() || '',
            h1Height: hr?.height || 0,
            lineHeight: parseFloat(getComputedStyle(h).lineHeight) || 0,
            actionsHeight: ar?.height || 0,
            logoutLabel: label ? getComputedStyle(label).display : 'missing',
          };
        })()`);
        check('移动端顶栏标题不换行且操作区单行', Boolean(mobileHeader.text) && mobileHeader.h1Height <= mobileHeader.lineHeight + 2 && mobileHeader.actionsHeight <= 40 && mobileHeader.logoutLabel === 'none', JSON.stringify(mobileHeader));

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
