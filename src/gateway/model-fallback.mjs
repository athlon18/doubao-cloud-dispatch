// 模型级排队回退：主模型返回上游排队提示时，按配置顺序自动切换到备用模型。
// 只处理排队类提示/错误，不把普通账号限流或人机验证误判成模型切换。

const QUEUE_NOTICE_RE = /前方还有\s*[\d,，]+\+?\s*个任务[^。\n]{0,40}排队中/u;
const QUEUE_PREFIX_RE = /^前方还有[\d,，+个任务正在排队中\s]*$/u;

/**
 * 识别豆包上游的模型排队提示，例如：
 * “前方还有 1000+ 个任务，正在排队中”
 */
export function looksLikeModelQueueNotice(value) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  if (QUEUE_NOTICE_RE.test(text)) return true;
  return text.length <= 100 && /排队中/.test(text) && /(任务|前方)/.test(text);
}

function couldBeQueueNoticePrefix(text) {
  const t = String(text ?? '').trimStart();
  if (!t) return true;
  if (looksLikeModelQueueNotice(t)) return true;
  const compact = t.replace(/\s+/g, '');
  if (!compact || compact.length > 80) return false;
  if ('前方还有'.startsWith(compact)) return true;
  return QUEUE_PREFIX_RE.test(compact);
}

function normalizedModelEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return entry;
}

/**
 * 包在 account-pool/session/cloudChat 外层：
 * - 配置了 fallbackModels 时，遇到排队提示自动按顺序换下一个模型；
 * - 流式请求会暂存疑似排队前缀的事件，确认不是排队后立即原样放行；
 * - 确认排队时丢弃这次尝试的流事件，换备用模型后重新开始，避免把排队文案吐给客户端。
 */
export function createModelFallbackChat({
  baseChat,
  getConfig = () => ({}),
  getCatalog = null,
  logger = console,
} = {}) {
  if (typeof baseChat !== 'function') throw new Error('createModelFallbackChat: baseChat is required');

  return async function fallbackChat(args = {}) {
    const cfg = (typeof getConfig === 'function' ? getConfig() : getConfig) || {};
    const requested = String(args.model || '').trim();
    const configuredRaw = Array.isArray(cfg.fallbackModels)
      ? cfg.fallbackModels
      : (typeof cfg.fallbackModels === 'string' ? String(cfg.fallbackModels).split(',') : []);
    const configured = configuredRaw.map((x) => String(x || '').trim()).filter(Boolean);
    if (!requested || !configured.length) return baseChat(args);

    let catalog = Array.isArray(args.__catalogModels) ? args.__catalogModels : null;
    if (!catalog && typeof getCatalog === 'function') {
      try { catalog = await getCatalog(); } catch { catalog = []; }
    }
    const entries = new Map();
    for (const entry of (catalog || [])) {
      if (entry && entry.id) entries.set(String(entry.id), normalizedModelEntry(entry));
    }
    if (args.modelEntry?.id) entries.set(String(args.modelEntry.id), args.modelEntry);

    const chain = [];
    for (const id of [requested, ...configured]) {
      if (!id || chain.includes(id)) continue;
      // 目录可用时只切换目录里真实存在的备用模型，避免保存了拼错/下线的 ID 后反复失败。
      if (id !== requested && Array.isArray(catalog) && catalog.length > 0 && !entries.has(id)) {
        logger.warn?.(`[gateway] skip fallback model=${id}: not in local model catalog`);
        continue;
      }
      if (id !== requested && !entries.has(id)) continue;
      chain.push(id);
    }
    if (chain.length <= 1) return baseChat(args);

    const { __catalogModels, ...cleanArgs } = args;
    let lastQueueResult = null;
    let lastQueueMeta = null;
    let lastQueueError = null;

    for (let i = 0; i < chain.length; i += 1) {
      const model = chain[i];
      const modelEntry = entries.get(model);
      const attemptArgs = {
        ...cleanArgs,
        model,
        ...(modelEntry ? { modelEntry } : {}),
      };
      // 上下文档位只对主模型声明的 options 有效；切到备用模型时不沿用，避免给不支持的模型下发。
      if (i > 0) delete attemptArgs.memoryProfileKey;
      // 备用模型不复用主模型已存在的云端会话，避免把深模型会话 ID 喂给另一个模型。
      if (i > 0 && attemptArgs.sessionKey) {
        delete attemptArgs.sessionKey;
        delete attemptArgs.sessionBlocks;
        delete attemptArgs.sessionProtocol;
        delete attemptArgs.sessionReminder;
      }

      const originalOnEvent = typeof cleanArgs.onEvent === 'function' ? cleanArgs.onEvent : null;
      let holding = Boolean(originalOnEvent);
      const heldEvents = [];
      const flushHeld = () => {
        if (!originalOnEvent) return;
        const events = heldEvents.splice(0);
        for (const ev of events) originalOnEvent(ev);
      };
      if (originalOnEvent) {
        attemptArgs.onEvent = (ev) => {
          if (!holding) {
            originalOnEvent(ev);
            return;
          }
          heldEvents.push(ev);
          const text = typeof ev?.state?.text === 'string' ? ev.state.text : '';
          if (text && !couldBeQueueNoticePrefix(text)) {
            holding = false;
            flushHeld();
          }
        };
      }

      try {
        const res = await baseChat(attemptArgs);
        const replyText = String(res?.text ?? res?.brief ?? '');
        if (looksLikeModelQueueNotice(replyText)) {
          lastQueueResult = res;
          lastQueueMeta = { model, index: i };
          logger.warn?.(`[gateway] model=${model} returned upstream queue notice; fallback -> ${chain[i + 1] || '(none)'}`);
          continue;
        }
        if (originalOnEvent && holding) {
          holding = false;
          flushHeld();
        }
        const meta = { ...(res?.meta && typeof res.meta === 'object' ? res.meta : {}) };
        meta.model = model;
        if (model !== requested) meta.fallbackFrom = requested;
        return { ...res, meta };
      } catch (err) {
        const message = String(err?.message || err || '');
        if (looksLikeModelQueueNotice(message)) {
          lastQueueError = err;
          lastQueueMeta = { model, index: i };
          logger.warn?.(`[gateway] model=${model} failed with upstream queue notice; fallback -> ${chain[i + 1] || '(none)'}`);
          continue;
        }
        throw err;
      }
    }

    if (lastQueueResult) {
      const meta = { ...(lastQueueResult.meta && typeof lastQueueResult.meta === 'object' ? lastQueueResult.meta : {}) };
      meta.model = lastQueueMeta?.model || requested;
      if (meta.model !== requested) meta.fallbackFrom = requested;
      return { ...lastQueueResult, meta };
    }
    if (lastQueueError) throw lastQueueError;
    return baseChat(cleanArgs);
  };
}