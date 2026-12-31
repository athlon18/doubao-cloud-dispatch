// 账号用量弹窗展示聚合入口：额度区块 / 签到区块 / Token 区块分别由同目录纯渲染组件承担。
import { usageQuotaHtml } from './usage-quota-section.js';
import { autoInfoHtml, usageCheckinHtml } from './usage-checkin-section.js';
import { usageTokenHtml } from './usage-token-section.js';

export { usageQuotaHtml, autoInfoHtml, usageCheckinHtml, usageTokenHtml };

export function renderAccountUsageHtml(data) {
  return usageQuotaHtml(data.quota, data.checkin, data.account, data.quotaOverview) + usageTokenHtml(data.usage, data.stats);
}
