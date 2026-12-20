import { dispatchWithFallback, resolveTarget, redactSensitiveText } from '../cloud/index.mjs';

export function parseModelAliases(spec = '') {
  const aliases = {};
  for (const raw of String(spec || '').split(',')) {
    const entry = raw.trim();
    if (!entry) continue;
    const eq = entry.indexOf('=');
    if (eq <= 0 || eq === entry.length - 1) {
      throw new Error(`invalid model alias entry: ${entry} (expected alias=model)`);
    }
    const alias = entry.slice(0, eq).trim();
    const target = entry.slice(eq + 1).trim();
    if (!alias || !target) {
      throw new Error(`invalid model alias entry: ${entry} (expected alias=model)`);
    }
    aliases[alias] = target;
  }
  return aliases;
}

export function gatewayConfig(env = process.env) {
  const defaultModel = env.DOUBAO_GATEWAY_MODEL || env.DCD_MODEL_KEY || 'person-deepseek-v4-1-flash-261017';
  const timeoutSec = Math.max(1, Number.parseInt(env.DOUBAO_GATEWAY_TIMEOUT_SEC || env.DCD_TIMEOUT_SEC || '600', 10) || 600);
  return {
    host: env.HOST || '127.0.0.1',
    port: Number.parseInt(env.PORT || '18787', 10),
    defaultModel,
    modelAliases: parseModelAliases(env.DOUBAO_GATEWAY_MODEL_ALIASES || ''),
    profile: env.DOUBAO_GATEWAY_PROFILE || env.DCD_CLIENT_PROFILE || 'auto',
    fallbackProfiles: env.DCD_FALLBACK_PROFILES || undefined,
    timeoutSec,
    deviceId: env.DCD_DEVICE_ID || undefined,
    appId: env.DCD_APP_ID || undefined,
    apiKey: env.DOUBAO_GATEWAY_API_KEY || '',
    apiKeyFile: env.DOUBAO_GATEWAY_API_KEY_FILE || '',
  };
}

export function gatewayModelIds(cfg) {
  const ids = String(cfg.defaultModel || '').split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set(ids)];
}

export function listGatewayModels(cfg) {
  return gatewayModelIds(cfg).map((id) => ({
    id,
    object: 'model',
    created: 0,
    owned_by: 'doubao-cloud-dispatch',
  }));
}

export function resolveGatewayModel(cfg, requestedModel) {
  const available = gatewayModelIds(cfg);
  const requested = requestedModel == null ? '' : String(requestedModel).trim();
  const aliases = cfg.modelAliases || {};
  if (!requested) {
    if (!available[0]) return { ok: false, requested: '', available, aliases };
    return { ok: true, requested: '', model: available[0], alias: false, available, aliases };
  }
  if (available.includes(requested)) {
    return { ok: true, requested, model: requested, alias: false, available, aliases };
  }
  const mapped = aliases[requested];
  if (mapped && available.includes(mapped)) {
    return { ok: true, requested, model: mapped, alias: true, available, aliases };
  }
  return { ok: false, requested, available, aliases };
}

/**
 * Send a plain-text chat prompt through the independent Doubao cloud runtime.
 * Uses normal chat mode (workTask=false), not cloud work-task dispatch.
 */
export async function cloudChat({ text, model, cfg = gatewayConfig(), env = process.env } = {}) {
  if (!text || !String(text).trim()) throw new Error('cloudChat: text is required');
  const modelItemKey = String(model || gatewayModelIds(cfg)[0] || '').trim();
  if (!modelItemKey) throw new Error('cloudChat: model is required');
  const target = resolveTarget({
    selectedDeviceId: cfg.deviceId,
    selectedAppId: cfg.appId,
    modelItemKey,
  }, env);
  const startedAt = Date.now();
  try {
    const res = await dispatchWithFallback({
      text,
      workTask: false,
      selectedDeviceId: target.selectedDeviceId,
      selectedAppId: target.selectedAppId,
      modelItemKey: target.modelItemKey,
      clientProfile: cfg.profile,
      fallbackProfiles: cfg.fallbackProfiles,
      timeoutSec: cfg.timeoutSec,
      timeoutMs: cfg.timeoutSec * 1000,
      env,
    });
    if (res?.ok === false) {
      throw new Error(redactSensitiveText(res?.finishReason || res?.error || 'cloud dispatch did not complete'));
    }
    return {
      text: String(res?.text ?? res?.brief ?? ''),
      meta: {
        profile: res?.profile || '',
        conversationId: res?.conversationId || null,
        durationMs: res?.durationMs ?? (Date.now() - startedAt),
        finishReason: res?.finishReason || '',
      },
    };
  } catch (err) {
    const safe = redactSensitiveText(err?.message || String(err));
    const wrapped = new Error(safe);
    wrapped.code = err?.code || 'CLOUD_CHAT_FAILED';
    wrapped.attempts = Array.isArray(err?.attempts) ? err.attempts : undefined;
    throw wrapped;
  }
}