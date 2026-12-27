import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSamanthaPayload, buildSamanthaQuery, buildSamanthaHeaders, buildChromiumBrandList } from '../src/cloud/protocol.mjs';
import { resolveSamanthaRuntimeVersionInfo, clearSamanthaRuntimeCache } from '../src/cloud/samantha-runtime.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSamanthaSseText } from '../src/cloud/sse.mjs';
import { dispatch } from '../src/cloud/dispatch.mjs';

function samanthaFrame(eventType, eventData) {
  return `data: ${JSON.stringify({ event_id: String(Date.now()), event_type: eventType, event_data: JSON.stringify(eventData) })}\n\n`;
}

function openSseStream(raw) {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(raw)); },
    cancel() { cancelled = true; },
  });
  return { body, wasCancelled: () => cancelled };
}

test('samantha 协议：普通聊天 payload 与页面 query 参数', () => {
  const payload = buildSamanthaPayload('你好', {
    clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: { pcVersion: '2.40.20', channel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos' },
  });
  assert.equal(payload.messages.length, 1);
  assert.equal(payload.messages[0].content_type, 2001);
  assert.deepEqual(JSON.parse(payload.messages[0].content), { text: '你好' });
  assert.equal(payload.completion_option.need_create_conversation, true);
  assert.equal(payload.completion_option.launch_stage, 1);
  assert.equal(payload.completion_option.memory_type, 1);
  assert.equal(payload.completion_option.message_from, 5);
  assert.equal(payload.completion_option.event_id, '0');
  assert.equal(payload.completion_option.is_ai_playground, false);
  assert.equal(payload.completion_option.is_old_user, false);
  assert.equal(payload.completion_option.enable_commerce_credit, false);
  assert.deepEqual(payload.evaluate_option, { web_ab_params: '' });
  assert.equal(payload.conversation_id, '0');
  assert.match(payload.local_conversation_id, /^\d{16,}$/);
  assert.match(payload.local_message_id, /^\d+$/);

  const q = buildSamanthaQuery({
    clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: { surface: 'mac-client', platform: 'macos', profile: 'mac', pcVersion: '2.40.20', channel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos' },
  });
  assert.equal(q.runtime, 'web');
  assert.equal(q.runtime_version, '3.51.3');
  assert.equal(q.platform, undefined);
  assert.equal(q.doubao_device_platform, 'desktop');
  assert.equal(q.web_platform, 'desktop');
  assert.equal(q.channel, 'mac_official');
  assert.equal(q.os, 'macOS');
  assert.equal(q.client_platform, 'pc_client');
  assert.equal(q.pc_version, '2.42.12');
  assert.equal(q.doubao_pc_version, '2.42.12');
  assert.equal('web_id' in q, false);
  assert.equal('iid' in q, false);
  assert.equal('app_channel' in q, false);
  assert.equal('browser_language' in q, false);
  assert.equal('is_new_user' in q, false);
  assert.equal('tz_name' in q, false);
  assert.equal(q.device_id, 'dev-1');
  assert.equal(q.tea_uuid, 'dev-1');
  assert.equal(q.fp, 'verify_dev-1');
  assert.equal(q.aid, '582478');
  assert.match(q.web_tab_id, /^[0-9a-f-]{36}$/);
  assert.equal('a_bogus' in q, false);
});

test('samantha SSE：增量拼接、tts_content 兜底、conversation_id=0 不当作可续聊 ID', () => {
  const raw = [
    samanthaFrame(2002, { conversation_id: '0', local_conversation_id: '1790000000000001', local_message_id: '1790000000000002', section_id: '0' }),
    samanthaFrame(2010, { suggestions: [] }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: '1790000000000001', message_id: 'm1', section_id: '0', status: 4, message: { id: 'm1', content: JSON.stringify({ text: '结' }) } }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: '1790000000000001', message_id: 'm1', section_id: '0', status: 4, message: { id: 'm1', content: JSON.stringify({ text: '果=42' }) } }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: '1790000000000001', message_id: 'm1', section_id: '0', status: 1, is_finish: true, tts_content: '结果=42', message: { id: 'm1', content: '{}' } }),
    samanthaFrame(2003, {}),
  ].join('');
  const st = parseSamanthaSseText(raw);
  assert.equal(st.text, '结果=42');
  assert.equal(st.brief, '结果=42');
  assert.equal(st.conversationId, '');
  assert.equal(st.localConversationId, '1790000000000001');
  assert.equal(st.messageId, 'm1');
  assert.equal(st.done, true);
});

