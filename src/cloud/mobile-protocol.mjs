// 豆包工作 Android / iOS 原生客户端协议兼容层。
// 字段/query 顺序根据 2026-12-19 真机抓包复刻：
//   - Android 16.2.0 (Xiaomi 2107119DC): 48 query entries / 47 unique keys; option.chat_entry_source + conversation_mode=office
//   - iOS 16.2.1 (iPad Air 2 / iPadOS 15.7.7): 100 query entries / 52 unique keys; TTNet 重放 query + 无 chat_entry_source
// 原生头里的 bd-ticket-guard-* 是设备侧动态签名：
//   - iOS 16.2.1 REE 路径已还原：req_sign_ree = HMAC-SHA256(ree_ecdh_hmac, "ticket=<x-Tt-Token>&path=<URL path>&timestamp=<秒>")
//     （bd-ticket-guard-client-data 里的 req_content 字段原生固定写占位符 "ticket,path,timestamp"）；
//     本模块提供 signIosTicketGuardHeaders() 本地实时重算，会话材料存在 0600 会话包 ticketGuard 字段，不入库。
//   - Android 仍使用导出会话包里的一次性头快照（会话包缺材料时由 mobile-offline 明确失败，不拿桌面 Cookie 顶替）。
import crypto from 'node:crypto';
import { modelExtraParamsFor } from './model-profiles.mjs';
import { normalizeReasoningEffort } from './reasoning-effort.mjs';

const uuid = () => crypto.randomUUID();
export const MOBILE_BOT_ID = '7234781073513644036';
export const DEFAULT_ANDROID_CONNECTORS = Object.freeze([
  { connector_id: '380660736258', is_granted: false, mobile_tool_ids: [1001, 1002, 1003, 1004, 1005, 1006, 1007], mcp_server_tool_ids: [] },
  { connector_id: '380660738050', is_granted: false, mobile_tool_ids: [5001], mcp_server_tool_ids: [] },
  { connector_id: '380662273026', is_granted: false, mobile_tool_ids: [3001, 3003, 3004, 3005], mcp_server_tool_ids: [] },
  { connector_id: '380662278914', is_granted: false, mobile_tool_ids: [4001, 4002, 4003], mcp_server_tool_ids: [] },
  { connector_id: '384689670914', is_granted: false, mobile_tool_ids: [7001], mcp_server_tool_ids: [] },
  { connector_id: '390899749122', is_granted: true, mobile_tool_ids: [8001, 8006, 8007], mcp_server_tool_ids: [] },
]);
export const DEFAULT_IOS_CONNECTORS = Object.freeze([
  { is_granted: false, mobile_tool_ids: [1001, 1002, 1003, 1004, 1005, 1006, 1007], connector_id: '380660736258' },
  { is_granted: false, mobile_tool_ids: [3001, 3003, 3004, 3005], connector_id: '380662273026' },
  { is_granted: false, mobile_tool_ids: [2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008], connector_id: '380662277122' },
  { is_granted: false, mobile_tool_ids: [7001], connector_id: '384689670914' },
]);

export const ANDROID_QUERY_KEYS = Object.freeze(["flow_im_arch","is_retry","device_platform","os","ssmix","_rticket","cdid","channel","aid","app_name","version_code","version_name","manifest_version_code","update_version_code","resolution","dpi","device_type","device_brand","language","os_api","os_version","ac","dora_status","app_language","carrier_region","flow_app_variant","user_is_login","uid","sys_region","tz_name","system_language_detail","is_new_user","disable_dynamic_renewal","region","lang","dora_bond_count","has_dora_device","pkg_type","iid","device_id","klink_egdi","doubao_update_version_code","doubao_os_version","doubao_device_type","doubao_device_brand","doubao_device_platform","region","flow_sdk_version"]);
export const IOS_QUERY_KEYS = Object.freeze(["screen_width","is_new_user","flow_process_id","doubao_device_platform","version_code","app_language","build_number","update_version_code","flow_build_job_id","flow_process_name","carrier_region","iid","doubao_update_version_code","doubao_device_type","carrier","mcc_mnc","openudid","user_is_login","system_language_detail","uid","flow_git_commit_id","flow_app_variant","sim_region","is_dora_user","device_platform","device_type","aid","tz_name","version_name","language","dora_status","os_version","pkg_type","region","device_brand","ac","enterprise_mode","use-olympus-account","flow_build_branch","device_id","cellularProvider","doubao_os_version","klink_egdi","screen_height","doubao_device_brand","app_name","channel","app_version","is_retry","flow_im_arch","pkg_type","carrier","device_type","openudid","app_name","screen_height","flow_process_id","ttnet_timeout_millis","os_version","sim_region","doubao_device_brand","device_id","uid","doubao_device_type","build_number","dora_status","is_dora_user","klink_egdi","flow_process_name","flow_build_job_id","iid","flow_git_commit_id","is_new_user","carrier_region","tz_name","device_brand","version_code","cellularProvider","enterprise_mode","flow_app_variant","app_version","use-olympus-account","update_version_code","version_name","region","ttnet_heartbeat_interval","screen_width","ac","doubao_update_version_code","flow_build_branch","system_language_detail","aid","language","app_language","mcc_mnc","doubao_device_platform","channel","user_is_login","device_platform","doubao_os_version"]);

