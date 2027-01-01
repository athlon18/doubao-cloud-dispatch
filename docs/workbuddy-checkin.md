# WorkBuddy 签到（0.18.1）

WorkBuddy 是签到中心（`src/checkin/`）的第三个内置提供方：独立领域模块 `src/workbuddy/` 负责账号存储、协议调用、网页授权登录、令牌续期与签到执行器；`src/checkin/providers/workbuddy*.mjs` 只做 Provider/管理接口/CLI 适配，不读写豆包账号池与 `data/qoder/`。0.18.0/0.18.1 修正了 0.17.0 把国内版误接成 CodeBuddy 的品牌与协议参数，并补齐真实账号资料、活动/余额明细、刷新令牌与通用签到契约/前端骨架；0.18.1 修复余额资源包超过 12 个被截断的问题，并把通用签到账号/结果表格在移动端折叠为逐字段卡片。

> 验证状态：协议基线对照 MacBook 实装官方 WorkBuddy 5.14.2 桌面端（内置 CLI `@genie/agent-cli` 2.191.1）的 `product.json`/请求头与 npm `@morning-start/magpie-workbuddy@0.3.1`；已用真实匿名请求验证 `POST https://www.workbuddy.cn/v2/plugin/auth/state?platform=workbuddy` 返回的 `authUrl` 为 `https://www.workbuddy.cn/login?platform=workbuddy&state=...`（WorkBuddy 官方站点，不再是 `copilot.tencent.com` CodeBuddy 登录页）；真实账号已成功完成过网页授权、状态查询与签到，0.18.1 新增的完整字段/余额结构/续期由单测与真实只读接口核对。

## 双区域（国内版 / 国际版严格隔离）

| 区域 | 站点 | `X-Domain` | `X-Product-Code` | `platform` | `authId` | User-Agent |
| --- | --- | --- | --- | --- | --- | --- |
| `cn` 国内版 | `https://www.workbuddy.cn` | `credential.domain \|\| www.workbuddy.cn` | `workbuddy` | `workbuddy` | `workbuddy-desktop` | `WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1` |
| `intl` 国际版 | `https://www.workbuddy.ai` | `credential.domain \|\| www.workbuddy.ai` | `workbuddy` | `workbuddy-ai` | `workbuddy-desktop-ai` | `WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1` |

授权链接统一追加 `version=5.14.2` 与随机 `loginSessionId`（UUID）。两个区域的令牌、登录会话与账号严格隔离；同一区域 OAuth 复用按 `user_id + enterprise_id`，其次同区域同名；跨区域同名自动加 `-2` 后缀。

## 协议与请求头

所有业务请求为 `POST` JSON（默认 30 秒超时）：

- 客户端画像头：`X-Product: SaaS`、`X-Product-Code: workbuddy`、`X-IDE-Type: WorkBuddy`、`X-IDE-Name: WorkBuddy`、`X-IDE-Version: 5.14.2`、`X-Private-Data: true`、`User-Agent: WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1`。
- 认证头：`Authorization: Bearer <access_token>`、`Accept: application/json`、`Content-Type: application/json`、`X-Domain`（优先账号保存的 `domain`，否则站点域名）、可选 `X-User-Id`，有企业账号时附带 `X-Enterprise-Id` + `X-Tenant-Id`。
- 匿名授权头：`X-No-Authorization` / `X-No-User-Id` / `X-No-Enterprise-Id` / `X-No-Department-Info: true`，仍带客户端画像头与 `X-Domain`。

接口：

