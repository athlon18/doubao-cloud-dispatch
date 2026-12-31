// 网关配置页：基础/高级分组表单、等效 CLI 命令与保存。
import { $, $$, api, esc, icon, toast, showToastError, copyText, state, loadTab, cliQuote } from '../core/shared.js';
import { comboboxHtml, initCombobox } from '../components/combobox.js';

  async function renderConfig(c) {
    const [cfgRes, modelsRes] = await Promise.all([
      api('/config'),
      api('/models').then((r) => ({ ok: true, models: r.models || [] })).catch((err) => ({ ok: false, error: err.message, models: [] })),
    ]);
    state.config = cfgRes; state.models = modelsRes.models;
    const gw = cfgRes.gateway || {}; const fallback = Array.isArray(gw.fallbackProfiles) ? gw.fallbackProfiles : [];
    const fallbackModels = Array.isArray(gw.fallbackModels) ? gw.fallbackModels.slice() : [];
    const profiles = ['auto', 'desktop', 'mac', 'ios', 'android']; const fallbackOpts = ['desktop', 'mac', 'ios', 'android'];
    const profile = profiles.includes(String(gw.profile || '').toLowerCase()) ? String(gw.profile).toLowerCase() : 'auto';
    const on = (v, def = true) => (v === undefined || v === null ? def : !!v);
    const num = (v, def) => (v === undefined || v === null || Number.isNaN(Number(v)) ? def : Number(v));
    const routing = ['priority', 'round_robin', 'balanced'].includes(gw.routingStrategy) ? gw.routingStrategy : 'round_robin';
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
            <div id="cfgBasic">
              <div class="form-section">
                <h3 style="margin-bottom:12px">网络</h3>
                <div class="form-grid">
                  <div class="field"><label for="cfgHost">监听地址</label><input id="cfgHost" type="text" value="${esc(gw.host)}" placeholder="127.0.0.1"><div class="help">对外暴露请配合鉴权；默认建议 127.0.0.1</div></div>
                  <div class="field"><label for="cfgPort">端口</label><input id="cfgPort" type="number" min="1" max="65535" value="${esc(gw.port)}"></div>
                </div>
              </div>
              <div class="form-section">
                <h3 style="margin-bottom:12px">模型与路由</h3>
                <div class="stack">
                  <div class="field">
                    <label>默认模型</label>
                    ${comboboxHtml('cfgModel', modelsRes.models, gw.defaultModel || '', '留空则使用模型目录第一项')}
                    <div class="help">${modelsRes.ok ? '可选模型来自当前豆包账号目录（' + modelsRes.models.length + ' 个）；也可以输入任意模型 ID。' : '暂时无法读取模型目录：' + esc(modelsRes.error || '请先配置账号') + '。仍可手动填写模型 ID。'}</div>
                  </div>
                  <div class="field">
                    <label>备用模型（主模型排队时按顺序切换）</label>
                    <input type="hidden" id="cfgFallbackModels" value="${esc(fallbackModels.join(','))}">
                    <div class="row" style="gap:8px;align-items:flex-end">
                      <div style="flex:1;min-width:200px">
                        <select id="cfgFallbackPick" aria-label="选择备用模型"></select>
                      </div>
                      <button type="button" class="btn sm" id="cfgFallbackAdd">${icon('plus', 'sm')}添加备用</button>
                    </div>
                    <div id="cfgFallbackList" class="stack" style="gap:6px;margin-top:8px"></div>
                    <div class="help">当主模型返回“前方还有 N 个任务，正在排队中”或同类排队错误时，按上面顺序自动切换备用模型；账号限流/人机验证不会切换模型。保存后热生效。</div>
                  </div>
                  <div class="field">
                    <label>默认通道 profile</label>
                    <input type="hidden" id="cfgProfile" value="${esc(profile)}">
                    <div class="segmented" id="profileSeg" role="radiogroup" aria-label="默认通道 profile">
                      ${profiles.map((p) => `<button type="button" class="seg-btn ${p === profile ? 'active' : ''}" data-profile="${p}" role="radio" aria-checked="${p === profile}">${p}</button>`).join('')}
                    </div>
                    <div class="help">仅作用于未绑定登录端 / 账号线路的账号；已绑定客户端身份或账号线路的账号按各自线路派发。auto 按下方故障切换通道依次尝试；显式 desktop / mac / ios / android 只走指定通道，勾选的后备通道按顺序兜底。</div>
                  </div>
                  <div class="field">
                    <label>故障切换通道（后备通道）</label>
                    <div class="row" id="fallbackGroup">${fallbackOpts.map((p) => `<label class="chip-check"><input type="checkbox" class="cfgFallback" value="${p}" ${fallback.includes(p) ? 'checked' : ''}> ${p}</label>`).join('')}</div>
                    <div class="help">仅作用于未绑定账号线路的账号：auto 下未勾选时沿用默认通道链路（desktop → mac → ios → android）；显式 profile 下勾选后按列表顺序作为后备通道。已绑定客户端身份的账号仍只走自己的身份通道，不会跨端串用。</div>
                  </div>
                </div>
              </div>
              <div class="form-section">
                <h3 style="margin-bottom:12px">超时</h3>
                <div class="form-grid">
                  <div class="field"><label for="cfgTimeout">上游超时</label><div class="input-suffix"><input id="cfgTimeout" type="number" min="0" max="86400" step="1" value="${esc(gw.timeoutSec ?? 0)}"><span>秒</span></div><div class="help">0 表示不超时（默认），长任务不会被中途掐断；填写大于 0 的秒数则超过该时间中止本次上游请求。</div></div>
                </div>
              </div>
            </div>
            <div id="cfgAdvanced" class="config-advanced">
              <div class="form-section">
                <div class="section-kicker">Streaming</div>
                <h3 style="margin-bottom:12px">流式与输出</h3>
                <div class="setting-grid">
                  <div class="switch-row"><div><div class="sw-title">允许流式输出（SSE）</div><div class="sw-desc">关闭后，请求 stream=true 会返回 400 streaming_disabled。</div></div><label class="switch"><input type="checkbox" id="cfgStreamEnabled" ${on(gw.streamEnabled, true) ? 'checked' : ''} aria-label="允许流式输出"></label></div>
                  <div class="switch-row"><div><div class="sw-title">允许非流式输出</div><div class="sw-desc">关闭后，stream=false 或未传 stream 的请求会返回 400 non_streaming_disabled。</div></div><label class="switch"><input type="checkbox" id="cfgNonStreamEnabled" ${on(gw.nonStreamEnabled, true) ? 'checked' : ''} aria-label="允许非流式输出"></label></div>
                  <div class="field">
                    <label for="cfgKeepalive">SSE 心跳间隔</label>
                    <div class="input-suffix"><input id="cfgKeepalive" type="number" min="0" max="300000" step="500" value="${esc(num(gw.streamKeepaliveMs, 15000))}"><span>ms</span></div>
                    <div class="help">流式响应长时间无输出时发送 : keepalive 心跳；0 表示关闭心跳。</div>
                  </div>
                  <div class="field">
                    <label for="cfgFirstByteTimeout">首包/首事件超时</label>
                    <div class="input-suffix"><input id="cfgFirstByteTimeout" type="number" min="0" max="600" step="1" value="${esc(num(gw.firstByteTimeoutSec, 45))}"><span>秒</span></div>
                    <div class="help">单个账号超过该时间没有任何响应事件即中止并切换下一个账号；0 表示不限制。非流式请求按整次请求耗时计算。</div>
                  </div>
                  <div class="field">
                    <label for="cfgStreamIdleTimeout">流式空闲超时</label>
                    <div class="input-suffix"><input id="cfgStreamIdleTimeout" type="number" min="0" max="600" step="1" value="${esc(num(gw.streamIdleTimeoutSec, 60))}"><span>秒</span></div>
                    <div class="help">流式已开始输出后，事件间超过该时间仍无新事件则中止当前账号并切换下一个账号；0 表示不限制。</div>
                  </div>
                  <div class="switch-row"><div><div class="sw-title">Chat 流式附带 usage 统计</div><div class="sw-desc">仅影响 /v1/chat/completions 流式响应：开启后末尾追加一个只含 usage 的统计分片（类似 stream_options.include_usage），方便客户端统计 token；部分客户端可能不识别该分片，默认关闭。Responses / Anthropic 协议不受影响。</div></div><label class="switch"><input type="checkbox" id="cfgIncludeUsage" ${on(gw.chatStreamIncludeUsage, false) ? 'checked' : ''} aria-label="Chat 流式附带 usage 统计"></label></div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Routing &amp; Failover</div>
                <h3 style="margin-bottom:12px">账号路由与故障切换</h3>
                <div class="stack">
                  <div class="field">
                    <label>账号路由策略</label>
                    <input type="hidden" id="cfgRoutingStrategy" value="${routing}">
                    <div class="segmented" id="routingSeg" role="radiogroup" aria-label="账号路由策略">
                      <button type="button" class="seg-btn ${routing === 'round_robin' ? 'active' : ''}" data-strategy="round_robin" role="radio" aria-checked="${routing === 'round_robin'}">轮询 round_robin</button>
                      <button type="button" class="seg-btn ${routing === 'priority' ? 'active' : ''}" data-strategy="priority" role="radio" aria-checked="${routing === 'priority'}">主账号优先 priority</button>
                      <button type="button" class="seg-btn ${routing === 'balanced' ? 'active' : ''}" data-strategy="balanced" role="radio" aria-checked="${routing === 'balanced'}">额度均衡 balanced</button>
                    </div>
                    <div class="help">round_robin：在启用的账号间轮流分配；priority：每次按主账号与排序顺位优先尝试；balanced：按剩余额度占比、闲置时长与临期额度做加权抽签（加性基线，不饿死低额度号）。</div>
                  </div>
                  <div class="setting-grid">
                    <div class="switch-row"><div><div class="sw-title">会话粘性路由</div><div class="sw-desc">同一会话（Codex session-id / prompt_cache_key）优先固定在同一账号，故障切号后保留暖账号列表，减少长会话跨号前缀缓存重算。</div></div><label class="switch"><input type="checkbox" id="cfgSessionSticky" ${on(gw.sessionStickyEnabled, true) ? 'checked' : ''} aria-label="会话粘性路由"></label></div>
                    <div class="switch-row"><div><div class="sw-title">复用云端会话（上下文增量续聊）</div><div class="sw-desc">同一账号且历史严格前缀增长时，只把新增的用户消息 / 工具结果增量发到已有豆包会话，避免每轮重发完整历史与工具定义；上下文压缩、换号或协议变化时自动新开会话。</div></div><label class="switch"><input type="checkbox" id="cfgContextReuse" ${on(gw.contextReuseEnabled, true) ? 'checked' : ''} aria-label="复用云端会话"></label></div>
                    <div class="switch-row"><div><div class="sw-title">账号失败自动切换</div><div class="sw-desc">关闭后每个请求只尝试一个账号；输出开始后仍不会重试，避免流式内容错位。</div></div><label class="switch"><input type="checkbox" id="cfgFailoverEnabled" ${on(gw.failoverEnabled, true) ? 'checked' : ''} aria-label="账号失败自动切换"></label></div>
                    <div class="field">
                      <label for="cfgMaxAttempts">单请求最大尝试账号数</label>
                      <div class="input-suffix"><input id="cfgMaxAttempts" type="number" min="0" max="100" step="1" value="${esc(num(gw.maxAccountAttempts, 0))}"><span>个</span></div>
                      <div class="help">0 表示不限制，按可用账号持续故障切换。</div>
                    </div>
                    <div class="field">
                      <label for="cfgZeroQuotaWeight">零额度账号权重（balanced）</label>
                      <div class="input-suffix"><input id="cfgZeroQuotaWeight" type="number" min="0" max="20" step="0.1" value="${esc(num(gw.zeroQuotaWeight, 0.1))}"><span>权重</span></div>
                      <div class="help">额度均衡策略下已知剩余额度为 0 的账号权重。默认 0.1 仅兜底；调高后无订阅但仍可聊天的账号也会参与轮转。</div>
                    </div>
                    <div class="field">
                      <label for="cfgCooldownSec">限流冷却基准时间</label>
                      <div class="input-suffix"><input id="cfgCooldownSec" type="number" min="0" max="86400" step="1" value="${esc(num(gw.cooldownSec, 0))}"><span>秒</span></div>
                      <div class="help">仅用于限流冷却：0=默认（710022002 / 710022004 首档至少 120 秒，连续命中指数退避，封顶 15 分钟）；retryAfter 优先。仅上游显式返回其他验证挑战时才固定挂起，需后台手动恢复。</div>
                    </div>
                    <div class="field">
                      <label for="cfgAccountMinInterval">同账号最小请求间隔</label>
                      <div class="input-suffix"><input id="cfgAccountMinInterval" type="number" min="0" max="600000" step="100" value="${esc(num(gw.accountMinIntervalMs, 1200))}"><span>ms</span></div>
                      <div class="help">同一账号请求强制串行；命中限流后该账号间隔自适应翻倍（上限 15 秒），成功后每次只回落 20%。0 表示关闭最小间隔但仍保持串行。</div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Protocols</div>
                <h3 style="margin-bottom:12px">协议端点开关</h3>
                <div class="setting-grid">
                  <div class="switch-row"><div><div class="sw-title">OpenAI Responses</div><div class="sw-desc"><span class="mono">/v1/responses</span> · Codex 等客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableResponses" ${on(gw.enableResponses, true) ? 'checked' : ''} aria-label="启用 Responses 协议"></label></div>
                  <div class="switch-row"><div><div class="sw-title">OpenAI Chat Completions</div><div class="sw-desc"><span class="mono">/v1/chat/completions</span> · 通用 OpenAI 兼容客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableChat" ${on(gw.enableChatCompletions, true) ? 'checked' : ''} aria-label="启用 Chat Completions 协议"></label></div>
                  <div class="switch-row"><div><div class="sw-title">Anthropic Messages</div><div class="sw-desc"><span class="mono">/v1/messages</span> · Claude 兼容客户端</div></div><label class="switch"><input type="checkbox" id="cfgEnableAnthropic" ${on(gw.enableAnthropic, true) ? 'checked' : ''} aria-label="启用 Anthropic Messages 协议"></label></div>
                </div>
              </div>
              <div class="form-section">
                <div class="section-kicker">Limits</div>
                <h3 style="margin-bottom:12px">请求限制</h3>
                <div class="form-grid">
                  <div class="field">
                    <label for="cfgMaxBodyMb">请求体大小上限</label>
                    <div class="input-suffix"><input id="cfgMaxBodyMb" type="number" min="1" max="200" step="1" value="${esc(num(gw.maxBodyMb, 20))}"><span>MB</span></div>
                    <div class="help">超过上限的请求直接返回 413，避免大请求占用内存。</div>
                  </div>
                </div>
              </div>
            </div>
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
    const fallbackModelIds = fallbackModels.slice();
    const fallbackCatalog = modelsRes.models.concat(
      fallbackModelIds.filter((id) => !modelsRes.models.some((m) => m.id === id)).map((id) => ({ id, name: id }))
    );
    function fallbackLabel(id) {
      const m = fallbackCatalog.find((x) => x.id === id);
      return m && m.name && m.name !== id ? `${m.name} (${id})` : id;
    }
    function paintFallbackModels() {
      const hidden = $('#cfgFallbackModels', c);
      const list = $('#cfgFallbackList', c);
      const pick = $('#cfgFallbackPick', c);
      const addBtn = $('#cfgFallbackAdd', c);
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
    $('#cfgFallbackAdd', c).addEventListener('click', () => {
      const pick = $('#cfgFallbackPick', c);
      const id = pick.value;
      if (!id || fallbackModelIds.includes(id)) return;
      fallbackModelIds.push(id);
      paintFallbackModels();
    });
    $('#cfgFallbackList', c).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fb-action]'); if (!btn) return;
      const id = btn.dataset.id;
      const i = fallbackModelIds.indexOf(id); if (i < 0) return;
      const action = btn.dataset.fbAction;
      if (action === 'remove') fallbackModelIds.splice(i, 1);
      else if (action === 'up' && i > 0) [fallbackModelIds[i - 1], fallbackModelIds[i]] = [fallbackModelIds[i], fallbackModelIds[i - 1]];
      else if (action === 'down' && i < fallbackModelIds.length - 1) [fallbackModelIds[i + 1], fallbackModelIds[i]] = [fallbackModelIds[i], fallbackModelIds[i + 1]];
      paintFallbackModels();
    });
    function paintMode() {
      const advanced = state.configMode === 'advanced';
      $('#cfgBasic', c).classList.toggle('hidden', advanced);
      $('#cfgAdvanced', c).classList.toggle('hidden', !advanced);
      $('#cfgModeBadge', c).textContent = advanced ? '高级设置' : '基础设置';
      $$('#cfgModeTabs .mode-tab', c).forEach((b) => { const active = b.dataset.cfgMode === state.configMode; b.classList.toggle('active', active); b.setAttribute('aria-selected', active ? 'true' : 'false'); });
    }
    function collectCli() {
      const host = $('#cfgHost', c).value.trim(), port = $('#cfgPort', c).value.trim(), model = $('#cfgModel', c).value.trim();
      const profile = $('#cfgProfile', c).value;
      const fb = $$('.cfgFallback:checked', c).map((x) => x.value);
      return [
        ['--host', host], ['--port', port], ['--default-model', model], ['--fallback-models', $('#cfgFallbackModels', c).value.trim()], ['--profile', profile], ['--fallback-profiles', fb.join(',')],
        ['--timeout', $('#cfgTimeout', c).value.trim()],
        ['--stream-enabled', $('#cfgStreamEnabled', c).checked ? 'true' : 'false'],
        ['--non-stream-enabled', $('#cfgNonStreamEnabled', c).checked ? 'true' : 'false'],
        ['--stream-keepalive-ms', $('#cfgKeepalive', c).value.trim()],
        ['--first-byte-timeout-sec', $('#cfgFirstByteTimeout', c).value.trim()],
        ['--stream-idle-timeout-sec', $('#cfgStreamIdleTimeout', c).value.trim()],
        ['--chat-stream-include-usage', $('#cfgIncludeUsage', c).checked ? 'true' : 'false'],
        ['--routing-strategy', $('#cfgRoutingStrategy', c).value],
        ['--failover-enabled', $('#cfgFailoverEnabled', c).checked ? 'true' : 'false'],
        ['--session-sticky-enabled', $('#cfgSessionSticky', c).checked ? 'true' : 'false'],
        ['--context-reuse-enabled', $('#cfgContextReuse', c).checked ? 'true' : 'false'],
        ['--max-account-attempts', $('#cfgMaxAttempts', c).value.trim()],
        ['--zero-quota-weight', $('#cfgZeroQuotaWeight', c).value.trim()],
        ['--cooldown-sec', $('#cfgCooldownSec', c).value.trim()],
        ['--account-min-interval-ms', $('#cfgAccountMinInterval', c).value.trim()],
        ['--enable-responses', $('#cfgEnableResponses', c).checked ? 'true' : 'false'],
        ['--enable-chat-completions', $('#cfgEnableChat', c).checked ? 'true' : 'false'],
        ['--enable-anthropic', $('#cfgEnableAnthropic', c).checked ? 'true' : 'false'],
        ['--max-body-mb', $('#cfgMaxBodyMb', c).value.trim()],
      ];
    }
    function updateCliPreview() {
      // 保留空字符串字段：--default-model '' / --fallback-models '' / --fallback-profiles '' 才能清空已有配置，保证与页面保存等效。
      const pairs = collectCli().filter(([, v]) => v !== undefined && v !== null);
      const lines = pairs.map(([k, v], i) => k + ' ' + cliQuote(v) + (i < pairs.length - 1 ? ' \\' : ''));
      $('#cfgCliPreview', c).textContent = 'dcd config set \\\n  ' + lines.join('\n  ');
      syncCliToggle();
      const protocolCount = ['#cfgEnableResponses', '#cfgEnableChat', '#cfgEnableAnthropic'].filter((sel) => $(sel, c).checked).length;
      const pills = [
        ['流式输出', $('#cfgStreamEnabled', c).checked ? '已开启' : '已关闭', $('#cfgStreamEnabled', c).checked],
        ['非流式输出', $('#cfgNonStreamEnabled', c).checked ? '已开启' : '已关闭', $('#cfgNonStreamEnabled', c).checked],
        ['路由策略', ({ priority: '优先级', balanced: '额度均衡' })[$('#cfgRoutingStrategy', c).value] || '轮询', true],
        ['会话粘性', $('#cfgSessionSticky', c).checked ? '开启' : '关闭', $('#cfgSessionSticky', c).checked],
        ['上下文续聊', $('#cfgContextReuse', c).checked ? '开启' : '关闭', $('#cfgContextReuse', c).checked],
        ['故障切换', $('#cfgFailoverEnabled', c).checked ? '开启' : '关闭', $('#cfgFailoverEnabled', c).checked],
        ['模型备选', ($('#cfgFallbackModels', c).value.trim().split(',').filter(Boolean).length || 0) + ' 个', Boolean($('#cfgFallbackModels', c).value.trim())],
        ['协议端点', protocolCount + ' / 3', protocolCount > 0],
      ];
      $('#cfgSummaryPills', c).innerHTML = pills.map(([k, v, ok]) => `<span class="summary-pill"><span class="dot ${ok ? 'ok' : 'warn'}"></span>${esc(k)}：${esc(v)}</span>`).join('');
    }
    paintMode(); paintFallbackModels(); updateCliPreview();
    $('#cfgModeTabs', c).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cfg-mode]'); if (!btn) return;
      state.configMode = btn.dataset.cfgMode; paintMode();
    });
    $('#profileSeg', c).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-profile]'); if (!btn) return;
      $('#cfgProfile', c).value = btn.dataset.profile;
      $$('.seg-btn', $('#profileSeg', c)).forEach((b) => { b.classList.toggle('active', b === btn); b.setAttribute('aria-checked', b === btn ? 'true' : 'false'); });
      updateCliPreview();
    });
    $('#routingSeg', c).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-strategy]'); if (!btn) return;
      $('#cfgRoutingStrategy', c).value = btn.dataset.strategy;
      $$('.seg-btn', $('#routingSeg', c)).forEach((b) => { b.classList.toggle('active', b === btn); b.setAttribute('aria-checked', b === btn ? 'true' : 'false'); });
      updateCliPreview();
    });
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
      const payload = {
        host: $('#cfgHost', c).value.trim(), port: Number($('#cfgPort', c).value), defaultModel: $('#cfgModel', c).value.trim(),
        fallbackModels: $('#cfgFallbackModels', c).value.split(',').map((x) => x.trim()).filter(Boolean),
        profile: $('#cfgProfile', c).value, fallbackProfiles: $$('.cfgFallback:checked', c).map((x) => x.value), timeoutSec: Number($('#cfgTimeout', c).value),
        streamEnabled: $('#cfgStreamEnabled', c).checked, nonStreamEnabled: $('#cfgNonStreamEnabled', c).checked,
        streamKeepaliveMs: Number($('#cfgKeepalive', c).value), chatStreamIncludeUsage: $('#cfgIncludeUsage', c).checked,
        firstByteTimeoutSec: Number($('#cfgFirstByteTimeout', c).value), streamIdleTimeoutSec: Number($('#cfgStreamIdleTimeout', c).value),
        routingStrategy: $('#cfgRoutingStrategy', c).value, failoverEnabled: $('#cfgFailoverEnabled', c).checked,
        sessionStickyEnabled: $('#cfgSessionSticky', c).checked, contextReuseEnabled: $('#cfgContextReuse', c).checked,
        maxAccountAttempts: Number($('#cfgMaxAttempts', c).value), zeroQuotaWeight: Number($('#cfgZeroQuotaWeight', c).value), cooldownSec: Number($('#cfgCooldownSec', c).value),
        accountMinIntervalMs: Number($('#cfgAccountMinInterval', c).value),
        enableResponses: $('#cfgEnableResponses', c).checked, enableChatCompletions: $('#cfgEnableChat', c).checked, enableAnthropic: $('#cfgEnableAnthropic', c).checked,
        maxBodyMb: Number($('#cfgMaxBodyMb', c).value),
      };
      try { await api('/config', { method: 'PUT', body: { gateway: payload } }); toast('配置已保存'); await loadTab('config'); }
      catch (err) { showToastError(err); btn.disabled = false; btn.textContent = '保存配置'; }
    });
}

export { renderConfig };

