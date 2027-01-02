// 网关发布版本检查：对比当前运行版本与 GitHub 最新 Release。
// 只缓存公开版本元数据；网络失败不影响管理后台概览加载，状态明确返回 unknown。
import fs from 'node:fs';
import path from 'node:path';

export const RELEASE_VERSION_SCHEMA = 'dcd.release-version/v1';
export const DEFAULT_RELEASE_REPO = 'athlon18/doubao-cloud-dispatch';

const VERSION_RE = /^v?(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseVersion(value) {
  const m = VERSION_RE.exec(String(value ?? '').trim());
  if (!m) return null;
  return { nums: m[1].split('.').map(Number), pre: m[2] || '' };
}

export function normalizeVersion(value) {
  const parsed = parseVersion(value);
  if (!parsed) return '';
  return parsed.nums.join('.') + (parsed.pre ? `-${parsed.pre}` : '');
}

export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  const left = pa.pre.split('.');
  const right = pb.pre.split('.');
  const preLen = Math.max(left.length, right.length);
  for (let i = 0; i < preLen; i += 1) {
    const x = left[i];
    const y = right[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) > Number(y) ? 1 : -1;
    if (xn !== yn) return xn ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

function cleanReleaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') return '';
    return url.toString();
  } catch {
    return '';
  }
}

function safeError(err, fallback = 'release version check failed') {
  const text = String(err?.name === 'AbortError' ? 'request timed out' : (err?.message || err || fallback));
  return text.replace(/\s+/g, ' ').trim().slice(0, 200) || fallback;
}

function normalizeSnapshot(raw, repo) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.repo && raw.repo !== repo) return null;
  const latestVersion = normalizeVersion(raw.latestVersion || raw.tagName || '');
  const checkedMs = Date.parse(raw.checkedAt || '');
  if (!latestVersion || !Number.isFinite(checkedMs)) return null;
  return {
    repo,
    tagName: String(raw.tagName || `v${latestVersion}`).trim().slice(0, 64),
    latestVersion,
    releaseName: String(raw.releaseName || '').trim().slice(0, 160),
    releaseUrl: cleanReleaseUrl(raw.releaseUrl),
    publishedAt: raw.publishedAt || null,
    checkedAt: new Date(checkedMs).toISOString(),
  };
}