- `POST /v2/plugin/auth/state?platform=workbuddy|workbuddy-ai` → `{ state, authUrl }`，`authUrl` 指向对应 WorkBuddy 品牌登录页；补 `version` + `loginSessionId` 后生成二维码与授权链接。
- `GET /v2/plugin/auth/token?state=` 轮询访问令牌（`11217` 等待中）；响应解析 `accessToken / refreshToken / expiresAt / expiresIn / refreshExpiresAt / refreshExpiresIn / domain / tokenType` 并标准化为 ISO 到期时间。
- `GET /v2/plugin/login/account?state=` 取登录账号（`12151` 账号信息未就绪）；随后用 `GET /v2/plugin/accounts` 回填 `avatarUrl / uin / type / lastLogin / phoneNumber / enterpriseName`。
- `POST /v2/plugin/auth/token/refresh`：`X-Refresh-Token: <refresh_token>`、`X-Auth-Refresh-Source: plugin`、`X-Domain`，企业账号带 `X-Enterprise-Id`/`X-Tenant-Id`；返回新访问/刷新令牌与到期时间。访问令牌临期（5 分钟内）主动续期，业务请求 401/403 时单次续期重试；刷新令牌过期直接 `NEEDS_LOGIN` 不空打接口。
- `POST /v2/billing/meter/checkin-activity-status` body `{}`：完整活动数据——`active / today_checked_in / streak_days / cumulative_days / daily_credit / today_credit / total_credits / activity_name / theme_name / season / start_time / end_time / bonus_credit / tomorrow_credit / is_streak_day / next_streak_day / streak_bonus_days / streak_bonus_credit / week_checkin_days / week_progress[] / checkin_dates[] / claim_button_text / action_button{show,text,action}`；`1002/1003` 映射无活动。
- `POST /v2/billing/meter/daily-checkin`：领取；幂等复查再次查状态确认 `today_checked_in=true` 才记为 `CLAIMED`，否则 `FAILED` 保留重试机会；错误码 `10001/1001` 已领取、`1002/1003` 无资格/活动结束。
- `POST /v2/billing/meter/get-user-resource`：真实结构为 `data.Response.Data.{TotalCount,TotalDosage,Accounts[]}`；按 `CycleCapacityRemain/CycleCapacitySize/CycleCapacityUsed`（兼容 `CapacityRemain/PackageList/packages`）聚合剩余/总额度、累计消耗与资源包明细（名称、周期、状态）。
- 日志脱敏：访问令牌/刷新令牌只写脱敏摘要，日志中 `Bearer`/token/refresh 一律打码；页面不展示明文。

状态口径：`CLAIMED` 已领取、`ALREADY_CLAIMED` 今日已签、`NO_ACTIVITY` 无活动、`NEEDS_LOGIN` 需重新登录、`FAILED` 失败、`DRY_RUN` 预演。文案仅在连续天数 > 0 时追加「连续 N 天」，不再把 0 天写成连续 0 天。

## 存储与权限

目录 `<configDir>/workbuddy/`（`0700`），下列文件 `0600` 原子写入：

- `config.json`：`{ timezone: 'Asia/Shanghai', timeout_seconds: 30, account_gap_seconds: 5 }`
- `accounts.json`：账号名、区域、`access_token` / `refresh_token`、`access_expires_at` / `refresh_expires_at`、`domain`、`token_type`、`user_id` / `enterprise_id` / `enterprise_name`、`nickname`、`account_type`、`phone_masked`、`avatar_url`、`uin`、`last_login`、`last_refresh_at`、来源、启停；管理接口与页面只输出脱敏凭证
- `state.json`：每账号 `last_attempt / last_status / last_message / last_success_date / last_reward / streak_days / last_balance / last_balance_detail / last_activity / total_success / consecutive_failures`
- `checkin.log`：最近 240 行运行日志，写入前统一脱敏

## 调度与执行

```js
schedule: {
  timezone: 'Asia/Shanghai', reset_at: '00:00', run_at: '00:05',
  catch_up: true, driver: 'hub', jitter_seconds: 30, account_gap_seconds: 5,
}
```

由 `src/checkin/scheduler.mjs` 的 `createHubScheduler` 驱动（60 秒 tick），状态落盘 `<configDir>/checkin-scheduler.json`（`0600`）。`DCD_WORKBUDDY_SCHEDULER=0|false|off` 可单独关闭自动调度，手动签到仍可用。

