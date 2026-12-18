#!/usr/bin/env node
// 从本机 Chromium/Chrome 的 Cookies SQLite 文件里解出豆包域名的 cookie（Linux 默认密钥 v10）。
// 用法: node scripts/extract-cookies.mjs <Cookies 文件路径> [输出文件]
//   例: node scripts/extract-cookies.mjs /data/opt/doubao2api/browser_data/Default/Cookies ~/.config/doubao-cloud-dispatch/cookies.json
// 说明: 只在你自己的机器上、针对自己的登录态使用；输出文件权限 600，切勿提交到 git。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const src = process.argv[2];
const out = process.argv[3] || path.join(os.homedir(), '.config', 'doubao-cloud-dispatch', 'cookies.json');
if (!src) { console.error('用法: node scripts/extract-cookies.mjs <Cookies 文件路径> [输出文件]'); process.exit(2); }

// 拷贝一份避免 SQLite 锁
const tmp = path.join(os.tmpdir(), `dcd-cookies-${process.pid}.sqlite`);
fs.copyFileSync(src, tmp);
try {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(tmp, { readOnly: true });
  const rows = db.prepare("SELECT host_key, name, value, encrypted_value FROM cookies WHERE host_key LIKE '%doubao.com%' OR host_key LIKE '%bytedance%' OR host_key LIKE '%samantha%'").all();
  db.close();

  function decrypt(encrypted, host) {
    if (!encrypted || !encrypted.length) return '';
    const buf = Buffer.from(encrypted);
    const prefix = buf.subarray(0, 3).toString('latin1');
    if (prefix !== 'v10' && prefix !== 'v11') return buf.toString('utf8');
    const key = crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1');
    const iv = Buffer.alloc(16, ' ');
    const d = crypto.createDecipheriv('aes-128-cbc', key, iv);
    d.setAutoPadding(true);
    let plain = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
    // Chromium >= 130 在明文前加 sha256(host_key) 32 字节校验
    const hostHash = crypto.createHash('sha256').update(host).digest();
    if (plain.length >= 32 && plain.subarray(0, 32).equals(hostHash)) plain = plain.subarray(32);
    return plain.toString('utf8');
  }

  const cookies = {};
  for (const r of rows) {
    let v = r.value;
    if (!v) v = decrypt(r.encrypted_value, r.host_key);
    if (v) cookies[r.name] = v;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(cookies, null, 2), { mode: 0o600 });
  fs.chmodSync(out, 0o600);
  console.log(`提取 ${Object.keys(cookies).length} 项 cookie -> ${out}`);
  console.log(`sessionid=${cookies.sessionid ? 'yes' : 'no'} sessionid_ss=${cookies.sessionid_ss ? 'yes' : 'no'}`);
} finally {
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
}
