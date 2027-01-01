// 活动中心共享格式化工具：不依赖运行环境 locale，保证测试与界面输出稳定。

export function formatInt(value, fallback = '0') {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const sign = n < 0 ? '-' : '';
  return sign + String(Math.abs(Math.trunc(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function normalizeLongTermExpiry(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/^never$/i.test(text) || text === '永久' || text === '长期有效') return '长期有效';
  if (typeof value === 'number' || /^\d+$/.test(text)) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) {
      // Qoder 等接口会用远期时间戳表示长期有效；大于 2100 年时统一显示“长期有效”，避免界面出现 2125 年。
      if (n > 4133980800000) return '长期有效';
      const ms = n < 1e11 ? n * 1000 : n;
      const d = new Date(ms);
      if (Number.isFinite(d.getTime())) return d.toISOString();
    }
    return '';
  }
  const ms = Date.parse(text);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : text;
}
