// Qoder 签到提供方：把 src/qoder 领域模块适配为通用签到 Provider。
import { createQoderService } from '../../qoder/index.mjs';
import { handleQoderAdmin } from './qoder-admin.mjs';
import { runQoderCli } from './qoder-cli.mjs';

export const qoderCheckinProvider = {
  id: 'qoder',
  title: 'Qoder 签到',
  short_title: 'Qoder',
  description: '每日 Credits / QBot 活动自动领取与多账号令牌管理',
  icon: 'qoder',
  env_disable: 'DCD_QODER_SCHEDULER',
  createService(ctx) {
    const { configDir, logger, fetchImpl, now, pollIntervalMs, homeDir, sleepImpl, timers } = ctx;
    return createQoderService({
      configDir,
      ...(logger !== undefined ? { logger } : {}),
      ...(fetchImpl !== undefined ? { fetchImpl } : {}),
      ...(now !== undefined ? { now } : {}),
      ...(pollIntervalMs !== undefined ? { pollIntervalMs } : {}),
      ...(homeDir !== undefined ? { homeDir } : {}),
      ...(sleepImpl !== undefined ? { sleepImpl } : {}),
      ...(timers !== undefined ? { timers } : {}),
    });
  },
  admin: { handle: ({ service, ...rest }) => handleQoderAdmin({ qoder: service, ...rest }) },
  cli: { run: (args) => runQoderCli(args) },
};