执行顺序（`src/workbuddy/runner.mjs`）：临期令牌续期 → 旧账号缺少账号类型/手机号/昵称时按需调用 `/v2/plugin/accounts` 补齐资料并回写 `accounts.json` → 查余额（刷新后鉴权失败直接 `NEEDS_LOGIN`，其他余额错误不阻断签到）→ 查活动状态 → 无活动 `NO_ACTIVITY` → 今日已签 `ALREADY_CLAIMED`（同步落完整活动/余额快照与成功日期防重复）→ `dryRun` 返回 `DRY_RUN` 不落盘 → `daily-checkin` → 幂等复查 → 落完整状态。令牌续期通过回调立即回写账号池，刷新失败不覆盖旧刷新令牌。手动 `POST /run` 支持单账号、`dry_run` 与 `wait:true`。

## 管理接口（需管理员会话）

前缀 `/api/admin/checkin/workbuddy`：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `''` / `/status` | 标准状态视图：`{ provider, title, brand, client, capabilities, ui, today, now, timezone, schedule, running, accounts[], stats, results, last_manual, last_scheduled }`，不含令牌 |
| GET | `/results` | `{ results }` 最近执行结果（含 `activity / balance_detail / refreshed`） |
| GET | `/logs` | `{ logs }` 脱敏日志文本 |
| GET | `/accounts` | 脱敏账号列表（含账号类型、手机号、域名、令牌有效期、可续期状态） |
| POST | `/run` | `{ account?, force?, dry_run?, wait? }` 触发签到；`wait:true` 等待完成并返回 `results` |
| POST | `/accounts` | `{ name, region: 'cn'|'intl', access_token|token, refresh_token?, access_expires_at?, refresh_expires_at?, domain?, token_type?, user_id?, enterprise_id?, enterprise_name?, nickname?, account_type?, phone_masked?, avatar_url?, uin? }` 添加/更新 |
| POST | `/accounts/delete` | `{ name }` |
| POST | `/accounts/toggle` | `{ name, disabled: boolean }` |
| POST | `/accounts/rename` | `{ name, new_name }` |
| GET | `/login/sites` | 授权站点列表：`WorkBuddy 国内版（www.workbuddy.cn）` / `WorkBuddy 国际版（www.workbuddy.ai）` |
| POST | `/login/start` | `{ region?, name? }` 创建登录会话，返回二维码 data URL、`auth_url` 与 `state` |
| GET | `/login/status?state=` | 轮询登录状态（`pending/ok/expired/error/cancelled/unknown`，快照不含 token） |
| POST | `/login/cancel` | `{ state }` 取消会话 |
| GET | `/login/qr?state=` | 返回 `image/png` 二维码（前端 data URL 失效时兜底） |

未知路径 `404`，方法不符 `405`，错误统一 `{ ok:false, error:{ message }, message }`。

标准账号视图字段（所有提供方共用）：`id / name / nickname / region / region_name / channel / credential / disabled / enabled / today_done / status_code / status_label / status_tone / status_message / last_attempt / last_reward / streak_days / balance / total_success / consecutive_failures / facts[] / activity / balance_detail / token{domain,token_type,access_expires_at,refresh_expires_at,last_refresh_at,token_expired,refreshable} / actions[]`。

## CLI

```bash
dcd checkin workbuddy status [--json]
dcd checkin workbuddy add <name> --token <access_token> [--region cn|intl] [--refresh-token <t>] [--user-id <id>]
dcd checkin workbuddy remove|delete <name>
dcd checkin workbuddy enable|disable <name>
dcd checkin workbuddy rename <name> <new-name>
dcd checkin workbuddy run [--account <name>] [--force] [--dry-run] [--json]
dcd checkin workbuddy logs
dcd checkin workbuddy login [--region cn|intl] [--name <name>] [--no-wait]
```

