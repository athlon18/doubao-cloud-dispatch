// 概览页：核心统计、接入信息、快捷入口与版本提示。
import { api, esc, icon, fmtDuration, state, paintReleaseVersion, refreshReleaseVersion } from '../core/shared.js';

  async function renderOverview(c) {
    const ov = await api('/overview'); state.overview = ov;
    const base = location.origin + '/v1';
    const gw = ov.gateway || {};
    const pool = ov.accountSummary || {};
    const rs = ov.routeSummary || {};
    const usable = Number(pool.usable ?? ov.counts.enabledAccounts) || 0;
    const trafficAccounts = Number(pool.enabled ?? ov.counts.enabledAccounts ?? 0) || 0;
    const parkedAccounts = Number(pool.parked ?? 0) || 0;
    const disabledAccounts = Number(pool.disabled ?? 0) || 0;
    const cooling = Number(pool.coolingDown ?? ov.counts.activeCooldowns ?? 0) || 0;
    const manual = Number(pool.manualVerification ?? 0) || 0;
    const usableRoutes = Number(rs.usableRoutes ?? 0);
    const totalRoutes = Number(rs.totalRoutes ?? 0);
    const blockedRoutes = Number(rs.blockedRoutes ?? 0);
    const totalAccounts = Number(pool.total ?? ov.counts.accounts ?? 0) || 0;
    const allParked = trafficAccounts === 0 && totalAccounts > 0;
    const poolAlert = pool.allUnavailable
      ? '<div class="alert danger" style="margin-bottom:14px">账号池当前全部不可用：' + esc(totalAccounts) + ' 个账号没有可用通道，请立即检查「账号池」与「风控中心」。</div>'
      : (allParked
        ? '<div class="alert" style="margin-bottom:14px">当前没有账号承担网关流量：已停用 ' + esc(disabledAccounts) + ' 个，已挂起 ' + esc(parkedAccounts) + ' 个；后台签到与活动不受影响。</div>'
        : ((cooling || manual || blockedRoutes) ? '<div class="alert warn" style="margin-bottom:14px">账号池有异常：可用 ' + esc(usable) + ' / ' + esc(totalAccounts) + '，冷却 ' + esc(cooling) + '，验证挂起 ' + esc(manual) + '，线路冷却 ' + esc(blockedRoutes) + '。</div>' : ''));
    c.innerHTML = `
      <div id="releaseAlert"></div>
      ${poolAlert}
      <div class="grid stats">
        <div class="card stat-card">
          <div class="stat-top"><span class="label">豆包账号</span><span class="stat-icon green">${icon('accounts')}</span></div>
          <div><div class="value ok">${trafficAccounts}<span class="muted" style="font-size:14px;font-weight:500"> / ${totalAccounts}</span></div><div class="hint">承担流量 ${trafficAccounts} · 挂起 ${parkedAccounts} · 停用 ${disabledAccounts} · 可用 ${usable} · 冷却 ${cooling} · 验证 ${manual} · 可用线路 ${usableRoutes}/${totalRoutes}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">网关 API 密钥</span><span class="stat-icon">${icon('keys')}</span></div>
          <div><div class="value">${ov.counts.keys}</div><div class="hint">${ov.gateway.apiKeyConfigured ? '已启用鉴权' : '未配置密钥，仅建议本机使用'}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">默认模型</span><span class="stat-icon amber">${icon('models')}</span></div>
          <div><div class="value text" title="${esc(gw.defaultModel || '目录第一项')}">${esc(gw.defaultModel || '目录第一项')}</div><div class="hint">profile: ${esc(gw.profile || 'auto')}</div></div>
        </div>
        <div class="card stat-card">
          <div class="stat-top"><span class="label">运行时长 · 版本</span><span class="stat-icon slate">${icon('clock')}</span></div>
          <div><div class="value" style="font-size:20px">${esc(fmtDuration(ov.uptimeSec * 1000))}</div><div class="hint" id="versionHint">当前 v${esc(ov.version)} · 最新版本检查中…</div><div style="margin-top:6px"><span class="badge" id="versionBadge">待检查</span></div></div>
        </div>
      </div>
      <div class="grid two-col" style="margin-top:16px">
        <div class="card">
          <div class="card-head"><div><h2>连接信息</h2><div class="desc">客户端使用下方地址和 API 密钥接入网关</div></div></div>
          <div class="copy-row"><code>${esc(base)}</code><button class="btn sm" data-copy="${esc(base)}">${icon('copy', 'sm')}复制</button></div>
          <div class="copy-row" style="margin-top:8px"><code>${esc(location.origin + '/admin')}</code><button class="btn sm" data-copy="${esc(location.origin + '/admin')}">${icon('copy', 'sm')}复制</button></div>
          <dl class="kv" style="margin-top:16px">
            <dt>监听地址</dt><dd class="mono">${esc(ov.bound.host)}:${esc(ov.bound.port)}</dd>
            <dt>配置目录</dt><dd class="mono">${esc(ov.configDir || '~/.config/doubao-cloud-dispatch')}</dd>
            <dt>接口协议</dt><dd>OpenAI Responses / Chat Completions / Anthropic Messages；流式与工具调用均按标准增量输出</dd>
          </dl>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>命令行快速开始</h2><div class="desc">初始化、导入账号、生成密钥都可以用 CLI 一键完成，也可以直接在本页面操作</div></div></div>
          <div class="codebox">dcd setup
dcd accounts add --label 主账号 --cookie-file &lt;cookie.json&gt;
dcd keys add --label codex
dcd config set --default-model &lt;模型ID&gt;
dcd doctor</div>
          <div class="row" style="margin-top:12px"><button class="btn sm" data-copy="dcd setup">${icon('copy', 'sm')}复制 setup</button><button class="btn sm" data-copy="dcd doctor">${icon('copy', 'sm')}复制 doctor</button></div>
        </div>
      </div>
      <div class="card" style="margin-top:16px">
        <div class="card-head">
          <div><h2>版本与客户端</h2><div class="desc">客户端画像包、跨端版本态势、版本巡检与桌面适配器统一收进「版本中心」，新增/回滚版本画像可热加载，不再堆在概览页。</div></div>
          <div class="row"><button class="btn sm" type="button" data-goto-tab="versions">${icon('layers', 'sm')}进入版本中心</button></div>
        </div>
        <div class="quick-links">
          <button class="quick-link" type="button" data-goto-tab="accounts">${icon('accounts', 'sm')}<span><b>账号池</b><small>登录态、额度与自动签到</small></span></button>
          <button class="quick-link" type="button" data-goto-tab="config">${icon('config', 'sm')}<span><b>网关配置</b><small>模型、通道、流式与路由参数</small></span></button>
          <button class="quick-link" type="button" data-goto-tab="risk">${icon('shield', 'sm')}<span><b>风控中心</b><small>线路隔离、动态策略与事件</small></span></button>
          <button class="quick-link" type="button" data-goto-tab="status">${icon('status', 'sm')}<span><b>运行状态</b><small>调用统计与冷却记录</small></span></button>
        </div>
      </div>`;
    paintReleaseVersion(ov, ov.releaseVersion);
    refreshReleaseVersion(ov).catch(() => {});
  }

export { renderOverview };