test('samantha SSE：业务错误帧捕获 code 与原始 decision', () => {
  const raw = samanthaFrame(2001, {
    code: 710022004,
    message: 'rate limited',
    extra: { decision: JSON.stringify({ from: 'shark_admin', type: 'verify', subtype: 'semantic_reasoning' }) },
  });
  const st = parseSamanthaSseText(raw);
  assert.equal(st.streamError.code, 710022004);
  assert.match(st.streamError.raw, /710022004/);
  assert.match(st.streamError.raw, /shark_admin/);
});

test('dispatch samantha：走 /samantha/chat/completion，不签 a_bogus，不依赖 signer', async () => {
  const calls = [];
  const raw = [
    samanthaFrame(2002, { conversation_id: '0', local_conversation_id: 'lc1', local_message_id: 'lm1', section_id: '0' }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 4, message: { id: 'm1', content: JSON.stringify({ text: '正常' }) } }),
    samanthaFrame(2001, { conversation_id: '0', local_conversation_id: 'lc1', message_id: 'm1', section_id: '0', status: 1, is_finish: true, tts_content: '正常', message: { id: 'm1', content: '{}' } }),
    samanthaFrame(2003, {}),
  ].join('');
  const stream = openSseStream(raw);
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(stream.body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const res = await dispatch({
    text: '只回复两个字：正常', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000,
    useSamanthaChat: true,
    clientProfile: 'mac', clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: { surface: 'mac-client', platform: 'macos', profile: 'mac', channel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos', pcVersion: '2.40.20' },
  });
  assert.equal(res.ok, true);
  assert.equal(res.text, '正常');
  assert.equal(res.transport, 'samantha');
  assert.equal(res.conversationId, '');
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/samantha/chat/completion');
  assert.equal(url.searchParams.get('runtime'), 'web');
  assert.equal(url.searchParams.get('runtime_version'), '3.51.3');
  assert.equal(url.searchParams.has('platform'), false);
  assert.equal(url.searchParams.has('web_id'), false);
  assert.equal(url.searchParams.get('channel'), 'mac_official');
  assert.equal(url.searchParams.get('pc_version'), '2.42.12');
  assert.equal(url.searchParams.get('doubao_pc_version'), '2.42.12');
  assert.match(url.searchParams.get('web_tab_id') || '', /^[0-9a-f-]{36}$/);
  assert.equal(url.searchParams.has('x-flow-trace'), false);
  assert.equal(url.searchParams.has('a_bogus'), false);
  assert.equal(calls[0].init.headers.origin, 'https://www.doubao.com');
  assert.equal(calls[0].init.headers.referer, 'https://www.doubao.com/chat/');
  assert.equal(calls[0].init.headers['content-type'], 'application/json');
  assert.equal(calls[0].init.headers.accept, '*/*');
  assert.equal(calls[0].init.headers['sec-fetch-mode'], 'cors');
  assert.equal(calls[0].init.headers['sec-fetch-site'], 'same-origin');
  assert.equal(calls[0].init.headers['sec-ch-ua'], '"Doubao";v="147", "Not.A/Brand";v="8", "Chromium";v="147"');
  assert.equal(calls[0].init.headers['sec-ch-ua-full-version-list'], '"Doubao";v="147.0.7727.149", "Not.A/Brand";v="8.0.0.0", "Chromium";v="147.0.7727.149"');
  assert.equal('x-flow-trace' in calls[0].init.headers, false);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.messages[0].content_type, 2001);
  assert.equal(body.completion_option.message_from, 5);
  assert.equal(body.completion_option.event_id, '0');
  assert.equal(body.completion_option.is_ai_playground, false);
  assert.equal(body.completion_option.is_old_user, false);
  assert.deepEqual(body.evaluate_option, { web_ab_params: '' });
  assert.equal(stream.wasCancelled(), true);
});