const PROFILE_VALUES = new Set(['desktop', 'mac', 'desktop-mac', 'android', 'ios', 'auto']);
export function normalizeClientProfile(value, fallback = 'desktop') {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'auto') return 'auto';
  if (v === 'mac' || v === 'desktop-mac') return 'mac';
  if (['desktop', 'android', 'ios'].includes(v)) return v;
  if (!v) return fallback;
  throw new Error(`invalid client profile: ${value} (expected auto/desktop/mac/android/ios)`);
}
export function isMobileProfile(profile) {
  return profile === 'android' || profile === 'ios';
}

function identityValue(ident, key, envKey) {
  if (ident && ident[key] !== undefined && ident[key] !== null) return String(ident[key]);
  if (envKey && process.env[envKey] !== undefined && process.env[envKey] !== '') return String(process.env[envKey]);
  return '';
}

export function resolveMobileIdentity(profile, opts = {}, env = process.env) {
  const ident = { ...(opts.mobileIdentity || {}), ...(opts.profileData || {}) };
  const e = (k, envKey) => {
    if (ident[k] !== undefined && ident[k] !== null) return String(ident[k]);
    if (envKey && env[envKey] !== undefined && env[envKey] !== '') return String(env[envKey]);
    return '';
  };
  const common = {
    uid: e('uid', 'DCD_MOBILE_UID'),
    deviceId: e('deviceId', 'DCD_MOBILE_DEVICE_ID'),
    iid: e('iid', 'DCD_MOBILE_IID'),
    klinkEgdi: e('klinkEgdi', 'DCD_MOBILE_KLINK_EGDI'),
    flowProcessId: e('flowProcessId', 'DCD_MOBILE_FLOW_PROCESS_ID') || String(process.pid),
  };
  if (profile === 'android') {
    return {
      ...common,
      devicePlatform: 'android', os: 'android', ssmix: 'a', aid: '482431', appName: 'nova_ai',
      versionCode: '16020001', versionName: '16.2.0', manifestVersionCode: '16020040', updateVersionCode: '16020040',
      resolution: '1080*2252', dpi: '443', deviceType: e('deviceType', 'DCD_ANDROID_DEVICE_TYPE') || '2107119DC',
      deviceBrand: e('deviceBrand', 'DCD_ANDROID_DEVICE_BRAND') || 'Xiaomi', osApi: '31', osVersion: e('osVersion', 'DCD_ANDROID_OS_VERSION') || '12',
      channel: e('channel', 'DCD_ANDROID_CHANNEL') || 'huawei_482431_32', cdid: e('cdid', 'DCD_ANDROID_CDID') || uuid(),
      ac: 'wifi', flowImArch: 'v2', isRetry: '0', flowSdkVersion: '16020040', sysRegion: 'CN', region: 'CN',
    };
  }
  return {
    ...common,
    devicePlatform: 'ipad', deviceBrand: 'iPhone', deviceType: e('deviceType', 'DCD_IOS_DEVICE_TYPE') || 'iPad5,3',
    osVersion: e('osVersion', 'DCD_IOS_OS_VERSION') || '15.7.7', versionCode: '16.2.1', versionName: '16.2.1',
    buildNumber: '16020101', updateVersionCode: '16020101', appVersion: '16.2.1', appName: 'nova_ai', aid: '482431',
    channel: 'App Store', ac: 'WIFI', screenWidth: e('screenWidth', 'DCD_IOS_SCREEN_WIDTH') || '768.0',
    screenHeight: e('screenHeight', 'DCD_IOS_SCREEN_HEIGHT') || '1024.0', flowProcessName: 'Grace',
    flowBuildBranch: e('flowBuildBranch', 'DCD_IOS_FLOW_BUILD_BRANCH') || 'flow/release/16.2.1',
    flowBuildJobId: e('flowBuildJobId', 'DCD_IOS_FLOW_BUILD_JOB_ID') || '1017300972',
    flowGitCommitId: e('flowGitCommitId', 'DCD_IOS_FLOW_GIT_COMMIT_ID') || '97349369a8a5508b49ee714b2cedd1f7efeab07e',
    cellularProvider: 'App Store', carrier: '', carrierRegion: '', simRegion: '', mccMnc: '', openudid: '', region: 'CN',
    flowImArch: 'v2', isRetry: '0', ttnetTimeoutMillis: '15000', ttnetHeartbeatInterval: '15',
  };
}

