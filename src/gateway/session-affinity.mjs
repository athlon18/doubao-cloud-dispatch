// 会话粘性 + 云端会话续聊。
//
// 借鉴社区实现（dumate2api / workbuddy2api / gpt-load）：
//   - 账号池按会话键维护「暖账号列表」（front + fallback），长会话尽量固定在同一账号，
//     账号不可用时先试同会话的其它暖账号，选中的 promote 到 front，避免每轮换号。
//   - 云端会话复用：同账号且请求历史是上一轮的前缀时，只把新增的 block 发到已有豆包会话，
//     不再每轮重复发送完整历史 + 工具定义；历史被压缩/变更时自动回退为全量新会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { looksLikeModelQueueNotice } from './model-fallback.mjs';

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
}

export function hashPromptBlocks(blocks) {
  return sha256Hex((Array.isArray(blocks) ? blocks : []).join('\n\n'));
}

export function deriveSessionKey({ headers = {}, body = {}, blocks = [], prompt = '' } = {}) {
  const h = headers && typeof headers === 'object' ? headers : {};
  const pickHeader = (...names) => {
    for (const name of names) {
      const raw = h[name] ?? h[name.toLowerCase()];
      const v = Array.isArray(raw) ? raw[0] : raw;
      const s = String(v ?? '').trim();
      if (s) return s;
    }
    return '';
  };
  // Codex CLI 会同时带 session-id / thread-id 和 body.prompt_cache_key；
  // 其它 OpenAI / Anthropic 客户端可能只带 X-Session-Id / prompt_cache_key / metadata.session_id。
  const explicit = pickHeader('session-id', 'thread-id', 'x-session-id', 'x-conversation-id')
    || String(body?.prompt_cache_key || '').trim()
    || String(body?.metadata?.session_id || body?.metadata?.conversation_id || '').trim();
  if (explicit) return explicit.length > 240 ? sha256Hex(explicit) : explicit;

  // 没有显式会话标识时，用「模型 + 首条用户/系统块」做弱粘性键。
  // 若客户端携带完整历史（常见 Chat Completions 用法），首条块在多轮之间保持稳定；
  // 同样的单次请求重复发到时，续聊前缀校验会拒绝错误复用并回退全量。
  const arr = Array.isArray(blocks) ? blocks : [];
  const seed = arr.find((b) => String(b).startsWith('[USER]\n')) || arr[0] || String(prompt || '').slice(0, 600);
  if (!seed) return '';
  return `weak:${sha256Hex(`weak\0${String(body?.model || '')}\0${seed}`).slice(0, 40)}`;
}

