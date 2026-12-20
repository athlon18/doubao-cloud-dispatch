// 测试用设备桥：从 stdin 读 JSON，输出一行非 JSON 日志 + 一行 JSON 结果。
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  const req = JSON.parse(raw);
  if (req.prompt === 'FAIL_RATE' && req.profile === 'ios') {
    process.stdout.write(JSON.stringify({ ok: false, error: 'app 提示当前服务访问频繁 710022002' }) + '\n');
    return;
  }
  if (req.prompt === 'FAIL_OTHER') {
    process.stderr.write('app crashed\n');
    process.exit(3);
  }
  console.log('bridge log line (not json)');
  process.stdout.write(JSON.stringify({
    ok: true,
    text: `bridge:${req.profile}:${req.prompt}`,
    conversationId: req.conversationId || 'bridge-conv-1',
    workspace: req.workspace,
    timeoutSec: req.timeoutSec,
    echo: req.protocolVersion,
  }) + '\n');
});
