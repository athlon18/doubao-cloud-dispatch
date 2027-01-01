# 多平台签到调度与统一池边界（0.18.0）

## 结论

多平台签到可以放进同一个「签到池」，但统一的是 **提供方契约 + 调度元数据 + 状态/结果口径 + 管理入口**，不是把不同平台的凭据塞进同一个 `accounts.json`：

- **签到池（Check-in Hub）**：所有平台的签到提供方注册到 `src/checkin/`，统一生命周期、管理后台页签、`/api/admin/checkin/<provider>/*` 与 CLI 分发；每个提供方在契约里声明自己的业务日切（`reset_at`）、默认执行时刻（`run_at`）与调度归属（`driver`）。
- **豆包账号池**（`data/accounts.json` / `data/account-overview.json`）：豆包 Cookie、设备身份、网关路由与既有 `checkinScheduler` 的权威数据源，**不迁移**；签到中心通过 `doubao` 提供方适配器读取快照并复用既有调度器。
- **Qoder 账号池**（`data/qoder/`）：Qoder OAuth/PAT 令牌与签到状态独立存放，**不并入豆包账号池**；它已经是签到池的第一个提供方（`qoder`）。
- **WorkBuddy 账号池**（`data/workbuddy/`）：0.18.0 已作为 `workbuddy` 提供方接入，国内版/国际版令牌与签到状态独立存放（`accounts.json` / `state.json` / `checkin.log` 均 `0600`），声明 `reset_at=00:00`、`run_at=00:05`、`driver=hub`，由通用调度器驱动，不写第二套 tick/退避/跨日逻辑；管理后台页签、API、CLI 与扫码授权登录见 [workbuddy-checkin.md](workbuddy-checkin.md)。

一句话：**换日时间不同（Qoder 10:00，豆包 / WorkBuddy 00:00）不是拆成多套调度的理由；把「换日」和「执行时刻」拆开，就能用一个池子管不同平台。**

## 开源项目怎么处理多平台与不同时间