export function buildAndroidQuery(opts = {}, env = process.env) {
  const id = resolveMobileIdentity('android', opts, env);
  const values = {
    flow_im_arch: id.flowImArch, is_retry: id.isRetry, device_platform: id.devicePlatform, os: id.os, ssmix: id.ssmix,
    _rticket: String(opts.rticket ?? Date.now()), cdid: id.cdid, channel: id.channel, aid: id.aid, app_name: id.appName,
    version_code: id.versionCode, version_name: id.versionName, manifest_version_code: id.manifestVersionCode,
    update_version_code: id.updateVersionCode, resolution: id.resolution, dpi: id.dpi, device_type: id.deviceType,
    device_brand: id.deviceBrand, language: 'zh', os_api: id.osApi, os_version: id.osVersion, ac: id.ac,
    dora_status: '0', app_language: 'zh', carrier_region: 'cn', flow_app_variant: 'doubao', user_is_login: id.uid ? '1' : '0',
    uid: id.uid, sys_region: id.sysRegion, tz_name: 'Asia/Shanghai', system_language_detail: 'zh-CN', is_new_user: '0',
    disable_dynamic_renewal: '0', region: id.region, lang: 'zh', dora_bond_count: '0', has_dora_device: '0',
    pkg_type: 'release_version', iid: id.iid, device_id: id.deviceId, klink_egdi: id.klinkEgdi,
    doubao_update_version_code: id.updateVersionCode, doubao_os_version: id.osVersion, doubao_device_type: id.deviceType,
    doubao_device_brand: id.deviceBrand, doubao_device_platform: id.devicePlatform, flow_sdk_version: id.flowSdkVersion,
  };
  return ANDROID_QUERY_KEYS.map((k) => [k, String(values[k] ?? '')]);
}

export function buildIosQuery(opts = {}, env = process.env) {
  const id = resolveMobileIdentity('ios', opts, env);
  const values = {
    doubao_device_type: id.deviceType, carrier_region: id.carrierRegion, device_id: id.deviceId, sim_region: id.simRegion,
    is_new_user: '0', version_code: id.versionCode, flow_app_variant: 'doubao', pkg_type: 'release_version',
    doubao_device_platform: id.devicePlatform, version_name: id.versionName, screen_width: id.screenWidth,
    channel: id.channel, aid: id.aid, ac: id.ac, klink_egdi: id.klinkEgdi, flow_git_commit_id: id.flowGitCommitId,
    carrier: id.carrier, flow_process_name: id.flowProcessName, app_version: id.appVersion, language: 'zh',
    doubao_device_brand: id.deviceBrand, enterprise_mode: '0', is_dora_user: '0', cellularProvider: id.cellularProvider,
    device_platform: id.devicePlatform, system_language_detail: 'zh-CN', user_is_login: id.uid ? '1' : '0',
    flow_build_branch: id.flowBuildBranch, flow_build_job_id: id.flowBuildJobId, device_brand: id.deviceBrand,
    app_language: 'zh', doubao_os_version: id.osVersion, iid: id.iid, region: id.region, openudid: id.openudid,
    build_number: id.buildNumber, app_name: id.appName, mcc_mnc: id.mccMnc, uid: id.uid, 'use-olympus-account': '1',
    flow_process_id: id.flowProcessId, device_type: id.deviceType, tz_name: 'Asia/Shanghai', screen_height: id.screenHeight,
    update_version_code: id.updateVersionCode, dora_status: '0', os_version: id.osVersion,
    doubao_update_version_code: id.updateVersionCode, is_retry: id.isRetry, flow_im_arch: id.flowImArch,
    ttnet_timeout_millis: id.ttnetTimeoutMillis, ttnet_heartbeat_interval: id.ttnetHeartbeatInterval,
  };
  return IOS_QUERY_KEYS.map((k) => [k, String(values[k] ?? '')]);
}

export function buildMobileQuery(profile, opts = {}, env = process.env) {
  const entries = profile === 'android' ? buildAndroidQuery(opts, env) : buildIosQuery(opts, env);
  const obj = {};
  for (const [k, v] of entries) obj[k] = v;
  return obj;
}

export function buildMobileQueryEntries(profile, opts = {}, env = process.env) {
  return profile === 'android' ? buildAndroidQuery(opts, env) : buildIosQuery(opts, env);
}

