import { normalizeClientProfile, isMobileProfile, buildMobilePayload, buildMobileQuery, buildMobileQueryEntries, buildMobileHeaders } from './mobile-protocol.mjs';
import { modelExtraParamsFor } from './model-profiles.mjs';
import { REASONING_LEVEL_NUMERIC, normalizeReasoningEffort } from './reasoning-effort.mjs';
export { REASONING_LEVEL_NUMERIC, normalizeReasoningEffort };
// 豆包工作桌面端 /chat/completion 请求构造（新工作任务，工作模式）
// 结构按豆包工作客户端「新工作任务」请求样本复刻：
//   - option.conversation_mode = 2 + aggregate_params.conversation_mode = "2"
//   - option.conversation_init_option / conversation_init_ext
//   - ext.conversation_init_option（字符串）+ ext.general_task_param（deferred sandbox 版本）
// 设备、客户端身份与路径全部通过 opts / 环境变量提供，仓库不内置任何实例信息。
import crypto from 'node:crypto';
import { DEFAULT_UA, MAC_UA } from './signer.mjs';
import { CLIENT_SURFACES, LEGACY_MAC_CHANNEL, LEGACY_MAC_PC_VERSION } from './identity.mjs';
import { resolveSamanthaRuntimeVersion, resolveWebTabId, readSamanthaVersionProfile } from './samantha-runtime.mjs';

const uuid = () => crypto.randomUUID();
const DEFAULT_WORKSPACE = 'C:\\Users\\User\\Doubao\\chats\\default';
const DEFAULT_AGENT_WORKSPACE = 'C:\\Users\\User\\AppData\\Local\\Doubao\\User Data\\Profile 1\\.doubao\\agent_mode\\workspace';
const DEFAULT_SKILL_PATHS = 'C:\\Users\\User\\Doubao\\skills';

export const DEFAULTS = {
  selectedDeviceId: '',
  selectedAppId: 0,
  clientAppId: 582478,
  clientDeviceId: 'client-device-id',
  deviceName: 'desktop',
  botId: '',
  os: 'Windows',
  homeDir: 'C:\\Users\\User',
  pwshVersion: '7.6.4',
  pcVersion: '2.41.16',
  chromiumVersion: '147.0.7727.149',
  runtimeVersion: '3.50.7',
  desktopMacRuntimeVersion: '3.51.3',
  desktopMacChannel: 'mac_official',
  versionCode: '20800',
  modelItemKey: 'person-deepseek-v4-1-flash-261017',
  reasoningEffort: 5,
  conversationMode: 2,
};

// Samantha 普通聊天通道：档位 → 深度思考/自动 CoT 开关（最小可逆映射，待产品拍板）。
// 数值 1=minimal/low, 2=medium, 3=high, 4=xhigh, 5=max/ultra/persistent。
// 显式传入的 useDeepThink/useAutoCot 优先；未显式传 effort 时保持现有 false/false，不翻转默认行为。
export function samanthaThinkFlags(opts = {}) {
  const explicitDeep = opts.useDeepThink == null ? null : opts.useDeepThink === true;
  const explicitCot = opts.useAutoCot == null ? null : opts.useAutoCot === true;
  const raw = opts.reasoningEffort;
  if (raw == null || raw === '') {
    return { use_deep_think: explicitDeep ?? false, use_auto_cot: explicitCot ?? false };
  }
  const effort = normalizeReasoningEffort(raw);
  return {
    use_deep_think: explicitDeep != null ? explicitDeep : effort >= 3,
    use_auto_cot: explicitCot != null ? explicitCot : effort >= 2,
  };
}

function resolveSkillPaths(opts, env) {
  if (Array.isArray(opts.localSkillPaths)) return opts.localSkillPaths;
  const raw = env.DCD_SKILL_PATHS || DEFAULT_SKILL_PATHS;
  return raw.split(',').map((x) => x.trim()).filter(Boolean);
}

