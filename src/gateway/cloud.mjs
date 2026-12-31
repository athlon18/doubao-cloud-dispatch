import { dispatchWithFallback, resolveTarget, redactSensitiveText } from '../cloud/index.mjs';
import { workModeModels, modelContextWindow, contextLengthOptions, modelContextLengthKey } from '../cloud/model-catalog.mjs';

export function gatewayConfig(env = process.env) {
  // DOUBAO_GATEWAY_MODEL 只指定默认模型；完整模型清单默认从本地目录快照读取，显式刷新才请求上游。
  // 兼容旧版逗号分隔值：只取第一项作为默认值，其余不再作为静态白名单。
  const configuredModel = String(env.DOUBAO_GATEWAY_MODEL || env.DCD_MODEL_KEY || '').split(',')[0].trim();
  const parsedTimeout = Number.parseInt(env.DOUBAO_GATEWAY_TIMEOUT_SEC || env.DCD_TIMEOUT_SEC || '0', 10);
  const timeoutSec = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 0;
  const parseTimeoutSec = (raw, fallback) => {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    host: env.HOST || '127.0.0.1',
    port: Number.parseInt(env.PORT || '18787', 10),
    defaultModel: configuredModel,
    profile: env.DOUBAO_GATEWAY_PROFILE || env.DCD_CLIENT_PROFILE || 'auto',
    fallbackProfiles: env.DCD_FALLBACK_PROFILES || undefined,
    fallbackModels: env.DCD_FALLBACK_MODELS || env.DOUBAO_GATEWAY_FALLBACK_MODELS || undefined,
    timeoutSec,
    firstByteTimeoutSec: parseTimeoutSec(env.DCD_FIRST_BYTE_TIMEOUT_SEC, 45),
    streamIdleTimeoutSec: parseTimeoutSec(env.DCD_STREAM_IDLE_TIMEOUT_SEC, 60),
    zeroQuotaWeight: parseTimeoutSec(env.DCD_ZERO_QUOTA_WEIGHT, 0.1),
    deviceId: env.DCD_DEVICE_ID || undefined,
    appId: env.DCD_APP_ID || undefined,
    apiKey: env.DOUBAO_GATEWAY_API_KEY || '',
    apiKeyFile: env.DOUBAO_GATEWAY_API_KEY_FILE || '',
  };
}

export async function loadGatewayCatalog(catalogClient, { forceRefresh = false, account = null, cookies = null } = {}) {
  const catalog = await catalogClient.getCatalog({
    forceRefresh,
    ...(account ? { account } : {}),
    ...(cookies ? { cookies } : {}),
  });
  return {
    ...catalog,
    models: workModeModels(catalog),
  };
}

export const CONTEXT_MODEL_SUFFIX = '--ctx-';

export function listGatewayModels(catalog) {
  const models = Array.isArray(catalog) ? catalog : catalog?.models || [];
  const out = [];
  for (const m of models) {
    const contextWindow = modelContextWindow(m);
    const options = contextLengthOptions(m);
    const defaultKey = String(m?.contextLength?.defaultKey || '').trim();
    const base = {
      id: m.id,
      display_name: m.name || m.id,
      object: 'model',
      created: 0,
      owned_by: 'doubao-cloud-dispatch',
      ...(contextWindow ? { context_window: contextWindow } : {}),
      ...(options.length ? {
        context_window_options: options.map((o) => ({
          key: o.key,
          name: o.name,
          ...(o.contextWindow ? { context_window: o.contextWindow } : {}),
          default: o.key === defaultKey,
        })),
      } : {}),
    };
    out.push(base);
    for (const opt of options) {
      if (!opt.key || opt.key === defaultKey) continue;
      out.push({
        id: `${m.id}${CONTEXT_MODEL_SUFFIX}${opt.key}`,
        display_name: `${m.name || m.id} · ${opt.name || opt.key}`,
        object: 'model',
        created: 0,
        owned_by: 'doubao-cloud-dispatch',
        base_model: m.id,
        context_length_key: opt.key,
        ...(opt.contextWindow ? { context_window: opt.contextWindow } : contextWindow ? { context_window: contextWindow } : {}),
      });
    }
  }
  return out;
}