function androidGeneralTaskParam(taskInputJson, uuidValue) {
  return {
    action: 0,
    agent_task_param: { device_name: '', folder_name: '', local_app_id: '', local_device_id: '', runtime_type: 1, workspace: '' },
    client_option: { client_env_id: '', enable_sandbox: false, os: '', preinstall_skill_path: '', sandbox_id: '', shared_folder_path: [], version_set_id: '', workspace: '' },
    need_modify_conversation: false,
    runtime_type: 1,
    selected_skills: [],
    server_do_compare: true,
    skill_selections: [],
    source_type: 1,
    task_input_json: taskInputJson,
    thread_local_message_id: [],
  };
}

function iosGeneralTaskParam(taskInputJson) {
  return {
    action: 0, thread_local_message_id: [], runtime_type: 1, selected_skills: [], skill_selections: [],
    agent_task_param: { local_app_id: '', runtime_type: 1, workspace: '', local_device_id: '', folder_name: '', device_name: '' },
    source_type: 1, server_do_compare: true, project_id: '', task_input_json: taskInputJson,
    client_option: { sandbox_auth_type: 1, os: '', shared_folder_path: [], enable_sandbox: false },
  };
}

export function buildAndroidPayload(text, opts = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('buildPayload: text must be a non-empty string');
  const msgUuid = opts.localMessageId || uuid();
  const blockId = uuid();
  const nowMs = Date.now();
  const conversationMode = opts.conversationMode === 'chat' ? 'chat' : 'office';
  const isChatMode = conversationMode === 'chat';
  const modelKey = opts.modelItemKey || (isChatMode ? '0' : 'person-deepseek-v4-1-flash-261017');
  const effort = normalizeReasoningEffort(opts.reasoningEffort);
  const memoryProfileKey = typeof opts.memoryProfileKey === 'string' ? opts.memoryProfileKey.trim() : '';
  const modeId = opts.modeId != null ? String(opts.modeId) : (isChatMode ? '1' : '3');
  const agentMode = opts.agentMode != null ? Number(opts.agentMode) : (isChatMode ? 2 : 1);
  const deepThink = opts.deepThink != null ? Number(opts.deepThink) : (isChatMode ? 0 : 10001);
  const uid = identityValue(opts.mobileIdentity, 'uid', 'DCD_MOBILE_UID');
  const taskInputJson = JSON.stringify({ local_connectors: opts.localConnectors || DEFAULT_ANDROID_CONNECTORS });
  const gtp = isChatMode
    ? {
      action: 0, need_modify_conversation: false, selected_skills: [], server_do_compare: true,
      skill_selections: [], source_type: 0, task_input_json: taskInputJson, thread_local_message_id: [],
    }
    : androidGeneralTaskParam(taskInputJson, msgUuid);
  const agg = isChatMode
    ? { conversation_mode: conversationMode, mode_id: modeId, model_item_key: modelKey, provider_id: '', reasoning_effort: String(effort) }
    : { computer_status: 'online', computer_type: 'cloud', conversation_mode: conversationMode, mode_id: modeId, model_item_key: modelKey, provider_id: '', reasoning_effort: String(effort) };
  const extGtp = isChatMode
    ? JSON.stringify({ need_modify_conversation: false, server_do_compare: true, task_input_json: taskInputJson })
    : JSON.stringify({ runtime_type: 1, need_modify_conversation: false, server_do_compare: true, source_type: 1, agent_task_param: { runtime_type: 1 }, task_input_json: taskInputJson });
  const modelExtraParams = isChatMode && !(opts.modelExtraParams && typeof opts.modelExtraParams === 'object' && Object.keys(opts.modelExtraParams).length)
    ? {}
    : modelExtraParamsFor(modelKey, opts.modelExtraParams);
  const botId = opts.mobileBotId || MOBILE_BOT_ID;
  return {
    client_meta: {
      biz_type: '',
      bot_id: botId,
      conversation_id: opts.conversationId || '',
      history_message_list: [],
      last_message_index: opts.lastMessageIndex ?? 0,
      last_section_id: opts.lastSectionId || '',
      local_conversation_id: 'main_' + uuid() + '_' + botId + '-local',
      local_onboarding_message_id: '',
      local_permissions: [
        { permission_name: 'ACCESS_FINE_LOCATION', status: 2 }, { permission_name: 'ACCESS_COARSE_LOCATION', status: 2 },
        { permission_name: 'ACCESS_BACKGROUND_LOCATION', status: 2 }, { permission_name: 'RECORD_AUDIO', status: 2 },
        { permission_name: 'BLUETOOTH', status: 1 }, { permission_name: 'CAMERA', status: 2 },
        { permission_name: 'WRITE_CONTACTS', status: 2 }, { permission_name: 'CALENDAR', status: 2 },
      ],
      scene_type: 0,
      section_id: '',
    },
    ext: {
      agent_mode: String(agentMode),
      answer_with_suggest: '1',
      client_system_permission: '{"notification":"1","microphone":"0"}',
      commerce_credit_config_enable: '0',
      create_time_ms: String(nowMs),
      enter_method_trace: '',
      general_task_param: extGtp,
      is_app_background: '0',
      is_audio: 'false',
      is_douyin_installed: '0',
      is_luna_installed: '0',
      lark_appid: 'cli_a92bdaf158381bdf',
      media_player_business_scene: '',
      media_search_type: '1',
      need_deep_think: String(deepThink),
      previous_page_trace: '',
      record_status: '1',
      search_engine_type: '4',
      send_message_scene: 'keyboard',
      sub_conv_firstmet_type: '1',
      sub_conv_source_message: '[]',
      system_language: 'zh',
      voice_mix_input: '0',
      wiki: '2',
    },
    messages: [{
      content_block: [{
        append_fields: [],
        block_id: blockId,
        block_type: 10000,
        content: { text_block: { text, text_block_scene: 0 } },
        is_finish: true,
        meta_info: [],
        parent_id: '',
      }],
      local_message_id: msgUuid,
      message_specific_ext: { before_content_type: 1, send_message_scene: 'keyboard' },
      message_status: 0,
    }],
    option: {
      ab_launch_only: false,
      agent_mode: agentMode,
      aggregate_params: agg,
      answer_with_suggest: true,
      append_system_prompts: [],
      banner_send_ext: {},
      chat_entry_source: { biz_ext: { ...agg }, from_origin_message_id: '', is_chat_flow_collapsed: false, is_first_open_in_source_page: false, source_type: 0 },
      click_clear_context: false,
      collect_id: '',
      connector_info_list: [],
      conversation_init_ext: isChatMode
        ? { mode_id: modeId, model_item_key: modelKey, reasoning_effort: String(effort) }
        : {
          agent_task_param: JSON.stringify({ runtime_type: 1, folder_name: null, device_name: null, workspace: null, local_device_id: null, local_app_id: null, cloud_host_id: null, cloud_host_os_type: null, selected_device_id: null, selected_app_id: null }),
          mode_id: modeId,
          model_item_key: modelKey,
          reasoning_effort: String(effort),
        },
      conversation_init_option: { independent_sites: [], need_ack_conversation: true },
      create_time_ms: nowMs,
      disable_sse_cache: false,
      dora_vision_info: '',
      edit_query_id: [],
      from_suggest: false,
      general_task_param: gtp,
      history_messages: [],
      is_audio: false,
      is_from_click_option: false,
      is_from_click_softlink: false,
      is_regen: false,
      is_replace: false,
      lark_mention: false,
      message_from: 0,
      moa_model_name: '',
      model_config: { additional_list: [], model_extra_params: modelExtraParams, model_item_key: modelKey, reasoning_effort: effort, ...(memoryProfileKey ? { memory_profile_key: memoryProfileKey } : {}) },
      need_create_conversation: opts.needCreateConversation ?? false,
      need_deep_think: deepThink,
      no_replace_for_regen: false,
      permission_interact: 0,
      prompt_modification: '',
      queue_client_state: { queue_enabled: true, queue_is_empty: true, queue_submit_mode: 2 },
      regen_instruction: '',
      regen_query_id: [],
      related_deleted_message_ids: {},
      resend_for_regen: false,
      select_text_action: '',
      send_message_scene: 'keyboard',
      shared_app_name: '',
      sse_recv_event_options: { support_chunk_delta: true },
      start_seq: 0,
      support_lazy_fetch_stream: true,
      unique_key: (uid || 'anon') + '_' + uuid(),
      user_ug_source_info: {},
    },
    user_context: [],
  };
}

