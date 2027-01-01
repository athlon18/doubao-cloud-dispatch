# WorkBuddy 签到（0.17.0）

WorkBuddy 是签到中心（`src/checkin/`）的第三个内置提供方：独立领域模块 `src/workbuddy/` 负责账号存储、协议调用、网页授权登录与签到执行器，`src/checkin/providers/workbuddy*.mjs` 只做 Provider/管理接口/CLI 适配；不读写 `data/accounts.json`（豆包账号池）与 `data/qoder/`。

> 验证状态：协议字段与流程对照开源实现 `AIcivilization/dsh-checkin-all`（`lib/providers/buddy.js`、`lib/providers/buddy-login.js`）与 `hawklithm/workbuddy2api` 编写，单元/接口/UI/真实 Chromium 冒烟均使用 mock 上游。**尚未用真实 WorkBuddy 账号完成「网页授权 → 状态查询 → 领取 → 幂等复查」线上验收**，真实响应字段或域名若有差异需以真实账号抓取结果修正。

## 双区域

| 区域 | 站点 | `X-Domain` | `X-Product-Code` | `platform` | User-Agent | 授权链接版本参数 |
| --- | --- | --- | --- | --- | --- | --- |
| `cn` 国内版 | `https://copilot.tencent.com` | `copilot.tencent.com` | `codebuddy` | `ide` | `CodeBuddyIDE/1.106.1` | `1.106.1` |
| `intl` 国际版 | `https://www.workbuddy.ai` | `www.workbuddy.ai` | `workbuddy` | `ide` | `WorkBuddy/5.5.2 WorkBuddy AI/5.5.2 CLI/5.5.2` | `5.5.2` |

两个区域的令牌、登录会话与账号严格隔离；同一区域按 `user_id` 或同名复用账号，跨区域同名自动加 `-2` 后缀，避免串区。

## 接口协议

所有业务请求为 `POST` JSON（30 秒超时）：

- 认证头：`Authorization: Bearer <access_token>`、`Accept: application/json`、`Content-Type: application/json`、`X-Domain`、`X-Product: SaaS`、`X-Product-Code`、可选 `X-User-Id`，有企业账号时附带 `X-Enterprise-Id` + `X-Tenant-Id`。
- `POST /v2/billing/meter/get-user-resource`：余额（聚合 `packages` / `PackageList` 的 `CycleCapacityRemain` 字段）。
- `POST /v2/billing/meter/checkin-activity-status` body `{}`：今日活动与 `today_checked_in`。
- `POST /v2/billing/meter/daily-checkin`：领取；幂等复查再次查状态确认 `today_checked_in=true` 才记为 `CLAIMED`，否则 `FAILED` 保留重试机会。
- 网页授权登录（匿名头 `X-No-Authorization` / `X-User-Id` / `X-Enterprise-Id` / `X-Department-Info: true`）：
  1. `POST /v2/plugin/auth/state?platform=ide` 取 `authUrl`；后端规范化并补 `version` + `loginSessionId`（UUID）。
  2. 生成二维码（`qrcode` PNG data URL），后台每 2 秒 `GET /v2/plugin/auth/token?state=` 轮询，最长 5 分钟；`11217` 视为等待中。
  3. `GET /v2/plugin/login/account?state=` 取昵称/用户 ID（`12151` 视为账号信息未就绪，最多等 15 次，仍无昵称则先以默认名入库）；成功后 `onGranted` 写入账号池并结束会话。
- 错误码：`10001` / `1001` 已领取；`1002` / `1003` 无资格/活动结束；`401` / `403` → `NEEDS_LOGIN`（`WORKBUDDY_AUTH`）；非 JSON → `WORKBUDDY_BAD_RESPONSE`；网络错误 → `WORKBUDDY_NETWORK`。

状态口径：`CLAIMED` 已领取、`ALREADY_CLAIMED` 今日已签、`NO_ACTIVITY` 无活动、`NEEDS_LOGIN` 需重新登录、`FAILED` 失败、`DRY_RUN` 预演。

## 存储与权限

目录 `<configDir>/workbuddy/`（`0700`），下列文件 `0600` 原子写入：

- `config.json`：`{ timezone: 'Asia/Shanghai', timeout_seconds: 30, account_gap_seconds: 5 }`
- `accounts.json`：账号名、区域、`access_token` / `refresh_token` /（可选）`user_id` / `enterprise_id`、昵称、来源、启停；接口与日志只输出脱敏凭证（前 6 + `***` + 后 4）
- `state.json`：每账号 `last_attempt` / `last_status` / `last_message` / `last_success_date` / `last_reward` / `streak_days` / `last_balance` / `total_success` / `consecutive_failures`
- `checkin.log`：最近 240 行运行日志，写入前统一脱敏

## 调度（通用调度器）

```js
schedule: {
  timezone: 'Asia/Shanghai',
  reset_at: '00:00',
  run_at: '00:05',
  catch_up: true,
  driver: 'hub',
  jitter_seconds: 30,
  account_gap_seconds: 5,
}
```

由 `src/checkin/scheduler.mjs` 的 `createHubScheduler` 驱动（60 秒 tick），状态落盘 `<configDir>/checkin-scheduler.json`（`0600`）。`runScheduled` 只跑启用账号，逐账号间隔 5 秒；聚合结果：任意 `failed` → `failed`，否则任意 `needs_login` → `needs_login`，否则 `claimed` > `already_claimed` > `no_activity`，无启用账号 → `needs_login`，执行中返回 `outcome:'busy'` 交给退避。`DCD_WORKBUDDY_SCHEDULER=0|false|off` 可关闭该提供方的自动调度（只影响 WorkBuddy）。

