#!/usr/bin/env node
// dcd — Doubao Cloud Dispatch CLI
import fs from 'node:fs';
import { dispatch, listDevices, createSigner, ensureBdmsSdk, parseCookieText } from '../src/index.mjs';

const HELP = `dcd — 通过豆包云会话向所选设备派单（无浏览器 / 纯 Node）

用法:
  dcd ask <消息...> [选项]        新建云会话并派单给目标设备，流式打印结果
  dcd devices [--json]            列出账号下可派单的设备
  dcd sign <path?query> [--json]  只做 bdms a_bogus 签名（调试）
  dcd sdk [--force]               拉取/校验 bdms-sdk.js 缓存
  dcd cookies-check               检查当前 cookie 是否包含登录态（不打印内容）

ask 选项:
  -c, --conversation <id>   复用已有会话（实验性，见 README「续聊限制」；默认新建）
      --section <id>        续聊用的 last_section_id
      --last-index <n>      续聊用的 last_message_index（会话的 message_index）
      --device <id>         目标设备 ID（默认 env DCD_DEVICE_ID 或 2108185145512795 贾维斯）
      --app <aid>           目标设备 app_id（默认 DCD_APP_ID 或 1072024）
      --model <key>         model_item_key（默认 person-deepseek-v4-1-flash-261017）
      --chat                退回普通对话模式（默认是豆包工作「新工作任务」工作模式 conversation_mode=2）
      --timeout <秒>        整体超时（默认 600）
      --json                输出完整 JSON 结果
      --raw                 输出 JSON 时附带原始 SSE
      --quiet               不打印思考/工具过程，只打印最终结果

Cookie:
  DCD_COOKIE_FILE=/path/cookies.json   或 DCD_COOKIE="a=1; b=2"
  默认 ~/.config/doubao-cloud-dispatch/cookies.json
`;

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) { flags[key] = a.slice(eq + 1); continue; }
      const next = argv[i + 1];
      if (['json', 'raw', 'quiet', 'force', 'help', 'stdin', 'chat'].includes(key) || next === undefined || next.startsWith('-')) {
        flags[key] = true;
      } else { flags[key] = next; i++; }
    } else if (a === '-c') { flags.conversation = argv[++i]; }
    else if (a === '-h') flags.help = true;
    else pos.push(a);
  }
  return { pos, flags };
}

