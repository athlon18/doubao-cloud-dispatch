// 全局 UI 状态与页面标题。
export const state = {
  tab: 'overview',
  checkinProvider: 'qoder',
  events: null,
  overview: null,
  meta: null,
  metaError: '',
  config: null,
  models: null,
  modelError: '',
  accounts: [],
  keys: null,
  status: null,
  busy: false,
  accQuery: '',
  accFilter: 'all',
  accSelected: new Set(),
  configMode: 'basic',
  editingAccountId: '',
  routing: null,
  routeSummary: null,
};

export const titles = {
  overview: ['概览', '管理本机网关的账号、密钥和运行参数'],
  versions: ['版本中心', '桌面适配器、客户端版本态势、版本巡检与客户端画像包'],
  accounts: ['账号池', '多账号池实时分流、线路冷却状态与自动签到'],
  checkin: ['自动签到', '多平台每日签到任务中心：Qoder 等签到提供方'],
  events: ['活动中心', '统一聚合各平台限时活动、邀请码与奖励进度'],
  keys: ['API 密钥', '为不同客户端生成独立网关密钥'],
  config: ['网关配置', '基础设置与高级设置：模型、通道、流式、路由与协议端点'],
  models: ['模型目录', '从当前账号实时读取豆包动态模型列表'],
  test: ['快速测试', '用选定模型发一条真实测试消息'],
  risk: ['风控中心', '账号+通道线路隔离、动态策略与延迟/流量事件记录'],
  status: ['运行状态', '账号调用统计与通道冷却记录'],
};

// 侧栏导航定义：id / 标题 / 图标。
export const NAV = [
  ['overview', '概览', 'overview'],
  ['versions', '版本中心', 'layers'],
  ['accounts', '账号池', 'accounts'],
  ['checkin', '自动签到', 'checkin'],
  ['events', '活动中心', 'gift'],
  ['keys', 'API 密钥', 'keys'],
  ['config', '网关配置', 'config'],
  ['models', '模型目录', 'models'],
  ['test', '快速测试', 'test'],
  ['risk', '风控中心', 'shield'],
  ['status', '运行状态', 'status'],
];
