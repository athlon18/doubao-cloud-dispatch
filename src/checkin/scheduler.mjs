// 通用签到调度器：给声明 schedule.driver='hub' 的提供方使用。
// 设计对齐成熟多平台签到项目：全部按北京时间判断业务日与到点（不随宿主时区漂移）；
// 每个提供方声明 reset_at（业务日切，如 Qoder 10:00、豆包/WorkBuddy 00:00）与 run_at（默认执行时刻），
// 错过的窗口可 catch_up 补签；失败按 1/2/4/8/16/32 分钟指数退避并封顶，连续失败 maxAttempts 次当天放弃；
// 状态落盘（0600）保证重启后同一天不重复执行，定时器 unref 不阻止进程退出。
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CHECKIN_SCHEDULE } from './contract.mjs';

export const CHECKIN_DEFAULT_TIMEZONE = DEFAULT_CHECKIN_SCHEDULE.timezone;
export const CHECKIN_DONE_OUTCOMES = Object.freeze([
  'claimed', 'already', 'already_claimed', 'no_activity', 'no_task', 'unavailable', 'claim_capped',
]);

const DONE_OUTCOMES = new Set(CHECKIN_DONE_OUTCOMES);
const formatterCache = new Map();

function pad2(n) {
  return String(n).padStart(2, '0');
}

function getFormatter(timeZone) {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
  }
  return formatterCache.get(timeZone);
}

