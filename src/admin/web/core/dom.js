// DOM 基础工具、Toast、剪贴板与全局错误提示。
import { esc } from './format.js';
import { icon } from './icons.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function toast(msg, err = false) {
  const el = document.createElement('div');
  el.setAttribute('role', err ? 'alert' : 'status');
  if (err) el.className = 'err';
  el.innerHTML = icon(err ? 'close' : 'check', 'sm') + '<span>' + esc(msg) + '</span>';
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

export function showToastError(err) {
  toast(String(err?.message || err || '操作失败'), true);
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); toast('已复制'); }
  catch { toast('复制失败，请手动选择复制', true); }
  ta.remove();
}

export function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(() => toast('已复制到剪贴板')).catch(() => fallbackCopy(text));
  }
  fallbackCopy(text);
}
