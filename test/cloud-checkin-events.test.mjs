// 活动中心契约与聚合测试：覆盖通用 schema 校验、小豆邀请响应归一化、三方活动解析器与 hub 缓存/动作/降级。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeEventView, validateEventList } from '../src/checkin/events/contract.mjs';
import { formatInt, normalizeLongTermExpiry } from '../src/checkin/events/format.mjs';
import { loadAndroidInviteBundle, normalizeXiaodouInviteCodeInput, normalizeXiaodouInviteResponse, redeemXiaodouInvite, xiaodouInviteQuery } from '../src/cloud/account-invite.mjs';
import { createDoubaoEvents, XIAODOU_EVENT_ID } from '../src/checkin/events/providers/doubao.mjs';
import { parseQoderInvitationCode, parseQoderInvitationRewards, QODER_EVENT_ID } from '../src/checkin/events/providers/qoder.mjs';
import { parseWorkBuddyInviteCode, parseWorkBuddyInviteProgress, WORKBUDDY_EVENT_ID } from '../src/checkin/events/providers/workbuddy.mjs';
import { createCheckinHub } from '../src/checkin/hub.mjs';

function tempDir(prefix = 'dcd-events-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const CAPS = Object.freeze({
  accounts: true, manual_token: false, oauth_login: false, run: true, run_account: true,
  dry_run: false, logs: true, toggle: false, rename: false, delete: false, copy_logs: false,
});

function fixtureEvent(overrides = {}) {
  return {
    schema_version: 1,
    id: 'demo-invite',
    provider: 'demo',
    provider_name: 'Demo',
    brand: 'Demo',
    icon: 'gift',
    kind: 'invite',
    title: '邀请好友',
    subtitle: '邀请可得奖励',
    description: '统一活动描述',
    status: 'active',
    status_label: '进行中',
    status_tone: 'ok',
    window_text: '长期有效',
    reward_text: '每邀 100 积分',
    metrics: [{ label: '每邀奖励', value: '100 积分', tone: 'ok' }],
    rules: [{ label: '规则', value: '邀请成功发放奖励' }],
    notice: '数据以接口为准',
    link: { label: '打开活动页', url: 'https://example.com/invite' },
    accounts: [{
      id: 'acc-1', name: '账号一', label: '可邀请', meta: '国内版', status: 'active',
      status_label: '可邀请', status_tone: 'ok', code: 'ABC123', code_label: '邀请码',
      code_expires_at: '长期有效', link: null, metrics: [{ label: '累计邀请', value: '1 人' }],
      note: '', disabled: false, actions: [],
    }],
    actions: [],
    empty_text: '暂无账号',
    updated_at: '2027-01-01T00:00:00.000Z',
    source: 'Demo 接口',
    ...overrides,
  };
}

function fakeProvider(id, title, { createEvents, events } = {}) {
  const service = {
    start() {}, stop() {}, close() {},
    runNow() { return { ok: true, results: [] }; }, logs() { return ''; },
    statusView() {
      return {
        schema_version: 1, provider: id, title, short_title: title, brand: title, description: 'demo', icon: 'check',
        capabilities: CAPS,
        ui: {
          schema_version: 1, brand: title, icon: 'check', account_label: `${title} 账号`, account_description: 'demo',
          account_empty_text: `还没有 ${title} 账号`, login_title: `${title} 登录`, login_help: `${title} 登录帮助`,
          manual_title: `${title} 手动添加`, logs_description: `${title} 日志`, regions: [{ id: 'cn', name: '国内版' }],
          form_fields: ['name'], detail_sections: ['facts'], reward_unit: '积分', status_meta: { PENDING: { label: '待签到', tone: 'warn' } }, capabilities: CAPS,
        },
        today: '2027-01-01', now: '2027-01-01 08:00:00', timezone: 'Asia/Shanghai', running: false,
        schedule: { timezone: 'Asia/Shanghai', reset_at: '00:00', run_at: '00:05', driver: 'hub' },
        stats: { total: 0, enabled: 0, disabled: 0, today_done: 0, pending: 0, needs_login: 0, failed: 0 },
        accounts: [], results: [], last_manual: null, last_scheduled: null, ok: true,
      };
    },
  };
  if (events) service.events = events;
  return {
    id, title, short_title: title, description: 'demo', icon: 'check',
    capabilities: { accounts: true, run: true, logs: true },
    ui: service.statusView().ui,
    schedule: { timezone: 'Asia/Shanghai', reset_at: '00:00', run_at: '00:05', driver: 'hub' },
    createService() { return service; },
    ...(createEvents ? { createEvents } : {}),
    admin: { handle({ res, sendJson }) { return sendJson(res, 200, { ok: true }); } },
    cli: { run() { return 0; } },
  };
}

