// 快速测试页结果面板组件：元信息徽标、错误/流式渲染、原始响应与复制/清空动作。
import { $, esc, icon, toast, copyText, fmtDuration, fmtInt } from '../../core/shared.js';
import { Card, Badge } from '../ui/index.js';

export function renderTestResultCard() {
  return Card({
    title: '响应结果',
    desc: '展示协议、HTTP 状态、账号通道、耗时、Token usage 与原始返回',
    actions: `<button class="btn sm" id="testCopyBtn" type="button" disabled>${icon('copy', 'sm')}复制文本</button>`,
    body: `<div id="testMeta" class="response-meta"></div>
      <div id="testResult" class="result-box empty">还没有测试结果</div>
      <details id="testRawWrap" class="details-card" style="margin-top:12px;display:none">
        <summary>原始响应（JSON / SSE） <span class="chev">${icon('chevron', 'sm')}</span></summary>
        <div class="details-body"><pre id="testRaw" class="codebox" style="max-height:300px;margin:0;overflow:auto"></pre></div>
      </details>`,
  });
}

export function metaBadge(text, cls = '') {
  return Badge({ text, tone: cls });
}

export function renderTestMeta(data) {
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
  return badges.join('');
}

export function renderTestError(message, currentText = '') {
  return '<div class="alert danger">测试失败：' + esc(message) + '</div>' + (currentText ? '<div style="margin-top:10px">' + esc(currentText) + '</div>' : '');
}

export function mountTestResult(root) {
  const box = $('#testResult', root), metaEl = $('#testMeta', root), rawWrap = $('#testRawWrap', root), rawEl = $('#testRaw', root);
  const copyBtn = $('#testCopyBtn', root), clearBtn = $('#testClearBtn', root);
  let currentText = '';

  function paintMeta(data) {
    metaEl.innerHTML = renderTestMeta(data);
    const raw = data.raw || '';
    if (raw) { rawEl.textContent = raw; rawWrap.style.display = ''; } else { rawWrap.style.display = 'none'; rawEl.textContent = ''; }
    copyBtn.disabled = !currentText;
  }
  function reset() {
    currentText = '';
    box.className = 'result-box empty'; box.textContent = '还没有测试结果';
    metaEl.innerHTML = ''; rawWrap.style.display = 'none'; rawEl.textContent = ''; copyBtn.disabled = true;
  }
  function setWaiting() {
    currentText = '';
    box.className = 'result-box empty'; box.textContent = '等待网关返回…';
    metaEl.innerHTML = metaBadge('请求中…', 'brand');
    rawWrap.style.display = 'none'; copyBtn.disabled = true;
  }
  function beginStream() {
    currentText = '';
    box.className = 'result-box'; box.textContent = '';
    metaEl.innerHTML = metaBadge('SSE 连接中…', 'brand');
    rawWrap.style.display = 'none'; rawEl.textContent = ''; copyBtn.disabled = true;
  }
  function handleStart(evt) {
    metaEl.innerHTML = [metaBadge('连接中', 'brand'), metaBadge(evt.label || evt.protocol), metaBadge(evt.endpoint), metaBadge('SSE 流式')].join('');
  }
  function appendDelta(text) {
    currentText += text || '';
    box.textContent = currentText;
  }
  function finish(data) {
    currentText = String(data.text || '');
    box.className = 'result-box'; box.textContent = currentText || '（空响应）';
    paintMeta(data);
  }
  function showError(message, data = {}) {
    box.className = 'result-box';
    box.innerHTML = renderTestError(message, currentText);
    paintMeta({ ...data, ok: false, error: { message } });
  }
  clearBtn.addEventListener('click', () => { reset(); toast('已清空结果'); });
  copyBtn.addEventListener('click', () => { if (currentText) copyText(currentText); });
  return {
    setClearDisabled(on) { clearBtn.disabled = on; },
    reset, setWaiting, beginStream, handleStart, appendDelta, finish, showError,
    getText() { return currentText; },
  };
}