export function createReleaseVersionChecker({
  repo = process.env.DCD_RELEASE_REPO || DEFAULT_RELEASE_REPO,
  apiBase = 'https://api.github.com',
  cacheFile = '',
  fetchImpl = globalThis.fetch,
  ttlMs = 60 * 60 * 1000,
  aheadRefreshMs = 5 * 60 * 1000,
  failureTtlMs = 5 * 60 * 1000,
  timeoutMs = 5000,
  now = () => Date.now(),
  logger = null,
} = {}) {
  const repoName = String(repo || DEFAULT_RELEASE_REPO).trim().replace(/^\/+|\/+$/g, '');
  let memory = null;
  let memoryLoaded = false;
  let inflight = null;
  let lastFailure = null;

  function loadSnapshot() {
    if (memoryLoaded) return memory;
    memoryLoaded = true;
    if (!cacheFile) return null;
    try {
      memory = normalizeSnapshot(JSON.parse(fs.readFileSync(cacheFile, 'utf8')), repoName);
    } catch {
      memory = null;
    }
    return memory;
  }

  function saveSnapshot(snapshot) {
    memory = snapshot;
    memoryLoaded = true;
    if (!cacheFile) return;
    const tmp = `${cacheFile}.tmp-${process.pid}-${Date.now()}`;
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2));
      fs.renameSync(tmp, cacheFile);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      logger?.warn?.(`[release-version] cache write failed: ${safeError(err)}`);
    }
  }

  function isFresh(snapshot) {
    if (!snapshot?.checkedAt) return false;
    const checkedMs = Date.parse(snapshot.checkedAt);
    return Number.isFinite(checkedMs) && (now() - checkedMs) < ttlMs;
  }

  function buildResult(snapshot, currentVersion, extra = {}) {
    const current = normalizeVersion(currentVersion) || String(currentVersion || '').trim();
    const latest = snapshot?.latestVersion || '';
    const cmp = latest && current ? compareVersions(latest, current) : null;
    const updateAvailable = cmp === null ? null : cmp > 0;
    const ahead = cmp === null ? false : cmp < 0;
    const status = updateAvailable === true ? 'update_available' : (updateAvailable === false ? 'up_to_date' : 'unknown');
    return {
      schema: RELEASE_VERSION_SCHEMA,
      currentVersion: current,
      latestVersion: latest || null,
      updateAvailable,
      status,
      ahead,
      releaseName: snapshot?.releaseName || '',
      releaseUrl: snapshot ? cleanReleaseUrl(snapshot.releaseUrl) : '',
      publishedAt: snapshot?.publishedAt || null,
      checkedAt: snapshot?.checkedAt || null,
      source: snapshot ? 'github-releases' : 'unavailable',
      repo: repoName,
      stale: !isFresh(snapshot),
      ...(extra.error ? { error: extra.error } : {}),
      ...(extra.fetched ? { fetched: true } : {}),
      ...(extra.refreshing ? { refreshing: true } : {}),
    };
  }

  async function fetchLatest() {
    if (typeof fetchImpl !== 'function') throw new Error('fetch is not available');
    const url = `${String(apiBase).replace(/\/+$/, '')}/repos/${repoName}/releases/latest`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || 2500));
    let data = null;
    try {
      const res = await fetchImpl(url, {
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'doubao-cloud-dispatch-version-check',
          'x-github-api-version': '2022-11-28',
        },
        signal: controller.signal,
      });
      if (!res?.ok) {
        let detail = '';
        try {
          const body = await res?.json?.();
          if (body?.message) detail = `: ${String(body.message).slice(0, 120)}`;
        } catch { /* ignore */ }
        throw new Error(`GitHub releases HTTP ${res?.status || 0}${detail}`);
      }
      data = await res.json();
    } finally {
      clearTimeout(timer);
    }
    const tagName = String(data?.tag_name || data?.name || '').trim();
    const latestVersion = normalizeVersion(tagName);
    if (!latestVersion) throw new Error('GitHub release tag is not a valid version');
    return {
      repo: repoName,
      tagName: tagName.slice(0, 64),
      latestVersion,
      releaseName: String(data?.name || '').trim().slice(0, 160),
      releaseUrl: cleanReleaseUrl(data?.html_url),
      publishedAt: data?.published_at || null,
      checkedAt: new Date(now()).toISOString(),
    };
  }

  function startRefresh() {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const snapshot = await fetchLatest();
        saveSnapshot(snapshot);
        lastFailure = null;
        return { snapshot, fetched: true };
      } catch (err) {
        const message = safeError(err);
        lastFailure = { at: now(), message };
        logger?.warn?.(`[release-version] check failed: ${message}`);
        return { snapshot: loadSnapshot(), fetched: false, error: message };
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }

  async function refresh({ force = false } = {}) {
    const cached = loadSnapshot();
    if (!force) {
      if (isFresh(cached)) return { snapshot: cached, fetched: false };
      if (lastFailure && (now() - lastFailure.at) < failureTtlMs) {
        return { snapshot: cached, fetched: false, error: lastFailure.message };
      }
    }
    return startRefresh();
  }

  function snapshot(currentVersion) {
    return buildResult(loadSnapshot(), currentVersion);
  }

  async function check(currentVersion, { force = false } = {}) {
    const cached = loadSnapshot();
    const aheadOfCache = Boolean(cached && compareVersions(currentVersion, cached.latestVersion) === 1);
    const failureCooling = Boolean(lastFailure && (now() - lastFailure.at) < failureTtlMs);
    // 当前版本高于公开 Release 时，公开版可能只是发布滞后；允许限期后台复核一次，
    // 但同一份新缓存复核后短时间内不再重复触发，避免页面一直停在“后台检查更新中… / 待检查”。
    const checkedMs = Date.parse(String(cached?.checkedAt || ''));
    const aheadRecentlyChecked = Number.isFinite(checkedMs) && (now() - checkedMs) < Math.max(0, Number(aheadRefreshMs) || 0);
    const aheadNeedsRefresh = aheadOfCache && !aheadRecentlyChecked;
    // 有缓存且非显式 force 时走 stale-while-revalidate：立即返回缓存，过期或当前版本高于缓存时后台刷新，
    // 不再让概览页每次加载都同步等 GitHub API（境外访问经常 1~3 秒，超时还会拖到 5 秒）。
    if (cached && !force) {
      const needRefresh = !isFresh(cached) || aheadNeedsRefresh;
      let refreshing = Boolean(inflight);
      if (needRefresh && !failureCooling) {
        startRefresh();
        refreshing = true;
      }
      return buildResult(cached, currentVersion, {
        error: !isFresh(cached) && failureCooling ? lastFailure?.message : undefined,
        refreshing,
      });
    }
    const result = await refresh({ force });
    return buildResult(result.snapshot, currentVersion, { error: result.error, fetched: result.fetched });
  }

  return { repo: repoName, snapshot, check, waitForRefresh: () => inflight || Promise.resolve() };
}
