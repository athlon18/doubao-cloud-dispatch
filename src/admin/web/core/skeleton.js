// 页面加载骨架屏：切页时先用结构占位替代空白/转圈，减少等待时的布局跳动。

function line(width, extra = '') {
  return `<div class="skeleton-line w${width}${extra ? ' ' + extra : ''}"></div>`;
}

export function renderSkeleton(tab = 'overview') {
  const stats = tab === 'overview'
    ? `<div class="skeleton-stats">${Array.from({ length: 4 }, () => `<div class="skeleton-card">${line(45)}${line(65, 'tall')}${line(80)}</div>`).join('')}</div>`
    : '';
  const rows = Array.from({ length: 5 }, () => `<div class="skeleton-row">${line(24)}${line(30)}${line(18)}</div>`).join('');
  return `<div class="skeleton-page" aria-busy="true" aria-label="加载中">
    <div class="skeleton-toolbar">${line(18)}${line(14)}</div>
    ${stats}
    <div class="skeleton-panel">
      <div class="skeleton-panel-head">${line(28, 'tall')}${line(16)}</div>
      <div class="skeleton-rows">${rows}</div>
    </div>
  </div>`;
}
