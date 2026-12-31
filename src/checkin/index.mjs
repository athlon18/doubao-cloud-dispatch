// 签到子系统公共出口：提供方契约、内置注册表与 hub。
export { normalizeCheckinProvider } from './contract.mjs';
export { createCheckinHub, BUILTIN_CHECKIN_PROVIDERS } from './hub.mjs';
export { qoderCheckinProvider } from './providers/qoder.mjs';