test('活动契约：规范化默认字段并拒绝非法枚举/重复活动', () => {
  const normalized = normalizeEventView(fixtureEvent());
  assert.equal(normalized.schema_version, 1);
  assert.equal(normalized.accounts[0].code_label, '邀请码');
  assert.equal(normalized.kind, 'invite');
  assert.throws(() => normalizeEventView(fixtureEvent({ status_tone: 'purple' })), /取值非法/);
  assert.throws(() => normalizeEventView(fixtureEvent({ kind: 'lottery' })), /取值非法/);
  assert.throws(() => normalizeEventView(fixtureEvent({ link: { label: 'bad', url: 'ftp://example.com' } })), /http/);
  assert.throws(() => normalizeEventView(fixtureEvent({ accounts: [{ id: 'a' }] })), /不能为空/);
  assert.throws(() => validateEventList([fixtureEvent(), fixtureEvent()]), /重复活动/);

  const withInput = normalizeEventView(fixtureEvent({
    accounts: [{
      ...fixtureEvent().accounts[0],
      actions: [{ id: 'redeem', label: '填写邀请码', kind: 'primary', input: { label: '邀请码', placeholder: '粘贴邀请码', message: '确认兑换', maxLength: 64 } }],
    }],
  }));
  assert.deepEqual(withInput.accounts[0].actions[0].input, { label: '邀请码', placeholder: '粘贴邀请码', message: '确认兑换', maxLength: 64 });
  assert.throws(() => normalizeEventView(fixtureEvent({
    accounts: [{ ...fixtureEvent().accounts[0], actions: [{ id: 'redeem', label: '填写', input: {} }] }],
  })), /input\.label/);
});

test('活动格式化：整数千分位与长期有效时间归一化', () => {
  assert.equal(formatInt(7200), '7,200');
  assert.equal(formatInt(0), '0');
  assert.equal(formatInt('3450'), '3,450');
  assert.equal(normalizeLongTermExpiry('never'), '长期有效');
  assert.equal(normalizeLongTermExpiry(4900000000000), '长期有效');
  assert.match(normalizeLongTermExpiry('2027-06-30T00:00:00Z'), /^2027-06-30/);
});