| 项目 | 做法 | 对本项目的启发 |
| --- | --- | --- |
| [AIcivilization/dsh-checkin-all](https://github.com/AIcivilization/dsh-checkin-all) | 内置 16 个服务提供方共用一个 `BaseProvider` 契约（`run()` 返回 `outcome`：`claimed/already_claimed/no_task/not_yet/needs_login/...`）；`lib/scheduler.js` 进程常驻每 60 秒 tick，全部按北京时间；`lib/tz.js` 定义 `PROVIDER_EARLIEST_TIME = { qoder: '10:00' }` 与 `providerRefreshAt()`（Qoder 以 10:00 为轮次起点，其他平台默认 00:00）；`catchUp` 过点补签、`doneToday` 防同分钟重复、失败退避 1/2/4/8/16/32 分钟封顶 60 分钟、连续 6 次失败当天放弃；配置/状态 0600 落盘 | 统一调度器只负责「何时该跑」，平台差异收敛到提供方的元数据与 `run()`；只有 `claimed/already` 算当天完成，`no_task/not_yet/needs_login` 可重试或补签 |
| [smart-open/TraeWorkAssistant](https://github.com/smart-open/TraeWorkAssistant) | 单后台线程 60 秒 tick，每任务 `HH:MM` 默认触发时刻 + `last_run_date` 每日一次 + 启动晚于时刻补跑；`qoder_checkin.rs` 注释明确默认 `10:15` 单次调度同时覆盖「0 点签到」与「10:00 登录奖励」；`wb-checkin` 09:10、`doubao-checkin` 09:15、`qoder-checkin` 10:15 是错峰执行时刻；失败冷却 30→60→120 分钟封顶 | `reset_at`（平台换日/开窗）与 `run_at`（宿主实际执行时刻）必须分开：WorkBuddy/豆包 00:00 换日，但执行可以 00:05 也可以白天错峰；Qoder 10:00 前跑只会拿到 `NO_CAMPAIGN` |
| [hawklithm/workbuddy2api](https://github.com/hawklithm/workbuddy2api) | 多提供商账号分目录保存（WorkBuddy、Qoder CN/Global、Trae 等）；自动签到按「账号 + 活动 + 北京日期」去重，状态未知时不领取，写请求结果未确认时当天不重复发送；各平台签到开关独立且默认关闭 | 去重键必须是「提供方 + 账号 + 业务日 + 活动」而不是全局一个日期；写请求结果不确定时宁可当天不重复提交；不同平台账号分池存储 |
| `dsh-checkin-all` 的 `buddy.js` / 豆包协议（对照） | WorkBuddy 走 `POST /v2/billing/meter/checkin-activity-status` 与 `POST /v2/billing/meter/daily-checkin`，国内/国际分池；豆包复用现有 `/alice/ug/campaign/landing/checkin` | 协议细节归提供方，调度只消费统一结果；WorkBuddy 接入前需用真实账号验证登录态与接口返回 |

## DCD 的调度元数据

`normalizeCheckinProvider()` 现在校验并暴露 `schedule`：

| 字段 | 说明 |
| --- | --- |
| `timezone` | IANA 时区，默认 `Asia/Shanghai`；所有换日/到点判断都以它为准，不随容器或宿主时区变化 |
| `reset_at` | 平台业务日切/可签窗口起点：Qoder `10:00`；豆包、WorkBuddy `00:00` |
| `run_at` | 默认首次尝试时刻，必须 `>= reset_at`；豆包默认 `00:05`（错峰且避开整点），Qoder 默认 `10:00` |
| `catch_up` | 启动晚于 `run_at` 是否当天补签；`false` 时只允许到点后 30 分钟窗口 |
| `driver` | `service`：提供方自带调度器（Qoder 的 cron/重试链，cron 仍可在 Qoder 配置调整）；`gateway`：复用 DCD 网关既有豆包 `checkinScheduler`；`hub`：由 `src/checkin/scheduler.mjs` 的通用调度器驱动（WorkBuddy 等新平台） |
| `jitter_seconds` / `account_gap_seconds` | 展示用调度参数（与各提供方实际 jitter/账号间隔对齐） |
| `note` | 给管理后台展示的调度说明 |

内置提供方的元数据：

| 提供方 | reset_at | run_at | driver | 说明 |
| --- | --- | --- | --- | --- |
| `qoder` | 10:00 | 10:00 | `service` | 每日 10:00 活动换轮后执行，实际 cron 以 Qoder 配置为准 |
| `doubao` | 00:00 | 00:05 | `gateway` | 复用账号池既有签到调度，不新建第二套调度 |
| `workbuddy` | 00:00 | 00:05 | `hub` | 腾讯 WorkBuddy 国内版/国际版；通用调度器驱动，`runScheduled` 聚合结果并带 5 秒账号间隔；失败退避 1/2/4/8/16/32 分钟 |

## 通用调度器（`src/checkin/scheduler.mjs`）

- 纯函数：`zonedParts()`、`localDayKey()`、`businessDayKey()`（按 `reset_at` 计算业务日，Qoder 10:00 前仍属于前一个业务日）、`isScheduleDue()`、`backoffDelayMs()`。
- `createHubScheduler({ hub, configDir, logger, now, tickMs, stateFile, maxAttempts, baseBackoffMs, maxBackoffMs })`：
  - 只处理 `schedule.driver === 'hub'` 且服务实现 `runScheduled({ trigger, dayKey, schedule, nowMs })` 的提供方；
  - 每 60 秒 tick（定时器 `unref`），按提供方各自的 `reset_at`/`run_at` 判断业务日与到点，支持 `catch_up` 窗口；
  - 服务返回 `{ outcome, done?, message }`：`claimed/already/already_claimed/no_activity/no_task/unavailable/claim_capped` 或 `done:true` 记为当天完成；其他结果按 `1/2/4/8/16/32` 分钟指数退避封顶 60 分钟，连续 `maxAttempts`（默认 6）次失败当天放弃；
  - 状态落盘 `configDir/checkin-scheduler.json`（目录 `0700`、文件 `0600`，仅保存业务日/尝试次数/结果摘要，不保存凭据），重启后同一天不重复执行。
- Qoder 与豆包仍分别由自己的调度器驱动（`driver` 为 `service`/`gateway`），因此不会出现双调度重复请求；`hub.list()` 已统一带出 `schedule`，管理后台页签与豆包页直接展示。

## 关于「Qoder 是否也能接进这个池子」

要区分三种「池」：

1. **签到池（已完成）**：Qoder 本来就是 `qoder` 提供方，现在补上了 `reset_at=10:00/run_at=10:00` 的调度元数据；签到中心页签显示 `10:00`，豆包页签显示 `00:05`，二者共享注册表、统一管理路由、CLI 与后台壳。
2. **豆包账号池（不应合并凭据）**：Qoder 是 OAuth/PAT 令牌体系，豆包是 Cookie + 设备身份 + 线路路由体系；把 Qoder 令牌塞进 `data/accounts.json` 会破坏豆包网关的账号模型与身份隔离。正确做法是保持独立数据目录（`data/qoder/`），只把「签到状态/动作」通过提供方适配器投影到签到池。若未来要让 Qoder 作为模型/额度通道经统一网关转发，应另建「多提供商账号池」抽象（类似 `workbuddy2api` 按 provider 分目录），这是网关层改造，不应和签到池混在一起。
3. **豆包现有自动签到（已完成适配）**：`doubao` 提供方只读 `account-overview.json` 快照并通过 `quotaOverview.syncCheckin`/`checkinScheduler.runCycle` 手动触发，账号、Cookie、签名、领取逻辑、原账号页都不动；停用账号仍然参与后台签到。

## WorkBuddy 接入现状（0.18.0）

1. `src/workbuddy/` 领域模块已落地：双区域（国内版 `www.workbuddy.cn` / 国际版 `www.workbuddy.ai`，WorkBuddy 5.14.2 客户端画像、`platform=workbuddy|workbuddy-ai`）协议头与错误码映射、账号/状态/日志 `0600` 存储与凭证脱敏、网页授权二维码轮询登录（默认 2 秒、总 TTL 5 分钟，补 `version` + `loginSessionId`，授权页为 WorkBuddy 官方品牌）、刷新令牌自动续期、`/v2/plugin/accounts` 账号资料补齐、余额（`Response.Data.Accounts[]`）/完整活动状态/领取/幂等复查执行器、dry-run 与并发保护。
2. `src/checkin/providers/workbuddy.mjs`（+ `workbuddy-admin.mjs` / `workbuddy-cli.mjs`）已注册到 `BUILTIN_CHECKIN_PROVIDERS`，声明 `schedule: { timezone:'Asia/Shanghai', reset_at:'00:00', run_at:'00:05', catch_up:true, driver:'hub', jitter_seconds:30, account_gap_seconds:5 }`；`DCD_WORKBUDDY_SCHEDULER=0|false|off` 可单独关闭该提供方自动调度。
3. `runScheduled({ dayKey })` 逐账号执行启用账号，聚合结果：任意 `failed` → `failed`，否则任意 `needs_login` → `needs_login`，否则 `claimed` > `already_claimed` > `no_activity`；无启用账号 → `needs_login`；执行中返回 `outcome:'busy'` 交给退避。调度、防重复、退避与 `checkin-scheduler.json` 落盘全部复用 `createHubScheduler`，未改网关/HTTP/CLI 分发器/签到中心页。
4. 协议与真实匿名登录页已核对官方 WorkBuddy 5.14.2 客户端；自动化测试、接口测试、UI 单测与真实 Chromium 冒烟以 mock 上游完成，真实账号用于部署后只读核对状态/资料/余额（已签到日不会重复领取），详见 [workbuddy-checkin.md](workbuddy-checkin.md)。