export function resolveTarget(opts = {}, env = process.env) {
  const identity = opts.accountIdentity && typeof opts.accountIdentity === 'object' ? opts.accountIdentity : {};
  return {
    selectedDeviceId: String(opts.selectedDeviceId || env.DCD_DEVICE_ID || DEFAULTS.selectedDeviceId),
    selectedAppId: Number(opts.selectedAppId || env.DCD_APP_ID || DEFAULTS.selectedAppId),
    clientAppId: Number(opts.clientAppId || identity.appId || env.DCD_CLIENT_APP_ID || DEFAULTS.clientAppId),
    clientDeviceId: String(opts.clientDeviceId || identity.deviceId || env.DCD_CLIENT_DEVICE_ID || DEFAULTS.clientDeviceId),
    clientIid: String(opts.clientIid || identity.iid || env.DCD_CLIENT_IID || ''),
    deviceName: opts.deviceName || env.DCD_DEVICE_NAME || DEFAULTS.deviceName,
    botId: opts.botId || env.DCD_BOT_ID || DEFAULTS.botId,
    modelItemKey: opts.modelItemKey || env.DCD_MODEL_KEY || DEFAULTS.modelItemKey,
  };
}

/**
 * 构造 POST /chat/completion 的 JSON 请求体。
 * 默认按「豆包工作 → 新工作任务（工作模式 conversation_mode=2）」构造。
 * 传 { workTask: false } 可退回普通对话模式（conversation_mode 为空）。
 * @param {string} text 用户消息
 * @param {object} opts {conversationId, lastSectionId, lastMessageIndex, selectedDeviceId, selectedAppId, clientDeviceId, clientAppId, deviceName, botId, modelItemKey, workspace, agentWorkspace, reasoningEffort, workTask, localConnectors}
 */