export function resolveGatewayModel(cfg, requestedModel, catalogModels = []) {
  const available = catalogModels.map((m) => m.id);
  const requested = requestedModel == null ? '' : String(requestedModel).trim();
  const model = requested || String(cfg.defaultModel || '').trim() || available[0] || '';
  if (!model) return { ok: false, requested, available };
  const entry = catalogModels.find((m) => m.id === model);
  if (entry) return { ok: true, requested, model, available, entry };
  // 虚拟上下文变体：<model-id>--ctx-<key>，把上下文档位编码为可选模型 slug（Codex / Qoder 等只能选 model 的客户端可直接使用）。
  const bases = [...catalogModels].sort((a, b) => String(b.id).length - String(a.id).length);
  for (const base of bases) {
    const prefix = `${base.id}${CONTEXT_MODEL_SUFFIX}`;
    if (!model.startsWith(prefix)) continue;
    const rawKey = model.slice(prefix.length).trim();
    const key = modelContextLengthKey(base, rawKey);
    if (key) return { ok: true, requested, model: base.id, available, entry: base, contextLengthKey: key, variant: true };
    return { ok: false, requested, available, invalidContextKey: rawKey, reason: 'invalid_context_length' };
  }
  return { ok: false, requested, available };
}

export function resolveGatewayContextLength(route, requestedKey) {
  const entry = route?.entry;
  if (!entry) return { ok: false, message: `model '${route?.requested || ''}' is not available` };
  const bodyKeyRaw = requestedKey == null ? '' : String(requestedKey).trim();
  const variantKey = route.contextLengthKey ? String(route.contextLengthKey).trim() : '';
  if (variantKey && bodyKeyRaw && variantKey.toLowerCase() !== bodyKeyRaw.toLowerCase()) {
    return { ok: false, message: `model '${route.requested}' selects context_length='${variantKey}' but request also specified '${bodyKeyRaw}'` };
  }
  const wanted = variantKey || bodyKeyRaw;
  if (!wanted) return { ok: true, key: undefined };
  const options = contextLengthOptions(entry);
  if (!options.length) {
    return { ok: false, message: `model '${entry.id}' does not declare selectable context_length options` };
  }
  const key = modelContextLengthKey(entry, wanted);
  if (!key) {
    return {
      ok: false,
      message: `invalid context_length '${wanted}' for model '${entry.id}'; available: ${options.map((o) => o.key).join(', ')}`,
    };
  }
  return { ok: true, key };
}

/**
 * Send a plain-text chat prompt through the independent Doubao cloud runtime.
 * Uses normal chat mode (workTask=false), not cloud work-task dispatch.
 */
