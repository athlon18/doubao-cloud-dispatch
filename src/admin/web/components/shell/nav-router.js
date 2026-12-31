// 应用壳导航路由组件：哈希页签解析、history 同步与侧栏当前项高亮。
import { $$, titles } from '../../core/shared.js';

export function tabFromHash() {
  const raw = String(location.hash || '').replace(/^#\/?/, '').split(/[?&]/)[0].replace(/\/+$/, '');
  const aliased = raw === 'qoder' ? 'checkin' : raw;
  return Object.prototype.hasOwnProperty.call(titles, aliased) ? aliased : '';
}

export function syncRoute(tab) {
  const nextHash = '#/' + tab;
  if (location.hash === nextHash) return;
  try {
    const url = location.pathname + location.search + nextHash;
    if (!location.hash || !tabFromHash()) window.history.replaceState({ tab }, '', url);
    else window.history.pushState({ tab }, '', url);
  } catch {
    location.hash = nextHash;
  }
}

export function syncNavActive(tab) {
  $$('#nav [data-tab]').forEach((el) => {
    const active = el.dataset.tab === tab;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}