export function buildPayload(text, opts = {}) {
  const clientProfile = opts.clientProfile ? normalizeClientProfile(opts.clientProfile) : 'desktop';
  if (isMobileProfile(clientProfile)) return buildMobilePayload(clientProfile, text, opts);
  if (typeof text !== 'string' || !text.trim()) throw new Error('buildPayload: text must be a non-empty string');
  const t = resolveTarget(opts);
  const msgUuid = opts.localMessageId || uuid();
  const blockId = uuid();
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const create = !opts.conversationId;
  const workTask = opts.workTask !== false;
  const env = opts.env || process.env;
  const localDeviceId = t.clientDeviceId;
  const localAppId = t.clientAppId;
  const workspace = opts.workspace || env.DCD_WORKSPACE || DEFAULT_WORKSPACE;
  const agentWorkspace = opts.agentWorkspace || env.DCD_AGENT_WORKSPACE || DEFAULT_AGENT_WORKSPACE;
  const homeDir = opts.homeDir || env.DCD_HOME_DIR || DEFAULTS.homeDir;
  const localSkillPaths = resolveSkillPaths(opts, env);
  const deviceClass = opts.deviceClass ?? 2;
  const taskInputJson = JSON.stringify({
    schema_version: 1,
    selected_device: { app_id: t.selectedAppId, device_id: String(t.selectedDeviceId), device_class: deviceClass },
    agents_md: { files: [], state: 2 },
    home_dir: homeDir,
    project_context: {},
    pwsh_version: DEFAULTS.pwshVersion,
    localConnectors: opts.localConnectors || [],
  });

  const clientEnvId = uuid();
  const agentTaskParam = {
    runtime_type: 2,
    sandbox_auth_type: 2,
    device_name: t.deviceName,
    folder_name: '',
    local_app_id: String(localAppId),
    local_device_id: localDeviceId,
    workspace,
    selected_device_id: String(t.selectedDeviceId),
    selected_app_id: String(t.selectedAppId),
  };

  // 顶层 option.general_task_param：真实抓包里用真实 sandbox_id + 双 shared_folder_path
  const gtp = {
    action: 0,
    thread_local_message_id: [msgUuid],
    client_option: {
      enable_sandbox: true,
      os: DEFAULTS.os,
      shared_folder_path: [workspace, agentWorkspace],
      agent_workspace: { agent_workspace: agentWorkspace, local_skill_paths: localSkillPaths },
      client_env_id: clientEnvId,
      sandbox_id: 'sandbox-' + uuid(),
      workspace,
      sandbox_auth_type: 2,
    },
    runtime_type: 2,
    agent_task_param: agentTaskParam,
    task_input_json: taskInputJson,
    server_do_compare: true,
  };

  // ext.general_task_param（JSON 字符串）：真实抓包里用 deferred-sandbox + sandbox_env_id，
  // shared_folder_path 只有 workspace 一项；工作模式下与 option 里的版本不同。
  const gtpExt = workTask ? {
    ...gtp,
    client_option: {
      enable_sandbox: true,
      os: DEFAULTS.os,
      shared_folder_path: [workspace],
      agent_workspace: { agent_workspace: agentWorkspace, local_skill_paths: localSkillPaths },
      client_env_id: clientEnvId,
      sandbox_id: 'deferred-sandbox-' + uuid(),
      workspace,
      sandbox_auth_type: 2,
      sandbox_env_id: uuid(),
    },
  } : gtp;

  const modelKey = t.modelItemKey;
  const effort = normalizeReasoningEffort(opts.reasoningEffort);
  const memoryProfileKey = typeof opts.memoryProfileKey === 'string' ? opts.memoryProfileKey.trim() : '';
  const modeId = opts.modeId != null ? String(opts.modeId) : '3';
  const agentMode = opts.agentMode != null ? Number(opts.agentMode) : 1;
  const deepThink = opts.deepThink != null ? Number(opts.deepThink) : 10001;
  const initOption = { project_id: '', need_ack_conversation: true };
  const initExt = {
    agent_task_param: JSON.stringify(agentTaskParam),
    model_item_key: modelKey,
    reasoning_effort: String(effort),
    mode_id: modeId,
  };
  const withWorkInit = create && workTask;

  return {
    client_meta: {
      ...(create ? { local_conversation_id: 'local_' + (Date.now() % 1e16 + crypto.randomInt(1000)) } : {}),
      conversation_id: opts.conversationId || '',
      bot_id: t.botId,
      last_section_id: opts.lastSectionId || '',
      last_message_index: opts.lastMessageIndex ?? null,
      local_permissions: [
        { permission_name: 'ACCESS_COARSE_LOCATION', status: 1 },
        { permission_name: 'ACCESS_FINE_LOCATION', status: 1 },
        { permission_name: 'ACCESS_BACKGROUND_LOCATION', status: 1 },
      ],
    },
    messages: [{
      local_message_id: msgUuid,
      content_block: [{
        block_type: 10000,
        content: { text_block: { text, icon_url: '', icon_url_dark: '', summary: '' }, pc_event_block: '' },
        block_id: blockId,
        parent_id: '',
        meta_info: [],
        extra_info: {},
        append_fields: [],
      }],
      message_status: 0,
    }],
    option: {
      send_message_scene: '',
      create_time_ms: nowMs,
      collect_id: '',
      is_audio: false,
      answer_with_suggest: false,
      agent_mode: agentMode,
      tts_switch: false,
      need_deep_think: deepThink,
      click_clear_context: false,
      from_suggest: false,
      is_regen: false,
      is_replace: false,
      is_from_click_option: false,
      is_from_click_softlink: false,
      disable_sse_cache: false,
      select_text_action: '',
      is_select_text: false,
      resend_for_regen: false,
      scene_type: 0,
      unique_key: uuid(),
      start_seq: 0,
      need_create_conversation: create,
      ...(withWorkInit ? { conversation_init_option: initOption, conversation_init_ext: initExt } : {}),
      regen_query_id: [],
      edit_query_id: [],
      regen_instruction: '',
      no_replace_for_regen: false,
      message_from: 0,
      shared_app_name: '',
      shared_app_id: '',
      sse_recv_event_options: { support_chunk_delta: true },
      support_lazy_fetch_stream: true,
      is_ai_playground: false,
      is_old_user: true,
      general_task_param: gtp,
      queue_client_state: { queue_enabled: true, queue_is_empty: true, queue_submit_mode: 2 },
      recovery_option: { is_recovery: false, req_create_time_sec: nowSec, append_sse_event_scene: 0 },
      message_storage_type: 0,
      related_deleted_message_ids: {},
      connector_info_list: [],
      model_config: { model_item_key: modelKey, model_extra_params: modelExtraParamsFor(modelKey, opts.modelExtraParams), reasoning_effort: effort, ...(memoryProfileKey ? { memory_profile_key: memoryProfileKey } : {}) },
      aggregate_params: {
        mention_skill_list: '[]',
        mention_plugin_list: '[]',
        mention_ext: '[{}]',
        conversation_mode: workTask ? String(DEFAULTS.conversationMode) : '',
        mode_id: modeId,
        model_item_key: modelKey,
        agent_mode: String(agentMode),
        reasoning_effort: String(effort),
        provider_id: '',
      },
      ...(workTask ? { conversation_mode: DEFAULTS.conversationMode } : {}),
    },
    user_context: [],
    ext: {
      general_task_param: JSON.stringify(gtpExt),
      use_deep_think: String(deepThink),
      agent_mode: String(agentMode),
      ...(withWorkInit ? { conversation_init_option: JSON.stringify(initOption) } : {}),
      ...(create ? { sub_conv_firstmet_type: '1' } : {}),
      collection_id: '',
      is_finish: '1',
      commerce_credit_config_enable: '0',
      ...(!workTask ? { fp: 'verify_' + localDeviceId } : {}),
    },
  };
}

