// 管理后台动态元数据：网关配置 / 风控策略字段 schema 与固定枚举。
// 前端配置页、风控策略表单、CLI 预览、提交 payload 与快速测试协议选项都从 /api/admin/meta 动态读取；
// 新增配置项时只需在这里补字段定义并在后端校验/默认值中支持，前端表单自动渲染。
import { DEFAULT_RISK_POLICY, RISK_POLICY_INT_LIMITS } from '../cloud/risk-ledger.mjs';
import {
  GATEWAY_PROFILES,
  GATEWAY_FALLBACK_PROFILES,
  GATEWAY_ROUTING_STRATEGIES,
} from './config-constants.mjs';

export const ADMIN_PROTOCOLS = Object.freeze([
  { value: 'openai-chat-completions', label: 'OpenAI Chat Completions', endpoint: '/v1/chat/completions', desc: '通用 OpenAI 兼容客户端' },
  { value: 'openai-responses', label: 'OpenAI Responses', endpoint: '/v1/responses', desc: 'Codex 等客户端' },
  { value: 'anthropic-messages', label: 'Anthropic Messages', endpoint: '/v1/messages', desc: 'Claude 兼容客户端' },
]);

export const ADMIN_SURFACES = Object.freeze([
  { surface: 'mac-client', label: 'macOS' },
  { surface: 'windows-client', label: 'Windows' },
  { surface: 'android', label: 'Android' },
  { surface: 'ios', label: 'iOS' },
]);

const ROUTING_LABELS = {
  round_robin: '轮询 round_robin',
  priority: '主账号优先 priority',
  balanced: '额度均衡 balanced',
};
const ROUTING_SUMMARY = {
  round_robin: '轮询',
  priority: '优先级',
  balanced: '额度均衡',
};

const ROUTING_STRATEGIES = Object.freeze(GATEWAY_ROUTING_STRATEGIES.map((value) => ({
  value,
  label: ROUTING_LABELS[value] || value,
  summaryLabel: ROUTING_SUMMARY[value] || value,
})));

const PROTOCOLS_BY_VALUE = Object.fromEntries(ADMIN_PROTOCOLS.map((p) => [p.value, p]));

function protocolSwitch(key, id, protocol, cliFlag) {
  const meta = PROTOCOLS_BY_VALUE[protocol];
  return {
    key,
    id,
    type: 'checkbox',
    default: true,
    cliFlag,
    label: meta.label,
    endpoint: meta.endpoint,
    desc: meta.desc,
    help: '',
  };
}