test('豆包小豆邀请：小豆独立 App 身份参数、占位码归一化与账号状态', async () => {
  const normalized = normalizeXiaodouInviteResponse({
    data: {
      code: 'XD-CODE', expireAt: 4102444800000, maxUses: 3, remain: 2, resultCode: 'OK',
      rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 2400 }, shareUrl: 'https://example.com/share',
    },
  });
  assert.equal(normalized.code, 'XD-CODE');
  assert.equal(normalized.code_available, true);
  assert.equal(normalized.max_uses, 3);
  assert.equal(normalized.points_per_invite, 2400);
  const query = xiaodouInviteQuery({ identity: { deviceId: 'device-1' } });
  assert.match(query, /aid=1068172/);
  assert.match(query, /real_aid=1068172/);
  assert.match(query, /app_name=nova_ai/);
  assert.match(query, /version_code=15090040/);
  assert.match(query, /version_name=15.9.0/);
  assert.match(query, /manifest_version_code=15090040/);
  assert.match(query, /update_version_code=15090040/);
  assert.match(query, /device_platform=android/);
  assert.match(query, /device_brand=Xiaomi/);
  assert.match(query, /device_id=device-1/);
  assert.doesNotMatch(query, /482431/);

  const placeholder = normalizeXiaodouInviteResponse({
    data: {
      code: '------', resultCode: 'INVITATION_DISABLED', maxUses: 3, remain: 3,
      rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 0 },
    },
  });
  assert.equal(placeholder.code, '');
  assert.equal(placeholder.code_available, false);
  assert.equal(placeholder.invitation_disabled, true);
  assert.equal(placeholder.remain, 3);

  const store = {
    listAccounts: () => [{ id: 'a1', label: '账号一' }, { id: 'a2', label: '账号二' }, { id: 'a3', label: '停用号', enabled: false }, { id: 'a4', label: '完成号' }],
    getAccount: (id) => ({
      id,
      label: id === 'a1' ? '账号一' : (id === 'a3' ? '停用号' : (id === 'a4' ? '完成号' : '账号二')),
      cookieHeader: 'sessionid=' + id,
      identity: { deviceId: 'd1' },
      enabled: id !== 'a3',
      routes: id === 'a3' ? [{ profile: 'mac', enabled: false }] : undefined,
    }),
  };
  let calls = 0;
  const events = createDoubaoEvents({
    store,
    fetchImpl: async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body || '{}');
      const id = (/sessionid=([^;]+)/.exec(String(init.headers?.Cookie || '')) || [])[1] || '';
      if (body.get_only === true) {
        if (id === 'a1') return { ok: true, status: 200, text: async () => JSON.stringify({ code: 625002011, msg: '邀请码功能暂不可用' }) };
        if (id === 'a2') return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: '------', resultCode: 'INVITATION_DISABLED', maxUses: 3, remain: 0, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 7200 } } }) };
        if (id === 'a3') return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: 'OFF123', resultCode: 'OK', maxUses: 3, remain: 3, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 0 } } }) };
        return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: '------', resultCode: 'INVITATION_DISABLED', maxUses: 3, remain: 3, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 0 } } }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: 'NEWCODE', rewardSummary: { pointsPerInvite: 2400 } } }) };
    },
  });
  const list = await events.list();
  const view = validateEventList(list)[0];
  assert.equal(view.id, XIAODOU_EVENT_ID);
  assert.match(view.window_text, /2027-12-30 23:59/);
  assert.equal(view.link.url, 'https://www.doubao.com/xiaodou/');
  assert.equal(view.link.label, '了解小豆');
  assert.match(view.rules.map((r) => `${r.label}=${r.value}`).join('\n'), /邀请码有效期=.*2027-12-30 23:59:59/);
  assert.equal(view.accounts.length, 4);
  assert.equal(view.accounts[0].status, 'no_code');
  assert.equal(view.accounts[0].status_label, '暂无资格');
  assert.equal(view.accounts[0].actions.length, 1);
  assert.equal(view.accounts[0].actions[0].id, 'redeem');
  assert.match(view.accounts[0].actions[0].input.placeholder, /邀请码/);
  assert.equal(view.accounts[1].status, 'exhausted');
  assert.equal(view.accounts[1].status_label, '名额已用完');
  assert.equal(view.accounts[1].code, '');
  assert.equal(view.accounts[1].actions.length, 0);
  assert.match(view.accounts[1].note, /已邀请 3 人/);
  assert.equal(view.accounts[2].status, 'active');
  assert.equal(view.accounts[2].code, 'OFF123');
  assert.match(view.accounts[2].metrics.map((m) => `${m.label}=${m.value}`).join(','), /网关通道=不接流量（活动照常）/);
  assert.equal(view.accounts[3].status, 'restricted');
  assert.match(view.accounts[3].metrics.map((m) => `${m.label}=${m.value}`).join(','), /剩余次数=3\/3/);
  assert.equal(calls, 4);
  await assert.rejects(() => events.action({ event_id: 'x', action_id: 'generate', account_id: 'a1' }), /未知豆包活动/);
});

test('豆包小豆邀请：账号停用或线路全停仍可读取活动并执行生成动作', async () => {
  const account = {
    id: 'a1', label: '停用号', cookieHeader: 'sessionid=a1', identity: { deviceId: 'd1' },
    enabled: false, routes: [{ profile: 'mac', enabled: false }],
  };
  let calls = 0;
  const events = createDoubaoEvents({
    store: {
      listAccounts: () => [{ id: 'a1', label: '停用号', enabled: false }],
      getAccount: () => account,
      resolveAccountRef: () => account,
    },
    fetchImpl: async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body || '{}');
      if (body.get_only === true) return { ok: true, status: 200, text: async () => JSON.stringify({ code: 710010101, msg: '暂无可生成邀请码' }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: 'NEWCODE', resultCode: 'OK', maxUses: 3, remain: 3, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 0 } } }) };
    },
  });
  const view = validateEventList(await events.list())[0];
  assert.equal(view.accounts[0].status, 'no_code');
  assert.ok(view.accounts[0].actions.some((a) => a.id === 'generate'));
  assert.match(view.accounts[0].metrics.map((m) => `${m.label}=${m.value}`).join(','), /网关通道=不接流量（活动照常）/);
  const action = await events.action({ event_id: XIAODOU_EVENT_ID, action_id: 'generate', account_id: 'a1' });
  assert.equal(action.ok, true);
  assert.equal(calls, 2);
});

