// 客户端签到 runner 驱动：DCD (Linux) 通过局域网调用 Mac 上常驻的 dcd_runner.py，
// 由它在「本机豆包客户端凭据 + Playwright Chromium」里打开活动页点「立即签到」。
//
// 为什么不是纯 HTTP：landing/checkin 直接复刻会撞 710010702（缺客户端 SDK 的 biz_params）。
// 正统解法 = tututashu/doubao-auto-checkin（读本机客户端 Cookie 库解密 → 注入 Playwright
// → UA 带 SamanthaDoubao → 打开活动页点击）；本仓库再给它补上活动页桌面线参数
// （aid=1044603 / doubao_device_platform=desktop），否则 detail 接口报 campaign not found。
//
// 配置（不落 accounts.json，以免被 store 规范化洗掉）：
//   <configDir>/checkin-runner.json
//   { "url": "http://192.168.0.85:18991", "token": "...", "profiles": { "acc_xxx": "Profile 3" } }
// 也可用环境变量 DCD_CHECKIN_RUNNER_URL / DCD_CHECKIN_RUNNER_TOKEN 覆盖 url/token。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RUNNER_FILE = 'checkin-runner.json';

function configDir(env = process.env) {
  return env.DCD_CONFIG_DIR ? path.resolve(env.DCD_CONFIG_DIR)
    : path.join(env.HOME || os.homedir(), '.config', 'doubao-cloud-dispatch');
}

/** 读取 runner 配置（文件 + env 覆盖）；读不到返回空壳不抛错。 */
export function readClientRunnerConfig(env = process.env) {
  let fileCfg = {};
  try {
    const raw = fs.readFileSync(path.join(configDir(env), RUNNER_FILE), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') fileCfg = parsed;
  } catch { fileCfg = {}; }
  const url = String(env.DCD_CHECKIN_RUNNER_URL || fileCfg.url || '').trim().replace(/\/+$/, '');
  const token = String(env.DCD_CHECKIN_RUNNER_TOKEN || fileCfg.token || '').trim();
  const profiles = fileCfg.profiles && typeof fileCfg.profiles === 'object' ? fileCfg.profiles : {};
  const timeoutMs = Math.max(1000, Number(env.DCD_CHECKIN_RUNNER_TIMEOUT_MS || fileCfg.timeoutMs) || 240000);
  return { url, token, profiles, timeoutMs };
}

/** 这个账号在本机客户端上对应哪个 Chromium Profile（未配置返回 ''）。 */
export function resolveClientRunnerProfile(account, env = process.env) {
  const cfg = readClientRunnerConfig(env);
  const id = String(account?.id || '');
  const key = id || String(account?.nickname || '');
  const map = cfg.profiles || {};
  const raw = (account?.clientCheckin && typeof account.clientCheckin === 'object' && account.clientCheckin.profile)
    || map[id] || map[String(account?.nickname || '')] || '';
  const profile = String(raw || '').trim();
  if (!cfg.url || !profile) return '';
  return profile;
}

/** 是否有可用的客户端 runner 配置（url + 该账号的 profile 映射）。 */
export function hasClientRunnerForAccount(account, env = process.env) {
  return Boolean(resolveClientRunnerProfile(account, env));
}

/**
 * 通过 Mac 上的 dcd_runner.py 触发一次签到。
 * 返回结构与 claimCheckinOffline 对齐，方便 claimDailyCheckin 统一映射：
 *   { ok:true, state:'signed'|'already', rewardAmount, checkinDate?, continuousDays? }
 *   { ok:false, authInvalid:true, error } / { ok:false, noTask:true, state:'no_activity', error } /
 *   { ok:false, state:'driver_unavailable'|'failed'|'unknown', error }
 */
export async function claimCheckinViaClientRunner({
  account, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 0,
} = {}) {
  const cfg = readClientRunnerConfig(env);
  const profile = resolveClientRunnerProfile(account, env);
  if (!cfg.url) {
    return { ok: false, state: 'driver_unavailable', driverUnavailable: true, error: '未配置客户端签到 runner（checkin-runner.json 缺 url）' };
  }
  if (!profile) {
    return { ok: false, state: 'driver_unavailable', driverUnavailable: true, error: `账号 ${account?.id || '-'} 未映射到本机客户端 Profile` };
  }
  const budget = Number(timeoutMs) > 0 ? Number(timeoutMs) : cfg.timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);
  if (typeof timer?.unref === 'function') timer.unref();
  let res = null;
  let data = null;
  try {
    res = await fetchImpl(`${cfg.url}/checkin`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cfg.token ? { 'x-runner-token': cfg.token } : {}),
      },
      body: JSON.stringify({ profile, accountId: String(account?.id || '') }),
      signal: controller.signal,
    });
    try { data = await res.json(); } catch { data = null; }
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `runner 超时（${Math.round(budget / 1000)}s）` : String(err?.message || err);
    return { ok: false, state: 'failed', error: `客户端签到 runner 不可达: ${msg}`.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
  if (!res || !res.ok || !data || typeof data !== 'object') {
    return { ok: false, state: 'failed', error: `客户端签到 runner 返回异常（HTTP ${res?.status ?? '-'}）` };
  }
  const state = String(data.state || data.result || 'unknown');
  const rewardAmount = Number.isFinite(Number(data.rewardAmount)) ? Number(data.rewardAmount) : null;
  if (state === 'signed' || state === 'already') {
    return {
      ok: true, state, rewardAmount, profile,
      checkinDate: data.checkinDate || null,
      continuousDays: data.continuousDays || null,
      clientRunner: true,
    };
  }
  if (state === 'auth_invalid') {
    return { ok: false, authInvalid: true, error: String(data.error || '豆包客户端登录态已失效，请在客户端重新登录').slice(0, 160) };
  }
  if (state === 'no_activity') {
    return { ok: false, noTask: true, state: 'no_activity', error: String(data.error || '该账号当前没有「每日签到」活动').slice(0, 120) };
  }
  if (state === 'busy') {
    return { ok: false, state: 'busy', error: String(data.error || 'runner 正忙').slice(0, 120) };
  }
  return { ok: false, state: state || 'failed', error: String(data.error || data.report || '客户端签到失败').slice(0, 160) };
}