export function zonedParts(ms, timeZone = CHECKIN_DEFAULT_TIMEZONE) {
  const parts = {};
  for (const part of getFormatter(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

export function parseHHMM(hhmm) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function localDayKey(ms, timeZone = CHECKIN_DEFAULT_TIMEZONE) {
  const p = zonedParts(ms, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

// 业务日键：以 reset_at 为一天起点。例如 Qoder reset_at=10:00 时，10:00 前仍属于前一天；
// 豆包/WorkBuddy reset_at=00:00 时，自然日即业务日。
export function businessDayKey(ms, { timeZone = CHECKIN_DEFAULT_TIMEZONE, resetAt = '00:00' } = {}) {
  const p = zonedParts(ms, timeZone);
  const resetMinutes = parseHHMM(resetAt) ?? 0;
  const minutes = p.hour * 60 + p.minute;
  if (minutes >= resetMinutes) return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  d.setUTCDate(d.getUTCDate() - 1);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function isScheduleDue(ms, { timeZone = CHECKIN_DEFAULT_TIMEZONE, runAt = '00:05', catchUp = true, windowMinutes = 30 } = {}) {
  const p = zonedParts(ms, timeZone);
  const minutes = p.hour * 60 + p.minute;
  const runMinutes = parseHHMM(runAt) ?? 0;
  if (minutes < runMinutes) return false;
  if (catchUp) return true;
  return minutes <= Math.min(24 * 60 - 1, runMinutes + Math.max(0, Number(windowMinutes) || 0));
}

export function backoffDelayMs(failures, { baseMs = 60 * 1000, maxMs = 60 * 60 * 1000 } = {}) {
  const n = Math.max(1, Number(failures) || 1);
  return Math.min(maxMs, baseMs * (2 ** (n - 1)));
}

function emptyState() {
  return { version: 1, providers: {} };
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || !raw.providers || typeof raw.providers !== 'object') return emptyState();
  return { version: 1, providers: { ...raw.providers } };
}

function writeStateFile(file, state) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* ignore */ }
  } catch { /* 状态落盘失败不阻塞签到 */ }
}

function readStateFile(file) {
  if (!file) return emptyState();
  try { return normalizeState(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return emptyState(); }
}

export function createHubScheduler({
  hub,
  configDir = '',
  logger = console,
  now = Date.now,
  tickMs = 60 * 1000,
  timers = {},
  stateFile = null,
  maxAttempts = 6,
  baseBackoffMs = 60 * 1000,
  maxBackoffMs = 60 * 60 * 1000,
} = {}) {
  if (!hub || !(hub.entries instanceof Map)) throw new Error('createHubScheduler: hub is required');
  const file = stateFile || (configDir ? path.join(configDir, 'checkin-scheduler.json') : '');
  const setIntervalImpl = timers.setInterval || setInterval;
  const clearIntervalImpl = timers.clearInterval || clearInterval;
  const setTimeoutImpl = timers.setTimeout || setTimeout;
  const clearTimeoutImpl = timers.clearTimeout || clearTimeout;
  let state = readStateFile(file);
  let started = false;
  let ticking = false;
  let intervalTimer = null;
  let startupTimer = null;

  function persist() {
    writeStateFile(file, state);
  }

  function providerState(id, day) {
    const prev = state.providers[id];
    if (prev && prev.day === day) return prev;
    const next = {
      day,
      done: false,
      attempts: 0,
      nextAttemptAt: 0,
      lastAttemptAt: prev?.lastAttemptAt || '',
      lastOutcome: prev?.lastOutcome || '',
      lastMessage: prev?.lastMessage || '',
    };
    state.providers[id] = next;
    return next;
  }

  async function tick(trigger = 'timer') {
    if (ticking) return { skipped: 'running', results: [] };
    ticking = true;
    const results = [];
    try {
      for (const entry of [...hub.entries.values()]) {
        const schedule = entry.schedule || {};
        if (schedule.driver !== 'hub') continue;
        if (entry.env_disable && process.env[entry.env_disable] === '0') continue;
        if (typeof entry.service?.runScheduled !== 'function') continue;
        const ms = now();
        const timeZone = schedule.timezone || CHECKIN_DEFAULT_TIMEZONE;
        const day = businessDayKey(ms, { timeZone, resetAt: schedule.reset_at || '00:00' });
        const st = providerState(entry.id, day);
        if (st.done) continue;
        if (!isScheduleDue(ms, { timeZone, runAt: schedule.run_at || '00:05', catchUp: schedule.catch_up !== false })) continue;
        if (st.nextAttemptAt && ms < Number(st.nextAttemptAt)) continue;
        if (Number(st.attempts || 0) >= maxAttempts) continue;
        st.lastAttemptAt = new Date(ms).toISOString();
        let res;
        try {
          res = await entry.service.runScheduled({ trigger, dayKey: day, schedule, nowMs: ms });
        } catch (err) {
          res = { ok: false, outcome: 'failed', message: String(err?.message || err) };
        }
        const outcome = String(res?.outcome || '').trim().toLowerCase();
        st.lastOutcome = outcome || (res?.ok === true ? 'ok' : 'failed');
        st.lastMessage = String(res?.message || '').replace(/\s+/g, ' ').slice(0, 200);
        if (res?.done === true || DONE_OUTCOMES.has(outcome)) {
          st.done = true;
          st.attempts = 0;
          st.nextAttemptAt = 0;
        } else {
          st.attempts = Number(st.attempts || 0) + 1;
          st.nextAttemptAt = st.attempts >= maxAttempts ? 0 : ms + backoffDelayMs(st.attempts, { baseMs: baseBackoffMs, maxMs: maxBackoffMs });
        }
        persist();
        results.push({
          provider: entry.id,
          day,
          outcome: st.lastOutcome,
          done: st.done,
          attempts: st.attempts,
          nextAttemptAt: st.nextAttemptAt ? new Date(st.nextAttemptAt).toISOString() : '',
          message: st.lastMessage,
        });
        if (!st.done && st.attempts >= maxAttempts) {
          logger?.warn?.(`[checkin:${entry.id}] ${day} 连续失败 ${st.attempts} 次，今日不再重试`);
        }
      }
      return { trigger, results };
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (started) return;
    started = true;
    startupTimer = setTimeoutImpl(() => {
      startupTimer = null;
      if (started) tick('startup').catch((err) => logger?.warn?.(`[checkin:scheduler] startup tick failed: ${err?.message || err}`));
    }, 0);
    startupTimer?.unref?.();
    intervalTimer = setIntervalImpl(() => {
      if (started) tick('timer').catch((err) => logger?.warn?.(`[checkin:scheduler] tick failed: ${err?.message || err}`));
    }, Math.max(1000, Number(tickMs) || 60000));
    intervalTimer?.unref?.();
  }

  function stop() {
    if (!started) return;
    started = false;
    if (startupTimer) { clearTimeoutImpl(startupTimer); startupTimer = null; }
    if (intervalTimer) { clearIntervalImpl(intervalTimer); intervalTimer = null; }
  }

  return {
    tick,
    start,
    stop,
    snapshot() {
      return { version: 1, providers: Object.fromEntries(Object.entries(state.providers).map(([id, st]) => [id, {
        ...st,
        nextAttemptAt: st.nextAttemptAt ? new Date(st.nextAttemptAt).toISOString() : '',
      }])) };
    },
    get started() { return started; },
    get running() { return ticking; },
  };
}