// 网关配置字段：id 保持稳定供页面与浏览器冒烟脚本使用；默认值 / 范围 / 单位 / CLI 参数集中在这里。
const FIELDS = {
  host: {
    key: 'host', id: 'cfgHost', type: 'text', label: '监听地址', cliFlag: '--host',
    placeholder: '127.0.0.1', help: '对外暴露请配合鉴权；默认建议 127.0.0.1',
  },
  port: {
    key: 'port', id: 'cfgPort', type: 'number', label: '端口', cliFlag: '--port',
    min: 1, max: 65535, step: 1,
  },
  defaultModel: {
    key: 'defaultModel', id: 'cfgModel', type: 'combobox', label: '默认模型', cliFlag: '--default-model',
    placeholder: '留空则使用模型目录第一项',
  },
  fallbackModels: {
    key: 'fallbackModels', id: 'cfgFallbackModels', type: 'fallbackModels', cliFlag: '--fallback-models',
    label: '备用模型（主模型排队时按顺序切换）',
    pickId: 'cfgFallbackPick', addId: 'cfgFallbackAdd', listId: 'cfgFallbackList',
    help: '当主模型返回“前方还有 N 个任务，正在排队中”或同类排队错误时，按上面顺序自动切换备用模型；账号限流/人机验证不会切换模型。保存后热生效。',
  },
  profile: {
    key: 'profile', id: 'cfgProfile', type: 'segmented', label: '默认通道 profile', cliFlag: '--profile',
    segmentedId: 'profileSeg', default: 'auto',
    options: GATEWAY_PROFILES.map((value) => ({ value, label: value })),
    help: '账号线路优先：账号池里已绑定登录端或配置了线路的账号只按自己的线路派发，不受这里影响。本项仅用于未绑定身份/线路的旧账号：auto 按下方故障切换通道依次尝试；显式 desktop / mac / ios / android 只走指定通道，再从后备通道按顺序兜底。',
  },
  fallbackProfiles: {
    key: 'fallbackProfiles', id: 'fallbackGroup', type: 'checkboxGroup', label: '故障切换通道（后备通道）', cliFlag: '--fallback-profiles',
    inputClass: 'cfgFallback',
    options: GATEWAY_FALLBACK_PROFILES.map((value) => ({ value, label: value })),
    help: '仅作用于未绑定身份/线路的旧账号：auto 下未勾选沿用默认链路 desktop → mac → ios → android；显式 profile 下按勾选顺序作为后备。已绑定身份或账号线路的账号（如当前豆包账号）只按账号池里自己的线路走，不受这里的默认通道/故障切换影响，也不会跨端串用身份。',
  },
  timeoutSec: {
    key: 'timeoutSec', id: 'cfgTimeout', type: 'number', label: '上游超时', cliFlag: '--timeout',
    min: 0, max: 86400, step: 1, default: 0, unit: '秒',
    help: '0 表示不超时（默认），长任务不会被中途掐断；填写大于 0 的秒数则超过该时间中止本次上游请求。',
  },
  streamEnabled: {
    key: 'streamEnabled', id: 'cfgStreamEnabled', type: 'checkbox', cliFlag: '--stream-enabled', default: true,
    label: '允许流式输出（SSE）', help: '关闭后，请求 stream=true 会返回 400 streaming_disabled。',
  },
  nonStreamEnabled: {
    key: 'nonStreamEnabled', id: 'cfgNonStreamEnabled', type: 'checkbox', cliFlag: '--non-stream-enabled', default: true,
    label: '允许非流式输出', help: '关闭后，stream=false 或未传 stream 的请求会返回 400 non_streaming_disabled。',
  },
  streamKeepaliveMs: {
    key: 'streamKeepaliveMs', id: 'cfgKeepalive', type: 'number', label: 'SSE 心跳间隔', cliFlag: '--stream-keepalive-ms',
    min: 0, max: 300000, step: 500, default: 15000, unit: 'ms',
    help: '流式响应长时间无输出时发送 : keepalive 心跳；0 表示关闭心跳。',
  },
  firstByteTimeoutSec: {
    key: 'firstByteTimeoutSec', id: 'cfgFirstByteTimeout', type: 'number', label: '首包/首事件超时', cliFlag: '--first-byte-timeout-sec',
    min: 0, max: 600, step: 1, default: 45, unit: '秒',
    help: '单个账号超过该时间没有任何响应事件即中止并切换下一个账号；0 表示不限制。非流式请求按整次请求耗时计算。',
  },
  streamIdleTimeoutSec: {
    key: 'streamIdleTimeoutSec', id: 'cfgStreamIdleTimeout', type: 'number', label: '流式空闲超时', cliFlag: '--stream-idle-timeout-sec',
    min: 0, max: 600, step: 1, default: 60, unit: '秒',
    help: '流式已开始输出后，事件间超过该时间仍无新事件则中止当前账号并切换下一个账号；0 表示不限制。',
  },
  chatStreamIncludeUsage: {
    key: 'chatStreamIncludeUsage', id: 'cfgIncludeUsage', type: 'checkbox', cliFlag: '--chat-stream-include-usage', default: false,
    label: 'Chat 流式附带 usage 统计',
    help: '仅影响 /v1/chat/completions 流式响应：开启后末尾追加一个只含 usage 的统计分片（类似 stream_options.include_usage），方便客户端统计 token；部分客户端可能不识别该分片，默认关闭。Responses / Anthropic 协议不受影响。',
  },
  routingStrategy: {
    key: 'routingStrategy', id: 'cfgRoutingStrategy', type: 'segmented', label: '账号路由策略', cliFlag: '--routing-strategy',
    segmentedId: 'routingSeg', default: 'round_robin', options: ROUTING_STRATEGIES,
    help: 'round_robin：在启用的账号间轮流分配；priority：每次按主账号与排序顺位优先尝试；balanced：按剩余额度占比、闲置时长与临期额度做加权抽签（加性基线，不饿死低额度号）。',
  },
  sessionStickyEnabled: {
    key: 'sessionStickyEnabled', id: 'cfgSessionSticky', type: 'checkbox', cliFlag: '--session-sticky-enabled', default: true,
    label: '会话粘性路由',
    help: '同一会话（Codex session-id / prompt_cache_key）优先固定在同一账号，故障切号后保留暖账号列表，减少长会话跨号前缀缓存重算。',
  },
  contextReuseEnabled: {
    key: 'contextReuseEnabled', id: 'cfgContextReuse', type: 'checkbox', cliFlag: '--context-reuse-enabled', default: true,
    label: '复用云端会话（上下文增量续聊）',
    help: '同一账号且历史严格前缀增长时，只把新增的用户消息 / 工具结果增量发到已有豆包会话，避免每轮重发完整历史与工具定义；上下文压缩、换号或协议变化时自动新开会话。',
  },
  failoverEnabled: {
    key: 'failoverEnabled', id: 'cfgFailoverEnabled', type: 'checkbox', cliFlag: '--failover-enabled', default: true,
    label: '账号失败自动切换', help: '关闭后每个请求只尝试一个账号；输出开始后仍不会重试，避免流式内容错位。',
  },
  maxAccountAttempts: {
    key: 'maxAccountAttempts', id: 'cfgMaxAttempts', type: 'number', label: '单请求最大尝试账号数', cliFlag: '--max-account-attempts',
    min: 0, max: 100, step: 1, default: 0, unit: '个', help: '0 表示不限制，按可用账号持续故障切换。',
  },
  zeroQuotaWeight: {
    key: 'zeroQuotaWeight', id: 'cfgZeroQuotaWeight', type: 'number', label: '零额度账号权重（balanced）', cliFlag: '--zero-quota-weight',
    min: 0, max: 20, step: 0.1, default: 0.1, unit: '权重',
    help: '额度均衡策略下已知剩余额度为 0 的账号权重。默认 0.1 仅兜底；调高后无订阅但仍可聊天的账号也会参与轮转。',
  },
  cooldownSec: {
    key: 'cooldownSec', id: 'cfgCooldownSec', type: 'number', label: '限流冷却基准时间', cliFlag: '--cooldown-sec',
    min: 0, max: 86400, step: 1, default: 0, unit: '秒',
    help: '仅用于限流冷却：0=默认（710022002 / 710022004 首档至少 120 秒，连续命中指数退避，封顶 15 分钟）；retryAfter 优先。仅上游显式返回其他验证挑战时才固定挂起，需后台手动恢复。',
  },
  accountMinIntervalMs: {
    key: 'accountMinIntervalMs', id: 'cfgAccountMinInterval', type: 'number', label: '同账号最小请求间隔', cliFlag: '--account-min-interval-ms',
    min: 0, max: 600000, step: 100, default: 1200, unit: 'ms',
    help: '同一账号请求强制串行；命中限流后该账号间隔自适应翻倍（上限 15 秒），成功后每次只回落 20%。0 表示关闭最小间隔但仍保持串行。',
  },
  enableResponses: protocolSwitch('enableResponses', 'cfgEnableResponses', 'openai-responses', '--enable-responses'),
  enableChatCompletions: protocolSwitch('enableChatCompletions', 'cfgEnableChat', 'openai-chat-completions', '--enable-chat-completions'),
  enableAnthropic: protocolSwitch('enableAnthropic', 'cfgEnableAnthropic', 'anthropic-messages', '--enable-anthropic'),
  maxBodyMb: {
    key: 'maxBodyMb', id: 'cfgMaxBodyMb', type: 'number', label: '请求体大小上限', cliFlag: '--max-body-mb',
    min: 1, max: 200, step: 1, default: 20, unit: 'MB', help: '超过上限的请求直接返回 413，避免大请求占用内存。',
  },
};

