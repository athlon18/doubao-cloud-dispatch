// 统一通道标识：把 profile / surface / transport 归一成稳定的风险台账键。
// 通道用于区分「同一出口下不同上游接口」，避免把共享风控误记到单个账号头上。
export function normalizeProfile(value) {
  return String(value || '').trim().toLowerCase();
}

export function channelForRequest(profile, { useSamanthaChat = false, accountIdentity = null, transport = '' } = {}) {
  const p = normalizeProfile(profile);
  const surface = String(accountIdentity?.surface || '').trim().toLowerCase();
  const platform = String(accountIdentity?.platform || '').trim().toLowerCase();
  const t = String(transport || '').trim().toLowerCase();
  if (surface === 'windows-client') return 'win:samantha';
  if (surface === 'mac-client' || platform === 'macos' || p === 'mac' || p === 'desktop-mac' || t === 'samantha' || useSamanthaChat) {
    return 'mac:samantha';
  }
  if (p === 'ios') return 'ios:mobile-offline';
  if (p === 'android') return 'android:mobile-offline';
  if (p === 'desktop' || !p) return 'desktop:work';
  return `${p}:${t || 'work'}`;
}

export function accountChannel(account = {}) {
  const identity = account?.identity && typeof account.identity === 'object' ? account.identity : null;
  const profile = account?.profile || identity?.profile || '';
  return channelForRequest(profile, { accountIdentity: identity });
}

export function endpointForChannel(channel) {
  const c = String(channel || '');
  if (c === 'mac:samantha' || c === 'win:samantha') return '/samantha/chat/completion';
  if (c === 'ios:mobile-offline' || c === 'android:mobile-offline') return '/chat/completion';
  if (c === 'desktop:work') return '/chat/completion';
  return '/chat/completion';
}

export function transportForChannel(channel) {
  if (channel === 'mac:samantha' || channel === 'win:samantha') return 'samantha';
  if (channel === 'ios:mobile-offline' || channel === 'android:mobile-offline') return 'mobile-offline';
  return 'work';
}

export function channelBlockKey(channel) {
  return `channel:${String(channel || '').trim()}`;
}