export function buildIosPayload(text, opts = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('buildPayload: text must be a non-empty string');
  const msgUuid = (opts.localMessageId || uuid()).toUpperCase();
  const blockId = uuid().toUpperCase();
  const nowMs = Date.now();
  const modelKey = opts.modelItemKey || 'person-deepseek-v4-1-flash-261017';
  const effort = normalizeReasoningEffort(opts.reasoningEffort);
  const memoryProfileKey = typeof opts.memoryProfileKey === 'string' ? opts.memoryProfileKey.trim() : '';
  const modeId = opts.modeId != null ? String(opts.modeId) : '3';
  const agentMode = opts.agentMode != null ? Number(opts.agentMode) : 1;
  const deepThink = opts.deepThink != null ? Number(opts.deepThink) : 10001;
  const uid = identityValue(opts.mobileIdentity, 'uid', 'DCD_MOBILE_UID');
  const taskInputJson = JSON.stringify({ local_connectors: opts.localConnectors || DEFAULT_IOS_CONNECTORS });
  const botId = opts.mobileBotId || MOBILE_BOT_ID;
  // iOS 新建会话必须带 client_meta.local_conversation_id + option.need_create_conversation=true，
  // 否则 /chat/completion 返回 710020202 common invalid param；续聊已有 conversation_id 时不带。
  const localConversationId = opts.localConversationId
    || (opts.needCreateConversation === true ? 'local_' + (Date.now() % 1e16 + crypto.randomInt(1000)) : '');
  return {
    chat_ability: { ability_param: '', ability_type: 0 },
    client_meta: {
      bot_id: botId,
      scene_type: 0,
      last_section_id: opts.lastSectionId || '',
      biz_type: '',
      history_message_list: [],
      conversation_id: opts.conversationId || '',
      ...(localConversationId ? { local_conversation_id: String(localConversationId) } : {}),
      local_permissions: [
        { status: 3, permission_name: 'BLUETOOTH' }, { status: 3, permission_name: 'CALENDAR' },
        { status: 3, permission_name: 'ACCESS_FINE_LOCATION' }, { status: 3, permission_name: 'CAMERA' },
        { status: 3, permission_name: 'WRITE_CONTACTS' }, { status: 3, permission_name: 'ACCESS_BACKGROUND_LOCATION' },
        { status: 3, permission_name: 'ACCESS_COARSE_LOCATION' }, { status: 3, permission_name: 'RECORD_AUDIO' },
      ],
      last_message_index: opts.lastMessageIndex ?? 0,
    },
    messages: [{
      message_status: 0,
      content_block: [{
        is_finish: true,
        content: { text_block: { text, text_block_scene: 0 } },
        meta_info: [],
        block_id: blockId,
        block_type: 10000,
        append_fields: [],
        parent_id: '',
      }],
      local_message_id: msgUuid,
      message_specific_ext: { before_content_type: 1 },
    }],
    option: {
      support_lazy_fetch_stream: true,
      user_ug_source_info: {},
      history_messages: [],
      aggregate_params: { agent_mode: String(agentMode), computer_status: 'online', reasoning_effort: String(effort), mode_id: modeId, computer_type: 'cloud', model_item_key: modelKey },
      edit_query_id: [],
      conversation_init_option: { need_ack_conversation: true, independent_sites: [] },
      is_audio: false,
      general_task_param: iosGeneralTaskParam(taskInputJson),
      collect_id: '',
      regen_instruction: '',
      queue_client_state: { queue_submit_mode: 2, queue_enabled: true, queue_is_empty: true },
      permission_interact: 0,
      conversation_init_ext: {},
      create_time_ms: nowMs,
      click_clear_context: false,
      unique_key: (uid || 'anon') + '_' + uuid().toLowerCase(),
      is_from_click_option: false,
      lark_mention: false,
      ab_launch_only: false,
      banner_send_ext: {},
      no_replace_for_regen: false,
      prompt_modification: '',
      answer_with_suggest: true,
      model_config: { additional_list: [], model_extra_params: modelExtraParamsFor(modelKey, opts.modelExtraParams), reasoning_effort: effort, model_item_key: modelKey, ...(memoryProfileKey ? { memory_profile_key: memoryProfileKey } : {}) },
      append_system_prompts: [],
      agent_mode: agentMode,
      disable_sse_cache: false,
      need_deep_think: deepThink,
      resend_for_regen: false,
      start_seq: 0,
      shared_app_name: '',
      is_regen: false,
      message_from: 0,
      send_message_scene: 'keyboard',
      need_create_conversation: opts.needCreateConversation ?? false,
      sse_recv_event_options: { support_chunk_delta: true },
      from_suggest: false,
      dora_vision_info: '',
      is_eligible_for_intro_offer: true,
      is_replace: false,
      select_text_action: '',
      connector_info_list: [],
      regen_query_id: [],
      is_from_click_softlink: false,
      related_deleted_message_ids: {},
    },
    ext: {
      commerce_credit_config_enable: '0',
      send_message_scene: 'keyboard',
      tts: '0',
      original_content_source: 'original',
      is_app_background: '0',
      wiki: '2',
      create_time_ms: String(nowMs),
      agent_mode: String(agentMode),
      media_player_business_scene: '',
      need_deep_think: String(deepThink),
      need_net_search: '0',
      media_search_type: '1',
      is_luna_installed: '1',
      search_engine_type: '4',
      answer_with_suggest: '1',
      is_douyin_installed: '0',
      record_status: '1',
    },
    user_context: [],
  };
}