/** 构造 /chat/completion 的 query 参数（默认桌面端 Windows；clientProfile=mac 走豆包 2 macOS Worklet 形态） */
export function buildQuery(opts = {}) {
  const clientProfile = opts.clientProfile ? normalizeClientProfile(opts.clientProfile) : 'desktop';
  if (isMobileProfile(clientProfile)) return buildMobileQuery(clientProfile, opts);
  const t = resolveTarget(opts);
  const identity = opts.accountIdentity && typeof opts.accountIdentity === 'object' ? opts.accountIdentity : {};
  const fp = opts.fp || identity.fp || ('verify_' + t.clientDeviceId);
  if (clientProfile === 'mac') {
    // 以 2026-12-19 macOS Doubao 2.app Worklet SDK（LaunchService.init）为准：
    // params: aid/real_aid/device_id/version_code/language/device_platform/doubao_device_platform/
    // runtime/runtime_version/pc_version/doubao_pc_version/chromium_version/channel/client_platform/
    // iid/tea_uuid/fp/region/sys_region/samantha_web/use-olympus-account/pkg_type/web_platform
    const q = {
      aid: String(t.clientAppId),
      real_aid: String(t.clientAppId),
      device_id: t.clientDeviceId,
      version_code: DEFAULTS.versionCode,
      language: 'zh',
      device_platform: 'web',
      doubao_device_platform: 'desktop',
      runtime: 'web',
      runtime_version: opts.runtimeVersion || identity.runtimeVersion || process.env.DCD_DESKTOP_RUNTIME_VERSION || DEFAULTS.desktopMacRuntimeVersion,
      pc_version: opts.pcVersion || identity.pcVersion || CLIENT_SURFACES['mac-client'].pcVersion,
      doubao_pc_version: opts.pcVersion || identity.pcVersion || CLIENT_SURFACES['mac-client'].pcVersion,
      chromium_version: opts.chromiumVersion || identity.chromiumVersion || DEFAULTS.chromiumVersion,
      channel: opts.channel || identity.channel || process.env.DCD_DESKTOP_CHANNEL || DEFAULTS.desktopMacChannel,
      client_platform: 'pc_client',
      ...(t.clientIid ? { iid: t.clientIid } : {}),
      tea_uuid: opts.teaUuid || identity.teaUuid || t.clientDeviceId,
      fp,
      region: 'CN',
      sys_region: 'CN',
      samantha_web: '1',
      'use-olympus-account': '1',
      pkg_type: 'release_version',
      web_platform: 'desktop',
    };
    q.web_id = opts.webId || identity.webId || t.clientDeviceId;
    if (opts.msToken || identity.msToken) q.msToken = opts.msToken || identity.msToken;
    return q;
  }
  const q = {
    aid: String(t.clientAppId),
    channel: opts.channel || identity.channel || 'win',
    chromium_version: opts.chromiumVersion || identity.chromiumVersion || DEFAULTS.chromiumVersion,
    client_platform: 'pc_client',
    device_id: t.clientDeviceId,
    device_platform: 'web',
    doubao_device_platform: 'desktop',
    doubao_pc_version: opts.pcVersion || identity.pcVersion || DEFAULTS.pcVersion,
    fp,
    language: 'zh',
    os: opts.os || identity.os || 'windows',
    pc_version: opts.pcVersion || identity.pcVersion || DEFAULTS.pcVersion,
    pkg_type: 'release_version',
    real_aid: String(t.clientAppId),
    region: 'CN',
    runtime: 'web',
    runtime_version: opts.runtimeVersion || identity.runtimeVersion || DEFAULTS.runtimeVersion,
    samantha_web: '1',
    sys_region: 'CN',
    tea_uuid: opts.teaUuid || identity.teaUuid || t.clientDeviceId,
    tz_name: 'Asia/Shanghai',
    'use-olympus-account': '1',
    version_code: DEFAULTS.versionCode,
    web_id: opts.webId || identity.webId || t.clientDeviceId,
    web_platform: 'desktop',
    web_tab_id: opts.webTabId || uuid(),
  };
  if (opts.msToken || identity.msToken) q.msToken = opts.msToken || identity.msToken;
  return q;
}
export function buildQueryEntries(opts = {}) {
  const clientProfile = opts.clientProfile ? normalizeClientProfile(opts.clientProfile) : 'desktop';
  if (isMobileProfile(clientProfile)) return buildMobileQueryEntries(clientProfile, opts);
  return Object.entries(buildQuery(opts));
}
export { normalizeClientProfile, isMobileProfile, buildMobileHeaders };