export async function cloudChat({ text, model, modelEntry, cfg = gatewayConfig(), env = process.env, onEvent, cookies, accountId, accountIdentity, clientPack, conversationId, conversationProfile, lastSectionId, lastMessageIndex, localConversationId, needCreateConversation, reasoningEffort, memoryProfileKey, signal } = {}) {
  if (!text || !String(text).trim()) throw new Error('cloudChat: text is required');
  const modelItemKey = String(model || modelEntry?.id || cfg.defaultModel || '').trim();
  if (!modelItemKey) throw new Error('cloudChat: model is required');
  const target = resolveTarget({
    selectedDeviceId: cfg.deviceId,
    selectedAppId: cfg.appId,
    modelItemKey,
  }, env);
  const payloadOptions = {
    modelItemKey: target.modelItemKey,
    ...(modelEntry?.extra && typeof modelEntry.extra === 'object' ? { modelExtraParams: modelEntry.extra } : {}),
    ...(modelEntry?.modeId != null ? { modeId: modelEntry.modeId } : {}),
    ...(modelEntry?.agentMode != null ? { agentMode: modelEntry.agentMode } : {}),
    ...(modelEntry?.deepThink != null ? { deepThink: modelEntry.deepThink } : {}),
    ...(reasoningEffort != null ? { reasoningEffort } : {}),
    ...(memoryProfileKey ? { memoryProfileKey: String(memoryProfileKey).trim() } : {}),
  };
  const identity = accountIdentity && typeof accountIdentity === 'object' ? accountIdentity : null;
  const boundProfile = identity?.profile || '';
  const clientProfile = boundProfile || cfg.profile;
  // 单条账号线路只用自己绑定的 profile 派发；多通道接力由 account-pool 按 account.routes 逐线路尝试，
  // 绝不允许同一个 Cookie/设备身份在自动 fallback 里跨端串用。
  const fallbackProfiles = boundProfile ? [] : cfg.fallbackProfiles;
  const clientProfileKey = String(clientProfile || '').trim().toLowerCase();
  const useSamanthaChat = ['mac-client', 'windows-client'].includes(String(identity?.surface || ''))
    || String(identity?.platform || '') === 'macos'
    || ['mac', 'desktop-mac'].includes(clientProfileKey);
  const conversationProfileKey = String(conversationProfile || '').trim().toLowerCase();
  const sameMacFamily = (a, b) => ['mac', 'desktop-mac'].includes(a) && ['mac', 'desktop-mac'].includes(b);
  const conversationCompatible = !conversationProfileKey
    || conversationProfileKey === clientProfileKey
    || (useSamanthaChat && sameMacFamily(conversationProfileKey, clientProfileKey));
  const reuseCloudConversation = Boolean(conversationId && conversationCompatible);
  const cloudConversationArgs = reuseCloudConversation
    ? {
        conversationId,
        ...(conversationProfileKey ? { conversationProfile: conversationProfileKey } : {}),
        ...(lastSectionId ? { lastSectionId } : {}),
        ...(lastMessageIndex != null ? { lastMessageIndex } : {}),
        ...(needCreateConversation != null ? { needCreateConversation: needCreateConversation === true } : {}),
      }
    : {};
  const startedAt = Date.now();
  try {
    const res = await dispatchWithFallback({
      text,
      workTask: false,
      selectedDeviceId: target.selectedDeviceId,
      selectedAppId: target.selectedAppId,
      modelItemKey: target.modelItemKey,
      payloadOptions,
      clientProfile,
      fallbackProfiles,
      timeoutSec: cfg.timeoutSec,
      timeoutMs: cfg.timeoutSec > 0 ? cfg.timeoutSec * 1000 : 0,
      cooldownSec: cfg.cooldownSec,
      env,
      ...(cookies ? { cookies } : {}),
      ...(accountId ? { accountId } : {}),
      ...(identity ? { accountIdentity: identity } : {}),
      ...(clientPack ? { clientPack } : {}),
      ...(useSamanthaChat ? {
        useSamanthaChat: true,
        ...(localConversationId ? { localConversationId: String(localConversationId) } : {}),
        ...(needCreateConversation != null ? { needCreateConversation: needCreateConversation === true } : {}),
      } : cloudConversationArgs),
      ...(typeof onEvent === 'function' ? { onEvent } : {}),
      ...(signal ? { signal } : {}),
    });
    if (res?.ok === false) {
      throw new Error(redactSensitiveText(res?.finishReason || res?.error || 'cloud dispatch did not complete'));
    }
    return {
      text: String(res?.text || res?.brief || ''),
      meta: {
        profile: res?.profile || '',
        accountId: res?.accountId || accountId || '',
        transport: res?.transport || (useSamanthaChat ? 'samantha' : 'work'),
        conversationId: res?.conversationId || null,
        localConversationId: res?.localConversationId || null,
        samanthaRuntimeVersion: res?.samanthaRuntimeVersion || '',
        samanthaRuntimeVersionSource: res?.samanthaRuntimeVersionSource || '',
        sectionId: res?.sectionId || res?.lastSectionId || null,
        lastMessageIndex: res?.lastMessageIndex ?? null,
        messageIndex: res?.messageIndex ?? null,
        conversationReused: reuseCloudConversation && !useSamanthaChat,
        durationMs: res?.durationMs ?? (Date.now() - startedAt),
        finishReason: res?.finishReason || '',
        clientPack: res?.clientPack || null,
        tokenUsage: res?.meta?.tokenUsage || res?.tokenUsage || null,
        promptChars: res?.meta?.tokenUsage?.promptChars ?? String(text ?? '').length,
        completionChars: res?.meta?.tokenUsage?.completionChars ?? String(res?.text || res?.brief || '').length,
      },
    };
  } catch (err) {
    const safe = redactSensitiveText(err?.message || String(err));
    const wrapped = new Error(safe);
    wrapped.code = err?.code || 'CLOUD_CHAT_FAILED';
    wrapped.attempts = Array.isArray(err?.attempts) ? err.attempts : undefined;
    for (const key of ['kind', 'verification', 'retryable', 'statusCode', 'subtype', 'verifyScene', 'logId', 'rateLimited', 'riskRecorded']) {
      if (err?.[key] !== undefined) wrapped[key] = err[key];
    }
    throw wrapped;
  }
}
