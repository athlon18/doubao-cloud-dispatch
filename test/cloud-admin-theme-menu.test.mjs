import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('主题菜单：键盘方向键/Home/End 导航与关闭归还焦点', () => {
  const src = read('src/admin/web/components/shell/theme-menu.js');
  assert.match(src, /e\.key === 'ArrowDown'/);
  assert.match(src, /e\.key === 'ArrowUp'/);
  assert.match(src, /e\.key === 'Home'/);
  assert.match(src, /e\.key === 'End'/);
  assert.match(src, /closeMenu\(\{ restoreFocus: true \}\)/);
  assert.match(src, /focusOption\(selected >= 0 \? selected : 0\)/);
  assert.match(src, /e\.key === 'Tab'[\s\S]*closeMenu\(\)/);
});

test('静态弹窗与分段控件补齐 aria-modal / aria-selected / aria-checked 初始语义', () => {
  const html = read('src/admin/ui.html');
  for (const id of ['qrDialog', 'cookieDialog', 'accountEditDialog', 'accountUsageDialog']) {
    assert.match(html, new RegExp(`<dialog id="${id}"[^>]*aria-modal="true"`));
  }
  assert.match(html, /id="themeBtn"[^>]*aria-controls="themeMenu"/);
  assert.match(html, /data-mode="qr"[^>]*aria-selected="true"/);
  assert.match(html, /data-mode="sms"[^>]*aria-selected="false"/);
  assert.match(html, /data-surface="mac-client"[^>]*aria-checked="true"/);
  assert.match(html, /data-surface="windows-client"[^>]*aria-checked="false"/);
  assert.match(html, /data-profile=""[^>]*aria-checked="true"/);
});