const GATEWAY_CONFIG_SECTIONS = [
  { id: 'basic-network', group: 'basic', title: '网络', blocks: [{ layout: 'form-grid', fields: [FIELDS.host, FIELDS.port] }] },
  {
    id: 'basic-models', group: 'basic', title: '模型与路由',
    blocks: [{ layout: 'stack', fields: [FIELDS.defaultModel, FIELDS.fallbackModels, FIELDS.profile, FIELDS.fallbackProfiles] }],
  },
  { id: 'basic-timeout', group: 'basic', title: '超时', blocks: [{ layout: 'form-grid', fields: [FIELDS.timeoutSec] }] },
  {
    id: 'advanced-streaming', group: 'advanced', kicker: 'Streaming', title: '流式与输出',
    blocks: [{ layout: 'setting-grid', fields: [FIELDS.streamEnabled, FIELDS.nonStreamEnabled, FIELDS.streamKeepaliveMs, FIELDS.firstByteTimeoutSec, FIELDS.streamIdleTimeoutSec, FIELDS.chatStreamIncludeUsage] }],
  },
  {
    id: 'advanced-routing', group: 'advanced', kicker: 'Routing & Failover', title: '账号路由与故障切换',
    blocks: [
      { layout: 'stack', fields: [FIELDS.routingStrategy] },
      { layout: 'setting-grid', fields: [FIELDS.sessionStickyEnabled, FIELDS.contextReuseEnabled, FIELDS.failoverEnabled, FIELDS.maxAccountAttempts, FIELDS.zeroQuotaWeight, FIELDS.cooldownSec, FIELDS.accountMinIntervalMs] },
    ],
  },
  {
    id: 'advanced-protocols', group: 'advanced', kicker: 'Protocols', title: '协议端点开关',
    blocks: [{ layout: 'setting-grid', fields: [FIELDS.enableResponses, FIELDS.enableChatCompletions, FIELDS.enableAnthropic] }],
  },
  {
    id: 'advanced-limits', group: 'advanced', kicker: 'Limits', title: '请求限制',
    blocks: [{ layout: 'form-grid', fields: [FIELDS.maxBodyMb] }],
  },
];