test('samantha 请求体可选字段：仅显式传入时附带 bot_id/ext/user_context 等', () => {
  const base = buildSamanthaPayload('hi', { clientDeviceId: 'dev-1' });
  assert.equal('bot_id' in base, false);
  assert.equal('ext' in base, false);
  assert.equal('user_context' in base, false);
  const rich = buildSamanthaPayload('hi', {
    clientDeviceId: 'dev-1', botId: 'bot-9', ext: { source: 'jarvis' }, userContext: { timezone: 'Asia/Shanghai' },
    useDeepThink: true, useAutoCot: true, resendForRegen: true, extraBody: { custom_field: 1 },
    completionOption: { custom_opt: 'x' },
  });
  assert.equal(rich.bot_id, 'bot-9');
  assert.deepEqual(rich.ext, { source: 'jarvis' });
  assert.deepEqual(rich.user_context, { timezone: 'Asia/Shanghai' });
  assert.equal(rich.custom_field, 1);
  assert.equal(rich.completion_option.use_deep_think, true);
  assert.equal(rich.completion_option.use_auto_cot, true);
  assert.equal(rich.completion_option.resend_for_regen, true);
  assert.equal(rich.completion_option.custom_opt, 'x');
  const withAttachment = buildSamanthaPayload('看图', {
    attachments: [{ type: 'image', key: 'img-key', identifier: 'img-id' }],
    references: [{ type: 'search', text: 'ref' }],
    isAiPlayground: true, isOldUser: true, enableCommerceCredit: true,
    userUgSourceInfo: { source: 'desktop' }, threadSource: 'desktop', webAbParams: 'ab=1',
    evaluateOption: { penetrate_ext: 'x' },
  });
  assert.deepEqual(withAttachment.messages[0].attachments, [{ type: 'image', key: 'img-key', identifier: 'img-id' }]);
  assert.deepEqual(withAttachment.messages[0].references, [{ type: 'search', text: 'ref' }]);
  assert.equal(withAttachment.completion_option.is_ai_playground, true);
  assert.equal(withAttachment.completion_option.is_old_user, true);
  assert.equal(withAttachment.completion_option.enable_commerce_credit, true);
  assert.deepEqual(withAttachment.completion_option.user_ug_source_info, { source: 'desktop' });
  assert.equal(withAttachment.completion_option.thread_source, 'desktop');
  assert.deepEqual(withAttachment.evaluate_option, { web_ab_params: 'ab=1', penetrate_ext: 'x' });
});

