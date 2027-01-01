// 签到子系统公共出口：提供方契约、调度元数据/通用调度器、内置注册表与 hub。
export { normalizeCheckinProvider, normalizeCheckinSchedule, DEFAULT_CHECKIN_SCHEDULE } from './contract.mjs';
export { createCheckinHub, BUILTIN_CHECKIN_PROVIDERS } from './hub.mjs';
export { createHubScheduler, businessDayKey, isScheduleDue, backoffDelayMs } from './scheduler.mjs';
export { qoderCheckinProvider } from './providers/qoder.mjs';
export { doubaoCheckinProvider, DOUBAO_CHECKIN_SCHEDULE } from './providers/doubao.mjs';
export { workbuddyCheckinProvider } from './providers/workbuddy.mjs';
export { WORKBUDDY_SCHEDULE, WORKBUDDY_STATUS } from '../workbuddy/constants.mjs';