/** 账号粘性表：每个会话键保留最多 maxWarm 个最近成功账号（front 优先）。 */
export function createStickyAccounts({
  ttlMs = 30 * 60 * 1000,
  maxEntries = 512,
  maxWarm = 3,
  now = Date.now,
} = {}) {
  const map = new Map();
  const nowFn = typeof now === 'function' ? now : () => Date.now();
  const ttl = Math.max(1, Number(ttlMs) || 30 * 60 * 1000);

  function prune() {
    const ts = nowFn();
    for (const [key, entry] of map) {
      if (!entry || ts - entry.updatedAt > ttl) map.delete(key);
    }
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  return {
    recent(key) {
      const k = String(key || '').trim();
      if (!k) return [];
      prune();
      const entry = map.get(k);
      if (!entry || nowFn() - entry.updatedAt > ttl) return [];
      return entry.accountIds.slice();
    },
    bind(key, accountId) {
      const k = String(key || '').trim();
      const id = String(accountId || '').trim();
      if (!k || !id) return;
      prune();
      const prev = map.get(k)?.accountIds || [];
      const accountIds = [id, ...prev.filter((x) => x !== id)].slice(0, Math.max(1, maxWarm));
      map.delete(k);
      map.set(k, { accountIds, updatedAt: nowFn() });
      prune();
    },
    clear(key) {
      const k = String(key || '').trim();
      if (k) map.delete(k);
      else map.clear();
    },
    size() { prune(); return map.size; },
  };
}

function normalizeSessionEntry(raw, nowMs, ttlMs) {
  if (!raw || typeof raw !== 'object') return null;
  const updatedAt = Number(raw.updatedAt);
  if (!Number.isFinite(updatedAt) || nowMs - updatedAt > ttlMs) return null;
  const conversationId = String(raw.conversationId || '').trim();
  const localConversationId = String(raw.localConversationId || '').trim();
  const accountId = String(raw.accountId || '').trim();
  const model = String(raw.model || '').trim();
  const profile = String(raw.profile || '').trim();
  const samantha = raw.samantha === true || Boolean(localConversationId && !conversationId);
  if ((!conversationId && !localConversationId) || !accountId) return null;
  return {
    accountId,
    model,
    profile,
    conversationId,
    localConversationId,
    samantha,
    sectionId: String(raw.sectionId || ''),
    lastMessageIndex: Number.isFinite(Number(raw.lastMessageIndex)) ? Number(raw.lastMessageIndex) : null,
    blockCount: Math.max(0, Math.trunc(Number(raw.blockCount) || 0)),
    historyDigest: String(raw.historyDigest || ''),
    protocolDigest: String(raw.protocolDigest || ''),
    turns: Math.max(0, Math.trunc(Number(raw.turns) || 0)),
    updatedAt,
  };
}

/** 云端会话映射缓存（只保存 ID/摘要，不保存提示词正文），落盘 0600。 */
export function createSessionCache({
  file = '',
  ttlMs = 30 * 60 * 1000,
  maxEntries = 512,
  now = Date.now,
} = {}) {
  const map = new Map();
  const ttl = Math.max(1, Number(ttlMs) || 30 * 60 * 1000);
  const max = Math.max(1, Number(maxEntries) || 512);
  const nowFn = typeof now === 'function' ? now : () => Date.now();

  function readDisk() {
    if (!file) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rawEntries = parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
      const ts = nowFn();
      for (const [key, raw] of Object.entries(rawEntries)) {
        const entry = normalizeSessionEntry(raw, ts, ttl);
        if (entry) map.set(key, entry);
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') { /* 损坏的缓存直接忽略，后续会覆盖写入 */ }
    }
  }

  function writeDisk() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const entries = Object.fromEntries(map.entries());
      const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(tmp, 0o600); } catch { /* ignore */ }
      fs.renameSync(tmp, file);
    } catch { /* 缓存落盘失败不影响请求主链路 */ }
  }

  function prune() {
    const ts = nowFn();
    for (const [key, entry] of map) {
      if (!entry || ts - entry.updatedAt > ttl) map.delete(key);
    }
    while (map.size > max) {
      let oldestKey = null;
      let oldestAt = Infinity;
      for (const [key, entry] of map) {
        if (entry.updatedAt < oldestAt) { oldestAt = entry.updatedAt; oldestKey = key; }
      }
      if (oldestKey === null) break;
      map.delete(oldestKey);
    }
  }

  readDisk();
  prune();

  return {
    get(key) {
      const k = sha256Hex(String(key || '').trim());
      if (!k) return null;
      prune();
      const entry = map.get(k);
      if (!entry) return null;
      const normalized = normalizeSessionEntry(entry, nowFn(), ttl);
      if (!normalized) { map.delete(k); return null; }
      return normalized;
    },
    set(key, entry) {
      const rawKey = String(key || '').trim();
      if (!rawKey) return null;
      const k = sha256Hex(rawKey);
      const ts = nowFn();
      const normalized = normalizeSessionEntry({ ...entry, updatedAt: ts }, ts, ttl);
      if (!normalized) return null;
      map.delete(k);
      map.set(k, normalized);
      prune();
      writeDisk();
      return normalized;
    },
    delete(key) {
      const k = sha256Hex(String(key || '').trim());
      if (!map.delete(k)) return false;
      writeDisk();
      return true;
    },
    clear() {
      map.clear();
      writeDisk();
    },
    size() { prune(); return map.size; },
  };
}

