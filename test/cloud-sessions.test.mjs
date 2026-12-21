import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadState, saveState, rememberDispatch, resolveSession, listSessions } from '../src/cloud/sessions.mjs';

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-sessions-'));
  return path.join(dir, 'sessions.json');
}

test('新建会话后记住 conversationId/sectionId/lastMessageIndex，并支持 last 解析', () => {
  const file = tmpFile();
  const s = rememberDispatch({
    conversationId: 'c1', sectionId: 's1', lastMessageIndex: 12,
  }, { file, prompt: '第一轮任务', deviceId: 'dev', appId: '1072024', modelItemKey: 'm1' });
  assert.equal(s.conversationId, 'c1');
  assert.equal(s.sectionId, 's1');
  assert.equal(s.lastMessageIndex, 12);
  assert.equal(s.turns, 1);

  const last = resolveSession('last', file);
  assert.equal(last.conversationId, 'c1');
  assert.equal(last.lastMessageIndex, 12);
  assert.equal(resolveSession('c1', file).sectionId, 's1');
  assert.equal(resolveSession('missing', file), null);
});

test('续聊后自动更新 lastMessageIndex 和 turns', () => {
  const file = tmpFile();
  rememberDispatch({ conversationId: 'c1', sectionId: 's1', lastMessageIndex: 12 }, { file, prompt: '第一轮' });
  rememberDispatch({ conversationId: 'c1', sectionId: 's1', lastMessageIndex: 14 }, { file, prompt: '第二轮' });
  const s = resolveSession('last', file);
  assert.equal(s.lastMessageIndex, 14);
  assert.equal(s.turns, 2);
  assert.equal(s.title, '第一轮');
});

test('多个会话按更新时间排序，lastConversationId 指向最近会话', () => {
  const file = tmpFile();
  rememberDispatch({ conversationId: 'c1', sectionId: 's1', lastMessageIndex: 2 }, { file, prompt: 'a' });
  rememberDispatch({ conversationId: 'c2', sectionId: 's2', lastMessageIndex: 4 }, { file, prompt: 'b' });
  const list = listSessions(file);
  assert.equal(list.length, 2);
  assert.equal(list[0].conversationId, 'c2');
  assert.equal(resolveSession('last', file).conversationId, 'c2');
  assert.equal(process.platform === 'win32' ? 0o600 : (fs.statSync(file).mode & 0o777), 0o600);
});

test('旧状态文件或缺失文件可读，损坏状态报错', () => {
  const file = tmpFile();
  assert.deepEqual(loadState(file), { version: 1, seq: 0, lastConversationId: '', sessions: {} });
  fs.writeFileSync(file, '{bad');
  assert.throws(() => loadState(file), /无法读取会话状态/);
});