// ---------------------------------------------------------------------------
// 普通聊天（samantha）通道：官方 Mac 客户端普通对话实际使用的
// POST /samantha/chat/completion 协议。
// 依据（2026-12-21 官方 Mac 2.41.14 实机日志 + 内置 local_webcontents 复核）：
//   - 普通聊天页为 chrome://doubao-chat/chat；内置 entry-main/main.js 中
//     web_package_version=3.50.6，runtime_version()=3.50.6；实机前端日志同样上报
//     runtime_version=3.50.6、pc_version/doubao_pc_version=2.41.14、channel=mac_official。
//   - gecko flow_web_entries 的 2.22.3 是旧的 www.doubao.com/main 页面缓存；
//     仅作为 legacy 兜底，不再作为主来源。
//   - 实机公共 query 字段：version_code/language/device_platform/doubao_device_platform/
//     aid/os/real_aid/pkg_type/device_id/pc_version/doubao_pc_version/tea_uuid/region/
//     sys_region/samantha_web/web_platform/use-olympus-account/runtime/runtime_version/
//     client_platform/chromium_version/channel/fp=verify_<deviceId>/web_tab_id；
//     无 web_id / iid / tz_name；web_tab_id 在客户端重启后变化，是进程/标签页级。
//   - 实机 UA：Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ... Chrome/147.0.0.0
//     ... SamanthaDoubao/2.42.12；chromium_version 参数仍为完整 147.0.7727.149。
//   - headers 显式传 content-type: application/json 与 Agw-Js-Conv: str，默认
//     Accept: */*；不向聊天请求注入 x-flow-trace（仅显式 flowTrace 时附带）。
//   - body 普通文本 content_type=2001、content=JSON.stringify({text})；2.42.12
//     ai-views transformer 含 is_ai_playground/is_old_user/enable_commerce_credit，
//     以及 evaluate_option:{web_ab_params:""}；need_create_conversation=!!local_conversation_id。
//   - 不追加 a_bogus：按实机抓包请求复现当前 Mac 2.41.14 的普通聊天形态。
// ---------------------------------------------------------------------------
export const SAMANTHA_DEFAULTS = {
  runtimeVersion: '3.51.3',
  contentText: 2001,
  messageFrom: 5,
  launchStage: 1,
  memoryType: 1,
};

