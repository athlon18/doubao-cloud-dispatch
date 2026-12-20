// 结构化对比「真机抓包请求」与「本地移动协议构造输出」。
// 只报告结构差异（缺失/多余/顺序/长度/指纹），不输出 Cookie、ticket、sessionid 等原始值。
import crypto from 'node:crypto';
import { isSensitiveKey } from './redact.mjs';

const HOP_BY_HOP = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'expect', 'te', 'proxy-connection', 'keep-alive',
]);

export const VOLATILE_QUERY_KEYS = Object.freeze(['_rticket', 'rticket']);
export const VOLATILE_HEADER_KEYS = Object.freeze([
  'bd-ticket-guard-client-data', 'tt-request-time', 'x-ss-req-ticket', 'x-tt-token', 'x-tt-e-k',
  'x-tt-token-supplement', 'x-tt-passport-mfa-token', 'content-length',
]);
export const VOLATILE_BODY_KEYS = Object.freeze(new Set([
  'local_message_id', 'block_id', 'unique_key', 'create_time_ms', 'local_conversation_id',
  'thread_local_message_id', 'conversation_id', 'last_section_id', 'last_message_index', 'request_id',
  'timestamp', 'time', 'nonce', 'a_bogus', 'x-argus', 'x-gorgon',
]));

function lowerSet(list) { return new Set(list.map((x) => String(x).toLowerCase())); }

export function valueFingerprint(value) {
  const s = String(value ?? '');
  return {
    length: s.length,
    sha256: crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 12),
  };
}

export function parseUrlForDiff(url) {
  try {
    const u = new URL(String(url));
    return {
      origin: u.origin,
      pathname: u.pathname,
      entries: [...u.searchParams.entries()].map(([k, v]) => [k, v]),
    };
  } catch {
    return { origin: '', pathname: '', entries: [], error: 'invalid_url' };
  }
}

function countEntries(entries) {
  const counts = new Map();
  for (const [k] of entries) counts.set(k, (counts.get(k) || 0) + 1);
  return counts;
}

function firstSequenceMismatch(localKeys, capturedKeys) {
  const max = Math.max(localKeys.length, capturedKeys.length);
  for (let i = 0; i < max; i += 1) {
    if (localKeys[i] !== capturedKeys[i]) {
      return {
        index: i,
        localKey: localKeys[i] ?? null,
        capturedKey: capturedKeys[i] ?? null,
        localAround: localKeys.slice(Math.max(0, i - 1), i + 2),
        capturedAround: capturedKeys.slice(Math.max(0, i - 1), i + 2),
      };
    }
  }
  return null;
}

export function diffQueryEntries(localEntries, capturedEntries) {
  const lc = countEntries(localEntries);
  const cc = countEntries(capturedEntries);
  const localKeys = localEntries.map(([k]) => k);
  const capturedKeys = capturedEntries.map(([k]) => k);
  const localMap = new Map();
  const capturedMap = new Map();
  for (const [k, v] of localEntries) {
    if (!localMap.has(k)) localMap.set(k, []);
    localMap.get(k).push(v);
  }
  for (const [k, v] of capturedEntries) {
    if (!capturedMap.has(k)) capturedMap.set(k, []);
    capturedMap.get(k).push(v);
  }
  const missingInLocal = [...capturedMap.keys()].filter((k) => !localMap.has(k));
  const extraInLocal = [...localMap.keys()].filter((k) => !capturedMap.has(k));
  const countDiffs = [];
  const duplicateKeysLocal = [];
  const duplicateKeysCaptured = [];
  for (const [k, n] of lc) if (n > 1) duplicateKeysLocal.push({ key: k, count: n });
  for (const [k, n] of cc) if (n > 1) duplicateKeysCaptured.push({ key: k, count: n });
  for (const k of new Set([...lc.keys(), ...cc.keys()])) {
    const a = lc.get(k) || 0;
    const b = cc.get(k) || 0;
    if (a !== b) countDiffs.push({ key: k, localCount: a, capturedCount: b });
  }
  const valueDiffs = [];
  const volatile = lowerSet(VOLATILE_QUERY_KEYS);
  for (const k of new Set([...localMap.keys(), ...capturedMap.keys()])) {
    const lv = localMap.get(k) || [];
    const cv = capturedMap.get(k) || [];
    const n = Math.min(lv.length, cv.length);
    for (let i = 0; i < n; i += 1) {
      if (lv[i] !== cv[i]) {
        valueDiffs.push({
          key: k,
          index: i,
          local: valueFingerprint(lv[i]),
          captured: valueFingerprint(cv[i]),
          dynamic: volatile.has(k.toLowerCase()),
        });
      }
    }
  }
  const orderChanged = localKeys.join('\u0000') !== capturedKeys.join('\u0000');
  const firstOrderMismatch = orderChanged ? firstSequenceMismatch(localKeys, capturedKeys) : null;
  // 共享 key 的相对顺序是否改变（排除了单纯缺失/多余 key 的情况）
  const commonLocal = localKeys.filter((k) => cc.has(k));
  const commonCaptured = capturedKeys.filter((k) => lc.has(k));
  const sharedOrderChanged = commonLocal.join('\u0000') !== commonCaptured.join('\u0000');
  return {
    localKeyCount: localEntries.length,
    capturedKeyCount: capturedEntries.length,
    uniqueLocalKeys: localMap.size,
    uniqueCapturedKeys: capturedMap.size,
    missingInLocal,
    extraInLocal,
    countDiffs,
    duplicateKeysLocal,
    duplicateKeysCaptured,
    valueDiffs,
    orderChanged,
    sharedOrderChanged,
    firstOrderMismatch,
  };
}