test('小豆邀请 Android 签名包：线路停用后仍沿用该账号离线包，不退回纯 HTTP', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'mobile-android.json'), JSON.stringify({
    version: 1, profile: 'android', identity: { uid: '123456' },
  }), { mode: 0o600 });
  const bundle = loadAndroidInviteBundle({
    id: 'a1', enabled: true, profile: 'mac',
    routes: [{ profile: 'android', enabled: false, offlineFile: 'mobile-android.json' }],
  }, { DCD_CONFIG_DIR: dir });
  assert.equal(bundle?.profile, 'android');
  assert.equal(bundle?.identity?.uid, '123456');
});

test('豆包小豆邀请：风控拒绝给出真实原因，名额用完仍保留接口返回的历史码', async () => {
  const makeEvents = (payload) => createDoubaoEvents({
    store: {
      listAccounts: () => [{ id: 'a1', label: '账号一' }],
      getAccount: () => ({ id: 'a1', label: '账号一', cookieHeader: 'cookie=1', identity: { deviceId: 'd1' }, enabled: true }),
    },
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) }),
  });
  const rejected = validateEventList(await makeEvents({
    code: 0,
    data: { code: '------', resultCode: 'RISK_REJECTED', maxUses: 3, remain: 3, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 0 } },
  }).list())[0];
  assert.equal(rejected.accounts[0].status, 'restricted');
  assert.match(rejected.accounts[0].note, /RISK_REJECTED/);
  assert.doesNotMatch(rejected.accounts[0].note, /本地/);

  const exhausted = validateEventList(await makeEvents({
    code: 0,
    data: { code: 'AB12CD', resultCode: 'INVITE_CODE_EXHAUSTED', maxUses: 3, remain: 0, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 7200 } },
  }).list())[0];
  assert.equal(exhausted.accounts[0].status, 'exhausted');
  assert.equal(exhausted.accounts[0].code, 'AB12CD');
  assert.match(exhausted.accounts[0].note, /历史邀请码/);
});

