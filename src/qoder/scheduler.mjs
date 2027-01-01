// Qoder 调度器：主 cron + 每小时兜底补签 + 启动补签。tick 可注入时间便于契约测试。
import { cronMatches, validateCron, zonedParts, localDateKey } from './schedule.mjs';

export class QoderScheduler {
  constructor({ cfg, runner, logger, now = Date.now, timers = {}, onScheduled = null }) {
    this.cfg = cfg;
    this.runner = runner;
    this.logger = logger;
    this.now = now;
    this.setIntervalImpl = timers.setInterval || setInterval;
    this.clearIntervalImpl = timers.clearInterval || clearInterval;
    this.setTimeoutImpl = timers.setTimeout || setTimeout;
    this.clearTimeoutImpl = timers.clearTimeout || clearTimeout;
    this.interval = null;
    this.startupTimer = null;
    this.lastCronKey = '';
    this.lastCatchupKey = '';
    this.started = false;
    this.onScheduled = typeof onScheduled === 'function' ? onScheduled : null;
  }

  start() {
    if (this.started) return;
    const valid = validateCron(this.cfg.schedule.cron);
    if (!valid.ok) {
      this.logger?.error?.(`Qoder 调度未启动：${valid.error}`);
      return;
    }
    this.started = true;
    this.interval = this.setIntervalImpl(() => this.tick(), 30000);
    this.interval?.unref?.();
    if (this.cfg.schedule.run_on_start) {
      this.startupTimer = this.setTimeoutImpl(() => {
        this.runScheduled('启动补签', false);
      }, 0);
      this.startupTimer?.unref?.();
    }
    this.logger?.info?.(`Qoder 调度已启动：cron=${this.cfg.schedule.cron} timezone=${this.cfg.timezone}`);
  }

  stop() {
    this.started = false;
    if (this.interval) { this.clearIntervalImpl(this.interval); this.interval = null; }
    if (this.startupTimer) { this.clearTimeoutImpl(this.startupTimer); this.startupTimer = null; }
  }

  tick() {
    const ms = this.now();
    const parts = zonedParts(ms, this.cfg.timezone);
    const key = `${localDateKey(ms, this.cfg.timezone)} ${parts.hour}:${parts.minute}`;
    if (cronMatches(this.cfg.schedule.cron, parts) && key !== this.lastCronKey) {
      this.lastCronKey = key;
      this.trigger('每日签到', false);
    }
    if (this.cfg.schedule.catch_up && cronMatches('17 10-23 * * *', parts) && key !== this.lastCatchupKey) {
      this.lastCatchupKey = key;
      this.trigger('兜底补签', true);
    }
  }

  trigger(reason, quiet) {
    if (this.runner.isRunning() || this.runner.scheduledRunning) {
      this.logger?.warn?.(`Qoder 上一轮仍在执行，跳过 ${reason}`);
      return;
    }
    this.runScheduled(reason, quiet);
  }

  runScheduled(reason, quiet) {
    Promise.resolve(this.runner.scheduled(reason, quiet))
      .then((results) => {
        if (Array.isArray(results) && results.length && this.onScheduled) this.onScheduled(reason, results);
      })
      .catch((err) => this.logger?.warn?.(`Qoder ${reason}失败: ${err?.message || err}`));
  }
}