function samanthaLocalConversationId() {
  return String(Date.now()) + String(crypto.randomInt(1000)).padStart(3, '0');
}

function samanthaLocalMessageId() {
  return String(Date.now() + 1 + crypto.randomInt(1000));
}

export function buildSamanthaPayload(text, opts = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('buildSamanthaPayload: text must be a non-empty string');
  const conversationId = opts.conversationId && String(opts.conversationId) !== '0' ? String(opts.conversationId) : '';
  const localConversationId = opts.localConversationId || samanthaLocalConversationId();
  // 官方 transformMessageToSamanthaChatMessage: need_create_conversation = !!(e[0]?.local_conversation_id)
  const create = opts.needCreateConversation != null ? opts.needCreateConversation === true : Boolean(localConversationId);
  const localMessageId = opts.localMessageId || samanthaLocalMessageId();
  const sectionId = opts.sectionId || opts.lastSectionId || '0';
  const extraOption = opts.completionOption && typeof opts.completionOption === 'object' ? opts.completionOption : {};
  const extraBody = opts.extraBody && typeof opts.extraBody === 'object' && !Array.isArray(opts.extraBody) ? opts.extraBody : {};
  const memoryProfileKey = typeof opts.memoryProfileKey === 'string' ? opts.memoryProfileKey.trim() : '';
  const thinkFlags = samanthaThinkFlags(opts);
  const eventId = opts.eventId != null ? String(opts.eventId) : '0';
  const completionOption = {
    ...extraOption,
    is_regen: opts.isRegen === true,
    with_suggest: opts.withSuggest === true,
    need_create_conversation: create,
    launch_stage: opts.launchStage != null ? Number(opts.launchStage) : SAMANTHA_DEFAULTS.launchStage,
    is_replace: false,
    is_delete: false,
    is_ai_playground: opts.isAiPlayground === true,
    is_old_user: opts.isOldUser === true,
    ...(opts.userUgSourceInfo !== undefined ? { user_ug_source_info: opts.userUgSourceInfo } : {}),
    memory_type: opts.memoryType != null ? Number(opts.memoryType) : SAMANTHA_DEFAULTS.memoryType,
    message_from: opts.messageFrom != null ? Number(opts.messageFrom) : SAMANTHA_DEFAULTS.messageFrom,
    resend_for_regen: opts.resendForRegen === true,
    use_deep_think: thinkFlags.use_deep_think,
    use_auto_cot: thinkFlags.use_auto_cot,
    ...(opts.threadSource !== undefined ? { thread_source: opts.threadSource } : {}),
    enable_commerce_credit: opts.enableCommerceCredit === true,
    event_id: eventId,
  };
  const evaluateOption = {
    web_ab_params: opts.webAbParams != null ? String(opts.webAbParams) : '',
    ...(opts.evaluateOption && typeof opts.evaluateOption === 'object' ? opts.evaluateOption : {}),
  };
  const payload = {
    ...extraBody,
    messages: [{
      content: JSON.stringify({ text }),
      content_type: SAMANTHA_DEFAULTS.contentText,
      attachments: Array.isArray(opts.attachments) ? opts.attachments : [],
      references: Array.isArray(opts.references) ? opts.references : [],
    }],
    completion_option: completionOption,
    evaluate_option: evaluateOption,
    local_conversation_id: localConversationId,
    local_message_id: localMessageId,
    section_id: sectionId,
    conversation_id: conversationId || '0',
  };
  // 官方页面在部分场景会带 bot_id / ext 等可选字段；调用方显式给出时才附带。
  const botId = opts.botId || resolveTarget(opts).botId;
  if (botId) payload.bot_id = String(botId);
  if (opts.ext && typeof opts.ext === 'object') payload.ext = opts.ext;
  if (opts.userContext && typeof opts.userContext === 'object') payload.user_context = opts.userContext;
  // 官方 2.43.6 普通 Samantha 请求本身不带 model_config；仅在显式选择上下文档位时附带顶层扩展，
  // 让 Samantha 链路也能把模型与 memory_profile_key 传给服务端（服务端已实测接受该额外字段，不回显选择结果）。
  if (memoryProfileKey) {
    const modelKey = opts.modelItemKey || resolveTarget(opts).modelItemKey;
    payload.model_config = {
      model_item_key: modelKey,
      model_extra_params: modelExtraParamsFor(modelKey, opts.modelExtraParams),
      memory_profile_key: memoryProfileKey,
      ...(opts.reasoningEffort != null && opts.reasoningEffort !== '' ? { reasoning_effort: normalizeReasoningEffort(opts.reasoningEffort) } : {}),
    };
  }
  return payload;
}

