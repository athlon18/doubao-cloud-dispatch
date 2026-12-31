// 基础格式化工具：纯函数、无 DOM 依赖。
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function maskKey(k) {
  const s = String(k || '');
  if (s.length <= 12) return s ? '••••' : '';
  return s.slice(0, 10) + '…' + s.slice(-4);
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('zh-CN', { hour12: false });
}

export function fmtInt(v) {
  const n = Math.round(Number(v) || 0);
  return n.toLocaleString('zh-CN');
}

export function fmtDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1000) return n + ' ms';
  if (n < 60000) return (n / 1000).toFixed(1) + ' s';
  return Math.floor(n / 60000) + ' 分 ' + Math.round((n % 60000) / 1000) + ' 秒';
}

export function cliQuote(v) {
    const s = String(v == null ? '' : v);
    if (s === '') return "''";
    return /^[A-Za-z0-9_.:\/-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'";
  }
