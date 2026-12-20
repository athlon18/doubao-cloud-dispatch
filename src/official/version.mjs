// 官方豆包 CLI 版本比较：只处理标准 semver（含 prerelease），避免额外依赖。

export function parseVersion(version) {
  if (typeof version !== 'string') return null;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u.exec(version.trim());
  if (!match) return null;
  const pre = match[4] ? match[4].split('.') : [];
  if (pre.some((part) => /^\d+$/u.test(part) && part.length > 1 && part[0] === '0')) return null;
  return { main: match.slice(1, 4).map((part) => BigInt(part)), pre };
}

export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left.main[i] !== right.main[i]) return left.main[i] > right.main[i] ? 1 : -1;
  }
  if (!left.pre.length && !right.pre.length) return 0;
  if (!left.pre.length) return 1;
  if (!right.pre.length) return -1;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i += 1) {
    if (left.pre[i] === undefined) return -1;
    if (right.pre[i] === undefined) return 1;
    if (left.pre[i] === right.pre[i]) continue;
    const xNumeric = /^\d+$/u.test(left.pre[i]);
    const yNumeric = /^\d+$/u.test(right.pre[i]);
    if (xNumeric && yNumeric) return BigInt(left.pre[i]) > BigInt(right.pre[i]) ? 1 : -1;
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return left.pre[i] > right.pre[i] ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(candidate, installed) {
  const result = compareVersions(candidate, installed);
  return result === null ? false : result > 0;
}

export function normalizeVersion(version) {
  const parsed = parseVersion(version);
  return parsed ? String(version).trim() : null;
}