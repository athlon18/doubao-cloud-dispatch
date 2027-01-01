// WorkBuddy 签到提供方的 CLI 动作：`dcd checkin workbuddy <status|add|remove|enable|disable|rename|run|logs|login>`。
export async function runWorkBuddyCli({ service, action = 'status', flags = {}, positional = [], stdout, ArgError }) {
  if (!service) throw new Error('WorkBuddy 签到服务未启用');
  try {
    if (action === 'status') {
      const view = service.statusView();
      if (flags.json) {
        stdout(JSON.stringify(view, null, 2));
      } else {
        stdout(`WorkBuddy 签到 ${view.today} (${view.timezone})  换日=${view.schedule.reset_at} 执行=${view.schedule.run_at} 驱动=${view.schedule.driver}  运行中=${view.running ? 'yes' : 'no'}`);
        if (!view.accounts.length) stdout('  (尚无账号，使用 dcd checkin workbuddy add 添加令牌，或在管理后台网页登录)');
        for (const a of view.accounts) {
          const st = a.state || {};
          const stateText = [a.disabled ? 'disabled' : 'enabled', a.today_done ? 'today:done' : 'today:pending'].join(' ');
          stdout(`  ${a.name}  ${a.region}  ${a.credential} [${stateText}]  last=${st.last_status || '-'}  ${st.last_message || ''}`);
        }
      }
      return 0;
    }
    if (action === 'add') {
      const name = flags.name && flags.name !== true ? String(flags.name) : (positional[2] || '');
      const token = flags.token && flags.token !== true ? String(flags.token)
        : (flags.access_token && flags.access_token !== true ? String(flags.access_token) : '');
      const region = flags.region && flags.region !== true ? String(flags.region) : 'cn';
      const refreshToken = flags['refresh-token'] && flags['refresh-token'] !== true ? String(flags['refresh-token'])
        : (flags.refresh_token && flags.refresh_token !== true ? String(flags.refresh_token) : '');
      const res = service.addAccount({
        name, access_token: token, refresh_token: refreshToken, region,
        user_id: flags['user-id'] && flags['user-id'] !== true ? String(flags['user-id']) : '',
      });
      stdout(`${res.message}: ${res.name}`);
      return 0;
    }
    if (['remove', 'delete', 'enable', 'disable', 'rename'].includes(action)) {
      const name = positional[2] || '';
      if (!name) throw new ArgError(`workbuddy ${action} requires <name>`);
      if (action === 'remove' || action === 'delete') service.deleteAccount(name);
      else if (action === 'enable') service.toggleAccount(name, false);
      else if (action === 'disable') service.toggleAccount(name, true);
      else {
        const newName = positional[3] || (flags['new-name'] && flags['new-name'] !== true ? String(flags['new-name']) : '');
        if (!newName) throw new ArgError('workbuddy rename requires <name> <new-name>');
        service.renameAccount(name, newName);
      }
      stdout(`workbuddy ${action} ok: ${name}`);
      return 0;
    }
    if (action === 'run') {
      const account = flags.account && flags.account !== true ? String(flags.account) : '';
      const res = await service.runNow({
        account, force: flags.force === true, dryRun: flags['dry-run'] === true, wait: true,
      });
      if (flags.json) {
        stdout(JSON.stringify(res, null, 2));
      } else {
        for (const r of res.results || []) {
          stdout(`${r.account}\t${r.region}\t${r.status}\t${r.credit > 0 ? `+${r.credit} ` : ''}${r.message}${r.balance != null ? ` | 余额 ${r.balance}` : ''}`);
        }
      }
      return 0;
    }
    if (action === 'logs') {
      stdout(String(service.logs() || '暂无日志'));
      return 0;
    }
    if (action === 'login') {
      const region = flags.region && flags.region !== true ? String(flags.region) : 'cn';
      const name = flags.name && flags.name !== true ? String(flags.name) : '';
      const started = await service.loginStart({ region, name });
      stdout(`授权链接：${started.auth_url}`);
      stdout(`会话 state=${started.state}，请用浏览器打开链接完成授权（等待中…）`);
      if (flags['no-wait'] !== true) {
        const deadline = Date.now() + 5 * 60 * 1000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 2000));
          const st = service.loginStatus(started.state);
          if (st.status === 'ok') {
            stdout(`登录成功：${st.account_name || st.name || ''}${st.nickname ? `（${st.nickname}）` : ''}`);
            return 0;
          }
          if (['error', 'expired', 'cancelled', 'unknown'].includes(st.status)) {
            stdout(`登录未完成：${st.status} ${st.message || ''}`);
            return 1;
          }
        }
        stdout('等待授权超时');
        service.loginCancel(started.state);
        return 1;
      }
      return 0;
    }
    throw new ArgError(`unknown workbuddy action: ${action}`);
  } finally {
    service.close?.();
  }
}