test('豆包小豆邀请：填写邀请码兑换并兼容分享链接/整段文案', async () => {
  assert.equal(normalizeXiaodouInviteCodeInput('ab12cd'), 'AB12CD');
  assert.equal(normalizeXiaodouInviteCodeInput('M-AB12CD'), 'AB12CD');
  assert.equal(normalizeXiaodouInviteCodeInput('https://activity.doubao.com/ug/invite-share/M-AB12CD'), 'AB12CD');
  assert.equal(normalizeXiaodouInviteCodeInput('邀请你认识小豆\n邀请码：AB12CD\nhttps://activity.doubao.com/ug/invite-share/M-AB12CD'), 'AB12CD');
  assert.throws(() => normalizeXiaodouInviteCodeInput(''), /请输入小豆邀请码/);
  assert.throws(() => normalizeXiaodouInviteCodeInput('AB12'), /6 位字母数字/);

  const account = { id: 'a1', label: '账号一', cookieHeader: 'cookie=1', identity: { deviceId: 'd1' }, enabled: true };
  const seen = [];
  const store = {
    listAccounts: () => [{ id: 'a1', label: '账号一' }],
    getAccount: () => account,
  };
  const events = createDoubaoEvents({
    store,
    fetchImpl: async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body || '{}') });
      if (!String(url).includes('/invite_code/redeem/')) return { ok: true, status: 200, text: async () => JSON.stringify({ code: 625002011, msg: '邀请码功能暂不可用' }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: true, resultCode: 'OK', rewardOfferVisible: true, msg: '兑换成功' } }) };
    },
  });
  const view = validateEventList(await events.list())[0];
  assert.equal(view.accounts[0].actions[0].id, 'redeem');
  const result = await events.action({
    event_id: XIAODOU_EVENT_ID,
    action_id: 'redeem',
    account_id: 'a1',
    input: '邀请码：ab12cd https://activity.doubao.com/ug/invite-share/M-AB12CD',
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /邀请码兑换成功/);
  const redeemCall = seen.find((call) => call.url.includes('/invite_code/redeem/'));
  assert.ok(redeemCall, '应调用 redeem 接口');
  assert.deepEqual(redeemCall.body, { code: 'AB12CD' });
  assert.match(redeemCall.url, /aid=1068172/);

  let failCalls = 0;
  const failEvents = createDoubaoEvents({
    store,
    fetchImpl: async (url) => {
      failCalls += 1;
      if (String(url).includes('/invite_code/redeem/')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: false, resultCode: 'CODE_INVALID', msg: '邀请码无效' } }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 625002011, msg: '邀请码功能暂不可用' }) };
    },
  });
  await assert.rejects(
    () => failEvents.action({ event_id: XIAODOU_EVENT_ID, action_id: 'redeem', account_id: 'a1', input: 'ZZZZZZ' }),
    /邀请码无效/,
  );
  assert.equal(failCalls, 1);
  await assert.rejects(
    () => events.action({ event_id: XIAODOU_EVENT_ID, action_id: 'redeem', account_id: 'a1', input: '' }),
    /请输入小豆邀请码/,
  );

  const direct = await redeemXiaodouInvite(account, 'AB12CD', {
    fetchImpl: async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body), { code: 'AB12CD' });
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: true, resultCode: 'OK' } }) };
    },
  });
  assert.equal(direct.reward_offer_visible, false);
  assert.equal(direct.result_code, 'OK');
});

test('豆包小豆邀请：服务端返回真实邀请码时展示并可生成', async () => {
  const store = {
    listAccounts: () => [{ id: 'a1', label: '账号一' }],
    getAccount: (id) => ({ id, label: '账号一', cookieHeader: 'cookie=1', identity: { deviceId: 'd1' }, enabled: true }),
  };
  let calls = 0;
  const events = createDoubaoEvents({
    store,
    fetchImpl: async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body || '{}');
      if (body.get_only === true) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: 'AB12CD', resultCode: 'OK', maxUses: 3, remain: 2, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 2400 } } }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { code: 'NEWCODE', resultCode: 'OK', maxUses: 3, remain: 3, rewardSummary: { pointsPerInvite: 2400, totalGrantedPoints: 0 } } }) };
    },
  });
  const view = validateEventList(await events.list())[0];
  assert.equal(view.accounts[0].status, 'active');
  assert.equal(view.accounts[0].status_label, '可邀请');
  assert.equal(view.accounts[0].code, 'AB12CD');
  const action = await events.action({ event_id: XIAODOU_EVENT_ID, action_id: 'generate', account_id: 'a1' });
  assert.equal(action.ok, true);
  assert.equal(calls, 2);
});

test('Qoder 与 WorkBuddy 邀请解析器：兼容字段命名与长期有效期', () => {
  const qoder = parseQoderInvitationCode({ code: 'Q-CODE', expires_at: 4900000000000, campaign_key: 'c1' });
  assert.equal(qoder.code, 'Q-CODE');
  assert.equal(qoder.expires_at, '长期有效');
  const rewards = parseQoderInvitationRewards({ campaign_key: 'c1', total_invitations: 3, successful_invitations: 3, rewards: { base: 3000, milestone: 450, total: 3450 } });
  assert.equal(rewards.total_invitations, 3);
  assert.equal(rewards.reward_total, 3450);

  const wbCode = parseWorkBuddyInviteCode({ code: 0, data: { invite_code: 'WB-CODE', expires_at: 'never' } });
  assert.equal(wbCode.code, 'WB-CODE');
  assert.equal(wbCode.expires_at, '长期有效');
  const progress = parseWorkBuddyInviteProgress({ code: 0, data: { invite_code: 'WB-CODE', invite_count: 2, valid_invite_count: 1, total_credits: 100, inviter_reward_credits: 50, max_invite_count: 15, cap_value: 30000 } });
  assert.equal(progress.invite_count, 2);
  assert.equal(progress.inviter_reward_credits, 50);
  assert.equal(progress.cap_value, 30000);
});

