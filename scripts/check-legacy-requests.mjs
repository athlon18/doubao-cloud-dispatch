#!/usr/bin/env node
// 防止已清理的假设备/旧版本后台请求重新混入活跃模块。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checks = [
  { file: 'src/cloud/account-quota.mjs', patterns: [/2\.40\.20/g, /7123456789012345/g, /3\.41\.0/g, /aid:\s*'497858'/g], reason: '旧额度/签到假身份参数' },
  { file: 'src/cloud/account-profile.mjs', patterns: [/2\.40\.20/g, /714003710229497/g, /3\.5\.4/g, /aid:\s*'497858'/g], reason: '旧资料假身份参数' },
  { file: 'src/cloud/model-catalog.mjs', patterns: [/DEFAULT_UA/g, /desktopQuery/g, /2\.40\.20/g, /clientProfile:\s*'desktop'/g], reason: '旧 Windows 模型目录请求' },
  { file: 'src/official/config.mjs', patterns: [/headless-device/g, /HEADLESS_PROTOCOL_VERSION/g], reason: '旧 headless 在线协议解析' },
  { file: 'src/official/manager.mjs', patterns: [/headless-device/g, /checkHeadlessDeviceOnline/g, /all_devices/g], reason: '旧 headless 在线检查调用' },
  { file: 'src/gateway/server.mjs', patterns: [/createAutoCheckinScheduler/g, /createKeepaliveScheduler/g, /refreshMissing/g], reason: '已删除的后台自动请求调度器' },
  { file: 'src/admin/ui.html', patterns: [/autoCheckin/g], reason: '已禁用自动签到的后台开关' },
  { file: 'src/admin/http.mjs', patterns: [/getAccountQuota\(\{ cookieHeader:/g, /getAccountCheckin\(\{ cookieHeader:/g, /getAccountProfile\(\{ cookieHeader:/g], reason: '未带账号身份的元数据请求' },
];

const findings = [];
for (const { file, patterns, reason } of checks) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) { findings.push(`${file}: missing`); continue; }
  const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
  patterns.forEach((re) => {
    lines.forEach((line, i) => {
      re.lastIndex = 0;
      if (re.test(line)) findings.push(`${file}:${i + 1}: ${reason}: ${line.trim().slice(0, 160)}`);
    });
  });
}
if (findings.length) {
  console.error(findings.join('\n'));
  process.exit(1);
}
console.log('legacy-request scan clean');