export function buildMobilePayload(profile, text, opts = {}) {
  if (profile === 'android') return buildAndroidPayload(text, opts);
  if (profile === 'ios') return buildIosPayload(text, opts);
  throw new Error(`not a mobile profile: ${profile}`);
}

const ANDROID_HEADER_BASE = {
  'Accept': 'application/json',
  'Content-Type': 'application/json',
  'User-Agent': 'Doubao/16.2.0 (Linux; Android 12; 2107119DC)',
  'X-OMNI-REQUEST': '1',
  'x-tt-request-tag': 't=1;n=0',
  'x-ttnet-req-biz-id': 'Message',
  'x-vc-bdturing-sdk-version': '4.1.1.cn',
  'x-tt-e-b': '1',
  'agent-version': 'old',
  'bd-ticket-guard-display-os-version': '12',
  'bd-ticket-guard-version': '3',
  'sdk-version': '2',
  'passport-sdk-version': '60595',
};
const ANDROID_HEADER_KEYS = ['X-OMNI-REQUEST','x-tt-request-tag','X-SS-REQ-TICKET','x-ttnet-req-biz-id','x-vc-bdturing-sdk-version','x-tt-e-b','x-tt-e-k','agent-version','bd-ticket-guard-display-os-version','bd-ticket-guard-version','bd-ticket-guard-ree-public-key','x-tt-passport-mfa-token','x-tt-token-supplement','passport-sdk-settings','token-tlb-tag','bd-ticket-guard-client-data','sdk-version','session-tlb-tag','bd-ticket-guard-iteration-version','X-Tt-Token','bd-ticket-guard-key-sign','passport-sdk-version'];

