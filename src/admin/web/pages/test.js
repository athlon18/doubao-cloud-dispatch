// 快速测试页：编排模型/协议元数据读取、表单与结果面板组件，处理 /api/admin/test 请求与 SSE 流。
import { api, state, notifyUnauthorized } from '../core/shared.js';
import { loadMeta } from '../core/meta.js';
import { renderTestFormCard, mountTestForm } from '../components/test/test-form.js';
import { renderTestResultCard, mountTestResult } from '../components/test/test-result.js';

  async function renderTest(c) {
    let models = state.models;
    if (!models?.length) { try { const r = await api('/models'); models = r.models || []; state.models = models; } catch { models = []; } }
    const defaultModel = state.overview?.gateway?.defaultModel || models[0]?.id || '';
    const selectedModel = models.some((m) => m.id === defaultModel) ? defaultModel : (models[0]?.id || '');
    const gw = state.overview?.gateway || {};
    const meta = await loadMeta();
    const protocols = meta?.protocols || [];
    if (!protocols.length) throw new Error('管理后台元数据不可用（缺少协议选项）');
    c.innerHTML = `<div class="grid two-even">
      ${renderTestFormCard({ models, protocols, selectedModel, gw })}
      ${renderTestResultCard()}
    </div>`;
    const result = mountTestResult(c);
    let form;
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
          result.showError(msg, { ...(data || {}), status: data?.status || res.status, durationMs: data?.durationMs ?? Math.round(performance.now() - started) });
          return;
        }
        result.finish(data);
        return;
      }
      result.beginStream();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '', rawBuffer = '', doneData = null;
      const handleEvent = (evt) => {
        if (evt.type === 'start') result.handleStart(evt);
        else if (evt.type === 'delta') result.appendDelta(evt.text || '');
        else if (evt.type === 'done') doneData = evt;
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
        const streamed = result.getText();
        if (!doneData.ok) {
          result.showError(doneData.error?.message || '流式响应失败', { ...doneData, raw: rawBuffer });
        } else {
          result.finish({ ...doneData, text: doneData.text && doneData.text.length >= streamed.length ? doneData.text : streamed, raw: rawBuffer || doneData.raw || '' });
        }
      } else {
        result.showError('连接已结束，但未收到 done 事件', { stream: true, raw: rawBuffer, durationMs: Math.round(performance.now() - started) });
      }
    }
    form = mountTestForm(c, {
      models,
      onSubmit: async (payload) => {
        form.setBusy(true); result.setClearDisabled(true); result.setWaiting();
        try { await runTest(payload); }
        catch (err) { result.showError(String(err?.message || err)); }
        finally { form.setBusy(false); result.setClearDisabled(false); }
      },
    });
  }

export { renderTest };
