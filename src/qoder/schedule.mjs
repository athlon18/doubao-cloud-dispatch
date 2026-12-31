// 时区化日期与 5 段 cron 匹配：不引入额外调度依赖，默认按 Asia/Shanghai 10:00 触发。
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(ms, timeZone = 'Asia/Shanghai') {
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
    });
  }
  const map = {};
  for (const part of formatter.formatToParts(new Date(ms))) map[part.type] = part.value;
  return {
    year: Number(map.year), month: Number(map.month), day: Number(map.day),
    hour: Number(map.hour), minute: Number(map.minute), second: Number(map.second),
    weekday: WEEKDAYS[map.weekday] ?? 0,
  };
}

export function localDateKey(ms, timeZone) {
  const p = zonedParts(ms, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function localDateTimeString(ms, timeZone) {
  const p = zonedParts(ms, timeZone);
  return `${localDateKey(ms, timeZone)} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;
}

function parseCronField(text, min, max, { weekday = false } = {}) {
  const allowed = new Set();
  for (const part of String(text || '').split(',')) {
    const token = part.trim();
    if (!token) throw new Error('cron 字段为空');
    const [rangePart, stepPart] = token.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step <= 0) throw new Error(`cron 步长无效: ${token}`);
    let start; let end;
    if (rangePart === '*') { start = min; end = max; }
    else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map((x) => Number(x));
      if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error(`cron 范围无效: ${token}`);
      start = a; end = b;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n)) throw new Error(`cron 数值无效: ${token}`);
      start = n; end = stepPart === undefined ? n : max;
    }
    const minAllowed = weekday ? 0 : min;
    const maxAllowed = weekday ? 7 : max;
    if (start < minAllowed || end > maxAllowed || start > end) throw new Error(`cron 数值越界: ${token}`);
    for (let v = start; v <= end; v += step) allowed.add(weekday && v === 7 ? 0 : v);
  }
  return allowed;
}

const cronCache = new Map();

export function parseCron(expr) {
  const key = String(expr || '').trim();
  if (cronCache.has(key)) return cronCache.get(key);
  const fields = key.split(/\s+/);
  if (fields.length !== 5) throw new Error(`cron 表达式需要 5 段: ${JSON.stringify(key)}`);
  const parsed = {
    minutes: parseCronField(fields[0], 0, 59),
    hours: parseCronField(fields[1], 0, 23),
    days: parseCronField(fields[2], 1, 31),
    months: parseCronField(fields[3], 1, 12),
    weekdays: parseCronField(fields[4], 0, 7, { weekday: true }),
    domAny: fields[2].trim() === '*',
    dowAny: fields[4].trim() === '*',
  };
  cronCache.set(key, parsed);
  return parsed;
}

export function validateCron(expr) {
  try { parseCron(expr); return { ok: true, error: '' }; }
  catch (err) { return { ok: false, error: err.message }; }
}

export function cronMatches(expr, parts) {
  const p = parseCron(expr);
  if (!p.minutes.has(parts.minute) || !p.hours.has(parts.hour) || !p.months.has(parts.month)) return false;
  const domOk = p.days.has(parts.day);
  const dowOk = p.weekdays.has(parts.weekday);
  if (p.domAny && p.dowAny) return true;
  if (!p.domAny && !p.dowAny) return domOk || dowOk;
  return p.domAny ? dowOk : domOk;
}

export function pendingNamesAt(results, { nowMs = Date.now(), timezone = 'Asia/Shanghai', campaignWindowMinutes = 60 } = {}) {
  const p = zonedParts(nowMs, timezone);
  const minutes = p.hour * 60 + p.minute;
  const open = 10 * 60;
  const end = open + Math.max(0, Number(campaignWindowMinutes) || 0);
  const inWindow = minutes >= open && minutes < end;
  const out = [];
  for (const res of results || []) {
    if (res.status === 'FAILED') out.push(res.account);
    else if (res.status === 'NO_CAMPAIGN' && inWindow) out.push(res.account);
  }
  return out;
}

export function formatSummary(reason, date, results, withSkip = false) {
  const title = `Qoder 签到 · ${date} · ${reason}`;
  const tags = {
    CLAIMED: '[成功]', ALREADY_CLAIMED: '[已领]', SKIPPED: '[跳过]', DRY_RUN: '[预演]',
    NO_CAMPAIGN: '[等待]', FAILED: '[失败]', BLOCKED: '[受限]',
  };
  const lines = [];
  for (const res of results || []) {
    if (res.status === 'SKIPPED' && !withSkip) continue;
    const tag = tags[res.status] || '[未知]';
    let line = `${tag} ${res.account}: ${res.message}`;
    if (res.credits > 0) line += ` (+${Number(res.credits)} Credits)`;
    if (res.quota) line += ` | ${res.quota}`;
    lines.push(line);
  }
  if (!lines.length) lines.push('本轮无需执行');
  return { title, content: lines.join('\n') };
}
