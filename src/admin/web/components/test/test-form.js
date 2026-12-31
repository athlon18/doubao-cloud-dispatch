// 快速测试页表单组件：协议/模型/上下文窗口选择、系统提示词与用户消息输入、提交与忙碌态。
import { $, esc, icon, toast } from '../../core/shared.js';
import { comboboxHtml, initCombobox } from '../combobox.js';
import { Card, ChipCheck } from '../ui/index.js';

export function renderTestFormCard({ models, protocols, selectedModel, gw }) {
  const protocolOptions = protocols.map((p) => [p.value, p.label, p.endpoint]);
  return Card({
    title: '真实协议测试',
    desc: '通过本机网关真实 /v1 端点发起请求，完整经过鉴权、账号池路由与协议层，会计入账号统计和限流；支持系统提示词、三种协议和 SSE 流式。',
    body: `<form id="testForm" class="stack">
      <div class="form-grid test-setup-grid">
        <div class="field"><label for="testProtocol">协议端点</label><select id="testProtocol">${protocolOptions.map(([v, l, ep]) => `<option value="${v}">${l} · ${ep}</option>`).join('')}</select></div>
        <div class="field"><label>模型</label>${comboboxHtml('testModel', models, selectedModel, models.length ? '选择测试模型…' : '（未读取到模型，请先配置账号）')}</div>
        <div class="field" id="testContextField" style="display:none"><label for="testContext">上下文窗口</label><select id="testContext"></select></div>
      </div>
      <div class="field"><label for="testSystem">系统提示词（可选）</label><textarea id="testSystem" style="min-height:76px" placeholder="例如：你是一个简洁的中文助手，回答不超过一句话"></textarea></div>
      <div class="field"><label for="testMessage">用户消息</label><textarea id="testMessage" placeholder="你好，请用一句话介绍自己">你好，请用一句话介绍自己</textarea></div>
      <div class="row">
        ${ChipCheck({ id: 'testStream', checked: true, label: '流式输出（SSE 实时渲染）' })}
        <span class="muted small">当前路由 ${esc(gw.routingStrategy || '—')} · 超时 ${esc(String(gw.timeoutSec ?? 0))}s · 账号池统一调度</span>
      </div>
      <div class="row"><button class="btn primary" type="submit" id="testSendBtn">${icon('test', 'sm')}发送测试</button><button class="btn" type="button" id="testClearBtn">清空结果</button><span class="muted small">Ctrl / ⌘ + Enter 发送</span></div>
    </form>`,
  });
}

export function mountTestForm(root, { models, onSubmit }) {
  initCombobox($('#testForm', root), models, { allowCustom: false });
  const form = $('#testForm', root);
  const msgEl = $('#testMessage', root), sysEl = $('#testSystem', root), streamEl = $('#testStream', root), protoEl = $('#testProtocol', root);
  const testModelEl = $('#testModel', root), ctxField = $('#testContextField', root), ctxSel = $('#testContext', root);
  const btn = $('#testSendBtn', root);

  function syncTestContext() {
    const m = models.find((x) => x.id === testModelEl.value);
    const opts = Array.isArray(m?.contextLength?.options) ? m.contextLength.options : [];
    if (!opts.length) { ctxField.style.display = 'none'; ctxSel.innerHTML = ''; return; }
    const defaultKey = m.contextLength?.defaultKey || opts[0]?.key || '';
    const prev = ctxSel.value;
    ctxSel.innerHTML = opts.map((o) => `<option value="${esc(o.key)}">${esc(o.name || o.key)} · ${esc(Number(o.contextWindow || 0).toLocaleString())} tokens${o.key === defaultKey ? '（默认）' : ''}</option>`).join('');
    ctxSel.value = opts.some((o) => o.key === prev) ? prev : defaultKey;
    ctxField.style.display = '';
  }
  testModelEl.addEventListener('change', syncTestContext);
  syncTestContext();

  function setBusy(on) {
    btn.disabled = on;
    btn.innerHTML = on ? '<span class="spinner"></span> 请求中' : icon('test', 'sm') + '发送测试';
  }
  function collectPayload() {
    return {
      model: $('#testModel', root).value,
      protocol: protoEl.value,
      system: sysEl.value.trim(),
      message: msgEl.value.trim(),
      stream: streamEl.checked,
      ...(ctxField.style.display !== 'none' && ctxSel.value ? { contextLength: ctxSel.value } : {}),
    };
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!msgEl.value.trim()) { toast('请输入测试消息', true); return; }
    await onSubmit(collectPayload());
  });
  [msgEl, sysEl].forEach((el) => el.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); form.requestSubmit(); }
  }));
  return { form, setBusy, collectPayload };
}
