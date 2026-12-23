# 签到正统链路：客户端凭据 + Playwright 页面点击（Mac runner）

> 2026-12-23 方向调整：纯 HTTP 复刻 `landing/checkin` 对**未签到**账号仍会被上游 710010702 拦
> （缺客户端 SDK 的 `biz_params`/设备指纹；`L0NE-6/DoubaoWork-Daily` 同结论）。签到改为走
> 上游开源仓库 [`tututashu/doubao-auto-checkin`](https://github.com/tututashu/doubao-auto-checkin)
> 的正统链路：读本机豆包客户端本地 Chromium Cookie 库 → 内存解密 → 注入 Playwright Chromium
> → UA 带 `SamanthaDoubao/<runtime>` → 打开 `https://www.doubao.com/pc/agent-explore` 点「立即签到」。
> DCD 不再使用 18990 原生宿主 / CDP 抓包 / 代理 / 离线纯 HTTP 写腿（保留为无 runner 时的兜底）。

## 1. 为什么原仓库跑不通，以及补丁

原仓库在 Mac/3050 直接跑会在活动页看到「该页面暂时不可用」，detail 接口返回
`{"data":null,"code":2,"message":"campaign not found"}`。根因在活动页远端 JS chunk
（`.../desktop_online_web/static/js/6964.*.js`，hash 随版本变）：

| 位置 | 网页包默认（错误口径） | 桌面工作端活动线需要 |
| --- | --- | --- |
| `ed()` 取 aid | 普通路径返回 `497858`（`WEB_DOUBAO_APP_ID`） | `aid=1044603`（`DESKTOP_DOUBAO_WORK_APP_ID`） |
| `eu()` 取 `DEVICE_PLATFORM` | `"web"` → `doubao_device_platform=web` | `"desktop"` |
| `ep()` 取 device_id | 空串 | 桌面 `device_id`（可选补） |
| setParams 其余桌面字段 | 无 `iid/os/fp/runtime_version/channel/chromium_version` | 桌面身份值（可选补） |

实测：**只改 `aid→1044603` 且 `doubao_device_platform=desktop`**，detail 就能返回
`code=0`、`campaign_code="pc_incentive_task_mvp_v3"`、`daily_signin` 任务（之前「只改 aid」不够，
是因为包内 `DEVICE_PLATFORM` 还是 web；两个一起改才稳）。`device_id/fp/os/...` 不是必需，但补上
后请求更像真客户端。

补丁实现（`~/Doubao/doubao-auto-checkin/checkin.py`，本地改动，未提交上游）：

- `CAMPAIGN_AID = env DOUBAO_CAMPAIGN_AID || 1044603`
- `_patch_activity_chunk(body)`：`aid:ed,` → `aid:function(){return 1044603},`；
  `eu=function(){return ea.DEVICE_PLATFORM}` → `eu=function(){return"desktop"}`；
  可选把 `ep=function(){return""}` 换成 `deviceId`、在 `region:el,runtime:` 前插入
  `iid/os/runtime_version/channel/chromium_version/fp`（来自 `data/desktop-identity.json`
  或 env `DOUBAO_DESKTOP_IDENTITY`，非必需）。
- `_install_activity_patch(ctx)`：`ctx.route("**/desktop_online_web/static/js/6964.*.js", ...)`
  用 `route.fetch()` 取原文 → 改写 → `route.fulfill`。**只拦 6964 这一个 chunk**，拦整目录
  `*/*.js` 会把页面拖成「该页面暂时不可用」。
- `_checkin_one` 里创建 page 之前调用 `_install_activity_patch(ctx)`；UA 用
  `DOUBAO_CLIENT_UA_VERSION=2.41.16`（默认 2.33.3，跑时传 env）。

3050 同款补丁脚本同样打在 `C:\Users\athlo\Doubao\doubao-auto-checkin\checkin.py` 上。

## 2. 架构：Mac 常驻 runner + DCD 侧驱动

DCD（贾维斯 Linux）看不到 Mac 的钥匙串/客户端 Cookie 库，所以把点击执行放在 Mac：

```
DCD (贾维斯, gateway 18787 / admin 8696)
  └─ src/cloud/client-checkin.mjs  claimCheckinViaClientRunner()
        POST http://192.168.0.85:18991/checkin  {profile, accountId}  (X-Runner-Token)
          └─ Mac: ~/Doubao/doubao-auto-checkin/dcd_runner.py  (launchd: com.dcd.checkin-runner)
                GET  /health
                POST /checkin → 串行跑 `.venv/bin/python checkin.py run`
                                env DOUBAO_PROFILE=<profile> DOUBAO_CLIENT_UA_VERSION=2.41.16
                                → 解析最后一行 JSON → {ok,state,result,report,profile,screenshot,...}
                                     state: signed | already | auth_invalid | no_activity | unknown | client_only
```

- Mac runner 由 LaunchAgent `~/Library/LaunchAgents/com.dcd.checkin-runner.plist` 常驻
  （`KeepAlive=true`，用 `/usr/bin/python3` 启 `dcd_runner.py`——本机 homebrew/venv 的 3.13
  直接 listen 会一直 `CLOSED` 收不到请求，换系统 python 3.9 跑 HTTP 层即可，子进程仍用
  `.venv/bin/python` 跑 checkin.py）。
- 鉴权 token 在 Mac `data/runner-token`（0600）；不带/错 token 返回 401。
- 日志：Mac `data/runner.log`、`data/runner-state.json`（每个 profile 最近一次结果）、
  checkin 自身 `data/checkin.log`、`data/last-result.json`、`data/shots/`。

DCD 侧配置（**不入 accounts.json**，store 规范化会洗掉额外字段）：

`~/.config/doubao-cloud-dispatch/checkin-runner.json`（0600）

```json
{
  "url": "http://192.168.0.85:18991",
  "token": "<runner-token>",
  "profiles": {
    "acc_1ffe7103d2": "Default",
    "acc_2ec16ff390": "Profile 4",
    "acc_f51968445c": "Profile 3",
    "acc_41df2e109e": "Profile 5"
  }
}
```

环境变量 `DCD_CHECKIN_RUNNER_URL` / `DCD_CHECKIN_RUNNER_TOKEN` / `DCD_CHECKIN_RUNNER_TIMEOUT_MS`
可覆盖 url/token/超时。

DCD 代码：

- `src/cloud/client-checkin.mjs`：`readClientRunnerConfig()`、`resolveClientRunnerProfile()`、
  `hasClientRunnerForAccount()`、`claimCheckinViaClientRunner()`（返回结构与 `claimCheckinOffline`
  对齐，交给 `claimDailyCheckin` 统一映射）。
- `src/cloud/account-quota.mjs` `claimDailyCheckin()`：驱动选择顺序
  显式注入 `clientClaimImpl` → 配了 runner 的账号走 `claimCheckinViaClientRunner` →
  否则才退回 `claimCheckinOffline`（纯 HTTP 脱机）。
  runner 返回 `auth_invalid` → `authInvalid:true`；`no_activity` → `noTask:true`；
  `unknown` → `state:'unknown'`（调度落 `failed` 5 分钟后重试）。
- 调度器未改：`src/gateway/checkin-scheduler.mjs` 只读 detail；判定可签时调 `claimDailyCheckin`。
- 单测：`test/cloud-client-checkin.test.mjs`（配置解析、映射、自动选 runner 不再打纯 HTTP 写腿）。

### Mac profile ↔ 账号

| DCD accountId | 昵称 | Mac Chromium Profile | 备注 |
| --- | --- | --- | --- |
| acc_1ffe7103d2 | 用户104706 | Default | 主账号，3050 Default 也是它 |
| acc_2ec16ff390 | 助手 | Profile 4 | detail 无活动（campaign not found / 无任务） |
| acc_f51968445c | 😏😏😏 | Profile 3 | 今天已签（非本次我方点击，见 §4） |
| acc_41df2e109e | 用户12364656519 | Profile 5 | 本次用补丁链路真实签上 |

`checkin.py accounts --detect`（Mac）：4 个可签到账号，Default(31 cookie, uid 9ce57737)、
Profile 3/4/5(各 23 cookie)；`data/accounts.json` 未写 → 默认单账号模式，runner 每次用
`DOUBAO_PROFILE` 指定单号。`checkin.py doctor`：playwright/chromium/pycryptodome/keys/凭据解密全 ✓。

3050：`doctor` 全 ✓（client-credential 解出 Default 25 cookie；Profile 2 因客户端运行锁库且
无管理员 VSS 未读出），`accounts --detect` 1 个账号；补丁后 `checkin.py run` 返回
`already`（主账号今日已签）。3050 未注册计划任务/runner（避免与 Mac 重复签）。

## 3. 抓包脱敏摘要（2026-12-23，Profile 5 = 用户12364656519，真实签上）

原始抓包文件（含 Cookie/msToken/a_bogus 原文，`/tmp/checkin_capture_raw.json` 0600）为临时文件，
未入库也未提交；以下是脱敏摘要，敏感值一律 `<REDACTED>`。

**Request**

- `POST https://www.doubao.com/alice/ug/campaign/landing/checkin`
- Query（顺序同原文）：
  `version_code=20800&language=zh&device_platform=web&doubao_device_platform=desktop&aid=1044603&os=mac&real_aid=1044603&pkg_type=release_version&device_id=<REDACTED>&pc_version=2.41.16&doubao_pc_version=5.77.60&web_id=<REDACTED>&tea_uuid=<REDACTED>&region=&sys_region=&samantha_web=1&web_platform=desktop&use-olympus-account=1&web_tab_id=<REDACTED uuid>&runtime_version=5.77.60&runtime=web&msToken=<REDACTED>&a_bogus=<REDACTED>`
- Headers：`accept`, `accept-language`, `agw-js-conv`, `content-type`, `cookie` `<REDACTED>`,
  `origin`, `referer`, `user-agent`（`... Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.16`）,
  `sec-ch-ua`, `sec-ch-ua-mobile`, `sec-ch-ua-platform: "macOS"`
- Body：`{"scene":"pc_incentive_task_mvp_v3"}`

**Response** `200`

```json
{"data":{"checked_in":true,"checkin_date":"2026-12-23","continuous_days":1,"idempotent":false,"reward_amount":200,"reward_code":"quota_grant","reward_status":3,"reward_type":"quota_grant"},"code":0,"msg":"","message":""}
```

页面文案随后变「累计获得额度 200 点」，签到任务打 ✓；再点已无「立即签到」按钮，无写请求。

要点：
- 写接口与读接口都要 `aid=1044603` + `doubao_device_platform=desktop`；`device_platform` 还是 `web`
  也没关系。
- `msToken`、`a_bogus`、`web_tab_id`、`web_id`、`tea_uuid`、`device_id` 都是 SDK 自己带的
  （网页包 + 本地 Cookie/随机 uuid），不是人工构造；`a_bogus` 的值依赖 UA/query。
- body 只有 `{"scene":"pc_incentive_task_mvp_v3"}`，没有 biz_params。

## 4. 当天验证记录与异常状态（2026-12-23，+0800）

| 时间 | 事件 |
| --- | --- |
| ~08:5x | Profile 3(😏) `native_host_unbound` → 09:18 变 `already`（**不是本次点击触发**，原因未查清） |
| 09:0x | Profile 5(用户12364656519) 补丁链路点击「立即签到」→ `signed`, +200；抓包见 §3 |
| 09:30 前 | 4 个 profile detail 均有数据（Profile 4 无活动返回 code 2） |
| 09:30 起 | Mac 上 4 个 profile（含 Default/Profile 3）的 detail 全部返回 `campaign not found` → 页面「该页面暂时不可用」→ `checkin.py run` = `unknown`；DCD 读同样 `noTask` |
| 09:52 | 3050（另一台设备，主账号）`checkin.py run` 仍返回 `already`，detail 正常 |

推测：Mac 这台设备当天 4 个账号都已签完/处理完，活动对该设备撤下（设备级每日名额）；
3050 设备没签满所以还能查到。**需次日（00:05 以后调度自动查）确认是否恢复**；如果次日仍
`campaign not found`，需要重新检查活动参数是否又变了。

其他事实：
- DCD DCD 网关 09:47 重启后加载 `client-checkin.mjs`；`checkin-runner.json` 生效；
  `claimCheckinViaClientRunner` 对 `acc_f51968445c` 实测能打到 Mac runner 并拿到
  `{ok:false, state:'unknown'}`（= 上面 campaign not found 时段）。
- 当天没有未签账号可再验证写接口，明天观察 DCD 自动签到是否能端到端 `signed`。

## 5. 运维与排障

```bash
# Mac
launchctl list | grep com.dcd.checkin-runner
curl -s http://192.168.0.85:18991/health
TOK=$(cat ~/Doubao/doubao-auto-checkin/data/runner-token)
curl -s -X POST http://192.168.0.85:18991/checkin -H "Content-Type: application/json" \
  -H "X-Runner-Token: $TOK" -d '{"profile":"Profile 3"}'
tail -n 50 ~/Doubao/doubao-auto-checkin/data/runner.log
DOUBAO_PROFILE="Profile 3" DOUBAO_CLIENT_UA_VERSION=2.41.16 \
  ~/Doubao/doubao-auto-checkin/.venv/bin/python ~/Doubao/doubao-auto-checkin/checkin.py run
ls ~/Doubao/doubao-auto-checkin/data/shots/

# 贾维斯
cat ~/.config/doubao-cloud-dispatch/checkin-runner.json   # 只在本机看, 不入库
journalctl -u doubao-cloud-gateway.service -n 200 --no-pager | grep -E '\[checkin\]|auto-checkin'
node --test test/cloud-client-checkin.test.mjs test/cloud-account-usage.test.mjs
```

排障要点：

- `页面暂时不可用` → detail 返回 `campaign not found`：先看是不是 `aid`/`doubao_device_platform`
  没改成 1044603/desktop，或活动时段/名额问题（见 §4）。
- runner 返回 401 → DCD `checkin-runner.json` token 与 Mac `data/runner-token` 不一致。
- runner 连不上 → 确认 Mac 的 LaunchAgent 在跑、`/health` 200、贾维斯能 curl 通 192.168.0.85:18991。
- `checkin.py run` 报 `AUTH_ERROR` → 客户端该 profile 登录态过期，需在豆包客户端重登。
- 单号并发：runner 一次只跑一个 profile（并发返回 429 busy）。
- 日志/文档不写 Cookie、msToken、a_bogus、web_tab_id 等原文。