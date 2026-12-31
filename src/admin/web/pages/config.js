// 网关配置页：由 /api/admin/meta 下发的字段 schema 动态渲染基础/高级表单、等效 CLI 与保存 payload。
import { $, $$, api, esc, icon, toast, showToastError, copyText, state, loadTab, cliQuote } from '../core/shared.js';
import { loadMeta } from '../core/meta.js';
import { comboboxHtml, initCombobox } from '../components/combobox.js';

const on = (v, def = true) => (v === undefined || v === null ? def : !!v);
const num = (v, def) => (v === undefined || v === null || Number.isNaN(Number(v)) ? def : Number(v));

function fieldRawValue(f, gw) {
  const v = gw[f.key];
  if (f.type === 'checkbox') return on(v, f.default !== undefined ? f.default : true);
  if (f.type === 'number') return num(v, f.default !== undefined ? f.default : 0);
  if (f.type === 'segmented') {
    const raw = String(v ?? f.default ?? '').trim().toLowerCase();
    const values = (f.options || []).map((o) => o.value);
    return values.includes(raw) ? raw : (f.default || values[0] || '');
  }
  if (f.type === 'checkboxGroup') {
    if (Array.isArray(v)) return v;
    return String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (f.type === 'fallbackModels') return Array.isArray(v) ? v.slice() : String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return v === undefined || v === null ? '' : String(v);
}

function renderField(f, gw, modelsRes) {
  const val = fieldRawValue(f, gw);
  if (f.type === 'combobox') {
    const help = modelsRes.ok
      ? `可选模型来自当前豆包账号目录（${modelsRes.models.length} 个）；也可以输入任意模型 ID。`
      : `暂时无法读取模型目录：${esc(modelsRes.error || '请先配置账号')}。仍可手动填写模型 ID。`;
    return `<div class="field"><label>${esc(f.label)}</label>${comboboxHtml(f.id, modelsRes.models, val, f.placeholder || '')}<div class="help">${help}</div></div>`;
  }
  if (f.type === 'fallbackModels') {
    return `<div class="field">
      <label>${esc(f.label)}</label>
      <input type="hidden" id="${f.id}" value="${esc(val.join(','))}">
      <div class="row" style="gap:8px;align-items:flex-end">
        <div style="flex:1;min-width:200px">
          <select id="${f.pickId}" aria-label="选择备用模型"></select>
        </div>
        <button type="button" class="btn sm" id="${f.addId}">${icon('plus', 'sm')}添加备用</button>
      </div>
      <div id="${f.listId}" class="stack" style="gap:6px;margin-top:8px"></div>
      <div class="help">${esc(f.help || '')}</div>
    </div>`;
  }
  if (f.type === 'segmented') {
    return `<div class="field">
      <label>${esc(f.label)}</label>
      <input type="hidden" id="${f.id}" value="${esc(val)}">
      <div class="segmented" id="${f.segmentedId}" role="radiogroup" aria-label="${esc(f.label)}">
        ${(f.options || []).map((o) => `<button type="button" class="seg-btn ${o.value === val ? 'active' : ''}" data-option-value="${esc(o.value)}" role="radio" aria-checked="${o.value === val}">${esc(o.label)}</button>`).join('')}
      </div>
      <div class="help">${esc(f.help || '')}</div>
    </div>`;
  }
  if (f.type === 'checkboxGroup') {
    const selected = new Set(val);
    return `<div class="field">
      <label>${esc(f.label)}</label>
      <div class="row" id="${f.id}">${(f.options || []).map((o) => `<label class="chip-check"><input type="checkbox" class="${esc(f.inputClass)}" value="${esc(o.value)}" ${selected.has(o.value) ? 'checked' : ''}> ${esc(o.label)}</label>`).join('')}</div>
      <div class="help">${esc(f.help || '')}</div>
    </div>`;
  }
  if (f.type === 'checkbox') {
    const desc = f.endpoint
      ? `<span class="mono">${esc(f.endpoint)}</span> · ${esc(f.desc || '')}`
      : esc(f.help || '');
    return `<div class="switch-row"><div><div class="sw-title">${esc(f.label)}</div><div class="sw-desc">${desc}</div></div><label class="switch"><input type="checkbox" id="${f.id}" ${val ? 'checked' : ''} aria-label="${esc(f.label)}"></label></div>`;
  }
  if (f.type === 'number') {
    return `<div class="field">
      <label for="${f.id}">${esc(f.label)}</label>
      <div class="input-suffix"><input id="${f.id}" type="number" min="${esc(f.min)}" max="${esc(f.max)}" step="${esc(f.step ?? 1)}" value="${esc(val)}">${f.unit ? `<span>${esc(f.unit)}</span>` : ''}</div>
      ${f.help ? `<div class="help">${esc(f.help)}</div>` : ''}
    </div>`;
  }
  return `<div class="field">
    <label for="${f.id}">${esc(f.label)}</label>
    <input id="${f.id}" type="text" value="${esc(val)}" placeholder="${esc(f.placeholder || '')}">
    ${f.help ? `<div class="help">${esc(f.help)}</div>` : ''}
  </div>`;
}

function renderBlockFields(block, gw, modelsRes) {
  return (block.fields || []).map((f) => renderField(f, gw, modelsRes)).join('');
}

function renderBlocks(blocks, gw, modelsRes) {
  if (!blocks.length) return '';
  if (blocks.length === 1) return `<div class="${esc(blocks[0].layout)}">${renderBlockFields(blocks[0], gw, modelsRes)}</div>`;
  return `<div class="stack">${blocks.map((b) => (b.layout === 'stack'
    ? renderBlockFields(b, gw, modelsRes)
    : `<div class="${esc(b.layout)}">${renderBlockFields(b, gw, modelsRes)}</div>`)).join('')}</div>`;
}

function renderSection(section, gw, modelsRes) {
  return `<div class="form-section">
    ${section.kicker ? `<div class="section-kicker">${esc(section.kicker)}</div>` : ''}
    <h3 style="margin-bottom:12px">${esc(section.title)}</h3>
    ${renderBlocks(section.blocks || [], gw, modelsRes)}
  </div>`;
}

async function renderConfig(c) {
  const [cfgRes, modelsRes, meta] = await Promise.all([
    api('/config'),
    api('/models').then((r) => ({ ok: true, models: r.models || [] })).catch((err) => ({ ok: false, error: err.message, models: [] })),
    loadMeta(),
  ]);
  const schema = meta?.gatewayConfig;
  if (!schema?.sections?.length) throw new Error('管理后台元数据不可用（缺少网关配置 schema）');
  state.config = cfgRes; state.models = modelsRes.models;
  const gw = cfgRes.gateway || {};
  const fields = schema.sections.flatMap((s) => (s.blocks || []).flatMap((b) => b.fields || []));
  const fieldByKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  const basicHtml = schema.sections.filter((s) => s.group === 'basic').map((s) => renderSection(s, gw, modelsRes)).join('');
  const advancedHtml = schema.sections.filter((s) => s.group !== 'basic').map((s) => renderSection(s, gw, modelsRes)).join('');
  c.innerHTML = `
    ${cfgRes.restartRequired ? '<div class="alert warn" style="margin-bottom:14px">监听地址或端口已修改（当前进程仍绑定 ' + esc(cfgRes.bound.host) + ':' + esc(cfgRes.bound.port) + '），保存后需重启网关进程才生效。</div>' : ''}
    <div class="grid two-col">
      <div class="card">
        <div class="card-head"><div><h2>运行配置</h2><div class="desc">基础项常改；高级项覆盖流式、路由、协议端点与请求限制，均支持页面与 CLI 配置</div></div><span class="badge brand" id="cfgModeBadge">基础设置</span></div>
        <div class="mode-tabs" id="cfgModeTabs" role="tablist" aria-label="配置模式">
          <button type="button" class="mode-tab" data-cfg-mode="basic" role="tab"><b>${icon('overview', 'sm')}基础设置</b><span>网络、默认模型、通道 profile、超时</span></button>
          <button type="button" class="mode-tab" data-cfg-mode="advanced" role="tab"><b>${icon('config', 'sm')}高级设置</b><span>流式输出、路由策略、故障切换、协议端点、请求限制</span></button>
        </div>
        <form id="configForm" class="stack" novalidate>
          <div id="cfgBasic">${basicHtml}</div>
          <div id="cfgAdvanced" class="config-advanced">${advancedHtml}</div>
          <div class="form-actions"><button class="btn primary" type="submit" id="cfgSaveBtn">保存配置</button><span class="muted small">保存后立即写入本机配置并热生效；监听地址/端口除外</span></div>
        </form>
      </div>
      <div class="stack">
        <div class="card tight">
          <h2>当前配置摘要</h2>
          <div class="cfg-summary-pills" id="cfgSummaryPills"></div>
          <dl class="kv" style="margin-top:14px">
            <dt>监听地址</dt><dd>当前进程绑定 <span class="mono">${esc(cfgRes.bound?.host || gw.host)}:${esc(cfgRes.bound?.port || gw.port)}</span></dd>
            <dt>配置目录</dt><dd class="mono">${esc(state.overview?.configDir || '~/.config/doubao-cloud-dispatch')}</dd>
            <dt>通道切换</dt><dd>账号在输出前失败可自动切换；输出开始后不重试</dd>
          </dl>
        </div>
        <div class="card tight">
          <div class="card-head" style="margin-bottom:8px"><div><h2>等效 CLI 命令</h2><div class="desc">页面保存的参数都可以用 CLI 一键配置</div></div><div class="row" style="gap:6px"><button class="btn sm" type="button" id="cfgCliToggle" aria-expanded="false" style="display:none">展开</button><button class="btn sm" type="button" id="cfgCopyCli">${icon('copy', 'sm')}复制</button></div></div>
          <div class="cfg-preview" id="cfgCliPreview"></div>
        </div>
        <div class="card tight">
          <h2>当前模型目录</h2>
          <div class="muted small" style="line-height:1.75">${modelsRes.ok ? '已从当前账号读取 <b>' + modelsRes.models.length + '</b> 个可用模型，模型列表会随账号目录动态变化，不写死白名单。' : '暂时未能读取模型目录，可先到账号池检查登录态。'}</div>
        </div>
      </div>
    </div>`;

  initCombobox($('#configForm', c), modelsRes.models, { allowCustom: true });
  const cfgCliPreview = $('#cfgCliPreview', c), cfgCliToggle = $('#cfgCliToggle', c);
  function syncCliToggle() {
    const expanded = cfgCliPreview.classList.contains('expanded');
    cfgCliToggle.style.display = (expanded || cfgCliPreview.scrollHeight > cfgCliPreview.clientHeight + 2) ? '' : 'none';
  }

  const fbField = fieldByKey.fallbackModels;
  const fallbackModelIds = fbField ? fieldRawValue(fbField, gw).slice() : [];
  const fallbackCatalog = modelsRes.models.concat(
    fallbackModelIds.filter((id) => !modelsRes.models.some((m) => m.id === id)).map((id) => ({ id, name: id }))
  );
  function fallbackLabel(id) {
    const m = fallbackCatalog.find((x) => x.id === id);
    return m && m.name && m.name !== id ? `${m.name} (${id})` : id;
  }
  function paintFallbackModels() {
    if (!fbField) return;
    const hidden = $('#' + fbField.id, c);
    const list = $('#' + fbField.listId, c);
    const pick = $('#' + fbField.pickId, c);
    const addBtn = $('#' + fbField.addId, c);
    hidden.value = fallbackModelIds.join(',');
    list.innerHTML = fallbackModelIds.length
      ? fallbackModelIds.map((id, i) => `<div class="row" style="justify-content:space-between;border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--panel);gap:8px">
          <div style="min-width:0"><b>${esc(fallbackLabel(id))}</b><div class="mono small muted">${esc(id)}</div></div>
          <div class="row" style="gap:4px;flex-shrink:0">
            <button type="button" class="btn sm" data-fb-action="up" data-id="${esc(id)}" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button>
            <button type="button" class="btn sm" data-fb-action="down" data-id="${esc(id)}" ${i === fallbackModelIds.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button>
            <button type="button" class="btn sm danger" data-fb-action="remove" data-id="${esc(id)}">移除</button>
          </div>
        </div>`).join('')
      : '<div class="muted small">未配置备用模型（主模型排队时不会切换）</div>';
    const available = fallbackCatalog.filter((m) => m && m.id && !fallbackModelIds.includes(m.id));
    pick.innerHTML = available.length
      ? available.map((m) => `<option value="${esc(m.id)}">${esc(m.name && m.name !== m.id ? `${m.name} — ${m.id}` : m.id)}</option>`).join('')
      : '<option value="">（没有可添加的模型）</option>';
    pick.disabled = !available.length;
    addBtn.disabled = !available.length;
    updateCliPreview();
  }
  if (fbField) {
    $('#' + fbField.addId, c).addEventListener('click', () => {
      const pick = $('#' + fbField.pickId, c);
      const id = pick.value;
      if (!id || fallbackModelIds.includes(id)) return;
      fallbackModelIds.push(id);
      paintFallbackModels();
    });
    $('#' + fbField.listId, c).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fb-action]'); if (!btn) return;
      const id = btn.dataset.id;
      const i = fallbackModelIds.indexOf(id); if (i < 0) return;
      const action = btn.dataset.fbAction;
      if (action === 'remove') fallbackModelIds.splice(i, 1);
      else if (action === 'up' && i > 0) [fallbackModelIds[i - 1], fallbackModelIds[i]] = [fallbackModelIds[i], fallbackModelIds[i - 1]];
      else if (action === 'down' && i < fallbackModelIds.length - 1) [fallbackModelIds[i + 1], fallbackModelIds[i]] = [fallbackModelIds[i + 1], fallbackModelIds[i]];
      paintFallbackModels();
    });
  }

  function paintMode() {
    const advanced = state.configMode === 'advanced';
    $('#cfgBasic', c).classList.toggle('hidden', advanced);
    $('#cfgAdvanced', c).classList.toggle('hidden', !advanced);
    $('#cfgModeBadge', c).textContent = advanced ? '高级设置' : '基础设置';
    $$('#cfgModeTabs .mode-tab', c).forEach((b) => { const active = b.dataset.cfgMode === state.configMode; b.classList.toggle('active', active); b.setAttribute('aria-selected', active ? 'true' : 'false'); });
  }

  function collectCli() {
    return fields.map((f) => {
      let value;
      if (f.type === 'checkbox') value = $('#' + f.id, c).checked ? 'true' : 'false';
      else if (f.type === 'checkboxGroup') value = $$('.' + f.inputClass + ':checked', c).map((x) => x.value).join(',');
      else value = $('#' + f.id, c).value.trim();
      return [f.cliFlag, value];
    });
  }

  function collectPayload() {
    const payload = {};
    for (const f of fields) {
      if (f.type === 'checkbox') payload[f.key] = $('#' + f.id, c).checked;
      else if (f.type === 'number') payload[f.key] = Number($('#' + f.id, c).value);
      else if (f.type === 'checkboxGroup') payload[f.key] = $$('.' + f.inputClass + ':checked', c).map((x) => x.value);
      else if (f.type === 'fallbackModels') payload[f.key] = $('#' + f.id, c).value.split(',').map((x) => x.trim()).filter(Boolean);
      else payload[f.key] = $('#' + f.id, c).value.trim();
    }
    return payload;
  }

  function readChecked(key) {
    const f = fieldByKey[key];
    return f ? $('#' + f.id, c).checked : false;
  }
  function readValue(key) {
    const f = fieldByKey[key];
    return f ? $('#' + f.id, c).value : '';
  }

  function updateCliPreview() {
    // 保留空字符串字段：--default-model '' / --fallback-models '' / --fallback-profiles '' 才能清空已有配置，保证与页面保存等效。
    const pairs = collectCli().filter(([, v]) => v !== undefined && v !== null);
    const lines = pairs.map(([k, v], i) => k + ' ' + cliQuote(v) + (i < pairs.length - 1 ? ' \\' : ''));
    $('#cfgCliPreview', c).textContent = 'dcd config set \\\n  ' + lines.join('\n  ');
    syncCliToggle();
    const protocolFields = fields.filter((f) => f.endpoint);
    const protocolCount = protocolFields.filter((f) => $('#' + f.id, c).checked).length;
    const routingField = fieldByKey.routingStrategy;
    const routingValue = readValue('routingStrategy');
    const routingLabel = routingField?.options?.find((o) => o.value === routingValue)?.summaryLabel || routingValue;
    const fallbackModelsValue = readValue('fallbackModels').trim();
    const pills = [
      ['流式输出', readChecked('streamEnabled') ? '已开启' : '已关闭', readChecked('streamEnabled')],
      ['非流式输出', readChecked('nonStreamEnabled') ? '已开启' : '已关闭', readChecked('nonStreamEnabled')],
      ['路由策略', routingLabel, true],
      ['会话粘性', readChecked('sessionStickyEnabled') ? '开启' : '关闭', readChecked('sessionStickyEnabled')],
      ['上下文续聊', readChecked('contextReuseEnabled') ? '开启' : '关闭', readChecked('contextReuseEnabled')],
      ['故障切换', readChecked('failoverEnabled') ? '开启' : '关闭', readChecked('failoverEnabled')],
      ['模型备选', (fallbackModelsValue.split(',').filter(Boolean).length || 0) + ' 个', Boolean(fallbackModelsValue)],
      ['协议端点', protocolCount + ' / ' + protocolFields.length, protocolCount > 0],
    ];
    $('#cfgSummaryPills', c).innerHTML = pills.map(([k, v, ok]) => `<span class="summary-pill"><span class="dot ${ok ? 'ok' : 'warn'}"></span>${esc(k)}：${esc(v)}</span>`).join('');
  }

  paintMode(); paintFallbackModels(); updateCliPreview();

  $('#cfgModeTabs', c).addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cfg-mode]'); if (!btn) return;
    state.configMode = btn.dataset.cfgMode; paintMode();
  });
  for (const f of fields.filter((x) => x.type === 'segmented')) {
    const wrap = $('#' + f.segmentedId, c);
    if (!wrap) continue;
    wrap.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-option-value]'); if (!btn) return;
      $('#' + f.id, c).value = btn.dataset.optionValue;
      $$('.seg-btn', wrap).forEach((b) => { const active = b === btn; b.classList.toggle('active', active); b.setAttribute('aria-checked', active ? 'true' : 'false'); });
      updateCliPreview();
    });
  }
  $('#configForm', c).addEventListener('input', updateCliPreview);
  $('#configForm', c).addEventListener('change', updateCliPreview);
  $('#cfgCopyCli', c).addEventListener('click', () => copyText($('#cfgCliPreview', c).textContent));
  cfgCliToggle.addEventListener('click', () => {
    const expanded = cfgCliPreview.classList.toggle('expanded');
    cfgCliToggle.textContent = expanded ? '收起' : '展开';
    cfgCliToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    syncCliToggle();
  });
  $('#configForm', c).addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('#cfgSaveBtn', c); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 保存中';
    const payload = collectPayload();
    try { await api('/config', { method: 'PUT', body: { gateway: payload } }); toast('配置已保存'); await loadTab('config'); }
    catch (err) { showToastError(err); btn.disabled = false; btn.textContent = '保存配置'; }
  });
}

export { renderConfig };