function printToolLine(tc) {
  const icon = tc.type === 'generic_tool' ? '🔧' : tc.tool_name === 'file_operation_block' ? '💻' : '•';
  process.stderr.write(`${icon} ${tc.title || tc.tool_name}${tc.is_finish ? ' (完成)' : ''}\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  const { pos, flags } = parseArgs(argv);
  const cmd = pos.shift() || (flags.help ? 'help' : '');
  if (!cmd || cmd === 'help' || flags.help) { console.log(HELP.trim()); return; }
  if (flags.version) { console.log('0.1.0'); return; }

  if (cmd === 'cookies-check') {
    const { loadCookies } = await import('../src/cookies.mjs');
    const { cookies, header } = loadCookies({});
    const names = Object.keys(cookies);
    console.log(`cookie ok: ${names.length} 项, sessionid=${cookies.sessionid ? 'yes' : 'no'}, sessionid_ss=${cookies.sessionid_ss ? 'yes' : 'no'}, header ${header.length} 字节`);
    return;
  }

  if (cmd === 'sdk') {
    const p = await ensureBdmsSdk({ force: !!flags.force });
    console.log(p);
    return;
  }

  if (cmd === 'sign') {
    const signer = await createSigner();
    try {
      const target = pos[0] || '/chat/completion?aid=582478&device_platform=web';
      const signed = await signer.sign(target.startsWith('/') ? target : '/' + target, { method: flags.method || 'GET' });
      if (flags.json) console.log(JSON.stringify({ target, signedUrl: signed.url, params: Object.fromEntries(new URL('https://x' + (signed.url.startsWith('/') ? signed.url : '/' + signed.url)).searchParams) }, null, 2));
      else console.log(signed.url);
    } finally { signer.close(); }
    return;
  }

  if (cmd === 'devices') {
    const r = await listDevices({});
    if (flags.json) { console.log(JSON.stringify(r, null, 2)); return; }
    const arr = r?.data?.devices || r?.data?.device_list || r?.devices || (Array.isArray(r?.data) ? r.data : []);
    if (!arr.length) { console.log(JSON.stringify(r, null, 2).slice(0, 2000)); return; }
    for (const d of arr) {
      const id = d.device_id || d.deviceId || d.id || '-';
      const name = d.device_name || d.deviceName || d.name || '';
      const os = d.os_version || d.os || d.platform || '';
      console.log(`${id}\t${name}\t${os}\t${d.authorized === false ? '未授权' : '已授权'}\tapp=${d.app_id || d.appId || ''}`);
    }
    return;
  }

  if (cmd === 'ask') {
    let text = pos.join(' ');
    if (!text && (flags.stdin || !process.stdin.isTTY)) text = fs.readFileSync(0, 'utf8');
    if (!text || !text.trim()) { console.error('缺少消息内容。用法: dcd ask "帮我看看磁盘"\n' + HELP); process.exitCode = 2; return; }
    const timeoutMs = Math.max(1, Number(flags.timeout || 600)) * 1000;
    const signer = await createSigner();
    const printed = new Set();
    const t0 = Date.now();
    try {
      const res = await dispatch({
        text: text.trim(),
        conversationId: flags.conversation,
        lastSectionId: flags.section,
        lastMessageIndex: flags['last-index'] !== undefined ? Number(flags['last-index']) : undefined,
        signer,
        selectedDeviceId: flags.device,
        selectedAppId: flags.app ? Number(flags.app) : undefined,
        modelItemKey: flags.model,
        workTask: !flags.chat,
        timeoutMs,
        captureRaw: !!flags.raw,
        onEvent: ({ event, data, state }) => {
          if (flags.json || flags.quiet) return;
          if (event === 'SSE_ACK') {
            process.stderr.write(`📨 已受理: conversation=${state.conversationId} section=${state.sectionId} question=${state.questionId} (${Date.now() - t0}ms)\n`);
          }
          if (event === 'STREAM_CHUNK') {
            for (const op of data?.patch_op || []) {
              for (const cb of op.patch_value?.content_block || []) {
                if (cb.block_id && (cb.is_finish === true || cb.block_type === 10024 || cb.block_type === 10019 || cb.block_type === 10040)) {
                  const key = cb.block_id + ':' + cb.is_finish;
                  if (printed.has(key)) continue;
                  const title = cb.content?.thinking_block?.finish_title || cb.content?.generic_tool_block?.title || cb.content?.file_operation_block?.header?.summary || '';
                  if (title) { printed.add(key); process.stderr.write(`  · ${cb.block_type === 10040 ? '🧠' : cb.block_type === 10019 ? '💻' : '🔧'} ${title}\n`); }
                }
              }
            }
          }
        },
      });
      if (flags.json) {
        const out = { ...res };
        if (!flags.raw) delete out.raw;
        console.log(JSON.stringify(out, null, 2));
      } else {
        process.stderr.write(`✅ 完成 (${res.durationMs}ms) conversation=${res.conversationId}\n`);
        console.log(res.text || res.brief || '(空回复)');
      }
    } finally { signer.close(); }
    return;
  }

  console.error(`未知命令: ${cmd}\n` + HELP);
  process.exitCode = 2;
}

main().catch((e) => {
  if (e?.name === 'DcdHttpError') console.error(`HTTP 错误 ${e.status}: ${String(e.body).slice(0, 500)}`);
  else console.error(`错误: ${e?.station || e?.stack || e}`);
  process.exitCode = 1;
});
