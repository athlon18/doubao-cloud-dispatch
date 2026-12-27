// 协议/参数级版本差异（P2）：
//   - 基于仓库内真实协议/签名档案（protocol.mjs 的 Samantha 公共 query/body/header 注释与构造、
//     mobile-protocol.mjs 的真机抓包 query 键表、signer.mjs 的桌面 UA 画像、client-versions.mjs
//     基线画像）抽取「协议锚点」，对比两份版本画像在 endpoint、query、body、headers(UA)、
//     signing/signer 锚点上的增删改，并给出 none/low/medium/high 影响等级。
//   - 只比较公开版本元数据；device_id / iid / tea_uuid / fp / web_tab_id / Cookie 等账号或进程身份
//     字段不进入版本差异，也不输出本机绝对路径。
import { samanthaUserAgentFor } from './signer.mjs';
import { ANDROID_QUERY_KEYS, IOS_QUERY_KEYS } from './mobile-protocol.mjs';
import { VOLATILE_QUERY_KEYS, VOLATILE_HEADER_KEYS } from './mobile-request-diff.mjs';

export const PROTOCOL_IMPACT_LEVELS = Object.freeze(['none', 'low', 'medium', 'high']);

const SEVERITY_RANK = Object.freeze({ none: 0, low: 1, medium: 2, high: 3 });

// 桌面 Samantha 公共 query 锚点（来自 protocol.mjs buildQuery 与实机日志注释）。
// 只保留公开版本/协议锚点；device_id/iid/tea_uuid/fp/web_tab_id/web_id 属账号或进程身份，不进版本 diff。
const DESKTOP_MAC_QUERY_KEYS = Object.freeze([
  'aid', 'real_aid', 'version_code', 'language', 'device_platform', 'doubao_device_platform',
  'runtime', 'runtime_version', 'pc_version', 'doubao_pc_version', 'chromium_version',
  'channel', 'client_platform', 'region', 'sys_region', 'samantha_web',
  'use-olympus-account', 'pkg_type', 'web_platform',
]);
const DESKTOP_WINDOWS_QUERY_KEYS = Object.freeze([
  'aid', 'channel', 'chromium_version', 'client_platform', 'device_platform',
  'doubao_device_platform', 'doubao_pc_version', 'language', 'os', 'pc_version', 'pkg_type',
  'real_aid', 'region', 'runtime', 'runtime_version', 'samantha_web', 'sys_region', 'tz_name',
  'use-olympus-account', 'version_code', 'web_platform',
]);

const DESKTOP_QUERY_ARCHIVE = Object.freeze({
  'mac-client': DESKTOP_MAC_QUERY_KEYS,
  'windows-client': DESKTOP_WINDOWS_QUERY_KEYS,
});

// body 公开结构键（protocol.mjs buildSamanthaPayload / mobile-protocol payload 顶层结构）。
const DESKTOP_BODY_KEYS = Object.freeze([
  'messages', 'completion_option', 'evaluate_option', 'local_conversation_id', 'local_message_id',
]);
const MOBILE_BODY_KEYS = Object.freeze([
  'messages', 'option', 'content', 'content_type', 'attachments', 'references',
]);

// 公开传输头（不含 Cookie / x-tt-token / ticket-guard 等凭据或动态签名头）。
const DESKTOP_HEADER_KEYS = Object.freeze(['content-type', 'agw-js-conv', 'accept', 'user-agent']);
const MOBILE_HEADER_KEYS = Object.freeze([
  'accept', 'content-type', 'user-agent', 'x-ttnet-req-biz-id',
  'x-vc-bdturing-sdk-version', 'sdk-version', 'passport-sdk-version',
]);

const MOBILE_SURFACES = new Set(['android', 'ios']);

function cleanText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function isVolatileQuery(key) {
  return VOLATILE_QUERY_KEYS.map((k) => k.toLowerCase()).includes(String(key || '').toLowerCase());
}

function isVolatileHeader(key) {
  const v = String(key || '').toLowerCase();
  return VOLATILE_HEADER_KEYS.map((k) => k.toLowerCase()).includes(v);
}

