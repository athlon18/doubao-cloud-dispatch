// 账号池可用性摘要：让 /health 与后台能明确区分「账号总数」和「真正可派发账号数」。
// 只用本地 rate-limit 台账判断，不发起任何上游请求。
import { getAccountBlock } from '../cloud/failover.mjs';

export function summarizeAccountAvailability(store, { now = Date.now(), file } = {}) {
  const accounts = store && typeof store.listAccounts === 'function' ? store.listAccounts() : [];
  const rateLimitFile = file || store?.paths?.rateLimit;
  let enabled = 0;
  let disabled = 0;
  let usable = 0;
  let manualVerification = 0;
  let coolingDown = 0;
  for (const account of accounts) {
    if (account.enabled === false) { disabled += 1; continue; }
    enabled += 1;
    let block = null;
    try { block = getAccountBlock(account.id, { file: rateLimitFile, now }); } catch { block = null; }
    if (!block) usable += 1;
    else if (block.requiresManualVerification === true) manualVerification += 1;
    else coolingDown += 1;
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
    allUnavailable: total > 0 && usable === 0,
  };
}
