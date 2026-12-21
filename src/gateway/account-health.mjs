// 账号池可用性摘要：让 /health 与后台能明确区分「账号总数」和「真正可派发账号数」。
// 只用本地 rate-limit 台账判断，不发起任何上游请求。
import { getAccountBlock, getChannelBlock } from '../cloud/failover.mjs';
import { accountChannel } from '../cloud/channels.mjs';

export function summarizeAccountAvailability(store, { now = Date.now(), file } = {}) {
  const accounts = store && typeof store.listAccounts === 'function' ? store.listAccounts() : [];
  const rateLimitFile = file || store?.paths?.rateLimit;
  let enabled = 0;
  let disabled = 0;
  let usable = 0;
  let manualVerification = 0;
  let coolingDown = 0;
  let channelBlocked = 0;
  for (const account of accounts) {
    if (account.enabled === false) { disabled += 1; continue; }
    enabled += 1;
    let block = null;
    let channelBlock = null;
    try {
      block = getAccountBlock(account.id, { file: rateLimitFile, now });
      if (!block) channelBlock = getChannelBlock(accountChannel(account), { file: rateLimitFile, now });
    } catch { /* ignore */ }
    if (block?.requiresManualVerification === true) { manualVerification += 1; continue; }
    if (block || channelBlock) {
      coolingDown += 1;
      if (channelBlock) channelBlocked += 1;
      continue;
    }
    usable += 1;
  }
  const total = accounts.length;
  return {
    total,
    enabled,
    disabled,
    usable,
    available: usable,
    manualVerification,
    coolingDown,
    channelBlocked,
    allUnavailable: total > 0 && usable === 0,
  };
}
