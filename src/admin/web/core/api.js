// 通用管理 API 客户端：统一鉴权失败处理与错误消息提取。
import { notifyUnauthorized } from './navigation.js';

export async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch('/api/admin' + path, init);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 401 && path !== '/session' && path !== '/login') {
    notifyUnauthorized();
    throw new Error('登录已过期，请重新登录');
  }
  if (!res.ok) throw new Error(data?.error?.message || data?.message || ('HTTP ' + res.status));
  return data;
}