/** 按 surface 取协议参数足迹档案（query/header/body 键表）。 */
export function protocolArchiveFor(surface) {
  if (surface === 'android') {
    return { queryKeys: [...ANDROID_QUERY_KEYS], headerKeys: [...MOBILE_HEADER_KEYS], bodyKeys: [...MOBILE_BODY_KEYS] };
  }
  if (surface === 'ios') {
    return { queryKeys: [...IOS_QUERY_KEYS], headerKeys: [...MOBILE_HEADER_KEYS], bodyKeys: [...MOBILE_BODY_KEYS] };
  }
  return {
    queryKeys: [...(DESKTOP_QUERY_ARCHIVE[surface] || DESKTOP_WINDOWS_QUERY_KEYS)],
    headerKeys: [...DESKTOP_HEADER_KEYS],
    bodyKeys: [...DESKTOP_BODY_KEYS],
  };
}

/**
 * 从一份版本画像抽取协议锚点 bundle。快照不带线上 query/body/header 实表，
 * 因此锚点 = 基线/画像里的公开静态值 + 该端协议档案的参数足迹。
 */
export function buildProtocolAnchors(snapshot) {
  const s = snapshot || {};
  const surface = cleanText(s.surface, 40);
  const isMobile = MOBILE_SURFACES.has(surface);
  const proto = s.protocol && typeof s.protocol === 'object' ? s.protocol : {};
  const archive = protocolArchiveFor(surface);
  const ua = !isMobile
    ? samanthaUserAgentFor(surface, { pcVersion: cleanText(s.appVersion), chromiumVersion: cleanText(s.chromiumVersion) })
    : '';
  // 静态版本锚点：这些 query 键的值由版本画像直接决定，可做值级比较。
  const query = {
    pc_version: cleanText(s.appVersion),
    doubao_pc_version: cleanText(s.appVersion),
    runtime_version: cleanText(s.runtimeVersion),
    chromium_version: cleanText(s.chromiumVersion),
    channel: cleanText(s.channel),
    version_code: cleanText(s.versionCode),
    signer_version: cleanText(s.signerVersion),
  };
  const headers = Object.fromEntries(archive.headerKeys.map((k) => [
    k,
    k === 'user-agent' ? ua : '',
  ]));
  return {
    surface,
    profile: cleanText(proto.profile),
    endpoint: cleanText(proto.endpoint),
    transport: cleanText(proto.transport),
    signing: cleanText(proto.signing),
    signer: { profile: cleanText(s.signerProfile), version: cleanText(s.signerVersion) },
    ua,
    query,
    queryKeys: archive.queryKeys,
    headers,
    headerKeys: archive.headerKeys,
    bodyKeys: archive.bodyKeys,
  };
}

function diffValueMap(prev, curr, area, { changed, removed, added } = {}) {
  const findings = [];
  for (const key of new Set([...Object.keys(prev || {}), ...Object.keys(curr || {})])) {
    const from = cleanText((prev || {})[key]);
    const to = cleanText((curr || {})[key]);
    if (from && to) {
      if (from !== to) findings.push({ area, kind: area, op: 'changed', key, from, to, severity: changed || 'medium' });
    } else if (from && !to) {
      findings.push({ area, kind: area, op: 'removed', key, from, to: '', severity: removed || 'high' });
    } else if (!from && to) {
      findings.push({ area, kind: area, op: 'added', key, from: '', to, severity: added || 'low' });
    }
  }
  return findings;
}

function diffFootprint(prevKeys, currKeys, area) {
  const prev = new Set((prevKeys || []).map(String));
  const curr = new Set((currKeys || []).map(String));
  const findings = [];
  for (const key of [...prev].filter((k) => !curr.has(k))) {
    findings.push({ area, kind: 'footprint', op: 'removed', key, from: 'present', to: '', severity: 'medium' });
  }
  for (const key of [...curr].filter((k) => !prev.has(k))) {
    findings.push({ area, kind: 'footprint', op: 'added', key, from: '', to: 'present', severity: 'low' });
  }
  return findings;
}

