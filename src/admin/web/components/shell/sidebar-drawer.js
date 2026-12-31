// 移动端侧栏抽屉组件：遮罩、外部点击/Escape 关闭、aria-expanded 同步与焦点归还。
import { $ } from '../../core/shared.js';

export function setupSidebarDrawer() {
  const btn = $('#menuBtn');
  const side = $('#side');
  if (!btn || !side) return { open() {}, close() {}, toggle() {}, isOpen: () => false };

  let backdrop = document.querySelector('.sidebar-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.className = 'sidebar-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.appendChild(backdrop);
  }
  const isOpen = () => side.classList.contains('open');
  const setOpen = (open) => {
    side.classList.toggle('open', open);
    backdrop.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
  };
  const close = ({ restoreFocus = false } = {}) => {
    if (!isOpen()) return;
    setOpen(false);
    if (restoreFocus) btn.focus();
  };
  const open = () => setOpen(true);
  const toggle = () => setOpen(!isOpen());

  btn.setAttribute('aria-controls', 'side');
  setOpen(isOpen());
  btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  backdrop.addEventListener('click', () => close());
  document.addEventListener('click', (e) => {
    if (isOpen() && !e.target.closest('#side') && !e.target.closest('#menuBtn')) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) { e.preventDefault(); close({ restoreFocus: true }); }
  });
  window.addEventListener('resize', () => { if (window.innerWidth > 900) close(); });

  return { open, close, toggle, isOpen };
}