test('活动中心 hub：聚合校验、短缓存、动作分发与单个提供方失败降级', async () => {
  const configDir = tempDir();
  let nowMs = 1_800_000_000_000;
  let actionCalls = 0;
  let listCalls = 0;
  const providers = [
    fakeProvider('demo', 'Demo', {
      createEvents: () => ({
        async list() {
          listCalls += 1;
          return [fixtureEvent()];
        },
        async action(payload) {
          if (payload.action_id !== 'run') throw Object.assign(new Error('不允许的动作'), { statusCode: 400 });
          actionCalls += 1;
          return { message: `done:${payload.action_id}`, account_id: payload.account_id };
        },
      }),
    }),
    fakeProvider('broken', 'Broken', {
      createEvents: () => ({ async list() { throw new Error('adapter boom'); } }),
    }),
  ];
  const hub = createCheckinHub({
    configDir, providers, now: () => nowMs, eventCacheMs: 60_000,
    logger: { log() {}, warn() {}, error() {} },
    overrides: { demo: providers[0].createService(), broken: providers[1].createService() },
  });
  // 手工挂载 events（生产由 hub 在 createService 后自动挂载）
  hub.getService('demo').events = providers[0].createEvents();
  hub.getService('broken').events = providers[1].createEvents();

  const first = await hub.events();
  assert.equal(first.from_cache, false);
  assert.equal(first.events.length, 2);
  const demo = first.events.find((e) => e.provider === 'demo');
  const broken = first.events.find((e) => e.provider === 'broken');
  assert.equal(demo.accounts[0].code, 'ABC123');
  assert.equal(broken.status, 'unknown');
  assert.match(broken.notice, /adapter boom/);
  assert.equal(listCalls, 1);

  const cached = await hub.events();
  assert.equal(cached.from_cache, true);
  assert.equal(listCalls, 1);

  const action = await hub.eventAction({ provider: 'demo', event_id: 'demo-invite', action_id: 'run', account_id: 'acc-1' });
  assert.equal(action.ok, true);
  assert.equal(action.message, 'done:run');
  assert.equal(actionCalls, 1);

  const refreshed = await hub.events();
  assert.equal(refreshed.from_cache, false);
  assert.equal(listCalls, 2);

  nowMs += 61_000;
  await hub.events();
  assert.equal(listCalls, 3);
  await assert.rejects(() => hub.eventAction({ provider: 'demo', event_id: 'demo-invite', action_id: 'x', account_id: 'acc-1' }), /不允许/);
  await assert.rejects(() => hub.eventAction({ provider: 'broken', event_id: 'x', action_id: 'x', account_id: 'a' }), /不支持活动动作/);
  await assert.rejects(() => hub.eventAction({ provider: 'missing' }), /未知签到提供方/);
});

test('活动中心静态契约：前端活动页只按通用契约渲染，不包含平台专属分支', () => {
  const card = fs.readFileSync(new URL('../src/admin/web/components/events/event-card.js', import.meta.url), 'utf8');
  const page = fs.readFileSync(new URL('../src/admin/web/pages/events.js', import.meta.url), 'utf8');
  const combined = card + '\n' + page;
  for (const token of ['qoder', 'workbuddy', 'doubao']) {
    assert.equal(new RegExp(`['"\`]${token}['"\`]`).test(combined), false, `活动中心前端不应写死平台 ${token}`);
  }
  assert.match(card, /data-event-card/);
  assert.match(card, /data-event-op="copy"/);
  assert.match(card, /data-event-op="account-action"/);
  assert.match(page, /data-events-filter/);
  assert.match(page, /data-events-refresh/);
  assert.match(page, /\/checkin\/events\/action/);
  assert.match(page, /provider\.title/);
  assert.match(fs.readFileSync(new URL('../src/checkin/events/providers/qoder.mjs', import.meta.url), 'utf8'), /nickname \|\| ''\)\.trim\(\) \|\| String/);
  assert.ok([QODER_EVENT_ID, WORKBUDDY_EVENT_ID, XIAODOU_EVENT_ID].every(Boolean));
});