function samanthaSurfaceFor(identity = {}, opts = {}) {
  const surface = String(identity.surface || '').trim().toLowerCase();
  if (surface === 'windows-client') return 'windows-client';
  if (surface === 'mac-client') return 'mac-client';
  const platform = String(identity.platform || '').trim().toLowerCase();
  if (platform === 'windows') return 'windows-client';
  if (platform === 'macos') return 'mac-client';
  const profile = String(opts.clientProfile || '').trim().toLowerCase();
  if (profile === 'desktop') return 'windows-client';
  return 'mac-client';
}

export function buildSamanthaQuery(opts = {}) {
  const t = resolveTarget(opts);
  const identity = opts.accountIdentity && typeof opts.accountIdentity === 'object' ? opts.accountIdentity : {};
  const surface = samanthaSurfaceFor(identity, opts);
  const isMac = surface === 'mac-client';
  const surfaceDefaults = CLIENT_SURFACES[isMac ? 'mac-client' : 'windows-client'];
  const env = opts.env || process.env;
  const hotProfile = readSamanthaVersionProfile(env, Date.now(), { surface });
  const rawPcVersion = opts.pcVersion || hotProfile?.pcVersion || identity.pcVersion || surfaceDefaults.pcVersion;
  const pcVersion = (isMac && rawPcVersion === LEGACY_MAC_PC_VERSION) ? surfaceDefaults.pcVersion : rawPcVersion;
  const deviceId = t.clientDeviceId;
  // 实机 PC 客户端 tea_uuid 与 device_id 同源；除非调用方显式覆盖，否则固定用 deviceId，
  // 避免旧身份里 tea_uuid==iid 的遗留值带入请求。
  const teaUuid = opts.teaUuid || deviceId;
  const runtimeVersion = resolveSamanthaRuntimeVersion({
    explicit: opts.samanthaRuntimeVersion,
    identity,
    env,
    surface,
  });
  const webTabId = resolveWebTabId({ explicit: opts.webTabId, identity, deviceId });
  const rawChannel = opts.channel || hotProfile?.channel || identity.channel || surfaceDefaults.channel;
  const channel = (isMac && rawChannel === LEGACY_MAC_CHANNEL) ? surfaceDefaults.channel : rawChannel;
  const fp = opts.fp || identity.fp || ('verify_' + deviceId);
  const os = opts.os || identity.os || (isMac ? 'macOS' : 'Windows');
  // 字段顺序与实机工作线程 _F() 公共参数一致，便于逐字段/逐字节比对。
  return {
    version_code: String(opts.versionCode || identity.versionCode || DEFAULTS.versionCode),
    language: opts.language || 'zh',
    device_platform: 'web',
    doubao_device_platform: 'desktop',
    aid: String(t.clientAppId),
    os,
    real_aid: String(t.clientAppId),
    pkg_type: 'release_version',
    device_id: deviceId,
    pc_version: pcVersion,
    doubao_pc_version: pcVersion,
    tea_uuid: teaUuid,
    region: 'CN',
    sys_region: 'CN',
    samantha_web: '1',
    web_platform: 'desktop',
    'use-olympus-account': '1',
    runtime: opts.runtime || 'web',
    runtime_version: runtimeVersion,
    client_platform: 'pc_client',
    chromium_version: opts.chromiumVersion || hotProfile?.chromiumVersion || identity.chromiumVersion || surfaceDefaults.chromiumVersion,
    channel,
    fp,
    web_tab_id: webTabId,
  };
}

