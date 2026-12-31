// 版本中心面板编排：由版本中心页显式挂载适配器矩阵、跨端版本与客户端画像包三个展示组件。
import { buildDesktopAdaptersPanel } from '../components/version-center/desktop-adapters-panel.js';
import { buildClientVersionsPanel } from '../components/version-center/client-versions-panel.js';
import { buildClientPacksPanel } from '../components/version-center/client-packs-panel.js';

let lastFetchAt = 0;
let inflight = null;

// 由版本中心页显式挂载到宿主节点，不再使用 MutationObserver 轮询 #content。
export async function mountDesktopVersionPanels(host) {
  if (!host) return [];
  if (host.querySelector('[data-desktop-adapters-panel]')) return [];
  try {
    if (!inflight && Date.now() - lastFetchAt > 1500) {
      inflight = fetch('/api/admin/overview', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : null))
        .finally(() => { inflight = null; lastFetchAt = Date.now(); });
    }
    const data = await (inflight || fetch('/api/admin/overview', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)));
    const adapters = Array.isArray(data?.desktopAdapters?.adapters) ? data.desktopAdapters.adapters : [];
    const panel = buildDesktopAdaptersPanel(adapters);
    const versionsPanel = buildClientVersionsPanel(data?.clientVersions, data?.clientVersionTimeline);
    const catalog = data?.clientVersionPacks || data?.clientVersions?.clientProfilePacks;
    const packsPanel = buildClientPacksPanel(catalog);
    host.append(panel, versionsPanel, packsPanel);
    return [panel, versionsPanel, packsPanel];
  } catch {
    return [];
  }
}
