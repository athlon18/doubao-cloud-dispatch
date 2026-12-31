// Qoder 签到提供方的 CLI 动作实现：由 `dcd checkin qoder <action>` 与兼容别名 `dcd qoder <action>` 共用。
export async function runQoderCli({ service, action = 'status', flags = {}, positional = [], stdout, ArgError }) {
  if (!service) throw new Error('Qoder 签到服务未启用');
  try {
    if (action === 'status') {
      const view = service.statusView();
      if (flags.json) {
        stdout(JSON.stringify(view, null, 2));
      } else {
        stdout(`Qoder 签到 ${view.today} (${view.timezone})  cron=${view.cron}  running=${view.running ? 'yes' : 'no'}`);
        if (!view.accounts.length) stdout('  (尚无账号，使用 dcd qoder add 添加 PAT，或在管理后台扫码登录)');
        for (const a of view.accounts) {
          const st = a.state || {};
          const flagsText = [a.disabled ? 'disabled' : 'enabled', a.today_done ? 'today:done' : 'today:pending'].join(' ');
          stdout(`  ${a.name}  ${a.realm}  ${a.mode_name} [${flagsText}]  last=${st.last_status || '-'}  ${st.last_message || ''}`);
        }
      }
      return 0;
    }
    if (action === 'add') {
      const name = flags.name && flags.name !== true ? String(flags.name) : '';
      const pat = flags.pat && flags.pat !== true ? String(flags.pat) : '';
      const token = flags.token && flags.token !== true ? String(flags.token) : '';
      const refreshToken = flags['refresh-token'] && flags['refresh-token'] !== true ? String(flags['refresh-token'])
        : (flags.refresh_token && flags.refresh_token !== true ? String(flags.refresh_token) : '');
      const realm = flags.realm && flags.realm !== true ? String(flags.realm) : 'cn';
      const res = service.addAccount({ name, pat, token, refresh_token: refreshToken, realm });
      stdout(`${res.message}: ${res.name}`);
      return 0;
    }
    if (['remove', 'delete', 'enable', 'disable', 'rename'].includes(action)) {
      const name = positional[2] || '';
      if (!name) throw new ArgError(`qoder ${action} requires <name>`);
      if (action === 'remove' || action === 'delete') service.deleteAccount(name);
      else if (action === 'enable') service.toggleAccount(name, false);
      else if (action === 'disable') service.toggleAccount(name, true);
      else {
        const newName = positional[3] || (flags['new-name'] && flags['new-name'] !== true ? String(flags['new-name']) : '');
        if (!newName) throw new ArgError('qoder rename requires <name> <new-name>');
        service.renameAccount(name, newName);
      }
      stdout(`qoder ${action} ok: ${name}`);
      return 0;
    }
    if (action === 'run') {
      const account = flags.account && flags.account !== true ? String(flags.account) : '';
      const res = await service.runNow({ account, force: flags.force === true, dryRun: flags['dry-run'] === true, wait: true });
      for (const r of res.results || []) {
        stdout(`${r.account}\t${r.status}\t${r.credits > 0 ? `+${r.credits} ` : ''}${r.message}${r.quota ? ` | ${r.quota}` : ''}`);
      }
      return 0;
    }
    if (action === 'logs') {
      stdout(String(service.logs() || '暂无日志'));
      return 0;
    }
    throw new ArgError(`unknown qoder action: ${action}`);
  } finally {
    service.close?.();
  }
}
