import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('手机号登录视图拆分：纯视图组件与状态机分离', () => {
  const view = read('src/admin/web/components/login/sms-login-view.js');
  const controller = read('src/admin/web/components/login/sms-login.js');
  assert.ok(view.includes('export function renderSmsOpeningView'));
  assert.ok(view.includes('export function renderSmsCodeSentView'));
  assert.ok(view.includes('export function renderSmsConfirmedView'));
  assert.ok(view.includes('export function renderSmsFailedView'));
  assert.ok(view.includes('export function renderSmsBackToSetupView'));
  assert.ok(controller.includes("from './sms-login-view.js'"));
  assert.match(controller, /async function startSession\(payload\)/);
  assert.match(controller, /function startSmsCooldown\(seconds = 60\)/);
  assert.match(controller, /renderSmsCodeSentView\(\)/);
  assert.doesNotMatch(controller, /#smsStage'\)\.classList/);
});

test('模型选择组合框：combobox 语义与方向键/Home/End/Enter/Escape 键盘导航', () => {
  const src = read('src/admin/web/components/combobox.js');
  assert.match(src, /role="combobox"/);
  assert.match(src, /aria-controls="\$\{listId\}"/);
  assert.match(src, /aria-activedescendant=""/);
  assert.match(src, /aria-autocomplete="list"/);
  assert.match(src, /id="cbOpt\$\{uid\}_\$\{index\}"/);
  assert.match(src, /e\.key === 'ArrowDown'/);
  assert.match(src, /e\.key === 'ArrowUp'/);
  assert.match(src, /e\.key === 'Home'/);
  assert.match(src, /e\.key === 'End'/);
  assert.match(src, /e\.key === 'Escape'[\s\S]*close\(\); trigger\.focus\(\)/);
  assert.match(src, /const target = opts\[run\.active\] \|\| opts\[0\];/);
  assert.match(src, /el\.classList\.toggle\('highlight', i === index\)/);
  assert.match(src, /function closeComboboxes\(except = null\)/);
  assert.match(src, /export \{ comboboxHtml, initCombobox, closeComboboxes \};/);
  assert.match(src, /e\.key === 'ArrowDown'[^\n]*!box\.classList\.contains\('open'\)\) open\(\)/);
});

test('应用壳导航路由拆分与组合框外部点击收口', () => {
  const router = read('src/admin/web/components/shell/nav-router.js');
  const main = read('src/admin/web/main.js');
  assert.match(router, /export function tabFromHash\(\)/);
  assert.match(router, /export function syncRoute\(tab\)/);
  assert.match(router, /export function syncNavActive\(tab\)/);
  assert.match(main, /from '\.\/components\/shell\/nav-router\.js'/);
  assert.match(main, /closeComboboxes\(\)/);
  assert.doesNotMatch(main, /function tabFromHash\(\)/);
});

test('登录弹窗视图收口：标题/阶段/状态文案与 aria-live/aria-current', () => {
  const view = read('src/admin/web/components/login/login-dialog-view.js');
  const controller = read('src/admin/web/components/login/login-dialog.js');
  const html = read('src/admin/ui.html');
  assert.ok(view.includes('export function renderLoginTitleView'));
  assert.ok(view.includes('export function setQrStatusMessage'));
  assert.ok(view.includes('export function renderSmsSetupStageView'));
  assert.ok(view.includes('export function renderQrStageOpenView'));
  assert.ok(view.includes("el.setAttribute('aria-current', 'step')"));
  assert.match(controller, /renderLoginTitleView\(/);
  assert.match(controller, /setQrStatusMessage\(/);
  assert.doesNotMatch(controller, /\$\('#qrTitle'\)\.textContent/);
  assert.doesNotMatch(controller, /\$\('#qrStatusText'\)\.textContent/);
  assert.match(html, /id="qrStatusText"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="smsStatusText"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /data-step="scan"[^>]*aria-current="step"/);
  assert.match(html, /data-sms-step="send"[^>]*aria-current="step"/);
  const smsView = read('src/admin/web/components/login/sms-login-view.js');
  assert.ok(smsView.includes("el.setAttribute('aria-current', 'step')"));
});
