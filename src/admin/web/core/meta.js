// 管理后台元数据缓存：配置/风控字段 schema、协议与固定枚举统一由 /api/admin/meta 下发。
import { api } from './api.js';
import { state } from './state.js';

let inflight = null;

export function loadMeta({ force = false } = {}) {
  if (!force && state.meta) return Promise.resolve(state.meta);
  if (!force && inflight) return inflight;
  inflight = api('/meta')
    .then((meta) => { state.meta = meta; state.metaError = ''; return meta; })
    .catch((err) => { state.metaError = err?.message || String(err); return null; })
    .finally(() => { inflight = null; });
  return inflight;
}
