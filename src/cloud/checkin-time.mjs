// 每日签到按北京时间（UTC+8）换日；拆分纯时间函数，便于缓存与后台调度复用同一套判断。
const DAY_MS = 24 * 60 * 60 * 1000;
const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000;

export function chinaDateKey(ts = Date.now()) {
  const n = Number(ts);
  if (!Number.isFinite(n)) return '';
  return new Date(n + CHINA_OFFSET_MS).toISOString().slice(0, 10);
}

export function sameChinaDate(a, b) {
  const ka = chinaDateKey(a);
  return Boolean(ka) && ka === chinaDateKey(b);
}

// 下一次北京时间 00:05，留 5 分钟余量避免卡在活动换日边界上。
export function nextChinaDayStartMs(ts = Date.now(), graceMs = 5 * 60 * 1000) {
  const n = Number(ts);
  const base = Number.isFinite(n) ? n : Date.now();
  const local = base + CHINA_OFFSET_MS;
  const nextLocalDayStart = (Math.floor(local / DAY_MS) + 1) * DAY_MS;
  return nextLocalDayStart - CHINA_OFFSET_MS + Math.max(0, Number(graceMs) || 0);
}