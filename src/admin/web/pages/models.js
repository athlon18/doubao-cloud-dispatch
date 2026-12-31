// 模型目录页：读取本地模型快照并按需强制刷新。
import { $, api, esc, icon, state, loadTab } from '../core/shared.js';

  async function renderModels(c, force = false) {
    let data = null, errMsg = '';
    try { data = await api('/models' + (force ? '?refresh=1' : '')); state.models = data.models || []; }
    catch (err) { errMsg = err.message || String(err); }
    if (!data) {
      c.innerHTML = `<div class="card"><div class="card-head"><div><h2>模型目录</h2><div class="desc">本地模型快照不可用时，点强制刷新用当前账号身份读取豆包目录</div></div><button class="btn sm" id="modelsRefresh">${icon('refresh', 'sm')}强制刷新</button></div><div class="alert danger">读取模型目录失败：${esc(errMsg)}</div><div class="muted small" style="margin-top:10px">请先在“账号池”扫码登录或检查账号是否已失效（可点账号的“测试连通”）。</div></div>`;
      $('#modelsRefresh').addEventListener('click', () => loadTab('models', true)); return;
    }
    const gw = state.overview?.gateway || {};
    const contextCell = (m) => {
      const opts = Array.isArray(m.contextLength?.options) ? m.contextLength.options : [];
      if (!opts.length) return m.contextWindow ? esc(Number(m.contextWindow).toLocaleString()) + ' tokens' : '—';
      const defaultKey = m.contextLength?.defaultKey || '';
      return opts.map((o) => `<span class="badge ${o.key === defaultKey ? 'brand' : ''}" title="${esc(o.key)}">${esc(o.name || o.key)}${o.contextWindow ? ' · ' + esc(Number(o.contextWindow).toLocaleString()) : ''}${o.key === defaultKey ? ' · 默认' : ''}</span>`).join(' ');
    };
    const rows = state.models.map((m) => `<tr><td class="mono small">${esc(m.id)}</td><td><b>${esc(m.name)}</b>${m.id === gw.defaultModel ? ' <span class="badge brand">默认</span>' : ''}</td><td>${esc(m.modeName || '—')}</td><td>${contextCell(m)}</td></tr>`).join('');
    c.innerHTML = `<div class="card"><div class="card-head"><div><h2>模型目录 <span class="badge">${state.models.length} 个</span></h2><div class="desc">默认读本地快照；点强制刷新才用当前账号身份请求豆包目录；带多档上下文窗口的模型会列出全部档位（标“默认”为未选择时下发档位）</div></div><button class="btn sm" id="modelsRefresh">${icon('refresh', 'sm')}强制刷新</button></div>${rows ? '<div class="table-wrap"><table><thead><tr><th>模型 ID</th><th>名称</th><th>模式</th><th>上下文窗口</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="empty">模型目录为空</div>'}</div>`;
    $('#modelsRefresh').addEventListener('click', () => loadTab('models', true));
  }

export { renderModels };