// Chromium UA-CH 品牌表（与 Chromium branch-heads/7727 user_agent_utils.cc 一致）：
// seed=主版本号，GREASE 字符表长度 11、版本表 [8,99,24]、品牌排列表 6 种。
const CHROME_GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
const CHROME_GREASE_VERSIONS = ['8', '99', '24'];
const CHROME_BRAND_ORDERS = [
  [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
];

export function buildChromiumBrandList(major, fullVersion, productBrand = 'Doubao') {
  const seed = Number.parseInt(String(major), 10) || 0;
  const greaseyBrand = `Not${CHROME_GREASE_CHARS[seed % CHROME_GREASE_CHARS.length]}A${CHROME_GREASE_CHARS[(seed + 1) % CHROME_GREASE_CHARS.length]}Brand`;
  const greaseyMajor = CHROME_GREASE_VERSIONS[seed % CHROME_GREASE_VERSIONS.length];
  const full = String(fullVersion || `${major}.0.0.0`);
  const base = [
    { brand: greaseyBrand, major: greaseyMajor, full: `${greaseyMajor}.0.0.0` },
    { brand: 'Chromium', major: String(major), full },
    { brand: productBrand, major: String(major), full },
  ];
  const out = new Array(3);
  CHROME_BRAND_ORDERS[seed % CHROME_BRAND_ORDERS.length].forEach((pos, i) => { out[pos] = base[i]; });
  return out;
}

/**
 * 官方 Mac 客户端页面（Doubao Browser / Chromium 147）发起 samantha 请求时的完整浏览器头。
 * 依据 10805._sendMessage：显式只传 content-type: application/json 与 Agw-Js-Conv: str；
 * 其余 Origin/Referer/Accept-Language/sec-ch 系列/sec-fetch 系列/priority 由 Chromium 自动补齐，
 * 这里按 Chromium 147 生成；聊天请求不注入 x-flow-trace（仅在显式 flowTrace 时附带）。
 * Cookie 由调用方单独附带，不放进这里，避免日志/测试泄漏。
 */
export function buildSamanthaHeaders(opts = {}) {
  const identity = opts.accountIdentity && typeof opts.accountIdentity === 'object' ? opts.accountIdentity : {};
  const surface = samanthaSurfaceFor(identity, opts);
  const isMac = surface === 'mac-client';
  const chromiumFull = String(opts.chromiumVersion || identity.chromiumVersion || DEFAULTS.chromiumVersion);
  const chromiumMajor = chromiumFull.split('.')[0] || '147';
  const platform = isMac ? 'macOS' : 'Windows';
  const hotProfile = readSamanthaVersionProfile(opts.env || process.env, Date.now(), { surface });
  const identityUa = /SamanthaDoubao\//.test(identity.userAgent || '') ? '' : identity.userAgent;
  const userAgent = identityUa || opts.userAgent || hotProfile?.userAgent || (isMac ? MAC_UA : DEFAULT_UA);
  const brands = buildChromiumBrandList(chromiumMajor, chromiumFull, opts.productBrand || 'Doubao');
  const secChUa = brands.map((x) => `"${x.brand}";v="${x.major}"`).join(', ');
  const fullVersionList = brands.map((x) => `"${x.brand}";v="${x.full}"`).join(', ');
  return {
    'content-type': 'application/json',
    'agw-js-conv': 'str',
    'user-agent': userAgent,
    accept: opts.accept || '*/*',
    'accept-language': opts.acceptLanguage || identity.acceptLanguage || 'zh-CN,zh;q=0.9',
    origin: 'https://www.doubao.com',
    referer: 'https://www.doubao.com/chat/',
    'sec-ch-ua': secChUa,
    'sec-ch-ua-full-version-list': fullVersionList,
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': `"${platform}"`,
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    ...(opts.flowTrace ? { 'x-flow-trace': String(opts.flowTrace) } : {}),
    priority: 'u=1, i',
  };
}
