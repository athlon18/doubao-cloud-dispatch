// bdms-sdk.js 的获取与缓存。SDK 不随仓库分发（版权归字节跳动），
// 运行时从豆包页面实际引用的 CDN 地址拉取，并用固定 sha256 校验。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const BDMS_SDK_URL =
  'https://lf-flow-web-cdn.doubao.com/obj/flow-doubao/doubao/chat/static/js/async/bdms-sdk.0910b8e5d2.js';
export const BDMS_SDK_SHA256 = '45a1300f19d084892b29484b4bb2023db0681b4f5d9da969b049265f1ea7c01b';
const SDK_FILENAME = 'bdms-sdk.0910b8e5d2.js';

export function cacheDir() {
  return process.env.DCD_CACHE_DIR || path.join(os.homedir(), '.cache', 'doubao-cloud-dispatch');
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 返回本地 bdms-sdk.js 路径；缺失时从 CDN 下载并缓存在 cacheDir()。
 * 可用 DCD_BDMS_SDK 指定已有文件，或用 options.sdkPath 覆盖。
 */
export async function ensureBdmsSdk(options = {}) {
  const explicit = options.sdkPath || process.env.DCD_BDMS_SDK;
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`bdms-sdk not found: ${explicit}`);
    return explicit;
  }
  const file = path.join(cacheDir(), SDK_FILENAME);
  const skipVerify = process.env.DCD_SKIP_SDK_SHA === '1';
  if (options.force && fs.existsSync(file)) fs.unlinkSync(file);

  if (fs.existsSync(file)) {
    const buf = fs.readFileSync(file);
    if (skipVerify || sha256(buf) === BDMS_SDK_SHA256) return file;
    // 缓存文件被改坏或版本不符：重新下载
  }

  const res = await fetch(options.url || process.env.DCD_BDMS_SDK_URL || BDMS_SDK_URL, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`failed to download bdms-sdk: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const digest = sha256(buf);
  if (!skipVerify && digest !== BDMS_SDK_SHA256) {
    throw new Error(`bdms-sdk sha256 mismatch: got ${digest}, expected ${BDMS_SDK_SHA256}. ` +
      'CDN 上的 SDK 可能已更新；确认后更新 src/sdk.mjs 里的 URL/哈希，或设置 DCD_SKIP_SDK_SHA=1 临时跳过。');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
  return file;
}