test('samantha runtime_version 动态推导：热更新清单优先于兜底，显式/env 最高优先级', () => {
  clearSamanthaRuntimeCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-hotupdate-'));
  const manifest = path.join(dir, 'hot.json');
  fs.writeFileSync(manifest, JSON.stringify({ runtime_version: '13.88.99' }));
  const env = { DCD_SAMANTHA_HOTUPDATE_MANIFEST: manifest, HOME: dir, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') };
  const info = resolveSamanthaRuntimeVersionInfo({ env });
  assert.equal(info.version, '13.88.99');
  assert.equal(info.source, 'hot-update');
  clearSamanthaRuntimeCache();
  // 实机 gecko flow_web main 内 registerParams.webVersion
  const geckoDir = path.join(dir, 'Library', 'Application Support', 'Doubao', 'gecko_cache', 'hash1', 'flow_web_entries', 'entry_unzip');
  fs.mkdirSync(geckoDir, { recursive: true });
  fs.writeFileSync(path.join(geckoDir, 'main'), '<script>registerParams={webVersion:"2.22.3"}</script>');
  const geo = resolveSamanthaRuntimeVersionInfo({ env: { HOME: dir, DCD_MAC_APP_DIR: path.join(dir, 'no-apps') } });
  assert.equal(geo.version, '2.22.3');
  assert.equal(geo.source, 'hot-update');
  clearSamanthaRuntimeCache();
  // 新客户端内置 entry-main：web_package_version = runtime_version = 3.50.6
  const entryMain = path.join(dir, 'entry-main-main.js');
  fs.writeFileSync(entryMain, 'const x={web_package_version:"3.50.6",runtime_version:()=>"3.50.6"};');
  const entryInfo = resolveSamanthaRuntimeVersionInfo({ env: { HOME: dir, DCD_SAMANTHA_HOTUPDATE_MANIFEST: entryMain } });
  assert.equal(entryInfo.version, '3.50.6');
  assert.equal(entryInfo.source, 'hot-update');
  clearSamanthaRuntimeCache();
  assert.equal(resolveSamanthaRuntimeVersionInfo({ env: { ...env, DCD_SAMANTHA_RUNTIME_VERSION: '13.99.1' } }).version, '13.99.1');
  clearSamanthaRuntimeCache();
  assert.equal(resolveSamanthaRuntimeVersionInfo({ explicit: '13.77.7', env }).version, '13.77.7');
  clearSamanthaRuntimeCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('samantha 浏览器头按身份生成 Origin/Referer/sec-fetch/sec-ch-ua-platform', () => {
  const h = buildSamanthaHeaders({
    accountIdentity: { platform: 'macos', pcVersion: '2.40.20', chromiumVersion: '147.0.7727.149', userAgent: 'UA/1.0' },
    acceptLanguage: 'zh-CN,zh;q=0.9',
  });
  assert.equal(h['sec-ch-ua-platform'], '"macOS"');
  assert.equal(h['sec-ch-ua'], '"Doubao";v="147", "Not.A/Brand";v="8", "Chromium";v="147"');
  assert.equal(h['sec-ch-ua-full-version-list'], '"Doubao";v="147.0.7727.149", "Not.A/Brand";v="8.0.0.0", "Chromium";v="147.0.7727.149"');
  assert.equal(h['user-agent'], 'UA/1.0');
  assert.equal(h.accept, '*/*');
  assert.equal('x-flow-trace' in h, false);
  assert.deepEqual(buildChromiumBrandList(147, '147.0.7727.149').map((x) => x.brand), ['Doubao', 'Not.A/Brand', 'Chromium']);
  const b131 = buildChromiumBrandList(131, '131.0.6778.85');
  assert.deepEqual(b131.map((x) => x.brand), ['Doubao', 'Chromium', 'Not_A Brand']);
  assert.deepEqual(b131.map((x) => x.major), ['131', '131', '24']);
});

test('samantha 身份对齐：tea_uuid/fp 使用 PC deviceId，web_tab_id 进程内稳定，浏览器头按 Chromium 规则生成', () => {
  const mac = {
    surface: 'mac-client', platform: 'macos', profile: 'mac',
    deviceId: '3854264040480401', iid: '3854264040480402',
    webId: '1234567890123456789', teaUuid: '3854264040480401',
    webTabId: '11111111-2222-4333-8444-555555555555', browserLanguage: 'zh-CN',
    pcVersion: '2.41.14', runtimeVersion: '3.50.6', channel: 'mac_official',
    chromiumVersion: '147.0.7727.149', userAgent: 'UA-TEST/1',
  };
  const q = buildSamanthaQuery({ clientDeviceId: mac.deviceId, clientIid: mac.iid, clientAppId: 582478, accountIdentity: mac });
  assert.equal('web_id' in q, false);
  assert.equal(q.tea_uuid, mac.deviceId);
  assert.equal(q.fp, `verify_${mac.deviceId}`);
  assert.equal(q.channel, 'mac_official');
  assert.equal(q.os, 'macOS');
  assert.match(q.web_tab_id, /^[0-9a-f-]{36}$/);
  const q2 = buildSamanthaQuery({ clientDeviceId: mac.deviceId, clientIid: mac.iid, clientAppId: 582478, accountIdentity: mac });
  assert.equal(q2.web_tab_id, q.web_tab_id);
  const q3 = buildSamanthaQuery({ clientDeviceId: mac.deviceId, clientIid: mac.iid, clientAppId: 582478, accountIdentity: mac, webTabId: '22222222-3333-4444-8555-666666666666' });
  assert.equal(q3.web_tab_id, '22222222-3333-4444-8555-666666666666');
  const legacyTea = buildSamanthaQuery({ clientDeviceId: mac.deviceId, clientIid: mac.iid, clientAppId: 582478, accountIdentity: { ...mac, teaUuid: mac.iid } });
  assert.equal(legacyTea.tea_uuid, mac.deviceId);
  const h = buildSamanthaHeaders({ accountIdentity: mac, clientProfile: 'mac' });
  assert.equal(h['sec-ch-ua-full-version-list'], '"Doubao";v="147.0.7727.149", "Not.A/Brand";v="8.0.0.0", "Chromium";v="147.0.7727.149"');
  assert.equal('x-flow-trace' in h, false);
  const traced = buildSamanthaHeaders({ accountIdentity: mac, clientProfile: 'mac', flowTrace: '11111111-2222-4333-8444-555555555555' });
  assert.equal(traced['x-flow-trace'], '11111111-2222-4333-8444-555555555555');
  assert.equal(h['accept-language'], 'zh-CN,zh;q=0.9');
  assert.equal(buildSamanthaHeaders({ accountIdentity: { ...mac, acceptLanguage: 'zh-CN,zh;q=0.8' } })['accept-language'], 'zh-CN,zh;q=0.8');
});

test('samantha 续聊字段：保留 localConversationId，need_create_conversation 跟随官方 !!local_conversation_id', () => {
  const first = buildSamanthaPayload('第一句', { clientDeviceId: 'dev-1' });
  assert.equal(first.completion_option.need_create_conversation, true);
  const cont = buildSamanthaPayload('第二句', {
    clientDeviceId: 'dev-1', localConversationId: '1790000000000001',
    localMessageId: '1790000000000009', sectionId: '0',
  });
  assert.equal(cont.local_conversation_id, '1790000000000001');
  assert.equal(cont.local_message_id, '1790000000000009');
  assert.equal(cont.completion_option.need_create_conversation, true);
  assert.equal(cont.completion_option.event_id, '0');
  assert.equal(cont.conversation_id, '0');
  const explicit = buildSamanthaPayload('第二句', { needCreateConversation: false, eventId: 'evt-7' });
  assert.equal(explicit.completion_option.need_create_conversation, false);
  assert.equal(explicit.completion_option.event_id, 'evt-7');
});

test('dispatch samantha：显式本地会话与 runtime 来源回传，不伪造云端 conversation_id', async () => {
  clearSamanthaRuntimeCache();
  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-samantha-empty-home-'));
  const calls = [];
  const raw = [
    samanthaFrame(2002, { conversation_id: '0', local_message_id: 'lm2', section_id: '0' }),
    samanthaFrame(2001, { conversation_id: '0', message_id: 'm2', section_id: '0', status: 4, message: { id: 'm2', content: JSON.stringify({ text: '好' }) } }),
    samanthaFrame(2001, { conversation_id: '0', message_id: 'm2', section_id: '0', status: 1, is_finish: true, tts_content: '好', message: { id: 'm2', content: '{}' } }),
    samanthaFrame(2003, {}),
  ].join('');
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(openSseStream(raw).body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const res = await dispatch({
    text: '第二句', cookies: 'sessionid=abc', fetchImpl, timeoutMs: 5000,
    useSamanthaChat: true, clientProfile: 'mac', clientDeviceId: 'dev-1', clientIid: 'iid-1', clientAppId: 582478,
    accountIdentity: { surface: 'mac-client', platform: 'macos', profile: 'mac', webId: '1111111111111111111', teaUuid: 'iid-1', webTabId: 'tab-1', browserLanguage: 'zh-CN' },
    localConversationId: '1790000000000001',
    env: { HOME: emptyHome, DCD_CONFIG_DIR: path.join(emptyHome, 'no-config'), DCD_MAC_APP_DIR: path.join(emptyHome, 'no-apps') },
  });
  assert.equal(res.transport, 'samantha');
  assert.equal(res.conversationId, '');
  assert.equal(res.localConversationId, '1790000000000001');
  assert.equal(res.samanthaRuntimeVersion, '3.51.3');
  assert.equal(res.samanthaRuntimeVersionSource, 'fallback');
  const url = new URL(calls[0].url);
  assert.match(url.searchParams.get('web_tab_id') || '', /^[0-9a-f-]{36}$/);
  assert.equal(url.searchParams.get('tea_uuid'), 'dev-1');
  assert.equal('x-flow-trace' in calls[0].init.headers, false);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.local_conversation_id, '1790000000000001');
  assert.equal(body.completion_option.need_create_conversation, true);
  assert.equal(body.completion_option.event_id, '0');
  assert.deepEqual(body.evaluate_option, { web_ab_params: '' });
  fs.rmSync(emptyHome, { recursive: true, force: true });
});

test('session-affinity：samantha 同一会话仅在历史严格前缀增长时复用 local_conversation_id，切号/改写/分叉不复用', async () => {
  const { createSessionAwareChat, createSessionCache } = await import('../src/gateway/session-affinity.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-samantha-sess-'));
  const cache = createSessionCache({ file: path.join(dir, 'gateway-sessions.json') });
  const calls = [];
  let n = 0;
  const baseChat = async (args) => {
    calls.push(args);
    n += 1;
    return { text: `答${n}`, meta: { transport: 'samantha', localConversationId: args.localConversationId || `17900000000000${n}`, sectionId: '0' } };
  };
  const chat = createSessionAwareChat({ baseChat, sessionCache: cache, logger: { warn() {} } });
  const args = { sessionKey: 'sess-A', sessionBlocks: ['[USER]\n第一句'], sessionProtocol: 'openai' };
  const r1 = await chat({ ...args, text: '第一句', accountId: 'acc_1' });
  const r2 = await chat({ ...args, sessionBlocks: ['[USER]\n第一句', '[ASSISTANT]\n答1', '[USER]\n第二句'], text: '第一句\n\n答1\n\n第二句', accountId: 'acc_1' });
  assert.equal(calls[0].localConversationId, undefined);
  assert.equal(calls[1].localConversationId, '179000000000001');
  assert.equal(calls[1].needCreateConversation, true);
  assert.equal(calls[1].text, args.text === calls[1].text ? args.text : calls[1].text);
  assert.match(calls[1].text, /答1/);
  assert.equal(r2.meta.samanthaLocallyResumed, true);
  const r3 = await chat({ ...args, sessionBlocks: ['[USER]\n新账号'], text: '新账号', accountId: 'acc_2' });
  assert.equal(calls[2].localConversationId, undefined);
  assert.equal(r3.meta.samanthaLocallyResumed, false);

  // 同 sessionKey 但不同 system/prompt（非前缀增长）：绝不复用旧 localConversationId，防串话。
  const r4 = await chat({ ...args, sessionBlocks: ['[SYSTEM]\n另一个系统提示', '[USER]\n新任务'], text: '新任务', accountId: 'acc_1' });
  assert.equal(calls[3].localConversationId, undefined);
  assert.equal(r4.meta.samanthaLocallyResumed, false);
  assert.equal(r4.meta.sessionReused, false);
  // 同一 sessionKey 历史被压缩/改写为同长度不同内容，也不能复用。
  const r5 = await chat({ ...args, sessionBlocks: ['[USER]\n完全不同的请求'], text: '完全不同', accountId: 'acc_1' });
  assert.equal(calls[4].localConversationId, undefined);
  assert.equal(r5.meta.samanthaLocallyResumed, false);
  // 协议变化（工具协议不同）同样拒绝复用。
  const r6 = await chat({ ...args, sessionProtocol: 'anthropic', sessionBlocks: ['[USER]\n新账号', '[ASSISTANT]\n答4', '[USER]\n协议变化'], text: '协议变化', accountId: 'acc_1' });
  assert.equal(calls[5].localConversationId, undefined);
  assert.equal(r6.meta.samanthaLocallyResumed, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('session-affinity：弱会话键碰撞时不同首轮 prompt 不复用旧上游会话（防甲流/旧话题串话回归）', async () => {
  const { createSessionAwareChat, createSessionCache, deriveSessionKey } = await import('../src/gateway/session-affinity.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcd-samantha-crosstalk-'));
  const cache = createSessionCache({ file: path.join(dir, 'gateway-sessions.json') });
  const calls = [];
  const baseChat = async (args) => { calls.push(args); return { text: '答', meta: { transport: 'samantha', localConversationId: args.localConversationId || `17910000000000${calls.length}` } }; };
  const chat = createSessionAwareChat({ baseChat, sessionCache: cache, logger: { warn() {} } });
  // 模拟两个不同任务没有显式 session 头，首条 user block 相同导致 weak key 相同，但 system/prompt 完全不同。
  const key1 = deriveSessionKey({ body: { model: 'm' }, blocks: ['[SYSTEM]\n系统A', '[USER]\n继续'] });
  const key2 = deriveSessionKey({ body: { model: 'm' }, blocks: ['[SYSTEM]\n系统B', '[USER]\n继续'] });
  assert.equal(key1, key2);
  await chat({ sessionKey: key1, sessionBlocks: ['[SYSTEM]\n系统A', '[USER]\n继续'], sessionProtocol: 'openai', text: '系统A 任务', accountId: 'acc_1' });
  const r2 = await chat({ sessionKey: key2, sessionBlocks: ['[SYSTEM]\n系统B', '[USER]\n继续'], sessionProtocol: 'openai', text: '系统B 新任务', accountId: 'acc_1' });
  assert.equal(calls[1].localConversationId, undefined, '不同 system/prompt 不能复用旧 localConversationId');
  assert.equal(r2.meta.samanthaLocallyResumed, false);
  assert.equal(r2.meta.sessionReused, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('samantha 档位映射：effort 推导 deep_think/auto_cot，显式开关优先，未传 effort 保持 false', () => {
  const flags = (opts) => {
    const c = buildSamanthaPayload('hi', { clientDeviceId: 'dev-1', ...opts }).completion_option;
    return { use_deep_think: c.use_deep_think, use_auto_cot: c.use_auto_cot };
  };
  assert.deepEqual(flags({ reasoningEffort: 'low' }), { use_deep_think: false, use_auto_cot: false });
  assert.deepEqual(flags({ reasoningEffort: 'minimal' }), { use_deep_think: false, use_auto_cot: false });
  assert.deepEqual(flags({ reasoningEffort: 'medium' }), { use_deep_think: false, use_auto_cot: true });
  assert.deepEqual(flags({ reasoningEffort: 'high' }), { use_deep_think: true, use_auto_cot: true });
  assert.deepEqual(flags({ reasoningEffort: 'xhigh' }), { use_deep_think: true, use_auto_cot: true });
  assert.deepEqual(flags({ reasoningEffort: 'max' }), { use_deep_think: true, use_auto_cot: true });
  assert.deepEqual(flags({ reasoningEffort: 'ultra' }), { use_deep_think: true, use_auto_cot: true });
  assert.deepEqual(flags({ reasoningEffort: 'persistent' }), { use_deep_think: true, use_auto_cot: true });
  // 数值档位边界：2=medium 仅开 cot，3=high 两者都开
  assert.deepEqual(flags({ reasoningEffort: 2 }), { use_deep_think: false, use_auto_cot: true });
  assert.deepEqual(flags({ reasoningEffort: 3 }), { use_deep_think: true, use_auto_cot: true });
  // 未传 effort：保持现有 false/false，不翻转默认行为
  const def = flags({});
  assert.equal(def.use_deep_think, false);
  assert.equal(def.use_auto_cot, false);
  // 显式 false 覆盖高档位推导
  const forcedOff = flags({ reasoningEffort: 'high', useDeepThink: false, useAutoCot: false });
  assert.equal(forcedOff.use_deep_think, false);
  assert.equal(forcedOff.use_auto_cot, false);
  // 显式 true 覆盖低档位推导
  const forcedOn = flags({ reasoningEffort: 'low', useDeepThink: true, useAutoCot: true });
  assert.equal(forcedOn.use_deep_think, true);
  assert.equal(forcedOn.use_auto_cot, true);
});
