// WorkBuddy 签到提供方：把 src/workbuddy 领域模块适配为通用签到 Provider。
// 国内版与国际版分账号存储；调度走 hub 通用调度器（北京时间 00:00 换日、00:05 执行）。
import { createWorkBuddyService } from '../../workbuddy/index.mjs';
import {
  WORKBUDDY_SCHEDULE, WORKBUDDY_CHECKIN_CAPABILITIES, WORKBUDDY_CHECKIN_UI,
} from '../../workbuddy/constants.mjs';
import { handleWorkBuddyAdmin } from './workbuddy-admin.mjs';
import { runWorkBuddyCli } from './workbuddy-cli.mjs';
import { createWorkBuddyEvents } from '../events/providers/workbuddy.mjs';

export const workbuddyCheckinProvider = {
  id: 'workbuddy',
  title: 'WorkBuddy 签到',
  short_title: 'WorkBuddy',
  description: '腾讯 WorkBuddy 每日签到（国内版 / 国际版）：网页授权登录、令牌管理、自动与手动领取',
  icon: 'workbuddy',
  capabilities: WORKBUDDY_CHECKIN_CAPABILITIES,
  ui: WORKBUDDY_CHECKIN_UI,
  env_disable: 'DCD_WORKBUDDY_SCHEDULER',
  schedule: WORKBUDDY_SCHEDULE,
  createService(ctx = {}) {
    const { configDir, logger, fetchImpl, now, pollIntervalMs, sleepImpl } = ctx;
    return createWorkBuddyService({
      configDir,
      ...(logger !== undefined ? { logger } : {}),
      ...(fetchImpl !== undefined ? { fetchImpl } : {}),
      ...(now !== undefined ? { now } : {}),
      ...(pollIntervalMs !== undefined ? { pollIntervalMs } : {}),
      ...(sleepImpl !== undefined ? { sleepImpl } : {}),
    });
  },
  createEvents: (runtime = {}) => createWorkBuddyEvents({ service: runtime.service, fetchImpl: runtime.fetchImpl, logger: runtime.logger, now: runtime.now }),
  admin: { handle: (args) => handleWorkBuddyAdmin({ workbuddy: args.service, ...args }) },
  cli: { run: (args) => runWorkBuddyCli(args) },
};