export function diffUrls(localUrl, capturedUrl) {
  const local = parseUrlForDiff(localUrl);
  const captured = parseUrlForDiff(capturedUrl);
  const query = diffQueryEntries(local.entries, captured.entries);
  return {
    originSame: local.origin === captured.origin,
    pathSame: local.pathname === captured.pathname,
    local: { origin: local.origin, pathname: local.pathname },
    captured: { origin: captured.origin, pathname: captured.pathname },
    ...(local.error || captured.error ? { error: local.error || captured.error } : {}),
    query,
  };
}

export function diffHeaders(localHeaders, capturedHeaders) {
  const volatile = lowerSet(VOLATILE_HEADER_KEYS);
  const localEntries = [];
  const capturedEntries = [];
  const localIgnoredHopByHop = [];
  const capturedIgnoredHopByHop = [];
  for (const [k, v] of Object.entries(localHeaders || {})) {
    if (HOP_BY_HOP.has(k.toLowerCase())) { localIgnoredHopByHop.push(k); continue; }
    localEntries.push([k, String(v ?? '')]);
  }
  for (const [k, v] of Object.entries(capturedHeaders || {})) {
    if (HOP_BY_HOP.has(k.toLowerCase())) { capturedIgnoredHopByHop.push(k); continue; }
    capturedEntries.push([k, String(v ?? '')]);
  }
  const localByLower = new Map();
  const capturedByLower = new Map();
  for (const [k, v] of localEntries) localByLower.set(k.toLowerCase(), { key: k, value: v });
  for (const [k, v] of capturedEntries) capturedByLower.set(k.toLowerCase(), { key: k, value: v });
  const missingInLocal = capturedEntries
    .filter(([k]) => !localByLower.has(k.toLowerCase()))
    .map(([k]) => k);
  const extraInLocal = localEntries
    .filter(([k]) => !capturedByLower.has(k.toLowerCase()))
    .map(([k]) => k);
  const wireOnlyMissing = missingInLocal.filter((k) => !HOP_BY_HOP.has(k.toLowerCase()));
  const caseMismatches = [];
  const valueDiffs = [];
  for (const [lower, l] of localByLower) {
    const c = capturedByLower.get(lower);
    if (!c) continue;
    if (l.key !== c.key) caseMismatches.push({ lower, local: l.key, captured: c.key });
    if (l.value !== c.value) {
      valueDiffs.push({
        key: l.key,
        capturedKey: c.key,
        local: valueFingerprint(l.value),
        captured: valueFingerprint(c.value),
        dynamic: volatile.has(lower) || isSensitiveKey(l.key) || isSensitiveKey(c.key),
        sensitive: isSensitiveKey(l.key) || isSensitiveKey(c.key),
      });
    }
  }
  const localOrder = localEntries.map(([k]) => k);
  const capturedOrder = capturedEntries.map(([k]) => k);
  const localLowerOrder = localEntries.map(([k]) => k.toLowerCase());
  const capturedLowerOrder = capturedEntries.map(([k]) => k.toLowerCase());
  const orderChanged = localLowerOrder.join('\u0000') !== capturedLowerOrder.join('\u0000');
  const firstOrderMismatch = orderChanged ? firstSequenceMismatch(localOrder, capturedOrder) : null;
  const commonLocal = localLowerOrder.filter((k) => capturedByLower.has(k));
  const commonCaptured = capturedLowerOrder.filter((k) => localByLower.has(k));
  return {
    localCount: localEntries.length,
    capturedCount: capturedEntries.length,
    missingInLocal,
    extraInLocal,
    wireOnlyMissing,
    caseMismatches,
    valueDiffs,
    orderChanged,
    sharedOrderChanged: commonLocal.join('\u0000') !== commonCaptured.join('\u0000'),
    firstOrderMismatch,
    ignoredHopByHop: { local: localIgnoredHopByHop, captured: capturedIgnoredHopByHop },
  };
}