function continuationText({ deltaBlocks, reminder }) {
  const header = [
    '[SESSION CONTINUATION — SAME CLOUD CONVERSATION]',
    'The developer instructions and tool protocol established earlier in this conversation remain in force.',
    'Only the new block(s) below are new input. Act on them using the exact tool names defined earlier; do not repeat already completed steps.',
  ].join('\n');
  const parts = [header, ...deltaBlocks];
  if (reminder) parts.push(reminder);
  return parts.join('\n\n');
}

/**
 * 包在 cloudChat 外面：按会话键选择「续聊增量」或「全量新会话」，成功后记录云端会话 ID。
 * - 仅当同一账号、工具协议未变、历史块严格前缀增长时才续聊；
 * - 账号被切换、上下文被压缩/修改、协议变化或续聊失败时都会回退全量新会话。
 */
export function createSessionAwareChat({ baseChat, sessionCache, logger = console } = {}) {
  if (typeof baseChat !== 'function') throw new Error('createSessionAwareChat: baseChat is required');

  return async function sessionAwareChat(args = {}) {
    const {
      sessionKey, sessionBlocks, sessionProtocol, sessionReminder, ...baseArgs
    } = args;
    const blocks = Array.isArray(sessionBlocks) ? sessionBlocks : null;
    const hasBlocks = Boolean(blocks && blocks.length > 0);
    const accountId = String(args.accountId || '');
    const baseModel = String(args.model || '').trim();
    const model = args.memoryProfileKey ? `${baseModel}#ctx=${String(args.memoryProfileKey).trim()}` : baseModel;
    if (!sessionCache || !sessionKey || !accountId) {
      return baseChat(args);
    }

    const protocolDigest = sha256Hex(sessionProtocol || '');
    const fullHistoryDigest = hasBlocks ? hashPromptBlocks(blocks) : '';
    const prev = sessionCache.get(sessionKey);
    const targetProfile = String(baseArgs.accountIdentity?.profile || baseArgs.cfg?.profile || '').trim().toLowerCase();
    const prevProfile = String(prev?.profile || '').trim().toLowerCase();
    const sameMacFamily = ['mac', 'desktop-mac'].includes(prevProfile) && ['mac', 'desktop-mac'].includes(targetProfile);
    const profileCompatible = !prevProfile || !targetProfile || prevProfile === targetProfile || sameMacFamily;
    const canReuse = Boolean(
      hasBlocks
      && prev
      && prev.accountId === accountId
      && prev.model === model
      && profileCompatible
      && prev.conversationId
      && !prev.samantha
      && prev.protocolDigest === protocolDigest
      && prev.blockCount > 0
      && blocks.length > prev.blockCount
      && hashPromptBlocks(blocks.slice(0, prev.blockCount)) === prev.historyDigest
      && prev.historyDigest !== fullHistoryDigest
    );
    // samantha 普通聊天通道没有云端 conversation_id，只有本地 local_conversation_id；
    // 仍每轮发送完整上下文，但必须校验工具协议不变且历史是上一轮严格前缀增长：
    // 同一 sessionKey 被不同任务/分支复用（如弱会话键碰撞、Jarvis 并发分支、system/prompt 改写）时
    // 绝不能复用旧 local_conversation_id，否则上游会带着旧话题上下文串话。校验失败就开新本地会话。
    const strictPrefixGrowth = Boolean(
      hasBlocks
      && prev
      && prev.blockCount > 0
      && prev.historyDigest
      && blocks.length > prev.blockCount
      && hashPromptBlocks(blocks.slice(0, prev.blockCount)) === prev.historyDigest
      && prev.historyDigest !== fullHistoryDigest
    );
    const samanthaResume = Boolean(
      prev
      && prev.accountId === accountId
      && prev.model === model
      && profileCompatible
      && prev.samantha
      && prev.localConversationId
      && prev.protocolDigest === protocolDigest
      && strictPrefixGrowth
      && !canReuse
    );
    const deltaBlocks = canReuse ? blocks.slice(prev.blockCount) : [];
    const callArgs = canReuse
      ? {
          ...baseArgs,
          accountId,
          text: continuationText({ deltaBlocks, reminder: sessionReminder }),
          conversationId: prev.conversationId,
          ...(prev.profile ? { conversationProfile: prev.profile } : {}),
          ...(prev.sectionId ? { lastSectionId: prev.sectionId } : {}),
          ...(prev.lastMessageIndex != null ? { lastMessageIndex: prev.lastMessageIndex } : {}),
        }
      : (samanthaResume
        ? {
            ...baseArgs,
            accountId,
            localConversationId: prev.localConversationId,
            // 官方 transformMessageToSamanthaChatMessage: need_create_conversation = !!local_conversation_id
            needCreateConversation: true,
          }
        : baseArgs);

    let res;
    try {
      res = await baseChat(callArgs);
    } catch (err) {
      // 客户端主动断开（Codex 空闲超时/取消）时保留续聊游标：上游可能并未出错，下次请求无需整段重发。
      if ((canReuse || samanthaResume) && err?.code !== 'CLIENT_ABORTED') {
        try { sessionCache.delete(sessionKey); } catch { /* ignore */ }
        logger?.warn?.(`[gateway] session=${sha256Hex(sessionKey).slice(0, 8)} ${samanthaResume ? 'samantha local' : 'continuation'} failed; next request will start fresh: ${String(err?.message || err).slice(0, 160)}`);
      }
      throw err;
    }

    const meta = res?.meta && typeof res.meta === 'object' ? res.meta : {};
    if (looksLikeModelQueueNotice(res?.text ?? res?.brief ?? '')) {
      if (canReuse || samanthaResume) {
        try { sessionCache.delete(sessionKey); } catch { /* ignore */ }
      }
      return {
        ...res,
        meta: {
          ...meta,
          sessionReused: false,
          samanthaLocallyResumed: false,
          sessionDeltaBlocks: 0,
          sessionSentChars: String(callArgs.text || '').length,
          sessionFullChars: String(args.text || '').length,
        },
      };
    }
    const conversationId = String(meta.conversationId || '').trim();
    const localConversationId = String(meta.localConversationId || '').trim();
    const profile = String(meta.profile || '').trim();
    const isSamantha = meta.transport === 'samantha' || Boolean(localConversationId && !conversationId);
    if (isSamantha && localConversationId) {
      const prevTurns = prev && prev.accountId === accountId && prev.samantha ? Number(prev.turns) || 0 : 0;
      try {
        sessionCache.set(sessionKey, {
          accountId,
          model,
          profile: profile || prev?.profile || '',
          samantha: true,
          localConversationId,
          conversationId: '',
          sectionId: meta.sectionId || meta.lastSectionId || (samanthaResume ? prev.sectionId : '') || '0',
          lastMessageIndex: null,
          blockCount: hasBlocks ? blocks.length : 0,
          historyDigest: fullHistoryDigest,
          protocolDigest,
          turns: prevTurns + 1,
        });
      } catch (err) {
        logger?.warn?.(`[gateway] samantha session cache write failed: ${String(err?.message || err).slice(0, 120)}`);
      }
    } else if (conversationId) {
      const prevTurns = prev && prev.accountId === accountId ? Number(prev.turns) || 0 : 0;
      const sectionId = meta.sectionId || meta.lastSectionId || (canReuse ? prev.sectionId : '') || '';
      const lastMessageIndex = meta.lastMessageIndex != null
        ? meta.lastMessageIndex
        : (canReuse ? prev.lastMessageIndex : null);
      try {
        sessionCache.set(sessionKey, {
          accountId,
          model,
          profile: profile || prev?.profile || '',
          conversationId,
          sectionId,
          lastMessageIndex,
          blockCount: blocks.length,
          historyDigest: fullHistoryDigest,
          protocolDigest,
          turns: prevTurns + 1,
        });
      } catch (err) {
        logger?.warn?.(`[gateway] session cache write failed: ${String(err?.message || err).slice(0, 120)}`);
      }
    }
    return {
      ...res,
      meta: {
        ...meta,
        sessionReused: canReuse,
        samanthaLocallyResumed: samanthaResume,
        sessionDeltaBlocks: deltaBlocks.length,
        sessionSentChars: String(callArgs.text || '').length,
        sessionFullChars: String(args.text || '').length,
      },
    };
  };
}