const IOS_HEADER_BASE = {
  'Accept': 'application/json',
  'Content-Type': 'application/json; encoding=utf-8',
  'User-Agent': 'Grace 16.2.1 rv:16020101 (iPad; iPadOS 15.7.7; zh_CN) Cronet',
  'X-OMNI-REQUEST': '1',
  'imsdk_is_auto': '0',
  'x-tt-request-tag': 't=1;n=1',
  'x-ttnet-req-biz-id': 'Message',
  'x-ttnet-request-api-type': 'request_api_type_chunked_binary',
  'x-vc-bdturing-sdk-version': '4.0.2',
  'sdk-version': '2',
  'passport-sdk-version': '5.19.0',
  'x-tt-e-b': '1',
};
// 与 iPad 真机 fresh 抓包（37 头）顺序对齐；其中 bd-ticket-guard-* 安全头
// 来自会话包快照，缺失会被 AGW 风控命中（供 --cloud-status / diff 工具诊断）。
const IOS_HEADER_KEYS = [
  'passport-sdk-version','Accept','passport-sdk-settings','sdk-version','x-tt-passport-mfa-token',
  'bd-ticket-guard-ree-public-key','bd-ticket-guard-key-sign','imsdk_is_auto','Cookie','Content-Type',
  'X-SS-Cookie','bd-ticket-guard-static-sign','x-tt-token-supplement','User-Agent',
  'x-vc-bdturing-sdk-version','x-tt-e-b','bd-ticket-guard-client-cert','x-ttnet-req-biz-id',
  'doubao_update_version_code','x-ttnet-request-api-type','doubao_os_version','doubao_device_type',
  'session-tlb-tag','doubao_device_brand','bd-ticket-guard-sec-ts','doubao_device_platform',
  'bd-ticket-guard-static-ts-sign','x-Tt-Token','bd-ticket-guard-client-data','bd-ticket-guard-version',
  'tt-request-time','bd-ticket-guard-iteration-version','token-tlb-tag','x-tt-e-k','X-OMNI-REQUEST',
  'x-tt-request-tag',
];
export const IOS_WIRE_SECURITY_HEADERS = Object.freeze([
  'bd-ticket-guard-client-cert', 'bd-ticket-guard-sec-ts', 'bd-ticket-guard-static-sign',
  'bd-ticket-guard-static-ts-sign', 'x-tt-e-k',
]);

export function missingMobileWireHeaders(profile, headers = {}) {
  if (profile !== 'ios') return [];
  const present = new Set(Object.keys(headers || {}).map((k) => k.toLowerCase()));
  return IOS_WIRE_SECURITY_HEADERS.filter((h) => !present.has(h.toLowerCase()));
}

export const IOS_TICKET_GUARD_REQ_CONTENT_PLACEHOLDER = 'ticket,path,timestamp';

