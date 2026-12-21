// 客户端版本/身份漂移检测：对比账号持久身份与当前对齐基线、热更新 runtime_version。
import { CLIENT_SURFACES } from './identity.mjs';
import { resolveSamanthaRuntimeVersionInfo, readSamanthaVersionProfile } from './samantha-runtime.mjs';

function uaVersion(ua) {
  const m = String(ua || '').match(/SamanthaDoubao\/([0-9.]+)/);
  return m ? m[1] : '';
}

function uaChromeVersion(ua) {
  const m = String(ua || '').match(/Chrome\/([0-9.]+)/);
  return m ? m[1] : '';
}

/**
 * @param {{accounts?: Array<{id?:string,label?:string,identity?:object}>, env?: object}} input
 * @returns {{ok:boolean, runtime:{version:string,source:string,path?:string}, accountsChecked:number, drifts:Array<object>}}
 */
export function detectVersionDrift({ accounts = [], env = process.env } = {}) {
  const resolvedRuntime = resolveSamanthaRuntimeVersionInfo({ env, surface: 'mac-client' });
  const runtimesBySurface = {
    'mac-client': resolvedRuntime,
    'windows-client': resolveSamanthaRuntimeVersionInfo({ env, surface: 'windows-client' }),
  };
  const profilesBySurface = {
    'mac-client': readSamanthaVersionProfile(env, Date.now(), { surface: 'mac-client' }),
    'windows-client': readSamanthaVersionProfile(env, Date.now(), { surface: 'windows-client' }),
  };
  const drifts = [];
  let accountsChecked = 0;

  const add = (account, surface, field, expected, actual) => {
    drifts.push({
      accountId: account.id || '',
      label: account.label || '',
      surface,
      field,
      expected,
      actual,
    });
  };

  for (const account of Array.isArray(accounts) ? accounts : []) {
    const identity = account?.identity && typeof account.identity === 'object' ? account.identity : null;
    if (!identity) continue;
    const surface = String(identity.surface || '');
    const meta = CLIENT_SURFACES[surface];
    if (!meta) continue;
    accountsChecked += 1;
    const accountRuntime = runtimesBySurface[surface] || resolveSamanthaRuntimeVersionInfo({ env, identity, surface });
    const hotProfile = profilesBySurface[surface] || null;
    const expected = hotProfile ? {
      pcVersion: hotProfile.pcVersion || meta.pcVersion,
      chromiumVersion: hotProfile.chromiumVersion || meta.chromiumVersion,
      channel: hotProfile.channel || meta.channel,
      userAgent: hotProfile.userAgent || meta.userAgent,
    } : meta;
    const expectedChrome = uaChromeVersion(expected.userAgent) || '147.0.0.0';

    if (identity.pcVersion !== expected.pcVersion) add(account, surface, 'pcVersion', expected.pcVersion, identity.pcVersion || '');
    if (uaVersion(identity.userAgent) !== expected.pcVersion) add(account, surface, 'userAgentVersion', expected.pcVersion, uaVersion(identity.userAgent) || '');
    if (uaChromeVersion(identity.userAgent) !== expectedChrome) add(account, surface, 'userAgentChromeVersion', expectedChrome, uaChromeVersion(identity.userAgent) || '');
    if (identity.chromiumVersion !== expected.chromiumVersion) add(account, surface, 'chromiumVersion', expected.chromiumVersion, identity.chromiumVersion || '');
    if (identity.runtimeVersion !== accountRuntime.version) add(account, surface, 'runtimeVersion', accountRuntime.version, identity.runtimeVersion || '');
    if (identity.samanthaRuntimeVersion && identity.samanthaRuntimeVersion !== accountRuntime.version) {
      add(account, surface, 'samanthaRuntimeVersion', accountRuntime.version, identity.samanthaRuntimeVersion);
    }
    if (identity.channel !== expected.channel) add(account, surface, 'channel', expected.channel, identity.channel || '');
    if (!identity.deviceId || identity.teaUuid !== identity.deviceId) {
      add(account, surface, 'teaUuid', 'deviceId', identity.teaUuid ? 'different_value' : 'missing');
    }
    if (!identity.deviceId || identity.fp !== ('verify_' + identity.deviceId)) {
      add(account, surface, 'fp', 'verify_<deviceId>', identity.fp ? 'different_value' : 'missing');
    }
  }

  return {
    ok: drifts.length === 0,
    runtime: resolvedRuntime,
    runtimes: runtimesBySurface,
    accountsChecked,
    drifts,
  };
}