function bodyType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function bodyPath(parent, key) {
  return /^\d+$/.test(key) ? `${parent}[${key}]` : (parent ? `${parent}.${key}` : key);
}

export function diffBodies(localBody, capturedBody, { maxDiffs = 300 } = {}) {
  const parse = (v) => {
    if (typeof v === 'string') {
      try { return { ok: true, value: JSON.parse(v) }; } catch { return { ok: false, error: 'invalid_json' }; }
    }
    return { ok: true, value: v };
  };
  const l = parse(localBody);
  const c = parse(capturedBody);
  if (!l.ok || !c.ok) {
    return { error: !l.ok ? 'local_invalid_json' : 'captured_invalid_json', missingInLocal: [], extraInLocal: [], typeMismatches: [], arrayLengthDiffs: [], valueDiffs: [], truncated: false };
  }
  if (c.value === undefined || c.value === null) {
    return { capturedBodyMissing: true, missingInLocal: [], extraInLocal: [], typeMismatches: [], arrayLengthDiffs: [], valueDiffs: [], truncated: false };
  }
  const out = {
    localRootType: bodyType(l.value),
    capturedRootType: bodyType(c.value),
    missingInLocal: [],
    extraInLocal: [],
    typeMismatches: [],
    arrayLengthDiffs: [],
    valueDiffs: [],
    truncated: false,
  };
  let diffCount = 0;
  const add = (bucket, item) => {
    if (diffCount >= maxDiffs) { out.truncated = true; return; }
    diffCount += 1;
    out[bucket].push(item);
  };
  const walk = (lv, cv, pathStr, depth) => {
    if (depth > 14 || diffCount >= maxDiffs) { out.truncated = true; return; }
    const lt = bodyType(lv);
    const ct = bodyType(cv);
    if (lt !== ct) {
      add('typeMismatches', { path: pathStr || '$', localType: lt, capturedType: ct });
      return;
    }
    if (lt === 'object') {
      for (const k of Object.keys(cv)) {
        if (!(k in lv)) add('missingInLocal', { path: bodyPath(pathStr, k), capturedType: bodyType(cv[k]) });
      }
      for (const k of Object.keys(lv)) {
        if (!(k in cv)) add('extraInLocal', { path: bodyPath(pathStr, k), localType: bodyType(lv[k]) });
      }
      for (const k of Object.keys(cv)) {
        if (k in lv) walk(lv[k], cv[k], bodyPath(pathStr, k), depth + 1);
      }
      return;
    }
    if (lt === 'array') {
      if (lv.length !== cv.length) {
        add('arrayLengthDiffs', { path: pathStr || '$', localLength: lv.length, capturedLength: cv.length });
      }
      const n = Math.min(lv.length, cv.length);
      for (let i = 0; i < n && diffCount < maxDiffs; i += 1) walk(lv[i], cv[i], bodyPath(pathStr, String(i)), depth + 1);
      return;
    }
    if (lv !== cv) {
      const leaf = (pathStr || '').split('.').pop()?.replace(/\[\d+\]$/u, '') || '';
      add('valueDiffs', {
        path: pathStr || '$',
        local: valueFingerprint(lv),
        captured: valueFingerprint(cv),
        dynamic: VOLATILE_BODY_KEYS.has(leaf) || isSensitiveKey(leaf),
      });
    }
  };
  walk(l.value, c.value, '', 0);
  // arrayLengthDiffs 不属于初始结构，保证字段总存在便于上游消费
  out.arrayLengthDiffs = out.arrayLengthDiffs || [];
  return out;
}