const RISK_POLICY_FIELDS = [
  { key: 'enabled', id: 'riskEnabled', type: 'checkbox', layout: 'top', label: '启用风控记录与通道冷却' },
  { key: 'autoClearAccountsOnShared', id: 'riskAutoClear', type: 'checkbox', layout: 'top', label: '共享失败升级时自动撤销误伤账号冷却', help: '窗口内不同账号同码/同通道失败达到阈值升级通道冷却后，自动撤销误伤的账号级冷却' },
  { key: 'correlationWindowMs', id: 'riskWindow', type: 'number', layout: 'grid', label: '共享失败关联窗口（ms）', help: '窗口内不同账号同码/同通道失败达到阈值，自动升级通道冷却并撤销误伤的账号冷却' },
  { key: 'sharedFailureThreshold', id: 'riskThreshold', type: 'number', layout: 'grid', label: '共享失败账号阈值' },
  { key: 'accountCooldownBaseMs', id: 'riskAccBase', type: 'number', layout: 'grid', label: '账号冷却基准（ms）' },
  { key: 'accountCooldownMaxMs', id: 'riskAccMax', type: 'number', layout: 'grid', label: '账号冷却上限（ms）' },
  { key: 'channelCooldownBaseMs', id: 'riskChBase', type: 'number', layout: 'grid', label: '通道冷却基准（ms）' },
  { key: 'channelCooldownMaxMs', id: 'riskChMax', type: 'number', layout: 'grid', label: '通道冷却上限（ms）' },
  { key: 'cooldownMultiplier', id: 'riskMult', type: 'number', layout: 'grid', label: '连续命中倍率', step: 1 },
  { key: 'eventRetentionDays', id: 'riskRetention', type: 'number', layout: 'grid', label: '事件保留天数' },
  { key: 'maxConcurrentPerChannel', id: 'riskMaxConc', type: 'number', layout: 'grid', label: '每通道最大并发', help: '跨账号共享的通道闸门，建议 1；防止同一出口并发打多个账号触发场景级风控' },
  { key: 'channelMinIntervalMs', id: 'riskMinGap', type: 'number', layout: 'grid', label: '每通道最小请求间隔（ms）' },
  { key: 'codeScopes', id: 'riskScopes', type: 'json', layout: 'bottom', label: '错误码作用域映射（JSON）', help: 'profile=账号+通道线路独立冷却（推荐，不整号冷却）；channel=按通道冷却；account=按账号冷却；off=不冷却但仍记录事件' },
].map((field) => {
  if (field.type === 'number') {
    const limits = RISK_POLICY_INT_LIMITS[field.key] || [0, 0];
    return {
      ...field,
      min: limits[0],
      max: limits[1],
      step: field.step || 1,
      default: DEFAULT_RISK_POLICY[field.key],
    };
  }
  if (field.type === 'checkbox') return { ...field, default: DEFAULT_RISK_POLICY[field.key] !== false };
  return field;
});

export function getAdminUiMeta({ version = '' } = {}) {
  return {
    ok: true,
    version,
    profiles: [...GATEWAY_PROFILES],
    fallbackProfiles: [...GATEWAY_FALLBACK_PROFILES],
    routingStrategies: ROUTING_STRATEGIES.map((x) => ({ ...x })),
    protocols: ADMIN_PROTOCOLS.map((x) => ({ ...x })),
    surfaces: ADMIN_SURFACES.map((x) => ({ ...x })),
    gatewayConfig: {
      profiles: [...GATEWAY_PROFILES],
      fallbackProfiles: [...GATEWAY_FALLBACK_PROFILES],
      sections: GATEWAY_CONFIG_SECTIONS,
    },
    riskPolicy: {
      defaults: { ...DEFAULT_RISK_POLICY, codeScopes: { ...DEFAULT_RISK_POLICY.codeScopes } },
      scopes: ['profile', 'channel', 'account', 'off'],
      fields: RISK_POLICY_FIELDS,
    },
  };
}
