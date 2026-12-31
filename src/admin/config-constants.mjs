// 管理后台与配置校验共用的枚举常量（单一权威定义，避免前后端各写一份）。
export const GATEWAY_PROFILES = Object.freeze(['auto', 'desktop', 'mac', 'ios', 'android']);
export const GATEWAY_FALLBACK_PROFILES = Object.freeze(['desktop', 'mac', 'ios', 'android']);
export const GATEWAY_ROUTING_STRATEGIES = Object.freeze(['round_robin', 'priority', 'balanced']);
