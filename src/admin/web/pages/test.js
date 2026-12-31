// 快速测试页：流式/非流式对话测试与工具调用预览。
import { $, api, esc, icon, toast, copyText, fmtDuration, fmtInt, state, notifyUnauthorized } from '../core/shared.js';
import { comboboxHtml, initCombobox } from '../components/combobox.js';
import { loadMeta } from '../core/meta.js';

  async function renderTest(c) {
    let models = state.models;
    if (!models?.length) { try { const r = await api('/models'); models = r.models || []; state.models = models; } catch { models = []; } }
    const defaultModel = state.overview?.gateway?.defaultModel || models[0]?.id || '';
    const selectedModel = models.some((m) => m.id === defaultModel) ? defaultModel : (models[0]?.id || '');
    const gw = state.overview?.gateway || {};
    const meta = await loadMeta();
    const protocols = meta?.protocols || [];
    if (!protocols.length) throw new Error('管理后台元数据不可用（缺少协议选项）');
    const protocolOptions = protocols.map((p) => [p.value, p.label, p.endpoint]);
    c.innerHTML = `
      <div class="grid two-even">
        <div class="card">
          <div class="card-head"><div><h2>真实协议测试</h2><div class="desc">通过本机网关真实 /v1 端点发起请求，完整经过鉴权、账号池路由与协议层，会计入账号统计和限流；支持系统提示词、三种协议和 SSE 流式。</div></div></div>
          <form id="testForm" class="stack">
            <div class="form-grid test-setup-grid">
              <div class="field"><label for="testProtocol">协议端点</label><select id="testProtocol">${protocolOptions.map(([v, l, ep]) => `<option value="${v}">${l} · ${ep}</option>`).join('')}</select></div>
              <div class="field"><label>模型</label>${comboboxHtml('testModel', models, selectedModel, models.length ? '选择测试模型…' : '（未读取到模型，请先配置账号）')}</div>
              <div class="field" id="testContextField" style="display:none"><label for="testContext">上下文窗口</label><select id="testContext"></select></div>
            </div>
            <div class="field"><label for="testSystem">系统提示词（可选）</label><textarea id="testSystem" style="min-height:76px" placeholder="例如：你是一个简洁的中文助手，回答不超过一句话"></textarea></div>
            <div class="field"><label for="testMessage">用户消息</label><textarea id="testMessage" placeholder="你好，请用一句话介绍自己">你好，请用一句话介绍自己</textarea></div>
            <div class="row">
              <label class="chip-check"><input type="checkbox" id="testStream" checked> 流式输出（SSE 实时渲染）</label>
              <span class="muted small">当前路由 ${esc(gw.routingStrategy || '—')} · 超时 ${esc(String(gw.timeoutSec ?? 0))}s · 账号池统一调度</span>
            </div>
            <div class="row"><button class="btn primary" type="submit" id="testSendBtn">${icon('test', 'sm')}发送测试</button><button class="btn" type="button" id="testClearBtn">清空结果</button><span class="muted small">Ctrl / ⌘ + Enter 发送</span></div>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>响应结果</h2><div class="desc">展示协议、HTTP 状态、账号通道、耗时、Token usage 与原始返回</div></div><div class="row"><button class="btn sm" id="testCopyBtn" type="button" disabled>${icon('copy', 'sm')}复制文本</button></div></div>
          <div id="testMeta" class="response-meta"></div>
          <div id="testResult" class="result-box empty">还没有测试结果</div>
          <details id="testRawWrap" class="details-card" style="margin-top:12px;display:none">
            <summary>原始响应（JSON / SSE） <span class="chev">${icon('chevron', 'sm')}</span></summary>
            <div class="details-body"><pre id="testRaw" class="codebox" style="max-height:300px;margin:0;overflow:auto"></pre></div>
          </details>
        </div>
      </div>`;
    initCombobox($('#testForm', c), models, { allowCustom: false });
    const form = $('#testForm', c), msgEl = $('#testMessage', c), sysEl = $('#testSystem', c), streamEl = $('#testStream', c), protoEl = $('#testProtocol', c);
    const testModelEl = $('#testModel', c), ctxField = $('#testContextField', c), ctxSel = $('#testContext', c);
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
    const btn = $('#testSendBtn', c), box = $('#testResult', c), metaEl = $('#testMeta', c), rawWrap = $('#testRawWrap', c), rawEl = $('#testRaw', c), copyBtn = $('#testCopyBtn', c), clearBtn = $('#testClearBtn', c);
    let currentText = '';
    function setBusy(on) {
      btn.disabled = on;
      btn.innerHTML = on ? '<span class="spinner"></span> 请求中' : icon('test', 'sm') + '发送测试';
    }
    function resetResult() {
      currentText = '';
      box.className = 'result-box empty'; box.textContent = '还没有测试结果';
      metaEl.innerHTML = ''; rawWrap.style.display = 'none'; rawEl.textContent = ''; copyBtn.disabled = true;
    }
    function metaBadge(text, cls = '') { return '<span class="badge ' + cls + '">' + esc(text) + '</span>'; }
    function paintMeta(data) {
      const u = data.usage;
      const badges = [];
      badges.push(metaBadge(data.ok ? '成功' : '失败', data.ok ? 'ok' : 'danger'));
      if (data.status) badges.push(metaBadge('HTTP ' + data.status));
      badges.push(metaBadge(data.label || data.protocol || '协议测试'));
      if (data.endpoint) badges.push(metaBadge(data.endpoint));
      badges.push(metaBadge(data.stream ? 'SSE 流式' : '非流式'));
      const model = data.model || data.meta?.model || '';
      if (model) badges.push(metaBadge('模型 ' + model));
      if (data.meta?.profile) badges.push(metaBadge('通道 ' + data.meta.profile));
      if (data.meta?.accountLabel) badges.push(metaBadge('账号 ' + data.meta.accountLabel));
      if (data.meta?.fallbackFrom) badges.push(metaBadge('降级自 ' + data.meta.fallbackFrom, 'warn'));
      if (data.durationMs != null) badges.push(metaBadge(fmtDuration(data.durationMs)));
      if (u) {
        const total = u.totalTokens != null ? u.totalTokens : ((u.promptTokens || 0) + (u.completionTokens || 0));
        const detail = (u.promptTokens != null || u.completionTokens != null) ? '（' + fmtInt(u.promptTokens || 0) + ' → ' + fmtInt(u.completionTokens || 0) + '）' : '';
        badges.push(metaBadge('Token ' + fmtInt(total) + detail + (u.estimated ? ' 估算' : '')));
      }
      metaEl.innerHTML = badges.join('');
      const raw = data.raw || '';
      if (raw) { rawEl.textContent = raw; rawWrap.style.display = ''; } else { rawWrap.style.display = 'none'; rawEl.textContent = ''; }
      copyBtn.disabled = !currentText;
    }
    function showError(message, data = {}) {
      box.className = 'result-box';
      box.innerHTML = '<div class="alert danger">测试失败：' + esc(message) + '</div>' + (currentText ? '<div style="margin-top:10px">' + esc(currentText) + '</div>' : '');
      paintMeta({ ...data, ok: false, error: { message } });
    }
    async function runTest(payload) {
      const started = performance.now();
      const res = await fetch('/api/admin/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      if (res.status === 401) { notifyUnauthorized(); throw new Error('登录已过期，请重新登录'); }
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('text/event-stream')) {
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        if (!res.ok || !data?.ok) {
          const msg = data?.error?.message || data?.message || ('HTTP ' + res.status);
          showError(msg, { ...(data || {}), status: data?.status || res.status, durationMs: data?.durationMs ?? Math.round(performance.now() - started) });
          return;
        }
        currentText = String(data.text || '');
        box.className = 'result-box'; box.textContent = currentText || '（空响应）';
        paintMeta(data);
        return;
      }
      currentText = '';
      box.className = 'result-box'; box.textContent = '';
      metaEl.innerHTML = metaBadge('SSE 连接中…', 'brand');
      rawWrap.style.display = 'none'; rawEl.textContent = ''; copyBtn.disabled = true;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '', rawBuffer = '', doneData = null;
      const handleEvent = (evt) => {
        if (evt.type === 'start') {
          metaEl.innerHTML = [metaBadge('连接中', 'brand'), metaBadge(evt.label || evt.protocol), metaBadge(evt.endpoint), metaBadge('SSE 流式')].join('');
        } else if (evt.type === 'delta') {
          currentText += evt.text || '';
          box.textContent = currentText;
        } else if (evt.type === 'done') {
          doneData = evt;
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        if (rawBuffer.length < 20000) rawBuffer += chunk;
        buffer += chunk;
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          for (const line of block.split(/\r?\n/)) {
            if (!line.startsWith('data:')) continue;
            try { handleEvent(JSON.parse(line.slice(5).trimStart())); } catch { /* ignore malformed event */ }
          }
        }
      }
      if (doneData) {
        if (doneData.text && doneData.text.length >= currentText.length) currentText = doneData.text;
        if (doneData.raw) rawBuffer = doneData.raw;
        if (!doneData.ok) {
          showError(doneData.error?.message || '流式响应失败', { ...doneData, raw: rawBuffer });
        } else {
          box.className = 'result-box'; box.textContent = currentText || '（空响应）';
          paintMeta({ ...doneData, raw: rawBuffer || doneData.raw || '' });
        }
      } else {
        showError('连接已结束，但未收到 done 事件', { stream: true, raw: rawBuffer, durationMs: Math.round(performance.now() - started) });
      }
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = msgEl.value.trim();
      if (!message) { toast('请输入测试消息', true); return; }
      const payload = {
        model: $('#testModel', c).value,
        protocol: protoEl.value,
        system: sysEl.value.trim(),
        message,
        stream: streamEl.checked,
        ...(ctxField.style.display !== 'none' && ctxSel.value ? { contextLength: ctxSel.value } : {}),
      };
      setBusy(true); clearBtn.disabled = true;
      currentText = '';
      box.className = 'result-box empty'; box.textContent = '等待网关返回…'; metaEl.innerHTML = metaBadge('请求中…', 'brand'); rawWrap.style.display = 'none'; copyBtn.disabled = true;
      try { await runTest(payload); }
      catch (err) { showError(String(err?.message || err)); }
      finally { setBusy(false); clearBtn.disabled = false; }
    });
    [msgEl, sysEl].forEach((el) => el.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); form.requestSubmit(); }
    }));
    clearBtn.addEventListener('click', () => { resetResult(); toast('已清空结果'); });
    copyBtn.addEventListener('click', () => { if (currentText) copyText(currentText); });
  }

export { renderTest };
