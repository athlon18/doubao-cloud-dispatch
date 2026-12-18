import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, buildQuery, resolveTarget } from '../src/protocol.mjs';
import { parseCookieText, normalizeCookieInput } from '../src/cookies.mjs';

test('buildPayload: 新会话结构与目标设备字段', () => {
  const p = buildPayload('跑一下 hostname', {});
  const meta = p.client_meta;
  assert.match(meta.local_conversation_id, /^local_\d+$/);
  assert.equal(meta.conversation_id, '');
  assert.equal(meta.last_section_id, '');
  assert.equal(meta.last_message_index, null);
  assert.equal(meta.bot_id, '7338286299411103781');
  assert.equal(p.option.need_create_conversation, true);
  assert.equal(p.ext.sub_conv_firstmet_type, '1');
  assert.equal(p.ext.fp, 'verify_3854264040480409');
  assert.equal(p.messages.length, 1);
  const msg = p.messages[0];
  assert.equal(msg.content_block[0].block_type, 10000);
  assert.equal(msg.content_block[0].content.text_block.text, '跑一下 hostname');
  assert.equal(msg.content_block[0].block_id.length, 36);

  const gtp = p.option.general_task_param;
  assert.equal(p.option.general_task_param, gtp);
  assert.equal(p.ext.general_task_param, JSON.stringify(gtp));
  assert.equal(gtp.agent_task_param.selected_device_id, '2108185145512795');
  assert.equal(gtp.agent_task_param.selected_app_id, '1072024');
  assert.equal(gtp.agent_task_param.local_device_id, '3854264040480409');
  assert.equal(gtp.agent_task_param.local_app_id, '582478');
  assert.deepEqual(gtp.thread_local_message_id, [msg.local_message_id]);
  const tip = JSON.parse(gtp.task_input_json);
  assert.deepEqual(tip.selected_device, { app_id: 1072024, device_id: '2108185145512795', device_class: 2 });
  assert.equal(p.option.sse_recv_event_options.support_chunk_delta, true);
  assert.equal(p.option.model_config.model_item_key, 'person-deepseek-v4-1-flash-261017');
  assert.equal(p.option.aggregate_params.mode_id, '3');
});

test('buildPayload: 每次调用生成唯一 ID，且自定义目标生效', () => {
  const a = buildPayload('a', {});
  const b = buildPayload('a', {});
  assert.notEqual(a.messages[0].local_message_id, b.messages[0].local_message_id);
  assert.notEqual(a.messages[0].content_block[0].block_id, b.messages[0].content_block[0].block_id);
  assert.notEqual(a.option.unique_key, b.option.unique_key);
  assert.notEqual(a.option.general_task_param.client_option.sandbox_id, b.option.general_task_param.client_option.sandbox_id);
  const c = buildPayload('a', { selectedDeviceId: '850389825762144', selectedAppId: 582478 });
  assert.equal(c.option.general_task_param.agent_task_param.selected_device_id, '850389825762144');
  assert.equal(JSON.parse(c.option.general_task_param.task_input_json).selected_device.app_id, 582478);
});

test('buildPayload: 续聊参数（conversationId/lastSectionId/lastMessageIndex）', () => {
  const p = buildPayload('继续', { conversationId: '33333333333333333', lastSectionId: '44444444444444444', lastMessageIndex: 12 });
  assert.equal(p.client_meta.local_conversation_id, undefined);
  assert.equal(p.client_meta.conversation_id, '33333333333333333');
  assert.equal(p.client_meta.last_section_id, '44444444444444444');
  assert.equal(p.client_meta.last_message_index, 12);
  assert.equal(p.option.need_create_conversation, false);
  assert.equal(p.ext.sub_conv_firstmet_type, undefined);
});

test('buildPayload: 空文本报错', () => {
  assert.throws(() => buildPayload('   '), /non-empty/);
  assert.throws(() => buildPayload(''), /non-empty/);
});

test('resolveTarget: 环境变量覆盖默认目标', () => {
  const t = resolveTarget({}, { DCD_DEVICE_ID: '123', DCD_APP_ID: '456' });
  assert.equal(t.selectedDeviceId, '123');
  assert.equal(t.selectedAppId, 456);
  assert.equal(t.clientDeviceId, '3854264040480409');
});

test('buildQuery: 桌面端 query 参数', () => {
  const q = buildQuery({});
  assert.equal(q.aid, '582478');
  assert.equal(q.channel, 'win');
  assert.equal(q.device_platform, 'web');
  assert.equal(q.doubao_device_platform, 'desktop');
  assert.equal(q.device_id, '3854264040480409');
  assert.equal(q.fp, 'verify_3854264040480409');
  assert.equal(q.pc_version, '2.40.20');
  assert.equal(q.version_code, '20800');
  assert.equal(q.tz_name, 'Asia/Shanghai');
  assert.match(q.web_tab_id, /^[0-9a-f-]{36}$/);
  assert.equal('msToken' in q, false);
  const q2 = buildQuery({ msToken: 'abc', webTabId: 'tab-1' });
  assert.equal(q2.msToken, 'abc');
  assert.equal(q2.web_tab_id, 'tab-1');
});

test('cookies: 解析三种输入形态', () => {
  assert.deepEqual(parseCookieText('a=1; b=2'), { a: '1', b: '2' });
  assert.deepEqual(parseCookieText('{"sessionid":"x","k":"v"}'), { sessionid: 'x', k: 'v' });
  assert.deepEqual(parseCookieText('[{"name":"sessionid_ss","value":"y"}]'), { sessionid_ss: 'y' });
  const n = normalizeCookieInput({ sessionid: 'x', foo: 1 });
  assert.equal(n.header, 'sessionid=x; foo=1');
  assert.throws(() => normalizeCookieInput('a=1'), /sessionid/);
  assert.throws(() => normalizeCookieInput(123), /unsupported/);
});
