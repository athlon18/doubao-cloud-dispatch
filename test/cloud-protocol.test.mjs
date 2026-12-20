import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPayload, buildQuery, resolveTarget } from '../src/cloud/protocol.mjs';
import { parseCookieText, normalizeCookieInput } from '../src/cloud/cookies.mjs';

test('buildPayload: 新工作任务（工作模式）结构与目标设备字段', () => {
  const p = buildPayload('跑一下 hostname', {});
  const meta = p.client_meta;
  assert.match(meta.local_conversation_id, /^local_\d+$/);
  assert.equal(meta.conversation_id, '');
  assert.equal(meta.last_section_id, '');
  assert.equal(meta.last_message_index, null);
  assert.equal(meta.bot_id, '7338286299411103781');
  assert.equal(p.option.need_create_conversation, true);
  assert.equal(p.ext.sub_conv_firstmet_type, '1');
  // 工作模式（新工作任务）抓包特征：无 ext.fp，带 conversation_mode=2 与 conversation_init_*
  assert.equal('fp' in p.ext, false);
  assert.equal(p.option.conversation_mode, 2);
  assert.equal(p.option.aggregate_params.conversation_mode, '2');
  assert.deepEqual(p.option.conversation_init_option, { project_id: '', need_ack_conversation: true });
  assert.equal(p.ext.conversation_init_option, JSON.stringify(p.option.conversation_init_option));
  assert.equal(p.messages.length, 1);
  const msg = p.messages[0];
  assert.equal(msg.content_block[0].block_type, 10000);
  assert.equal(msg.content_block[0].content.text_block.text, '跑一下 hostname');
  assert.equal(msg.content_block[0].block_id.length, 36);

  const gtp = p.option.general_task_param;
  assert.equal(gtp.agent_task_param.selected_device_id, '2108185145512795');
  assert.equal(gtp.agent_task_param.selected_app_id, '1072024');
  assert.equal(gtp.agent_task_param.local_device_id, '3854264040480409');
  assert.equal(gtp.agent_task_param.local_app_id, '582478');
  assert.deepEqual(gtp.thread_local_message_id, [msg.local_message_id]);
  assert.equal(gtp.project_id, undefined);
  assert.equal(gtp.server_do_compare, true);
  const tip = JSON.parse(gtp.task_input_json);
  assert.deepEqual(tip.selected_device, { app_id: 1072024, device_id: '2108185145512795', device_class: 2 });
  assert.deepEqual(tip.localConnectors, []);

  // option.conversation_init_ext.agent_task_param 与 gtp.agent_task_param 一致
  assert.deepEqual(JSON.parse(p.option.conversation_init_ext.agent_task_param), gtp.agent_task_param);
  assert.equal(p.option.conversation_init_ext.model_item_key, 'person-deepseek-v4-1-flash-261017');
  assert.equal(p.option.conversation_init_ext.reasoning_effort, '5');
  assert.equal(p.option.conversation_init_ext.mode_id, '3');

  // 抓包里 ext.general_task_param 是 deferred-sandbox 版本，和 option 里不同
  const extGtp = JSON.parse(p.ext.general_task_param);
  assert.deepEqual(Object.keys(p.ext).sort(), [
    'agent_mode', 'collection_id', 'commerce_credit_config_enable', 'conversation_init_option',
    'general_task_param', 'is_finish', 'sub_conv_firstmet_type', 'use_deep_think',
  ]);
  assert.notEqual(extGtp, gtp);
  assert.match(gtp.client_option.sandbox_id, /^sandbox-/);
  assert.match(extGtp.client_option.sandbox_id, /^deferred-sandbox-/);
  assert.match(extGtp.client_option.sandbox_env_id, /^[0-9a-f-]{36}$/);
  assert.equal(extGtp.client_option.client_env_id, gtp.client_option.client_env_id);
  assert.equal(gtp.client_option.shared_folder_path.length, 2);
  assert.equal(extGtp.client_option.shared_folder_path.length, 1);
  assert.deepEqual(extGtp.agent_task_param, gtp.agent_task_param);
  assert.equal(extGtp.task_input_json, gtp.task_input_json);

  assert.equal(p.option.sse_recv_event_options.support_chunk_delta, true);
  assert.equal(p.option.model_config.model_item_key, 'person-deepseek-v4-1-flash-261017');
  assert.equal(p.option.aggregate_params.mode_id, '3');
});

test('buildPayload: workTask=false 保留普通对话兼容形态', () => {
  const p = buildPayload('普通对话', { workTask: false });
  assert.equal(p.option.conversation_mode, undefined);
  assert.equal(p.option.aggregate_params.conversation_mode, '');
  assert.equal(p.option.conversation_init_option, undefined);
  assert.equal(p.option.conversation_init_ext, undefined);
  assert.equal(p.ext.fp, 'verify_3854264040480409');
  assert.equal(p.ext.general_task_param, JSON.stringify(p.option.general_task_param));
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

test('buildQuery: 豆包 2 macOS Worklet profile 参数', () => {
  const q = buildQuery({
    clientProfile: 'mac',
    clientDeviceId: '2861383456918528',
    clientIid: '982284124832488',
  });
  assert.equal(q.aid, '582478');
  assert.equal(q.real_aid, '582478');
  assert.equal(q.device_id, '2861383456918528');
  assert.equal(q.iid, '982284124832488');
  assert.equal(q.channel, 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos');
  assert.equal(q.runtime, 'web');
  assert.equal(q.runtime_version, '3.49.14');
  assert.equal(q.pc_version, '2.40.20');
  assert.equal(q.doubao_pc_version, '2.40.20');
  assert.equal(q.chromium_version, '147.0.7727.149');
  assert.equal(q.device_platform, 'web');
  assert.equal(q.doubao_device_platform, 'desktop');
  assert.equal(q.web_platform, 'desktop');
  assert.equal(q.client_platform, 'pc_client');
  assert.equal(q.fp, 'verify_2861383456918528');
  assert.equal('os' in q, false);
  assert.equal('web_tab_id' in q, false);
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

test('cloud payload takes model-specific extra params from dynamic catalog entry', async () => {
  const { modelExtraParamsFor } = await import('../src/cloud/model-profiles.mjs');
  const { buildPayload } = await import('../src/cloud/protocol.mjs');
  const liteExtra = { memory_profile: '256k', total_window_size: '256000' };
  assert.deepEqual(modelExtraParamsFor('seed-lite-7b', liteExtra), liteExtra);
  const p = buildPayload('hi', { modelItemKey: 'seed-lite-7b', modelExtraParams: liteExtra, modeId: '3', agentMode: 1, deepThink: 10001, workTask: false });
  assert.equal(p.option.model_config.model_item_key, 'seed-lite-7b');
  assert.deepEqual(p.option.model_config.model_extra_params, liteExtra);
  assert.equal(p.option.aggregate_params.mode_id, '3');
  assert.equal(p.option.aggregate_params.agent_mode, '1');
  assert.equal(p.option.need_deep_think, 10001);
});
