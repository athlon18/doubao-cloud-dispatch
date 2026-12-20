import { normalizeClientProfile, isMobileProfile, buildMobilePayload, buildMobileQuery, buildMobileQueryEntries, buildMobileHeaders } from './mobile-protocol.mjs';
import { modelExtraParamsFor } from './model-profiles.mjs';
// 豆包工作桌面端 /chat/completion 请求构造（新工作任务，工作模式）
// 结构按豆包工作客户端「新工作任务」请求样本复刻：
//   - option.conversation_mode = 2 + aggregate_params.conversation_mode = "2"
//   - option.conversation_init_option / conversation_init_ext
//   - ext.conversation_init_option（字符串）+ ext.general_task_param（deferred sandbox 版本）
// 设备、客户端身份与路径全部通过 opts / 环境变量提供，仓库不内置任何实例信息。
import crypto from 'node:crypto';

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
  pcVersion: '2.40.20',
  chromiumVersion: '147.0.7727.149',
  runtimeVersion: '3.50.3',
  desktopMacRuntimeVersion: '3.49.14',
  desktopMacChannel: 'dbkhd_baidu_pz_pc_dibuanniu_xzq_macos',
  versionCode: '20800',
  modelItemKey: 'person-deepseek-v4-1-flash-261017',
  reasoningEffort: 5,
  conversationMode: 2,
};

function resolveSkillPaths(opts, env) {
  if (Array.isArray(opts.localSkillPaths)) return opts.localSkillPaths;
  const raw = env.DCD_SKILL_PATHS || DEFAULT_SKILL_PATHS;
  return raw.split(',').map((x) => x.trim()).filter(Boolean);
}

export function resolveTarget(opts = {}, env = process.env) {
  return {
    selectedDeviceId: String(opts.selectedDeviceId || env.DCD_DEVICE_ID || DEFAULTS.selectedDeviceId),
    selectedAppId: Number(opts.selectedAppId || env.DCD_APP_ID || DEFAULTS.selectedAppId),
    clientAppId: Number(opts.clientAppId || env.DCD_CLIENT_APP_ID || DEFAULTS.clientAppId),
    clientDeviceId: String(opts.clientDeviceId || env.DCD_CLIENT_DEVICE_ID || DEFAULTS.clientDeviceId),
    clientIid: String(opts.clientIid || env.DCD_CLIENT_IID || ''),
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
  const effort = opts.reasoningEffort ?? DEFAULTS.reasoningEffort;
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
      model_config: { model_item_key: modelKey, model_extra_params: modelExtraParamsFor(modelKey, opts.modelExtraParams), reasoning_effort: effort },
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
      runtime_version: opts.runtimeVersion || process.env.DCD_DESKTOP_RUNTIME_VERSION || DEFAULTS.desktopMacRuntimeVersion,
      pc_version: opts.pcVersion || DEFAULTS.pcVersion,
      doubao_pc_version: opts.pcVersion || DEFAULTS.pcVersion,
      chromium_version: opts.chromiumVersion || DEFAULTS.chromiumVersion,
      channel: opts.channel || process.env.DCD_DESKTOP_CHANNEL || DEFAULTS.desktopMacChannel,
      client_platform: 'pc_client',
      ...(t.clientIid ? { iid: t.clientIid } : {}),
      tea_uuid: t.clientDeviceId,
      fp: 'verify_' + t.clientDeviceId,
      region: 'CN',
      sys_region: 'CN',
      samantha_web: '1',
      'use-olympus-account': '1',
      pkg_type: 'release_version',
      web_platform: 'desktop',
    };
    if (opts.webId) q.web_id = opts.webId;
    if (opts.msToken) q.msToken = opts.msToken;
    return q;
  }
  const q = {
    aid: String(t.clientAppId),
    channel: 'win',
    chromium_version: DEFAULTS.chromiumVersion,
    client_platform: 'pc_client',
    device_id: t.clientDeviceId,
    device_platform: 'web',
    doubao_device_platform: 'desktop',
    doubao_pc_version: DEFAULTS.pcVersion,
    fp: 'verify_' + t.clientDeviceId,
    language: 'zh',
    os: 'windows',
    pc_version: DEFAULTS.pcVersion,
    pkg_type: 'release_version',
    real_aid: String(t.clientAppId),
    region: 'CN',
    runtime: 'web',
    runtime_version: DEFAULTS.runtimeVersion,
    samantha_web: '1',
    sys_region: 'CN',
    tea_uuid: t.clientDeviceId,
    tz_name: 'Asia/Shanghai',
    'use-olympus-account': '1',
    version_code: DEFAULTS.versionCode,
    web_id: t.clientDeviceId,
    web_platform: 'desktop',
    web_tab_id: opts.webTabId || uuid(),
  };
  if (opts.msToken) q.msToken = opts.msToken;
  return q;
}
export function buildQueryEntries(opts = {}) {
  const clientProfile = opts.clientProfile ? normalizeClientProfile(opts.clientProfile) : 'desktop';
  if (isMobileProfile(clientProfile)) return buildMobileQueryEntries(clientProfile, opts);
  return Object.entries(buildQuery(opts));
}
export { normalizeClientProfile, isMobileProfile, buildMobileHeaders };
