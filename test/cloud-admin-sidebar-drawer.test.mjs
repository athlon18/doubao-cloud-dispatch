import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('移动端侧栏抽屉：遮罩、外部点击/Escape 关闭、ARIA 同步与焦点归还', () => {
  const src = read('src/admin/web/components/shell/sidebar-drawer.js');
  const main = read('src/admin/web/main.js');
  assert.match(src, /backdrop\.className = 'sidebar-backdrop'/);
  assert.match(src, /btn\.setAttribute\('aria-controls', 'side'\)/);
  assert.match(src, /btn\.setAttribute\('aria-expanded', open \? 'true' : 'false'\)/);
  assert.match(src, /e\.key === 'Escape' && isOpen\(\)[\s\S]*close\(\{ restoreFocus: true \}\)/);
  assert.match(src, /backdrop\.addEventListener\('click', \(\) => close\(\)\)/);
  assert.match(src, /window\.innerWidth > 900/);
  assert.match(main, /setupSidebarDrawer\(\)/);
  assert.match(main, /drawer\.close\(\)/);
  assert.doesNotMatch(main, /\$\('#side'\)\.classList\.remove\('open'\)/);
});

test('命令面板：触发按钮 aria 状态与关闭时清理 activedescendant', () => {
  const html = read('src/admin/ui.html');
  assert.match(html, /id="menuBtn"[^>]*aria-controls="side"[^>]*aria-expanded="false"/);
  assert.match(html, /id="commandBtn"[^>]*aria-controls="commandDialog"[^>]*aria-expanded="false"/);
  const palette = read('src/admin/web/components/command-palette.js');
  assert.match(palette, /input\.removeAttribute\('aria-activedescendant'\)/);
  const css = read('src/admin/web/styles/theme.css');
  assert.match(css, /\.sidebar-backdrop\.open\{display:block;position:fixed;inset:0;z-index:35/);
});