## 管理后台（通用签到契约 + 通用页面）

- 后端强契约（`src/checkin/contract.mjs`）：提供方必须声明 `description / icon / capabilities / schedule` 与 `createService / admin.handle / cli.run`；`hub` 装载时校验服务必需方法（`start/stop/close/statusView/logs`，以及 `runNow` 与能力对应的登录/账号方法），并包装 `statusView()` 校验标准状态视图（`provider/title/today/timezone/schedule/running/stats/accounts/results`，账号必须有 `id/name、disabled、today_done、status_label、facts`）。`/api/admin/checkin` 元数据统一带出 `capabilities` 与 `schedule`。
- 前端契约（`components/checkin/provider-contract.js`）：`defineCheckinProvider()` 校验注册表条目，`normalizeCheckinStatus()` 归一标准账号/汇总/能力；`components/checkin/generic-checkin-view.js` 是通用签到页纯视图（4 统计卡、账号表、详情抽屉、结果表、日志框），由标准字段 + `ui` 描述 + 能力声明驱动。
- 通用控制器（`pages/checkin-provider-controller.js`）：统一取数（`/status`、`/logs`、`/login/sites`）、动作（立即/单账号签到、添加、登录、启停、改名、删除、复制日志）、运行中自动刷新与 `isActive()` 保护。`pages/workbuddy.js` 只剩薄适配，WorkBuddy 特有仅保留 `workbuddy-dialogs.js` 两个弹窗（手动令牌/网页授权）与图标/样式。
- WorkBuddy 账号表每行可展开详情：`facts`（账号类型、UID、企业、手机号、域名、令牌有效期、刷新令牌状态）、活动详情（活动/主题/赛季/周期/今日与明日奖励/累计与连续天数/连续奖励节点/本周 7 天进度/近期签到日期/领取按钮文案）、余额与资源包（剩余/总额度、累计消耗、各资源包周期与状态）。账号表行内同时展示最近结果、奖励、余额、累计次数与连败次数；支持启停、改名、删除、重新登录（`NEEDS_LOGIN` 时）。
- 真实 Chromium 冒烟 `scripts/admin-ui-smoke.mjs` 覆盖：WorkBuddy 空态/调度提示 → 添加令牌校验/脱敏 → 立即签到结果 → 活动/余额详情展开 → 网页登录二维码（`www.workbuddy.cn`、`version=5.14.2`）/等待授权徽标 → 停用/改名/删除 → 国际版账号与 390px 移动端无横向溢出（当前共 88 项）。

## 测试

- `test/cloud-workbuddy.test.mjs`（11 项）：双区域协议画像/请求头/完整状态/余额/领取/错误映射、存储脱敏与 `0600`、授权登录客户端、登录管理器、执行器全状态与复查失败、服务账号管理/调度/登录会话、真实 gateway HTTP + hub 鉴权与全路由、直连 admin handler 与 CLI、令牌自动续期（临期主动续期/401 单次重试/过期拒绝/回写回调）、登录账号 `/v2/plugin/accounts` 回填、标准状态视图与 `ui` 能力字段。
- `test/cloud-workbuddy-ui.test.mjs`（7 项）：模型/视图 XSS 转义与空态、通用视图渲染活动/余额/facts 详情、通用控制器 + 薄适配契约、注册表接线、冒烟脚本覆盖。
- `test/cloud-checkin-hub.test.mjs`（3 项）：强契约拒绝缺能力/缺服务方法/非法状态视图，多提供方生命周期与通用路由。
- `test/cloud-checkin-conformance.test.mjs`（1 项）：内置 `qoder / doubao / workbuddy` 能力、调度元数据、服务方法与标准状态视图符合性。
- 真实账号验证边界：自动化测试/冒烟仍使用 mock 上游；部署后可用管理员会话调用真实 `/api/admin/checkin/workbuddy/status` 与 `POST /run { wait:true }` 做只读核对（已签到日不会重复领取）。
