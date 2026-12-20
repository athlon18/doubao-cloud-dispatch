// 本地会话状态：CLI 自动保存 conversationId / sectionId / lastMessageIndex，
// 续聊时由 CLI 自己取参数，调用方不需要再手传 section / last-index。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function defaultStateFile(env = process.env) {
  return env.DCD_STATE_FILE || path.join(os.homedir(), '.config', 'doubao-cloud-dispatch', 'sessions.json');
}

function emptyState() {
  return { version: 1, seq: 0, lastConversationId: '', sessions: {} };
}

export function loadState(file = defaultStateFile()) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.sessions !== 'object' || parsed.sessions === null) {
      throw new Error('sessions state format invalid');
    }
    return {
      version: parsed.version || 1,
      seq: Number(parsed.seq) || 0,
      lastConversationId: String(parsed.lastConversationId || ''),
      sessions: parsed.sessions,
    };
  } catch (e) {
    if (e?.code === 'ENOENT') return emptyState();
    throw new Error(`无法读取会话状态 ${file}: ${e.message}`);
  }
}

export function saveState(state, file = defaultStateFile()) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  return file;
}

/** 将本轮派单结果写入会话状态，返回保存后的 session 记录 */
export function rememberDispatch(result, { file = defaultStateFile(), prompt = '', deviceId, appId, modelItemKey } = {}) {
  if (!result?.conversationId) throw new Error('rememberDispatch: result.conversationId missing');
  const state = loadState(file);
  const id = String(result.conversationId);
  const prev = state.sessions[id] || {};
  const sectionId = String(result.sectionId || prev.sectionId || '');
  const lastMessageIndex = result.lastMessageIndex != null && Number.isFinite(Number(result.lastMessageIndex))
    ? Number(result.lastMessageIndex)
    : prev.lastMessageIndex;
  if (lastMessageIndex == null) throw new Error('rememberDispatch: result.lastMessageIndex missing');
  const now = new Date().toISOString();
  state.seq = (Number(state.seq) || 0) + 1;
  const session = {
    ...prev,
    conversationId: id,
    sectionId,
    lastMessageIndex,
    title: prev.title || String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    deviceId: deviceId != null ? String(deviceId) : (prev.deviceId || ''),
    appId: appId != null ? String(appId) : (prev.appId || ''),
    modelItemKey: modelItemKey || prev.modelItemKey || '',
    createdAt: prev.createdAt || now,
    updatedAt: now,
    seq: state.seq,
    turns: (prev.turns || 0) + 1,
  };
  state.sessions[id] = session;
  state.lastConversationId = id;
  saveState(state, file);
  return session;
}

/** 解析 -c：支持具体 id，也支持 "last" 取最近一次会话 */
export function resolveSession(idOrLast, file = defaultStateFile()) {
  const state = loadState(file);
  const want = String(idOrLast || '').trim();
  const key = !want || want === 'last' ? state.lastConversationId : want;
  if (!key) return null;
  const s = state.sessions[key];
  if (!s) return null;
  return { ...s };
}

export function listSessions(file = defaultStateFile()) {
  const state = loadState(file);
  return Object.values(state.sessions).sort((a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}