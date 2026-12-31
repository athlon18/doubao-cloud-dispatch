// 桌面客户端适配器面板组件：按登录端展示通道、协议入口与动态版本画像。
import { esc } from '../../core/shared.js';

const SOURCE_LABELS = { explicit: '显式覆盖', env: '环境变量', 'hot-update': '客户端热更新', bundled: '安装包内置', identity: '账号身份', fallback: '静态基线' };

function rowsHtml(adapters) {
  if (!Array.isArray(adapters) || adapters.length === 0) {
    return '<tr><td colspan="7"><div class="empty">暂无桌面适配器信息（服务端可能尚未更新到包含本面板的版本）。</div></td></tr>';
  }
  return adapters.map((a) => {
    const eff = a.effective || {};
    const verify = (a.verification === 'live-verified' || a.verification === 'live-verified-baseline')
      ? `<span class="badge ok">${a.verification === 'live-verified' ? '实机验证通过' : '基线实机验证'}</span>`
      : (a.verification === 'resource-inspected' ? '<span class="badge warn">资源已核对 · 待实机验收</span>' : esc(a.verification || '未验证'));
    return `<tr>
      <td><b>${esc(a.label || a.surface)}</b><div class="help mono">${esc(a.surface)}</div></td>
      <td><span class="mono">${esc(a.profile || '—')}</span></td>
      <td><span class="mono">${esc(a.channel || '—')}</span><div class="help mono">${esc(a.transport || '')}</div></td>
      <td><span class="mono">${esc(a.endpoint || '—')}</span></td>
      <td><span class="mono">pc ${esc(eff.pcVersion || '—')}</span><div class="help mono">runtime ${esc(eff.runtimeVersion || '—')} · chromium ${esc(eff.chromiumVersion || '—')}</div></td>
      <td>${esc(SOURCE_LABELS[eff.runtimeSource] || eff.runtimeSource || '—')}<div class="help mono">${esc(eff.channel || a.baseline?.channel || '')}</div></td>
      <td>${verify}</td>
    </tr>`;
  }).join('');
}

export function buildDesktopAdaptersPanel(adapters) {
  const wrap = document.createElement('div');
  wrap.className = 'card desktop-adapters-panel';
  wrap.dataset.desktopAdaptersPanel = '1';
  wrap.style.marginTop = '16px';
  wrap.innerHTML = `
    <div class="card-head"><div><h2>桌面客户端适配器</h2><div class="desc">Windows / Mac 官方客户端按账号绑定的登录端（surface）自动选择通道、协议与动态版本画像；仅新增/升级版本元数据时无需改业务代码。未绑定身份的传统 desktop profile 仍走 <span class="mono">desktop:work</span>。</div></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>平台 / 登录端</th><th>profile</th><th>通道 / transport</th><th>普通聊天接口</th><th>生效版本画像</th><th>来源 / channel</th><th>校验状态</th></tr></thead>
      <tbody>${rowsHtml(adapters)}</tbody>
    </table></div>
    <div class="help" style="margin-top:10px">版本画像按端隔离：Mac 优先读取本机 <span class="mono">Doubao 2.app/Contents/Resources/manifest.json</span> 并叠加 hot_fix / gecko / 内置 local_webcontents；Windows 读取 <span class="mono">app/manifest.json</span> 与 local_webcontents / gecko 资源。通用旧文件 <span class="mono">samantha-hotupdate.json</span> 仅兼容 Mac，避免跨端串用。</div>`;
  return wrap;
}
