// 读取豆包登录 cookie。cookie 不入库：用文件（JSON {name:value} 或原始 Cookie 头字符串）或环境变量提供。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function defaultCookieFile() {
  return process.env.DCD_COOKIE_FILE ||
    path.join(os.homedir(), '.config', 'doubao-cloud-dispatch', 'cookies.json');
}

/**
 * 解析 cookie 文本：JSON 对象（{name: value}）、JSON 数组（[{name,value}]）、
 * 或直接 "a=1; b=2" 形式的字符串。
 */
export function parseCookieText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed);
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = String(v);
    return out;
  }
  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed);
    const out = {};
    for (const c of arr) if (c && c.name) out[c.name] = String(c.value ?? '');
    return out;
  }
  const out = {};
  for (const part of trimmed.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** 返回 {cookies, header}；输入顺序：options.cookieHeader > options.cookieFile > DCD_COOKIE / DCD_COOKIE_FILE > 默认文件 */
export function loadCookies(options = {}) {
  let text = '';
  if (options.cookieHeader) {
    text = typeof options.cookieHeader === 'string' ? options.cookieHeader : Buffer.from(options.cookieHeader).toString('utf8');
  } else if (process.env.DCD_COOKIE) {
    text = process.env.DCD_COOKIE;
  } else {
    const file = options.cookieFile || defaultCookieFile();
    if (!fs.existsSync(file)) {
      throw new Error(`cookie file not found: ${file}\n` +
        '请提供豆包登录 cookie：JSON {name:value} 或 Cookie 头字符串，路径可用 DCD_COOKIE_FILE 指定。');
    }
    text = fs.readFileSync(file, 'utf8');
  }
  return normalizeCookieInput(text);
}

/** 把 cookie 对象/数组/JSON 文本/Cookie 头字符串统一成 {cookies, header} */
export function normalizeCookieInput(input) {
  let cookies;
  if (typeof input === 'string') cookies = parseCookieText(input);
  else if (Array.isArray(input)) cookies = parseCookieText(JSON.stringify(input));
  else if (input && typeof input === 'object') {
    cookies = {};
    for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== null) cookies[k] = String(v);
  } else {
    throw new Error('cookies: unsupported input type');
  }
  const header = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  if (!cookies.sessionid && !cookies.sessionid_ss) {
    throw new Error('cookies 中缺少 sessionid/sessionid_ss，登录态可能无效');
  }
  return { cookies, header };
}
