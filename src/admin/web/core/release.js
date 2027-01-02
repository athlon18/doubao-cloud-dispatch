// 版本状态展示组件与发布版本检查。
import { $ } from './dom.js';
import { esc, fmtDuration } from './format.js';
import { state } from './state.js';
import { api } from './api.js';

  function releaseStatusInfo(rv, currentVersion) {
    const cur = String(rv?.currentVersion || currentVersion || '').replace(/^v/i, '');
    const latest = String(rv?.latestVersion || '').replace(/^v/i, '');
    if (!latest) {
      if (rv?.error) return { cls: 'err', latestText: '最新版本获取失败', detail: rv.error, alert: '' };
      return { cls: '', latestText: '最新版本检查中…', detail: '', alert: '' };
    }
    if (rv?.ahead === true) {
      return { cls: 'ok', latestText: `已是最新（公开版 v${latest}，当前更高）`, detail: rv.error || '', alert: '' };
    }
    if (rv?.refreshing) {
      return { cls: '', latestText: `最新 v${latest} · 后台检查更新中…`, detail: '', alert: '' };
    }
    if (rv.status === 'update_available' || rv.updateAvailable === true) {
      const link = rv.releaseUrl ? `<a href="${esc(rv.releaseUrl)}" target="_blank" rel="noopener noreferrer" style="margin-left:6px;text-decoration:underline">查看 Release</a>` : '';
      return {
        cls: 'warn', latestText: `最新 v${latest} · 未升级`, detail: rv.error || '',
        alert: `网关有新版本：当前 v${esc(cur)} → 最新 v${esc(latest)}，尚未升级。${link}`,
      };
    }
    return {
      cls: 'ok', latestText: `最新 v${latest} · 已是最新`,
      detail: rv.error || '', alert: '',
    };
  }
  function paintReleaseVersion(ov, rv) {
    const cur = String(ov?.version || rv?.currentVersion || '').replace(/^v/i, '');
    const info = releaseStatusInfo(rv, cur);
    const sideVersion = $('#sideVersion');
    if (sideVersion) sideVersion.textContent = '当前 v' + cur + ' · 已运行 ' + fmtDuration((ov?.uptimeSec || 0) * 1000);
    const sideRelease = $('#sideReleaseVersion');
    if (sideRelease) {
      sideRelease.textContent = info.latestText;
      sideRelease.className = 'release ' + info.cls;
      if (info.detail) sideRelease.title = info.detail; else sideRelease.removeAttribute('title');
    }
    const hint = $('#versionHint');
    if (hint) hint.textContent = `当前 v${cur} · ${info.latestText}`;
    const badge = $('#versionBadge');
    if (badge) {
      badge.className = 'badge ' + (info.cls === 'warn' ? 'warn' : (info.cls === 'ok' ? 'ok' : ''));
      badge.textContent = info.cls === 'warn' ? '未升级' : (info.cls === 'ok' ? '已是最新' : '待检查');
    }
    const alertBox = $('#releaseAlert');
    if (alertBox) alertBox.innerHTML = info.alert ? `<div class="alert warn" style="margin-bottom:14px">${info.alert}</div>` : '';
  }
  let releasePollTimer = null;
  async function refreshReleaseVersion(ov, depth = 0) {
    if (depth === 0 && releasePollTimer) { clearTimeout(releasePollTimer); releasePollTimer = null; }
    try {
      const r = await api('/release-version');
      if (r?.releaseVersion) {
        if (state.overview && state.overview === ov) state.overview.releaseVersion = r.releaseVersion;
        paintReleaseVersion(ov, r.releaseVersion);
        if (r.releaseVersion.refreshing && depth < 4 && state.overview === ov) {
          releasePollTimer = setTimeout(() => {
            releasePollTimer = null;
            if (state.overview === ov) refreshReleaseVersion(ov, depth + 1).catch(() => {});
          }, 1500);
        }
      }
    } catch (err) {
      const sideRelease = $('#sideReleaseVersion');
      if (sideRelease && !String(sideRelease.textContent || '').includes('失败')) {
        sideRelease.textContent = '最新版本获取失败';
        sideRelease.className = 'release err';
        sideRelease.title = String(err?.message || err || '');
      }
    }
  }

  function isManualCooldown(x) { return x?.requiresManualVerification === true; }
  function cooldownSummary(x) { return isManualCooldown(x) ? ('需人工验证' + (x.subtype ? ' · ' + x.subtype : '')) : ('冷却 ' + fmtDuration(x.remainingMs)); }

export { paintReleaseVersion, refreshReleaseVersion, isManualCooldown, cooldownSummary };