// iOS 16.2.1 REE ticket-guard 签名：HMAC-SHA256(key=ree_ecdh_hmac, msg=ticket=<ticket>&path=<path>&timestamp=<秒>)
// 已用真机 BDTGTicketManager +reeAddUseTicketHeaders 与线上 /chat/completion 抓包双向验证。
export function buildIosTicketGuardClientData({ ticket, requestPath = '/chat/completion', timestamp, tsSignRee, hmacKeyB64 }) {
  if (!ticket || typeof ticket !== 'string') throw new Error('buildIosTicketGuardClientData: ticket is required');
  if (!tsSignRee || typeof tsSignRee !== 'string') throw new Error('buildIosTicketGuardClientData: tsSignRee is required');
  const key = Buffer.from(String(hmacKeyB64 || ''), 'base64');
  if (key.length !== 32) throw new Error('buildIosTicketGuardClientData: hmacKeyB64 must decode to 32 bytes');
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) throw new Error('buildIosTicketGuardClientData: timestamp is required');
  const signedContent = `ticket=${ticket}&path=${requestPath}&timestamp=${Math.trunc(ts)}`;
  const reqSignRee = crypto.createHmac('sha256', key).update(signedContent).digest('base64');
  const json = JSON.stringify({
    req_content: IOS_TICKET_GUARD_REQ_CONTENT_PLACEHOLDER,
    req_sign_ree: reqSignRee,
    timestamp: Math.trunc(ts),
    ts_sign_ree: tsSignRee,
  }).replaceAll('/', '\\/');
  return Buffer.from(json, 'utf8').toString('base64');
}

export function signIosTicketGuardHeaders(headers = {}, { requestPath = '/chat/completion', nowMs = Date.now(), hmacKeyB64, tsSignRee, ticket } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) out[k] = String(v);
  const findKey = (name) => Object.keys(out).find((k) => k.toLowerCase() === String(name).toLowerCase());
  const findVal = (name) => { const k = findKey(name); return k ? out[k] : undefined; };
  const set = (name, value) => { const k = findKey(name); if (k && k !== name) delete out[k]; out[name] = String(value); };
  const resolvedTicket = ticket || findVal('x-Tt-Token');
  const resolvedTsSignRee = tsSignRee || (() => {
    try {
      const raw = findVal('bd-ticket-guard-client-data');
      return raw ? JSON.parse(Buffer.from(raw, 'base64').toString('utf8')).ts_sign_ree : undefined;
    } catch { return undefined; }
  })();
  if (!resolvedTicket) throw new Error('signIosTicketGuardHeaders: x-Tt-Token/ticket is required');
  if (!hmacKeyB64) throw new Error('signIosTicketGuardHeaders: hmacKeyB64 is required');
  if (!resolvedTsSignRee) throw new Error('signIosTicketGuardHeaders: tsSignRee is required');
  const now = Number(nowMs);
  const timestamp = Math.floor(now / 1000);
  set('bd-ticket-guard-client-data', buildIosTicketGuardClientData({
    ticket: resolvedTicket,
    requestPath,
    timestamp,
    tsSignRee: resolvedTsSignRee,
    hmacKeyB64,
  }));
  set('tt-request-time', String(now));
  return out;
}

export function buildMobileHeaders(profile, opts = {}) {
  const base = profile === 'android' ? { ...ANDROID_HEADER_BASE } : { ...IOS_HEADER_BASE };
  const keys = profile === 'android' ? ANDROID_HEADER_KEYS : IOS_HEADER_KEYS;
  const overrides = opts.mobileHeaders || {};
  const overrideEntries = Object.entries(overrides)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [k, String(v)]);
  const usedOverrides = new Set();
  const out = {};
  const hasHeader = (name) => Object.keys(out).some((k) => k.toLowerCase() === String(name).toLowerCase());
  const pick = (name) => {
    if (hasHeader(name)) return;
    const lower = String(name).toLowerCase();
    const override = overrideEntries.find(([k]) => k.toLowerCase() === lower);
    if (override) {
      usedOverrides.add(override[0]);
      out[override[0]] = override[1];
      return;
    }
    if (base[name] !== undefined) out[name] = String(base[name]);
  };
  // Keep the profile-specific native key order first, then restore any base
  // headers that are absent from the key list (Android: Accept/Content-Type/User-Agent).
  for (const k of keys) pick(k);
  for (const k of Object.keys(base)) pick(k);
  // Preserve extra captured headers (for example Cookie), but never synthesize
  // desktop credentials or duplicate an existing header with different casing.
  for (const [k, v] of overrideEntries) {
    if (usedOverrides.has(k) || hasHeader(k)) continue;
    out[k] = v;
  }
  return out;
}