function rankImpact(impact, severity) {
  return SEVERITY_RANK[severity] > SEVERITY_RANK[impact] ? severity : impact;
}

/**
 * 对比两份协议锚点 bundle（可直接传版本画像，函数内部会抽取锚点）。
 * 返回 `{ changed, impact, findings, summary }`；findings 每条带
 * `area: endpoint|query|body|headers|signing`、`op: added|removed|changed`、`key`、`from/to`、`severity`。
 */
export function diffProtocolAnchors(previous, current) {
  const prev = previous && previous.queryKeys ? previous : buildProtocolAnchors(previous);
  const curr = current && current.queryKeys ? current : buildProtocolAnchors(current);
  const findings = [];
  let impact = 'none';
  const bump = (severity) => { impact = rankImpact(impact, severity); };

  // 端点 / transport / 协议 profile / 签名方式：任一变化都视为高影响。
  const scalarChanges = [
    ['endpoint', prev.endpoint, curr.endpoint, 'high'],
    ['transport', prev.transport, curr.transport, 'high'],
    ['profile', prev.profile, curr.profile, 'high'],
    ['signing', prev.signing, curr.signing, 'high'],
  ];
  for (const [key, from, to, severity] of scalarChanges) {
    if (cleanText(from) !== cleanText(to)) {
      findings.push({ area: 'endpoint', kind: 'scalar', op: 'changed', key, from: cleanText(from), to: cleanText(to), severity });
      bump(severity);
    }
  }

  // signer 画像 / 版本锚点。
  for (const [key, from, to, severity] of [
    ['signerProfile', prev.signer.profile, curr.signer.profile, 'high'],
    ['signerVersion', prev.signer.version, curr.signer.version, 'high'],
  ]) {
    if (cleanText(from) !== cleanText(to)) {
      findings.push({ area: 'signing', kind: 'signer', op: 'changed', key, from: cleanText(from), to: cleanText(to), severity });
      bump(severity);
    }
  }

  // query 静态版本锚点值级比较；易变身份参数不参与。
  const queryFindings = diffValueMap(prev.query, curr.query, 'query', { changed: 'medium', removed: 'high', added: 'low' })
    .filter((f) => !isVolatileQuery(f.key));
  findings.push(...queryFindings);
  queryFindings.forEach((f) => bump(f.severity));

  // query 参数足迹：档案键表增删。
  const queryFootprint = diffFootprint(prev.queryKeys, curr.queryKeys, 'query');
  findings.push(...queryFootprint);
  queryFootprint.forEach((f) => bump(f.severity));

  // headers：UA 变化为 medium；其余公开头移除 medium、新增 low；凭据/动态签名头不参与。
  const headerFindings = diffValueMap(prev.headers, curr.headers, 'headers', { changed: 'medium', removed: 'medium', added: 'low' })
    .filter((f) => !isVolatileHeader(f.key));
  findings.push(...headerFindings);
  headerFindings.forEach((f) => bump(f.severity));
  const headerFootprint = diffFootprint(prev.headerKeys, curr.headerKeys, 'headers');
  findings.push(...headerFootprint);
  headerFootprint.forEach((f) => bump(f.severity));

  // body 结构足迹。
  const bodyFootprint = diffFootprint(prev.bodyKeys, curr.bodyKeys, 'body');
  findings.push(...bodyFootprint);
  bodyFootprint.forEach((f) => bump(f.severity));

  const summary = {
    endpointChanges: findings.filter((f) => f.area === 'endpoint').length,
    signingChanges: findings.filter((f) => f.area === 'signing').length,
    queryChanges: findings.filter((f) => f.area === 'query').length,
    headerChanges: findings.filter((f) => f.area === 'headers').length,
    bodyChanges: findings.filter((f) => f.area === 'body').length,
  };
  return { changed: findings.length > 0, impact, findings, summary };
}

/** 兼容别名：对两份版本画像做协议/参数级 diff。 */
export function diffClientVersionProtocols(previous, current) {
  return diffProtocolAnchors(previous, current);
}