执行顺序（`src/workbuddy/runner.mjs`）：先查余额（鉴权失败直接 `NEEDS_LOGIN`，其他余额错误不阻断签到）→ 查活动状态 → 无活动 `NO_ACTIVITY` → 今日已签 `ALREADY_CLAIMED`（同步落 `last_success_date` / `total_success` 防重复）→ `dryRun` 返回 `DRY_RUN` 不落盘 → `daily-checkin` → 幂等复查。手动 `POST /run` 支持单账号与 `dry_run`，并发保护返回「已有签到任务在执行」。

## 管理接口（需管理员会话）

前缀 `/api/admin/checkin/workbuddy`：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `''` / `/status` | 汇总视图：`{ provider, title, today, now, timezone, schedule, running, accounts[], stats, results, last_manual, last_scheduled }`，不含令牌 |
| GET | `/results` | `{ results }` 最近执行结果 |
| GET | `/logs` | `{ logs }` 脱敏日志文本 |
| GET | `/accounts` | 账号列表（凭证脱敏） |
| POST | `/run` | `{ account?, force?, dry_run?, wait? }` 触发签到；`wait:true` 等待完成并返回 `results` |
| POST | `/accounts` | `{ name, region: 'cn'|'intl', access_token|token, refresh_token?, user_id?, enterprise_id?, nickname? }` 添加/更新 |
| POST | `/accounts/delete` | `{ name }` |
| POST | `/accounts/toggle` | `{ name, disabled: boolean }` |
| POST | `/accounts/rename` | `{ name, new_name }` |
| GET | `/login/sites` | 授权站点列表（国内版/国际版） |
| POST | `/login/start` | `{ region?, name? }` 创建登录会话，返回二维码 data URL 与 `auth_url`、`state` |
| GET | `/login/status?state=` | 轮询登录状态（`pending/ok/expired/error/cancelled/unknown`，快照不含 token） |
| POST | `/login/cancel` | `{ state }` 取消会话 |
| GET | `/login/qr?state=` | 返回 `image/png` 二维码（前端 data URL 失效时兜底） |

未知路径 `404`，方法不符 `405`，错误统一 `{ ok:false, error:{ message }, message }`。

## CLI

```bash
dcd checkin workbuddy status [--json]
dcd checkin workbuddy add <name> --token <access_token> [--region cn|intl] [--refresh-token <t>] [--user-id <id>]
dcd checkin workbuddy remove|delete <name>
dcd checkin workbuddy enable|disable <name>
dcd checkin workbuddy rename <name> <new-name>
dcd checkin workbuddy run [--account <name>] [--force] [--dry-run] [--json]
dcd checkin workbuddy logs
dcd checkin workbuddy login [--region cn|intl] [--name <name>] [--no-wait]   # 默认打印链接并等待最多 5 分钟
```

添加账号时令牌只写不读；`status` / `add` 等输出均脱敏。

## 管理后台

- 「自动签到」页签新增 **WorkBuddy 签到**（`components/workbuddy/` 模型/视图/弹窗 + `pages/workbuddy.js` + `styles/workbuddy.css`），由前端注册表 `provider-registry.js` 追加条目接入，不改签到中心页与主导航。
- 页面：4 个统计卡（WorkBuddy 账号 / 今日已完成 / 调度计划 `每日 00:05 · 00:00 换日 · Asia/Shanghai · 通用调度器` / 最近执行）、账号表（账号、区域、脱敏凭证、今日状态、最近结果、积分余额、操作）、最近结果表与脱敏日志框。
- 交互：立即签到、批量签到、添加令牌弹窗（账号名/区域/`access_token`/`refresh_token`/`user_id`/`enterprise_id`）、网页扫码授权弹窗（区域选择、生成二维码/授权链接、轮询、复制链接、打开授权页、重新生成/关闭；`aria-modal`/`role=alert`/`aria-live`）、启停、改名、删除、复制日志；任务执行中每 1.5 秒自动刷新并在切页签后停止。
- 真实 Chromium 冒烟 `scripts/admin-ui-smoke.mjs` 使用进程内 `smokeHub` + mock 上游覆盖 WorkBuddy 桌面全流程（空态 → 添加令牌校验/脱敏 → 手动签到结果 `签到成功 +10 积分` → 网页登录二维码/授权链接版本参数/等待授权徽标 → 停用/改名/删除 → 国际版账号）与 390px 移动端页签/单行展示/无横向溢出。

## 测试

- `test/cloud-workbuddy.test.mjs`（8 项）：双区域请求头/错误码映射、账号存储脱敏与 `0600`、登录客户端、登录管理器轮询/过期/错误/取消、执行器 `CLAIMED`/`ALREADY_CLAIMED`/`NO_ACTIVITY`/`10001`/`AUTH`/复查失败 `FAILED`/`DRY_RUN`、服务账号管理/并发保护/各调度 outcome/混合结果/登录会话、真实 gateway HTTP + hub 路由鉴权与全路由、直连 admin handler 与 CLI 参数映射。
- `test/cloud-workbuddy-ui.test.mjs`（6 项）：模型/视图 XSS 转义与空态、组件化契约、接线、冒烟脚本包含 WorkBuddy 场景。
- `test/cloud-checkin-hub.test.mjs`：内置提供方列表 `['qoder','doubao','workbuddy']`、WorkBuddy 调度元数据与 `/api/admin/checkin/workbuddy/status`。
- 自动化结论不等于线上领取已验证：真实账号首次接入后请先 `dcd checkin workbuddy run --dry-run` 或管理后台手动签到一次，确认返回字段与 `today_checked_in` 语义一致再开启自动调度。