export function diffMobileRequest({ profile, capture = {}, local = {} } = {}) {
  const urlDiff = diffUrls(local.url, capture.url);
  const headerDiff = diffHeaders(local.headers, capture.headers);
  const bodyDiff = diffBodies(local.body ?? local.payload, capture.body);
  const findings = [];
  for (const k of headerDiff.wireOnlyMissing) {
    findings.push({ level: 'high', kind: 'header_missing_in_local', key: k });
  }
  for (const k of headerDiff.extraInLocal) {
    findings.push({ level: 'info', kind: 'header_extra_in_local', key: k });
  }
  for (const m of headerDiff.caseMismatches) {
    findings.push({ level: 'low', kind: 'header_case_mismatch', key: m.local, capturedKey: m.captured });
  }
  for (const k of urlDiff.query.missingInLocal) {
    findings.push({ level: 'high', kind: 'query_missing_in_local', key: k });
  }
  for (const k of urlDiff.query.extraInLocal) {
    findings.push({ level: 'info', kind: 'query_extra_in_local', key: k });
  }
  for (const c of urlDiff.query.countDiffs) {
    findings.push({ level: 'medium', kind: 'query_count_mismatch', key: c.key, localCount: c.localCount, capturedCount: c.capturedCount });
  }
  if (urlDiff.query.sharedOrderChanged) {
    // 真机 query 由哈希表遍历生成，多次抓包 key 顺序会随机变化；保留诊断但不阻塞结构判定。
    findings.push({ level: 'info', kind: 'query_order_mismatch', randomizedOnWire: true, firstOrderMismatch: urlDiff.query.firstOrderMismatch });
  }
  if (!urlDiff.originSame || !urlDiff.pathSame) {
    findings.push({ level: 'high', kind: 'endpoint_mismatch', local: urlDiff.local, captured: urlDiff.captured });
  }
  for (const m of bodyDiff.missingInLocal || []) {
    findings.push({ level: 'high', kind: 'body_missing_in_local', path: m.path, capturedType: m.capturedType });
  }
  for (const e of bodyDiff.extraInLocal || []) {
    findings.push({ level: 'info', kind: 'body_extra_in_local', path: e.path, localType: e.localType });
  }
  for (const t of bodyDiff.typeMismatches || []) {
    findings.push({ level: 'high', kind: 'body_type_mismatch', path: t.path, localType: t.localType, capturedType: t.capturedType });
  }
  const structuralMatch = findings.every((f) => f.level === 'low' || f.level === 'info');
  return {
    profile,
    structuralMatch,
    summary: {
      headerMissingInLocal: headerDiff.missingInLocal.length,
      headerWireOnlyMissingInLocal: headerDiff.wireOnlyMissing.length,
      headerExtraInLocal: headerDiff.extraInLocal.length,
      headerCaseMismatches: headerDiff.caseMismatches.length,
      headerValueDiffs: headerDiff.valueDiffs.length,
      queryMissingInLocal: urlDiff.query.missingInLocal.length,
      queryExtraInLocal: urlDiff.query.extraInLocal.length,
      queryCountDiffs: urlDiff.query.countDiffs.length,
      queryOrderChanged: urlDiff.query.sharedOrderChanged,
      queryValueDiffs: urlDiff.query.valueDiffs.length,
      bodyMissingInLocal: (bodyDiff.missingInLocal || []).length,
      bodyExtraInLocal: (bodyDiff.extraInLocal || []).length,
      bodyTypeMismatches: (bodyDiff.typeMismatches || []).length,
      bodyValueDiffs: (bodyDiff.valueDiffs || []).length,
    },
    findings,
    url: urlDiff,
    headers: headerDiff,
    body: bodyDiff,
  };
}