// 网关配置页（编排层）：只负责拉取配置/模型/元数据、挂载表单与摘要/CLI 组件、处理保存与模式切换。
// 具体表单渲染在 components/config/gateway-config-form.js，摘要与 CLI 预览各自独立成组件。
import { $, api, toast, showToastError, state, loadTab } from '../core/shared.js';
import { loadMeta } from '../core/meta.js';
import { Alert, Card } from '../components/ui/index.js';
import { configModeTabsHtml } from '../components/config/config-field-renderer.js';
import { mountGatewayConfigForm } from '../components/config/gateway-config-form.js';
import { mountConfigSummaryCard } from '../components/config/config-summary-card.js';
import { mountCliPreviewCard } from '../components/config/cli-preview-card.js';

async function renderConfig(c) {
  const [cfgRes, modelsRes, meta] = await Promise.all([
    api('/config'),
    api('/models').then((r) => ({ ok: true, models: r.models || [] })).catch((err) => ({ ok: false, error: err.message, models: [] })),
    loadMeta(),
  ]);
  const schema = meta?.gatewayConfig;
  if (!schema?.sections?.length) throw new Error('管理后台元数据不可用（缺少网关配置 schema）');
  state.config = cfgRes;
  state.models = modelsRes.models;
  const gateway = cfgRes.gateway || {};
  const mode = state.configMode === 'advanced' ? 'advanced' : 'basic';
  state.configMode = mode;

  const restartNotice = cfgRes.restartRequired
    ? Alert({ tone: 'warn', className: 'config-restart-alert', text: `监听地址或端口已修改（当前进程仍绑定 ${cfgRes.bound.host}:${cfgRes.bound.port}），保存后需重启网关进程才生效。` })
    : '';

  c.innerHTML = `${restartNotice}
    <div class="grid two-col config-layout">
      <section class="card config-form-card">
        <div class="card-head">
          <div><h2>运行配置</h2><div class="desc">基础项常改；高级项覆盖流式、路由、协议端点与请求限制，均支持页面与 CLI 配置</div></div>
          <span class="badge" id="cfgModeBadge">${mode === 'advanced' ? '高级设置' : '基础设置'}</span>
        </div>
        ${configModeTabsHtml(mode)}
        <form id="configForm" class="stack" novalidate>
          <div id="cfgBasic"></div>
          <div id="cfgAdvanced" class="config-advanced"></div>
          <div class="form-actions">
            <button class="btn primary" type="submit" id="cfgSaveBtn">保存配置</button>
            <span class="muted small">保存后立即写入本机配置并热生效；监听地址/端口除外</span>
          </div>
        </form>
      </section>
      <aside class="config-aside stack">
        <div id="cfgSummaryHost"></div>
        <div id="cfgCliHost"></div>
        ${Card({
          title: '当前模型目录',
          className: 'config-models-card',
          tight: true,
          body: `<div class="muted small config-models-note">${modelsRes.ok
            ? '已从当前账号读取 <b>' + modelsRes.models.length + '</b> 个可用模型，模型列表会随账号目录动态变化，不写死白名单。'
            : '暂时未能读取模型目录，可先到账号池检查登录态。'}</div>`,
        })}
      </aside>
    </div>`;

  let form = null;
  let summaryCard = null;
  let cliCard = null;
  const syncPreview = () => {
    if (!form || !summaryCard || !cliCard) return;
    summaryCard.update(form);
    cliCard.update(form.collectCli());
  };

  form = mountGatewayConfigForm({ root: $('#configForm', c), schema, gateway, modelsRes, onChange: syncPreview });
  summaryCard = mountConfigSummaryCard({
    container: $('#cfgSummaryHost', c),
    cfgRes,
    gateway,
    configDir: state.overview?.configDir || '~/.config/doubao-cloud-dispatch',
  });
  cliCard = mountCliPreviewCard({ container: $('#cfgCliHost', c) });
  syncPreview();

  function paintMode() {
    const advanced = state.configMode === 'advanced';
    $('#cfgBasic', c).classList.toggle('hidden', advanced);
    $('#cfgAdvanced', c).classList.toggle('hidden', !advanced);
    $('#cfgModeBadge', c).textContent = advanced ? '高级设置' : '基础设置';
    for (const btn of c.querySelectorAll('#cfgModeTabs .config-tab')) {
      const active = btn.dataset.cfgMode === state.configMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }
  paintMode();

  $('#cfgModeTabs', c).addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cfg-mode]');
    if (!btn) return;
    state.configMode = btn.dataset.cfgMode;
    paintMode();
  });

  $('#configForm', c).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#cfgSaveBtn', c);
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 保存中';
    try {
      await api('/config', { method: 'PUT', body: { gateway: form.collectPayload() } });
      toast('配置已保存');
      await loadTab('config');
    } catch (err) {
      showToastError(err);
      btn.disabled = false;
      btn.textContent = '保存配置';
    }
  });
}

export { renderConfig };
