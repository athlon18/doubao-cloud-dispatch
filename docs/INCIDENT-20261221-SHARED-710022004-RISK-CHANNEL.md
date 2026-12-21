# 2026-12-21 共享出口 / samantha 场景风控（710022004）与通道级台账改造

## 结论

- `710022004` 的线上表现是 **HTTP 200 SSE `STREAM_ERROR`、约 395ms 秒拒、响应体很小，没有进入生成阶段**，所以客户端看起来「不费流量」。这不是账号被封，也不是必须人工滑块验证。
- 日志显示同一出口 IP / 同一时间窗内，**一个请求连续尝试的多个账号同时中招**：15:12:18 主账号 iOS `/chat/completion` 报 `710022002`，15:12:19 Mac 账号 `acc_f51968445c`、15:12:20 `acc_2ec16ff390` 紧随其后报 `710022004`；15:42:33–35 三个 Mac 账号也同秒被标。官方 MacBook / iOS 设备本身用的是各自家庭出口，不经过网关 IP，所以不会同时被这一层风控命中。
- 旧实现把 `710022004` 写成 `<accountId>:*` 整号冷却（strikes 指数叠加、900s），结果一台网关上的共享出口风控把整池 Mac 账号逐个污染，后续请求全部被本地台账秒拒，看起来像「一直封着 / 一起被封」。
- 因此判断：**主因是共享出口 + `/samantha/chat/completion`（verify_scene=`doubao_message_web`）的场景/出口级风控，经旧账号级台账放大**；不是单个账号状态坏了，也不应靠做验证码动作绕过。

## 改造（完整动态、数据库化）

- 新 SQLite 台账 `risk-ledger.sqlite3`（Node 24 内置 `node:sqlite`）：
  - `risk_blocks`：`scope=channel`（`channel:<profile>:<transport>`，如 `channel:mac:samantha`）/ `scope=account`（`<accountId>:*`）/ 人工验证挂起。
  - `risk_events`：记录每次成功/限流/验证的时间、account、channel、endpoint、transport、code、HTTP 状态、subtype、verify_scene、latency_ms、response_bytes、脱敏消息。
  - `risk_policies`：JSON 动态策略（`codeScopes`、关联窗口/账号阈值、账号/通道冷却基准与上限、倍率、每通道最大并发、最小请求间隔、事件保留天数、启用开关）。
- 默认策略：`710022004 -> channel`；`710022002 / 710012004 / 429 -> account`。若窗口（默认 15s）内 >=2 个不同账号在同一 profile+channel 报同码 `710022002`，自动升级为通道熔断并撤销刚写的账号冷却。任何映射都可在 Web UI「风控中心」或 `dcd risk policy-set` 实时修改，下一次请求即生效。
- 通道级共享闸门：`createAccountPoolChat` 按通道共享 `maxConcurrentPerChannel` 和 `channelMinIntervalMs`，从 SQLite 策略读取；生产显式配置为并发 1、间隔 300ms，减少同 IP 并发打多账号触发再次风控。
- 事件遥测：`dispatch.mjs` / `mobile-offline.mjs` 在异常上附带 `latencyMs` / `responseBytes` / `endpoint` / `transport`，成功与失败均入 `risk_events`。
- 管理面：
  - HTTP：`GET /api/admin/risk`、`PUT /api/admin/risk/policy`、`POST /api/admin/risk/clear`。
  - Web：新增「风控中心」（通道 24h 统计、熔断/冷却台账、`codeScopes` 与并发节流策略表单、最近 100 条事件）。
  - CLI：`dcd risk status [--json]`、`dcd risk policy`、`dcd risk policy-set '<json>'`、`dcd risk clear <key|all|channel|account>`。
- 旧数据迁移：`riskImportLegacyJson` 一次性把 `rate-limit.json` 的人工验证挂起迁入 SQLite；旧 `710022004` 整号瞬态 `rate_limit` 冷却直接丢弃（避免继续污染账号池）。生产迁移前另行备份并移走旧 JSON 文件。

## 验证

- 全量测试：226 通过；`check:legacy` 干净；`check:version` 0 drift。
- 新增测试覆盖：SQLite 动态策略跨连接持久化与校验、通道冷却不污染账号、多账号同码自动升级通道熔断并撤销账号冷却、旧 JSON 选择性迁移、通道并发/节流闸门、管理台 `/risk` 读写清与页面入口。
- 部署后实测记录见下方部署日志（`dcd risk status` / `GET /api/admin/risk`）。

## 部署与线上验证（2026-12-21 17:11–17:13 CST）

- 部署提交：`2cda6bb`（risk ledger）+ `2aa3339`（合并远端 Android 更新，全量 231 测试通过）；已推送 `origin/main`。
- 迁移前旧台账备份并移出：`/data/backup/dcd-risk-ledger-20261221-171116/`（含旧 `rate-limit.json` 与历史 `.bak`）；生产配置目录不再保留旧 `rate-limit.json`。
- 服务重启后 `/health`：`ok=true`，4 账号全部可用，`manualVerificationAccounts=0`；`/admin` 返回 200 且包含「风控中心」。
- 真实网关请求（`POST /v1/chat/completions`，默认 DeepSeek）：
  - Mac 账号 `acc_41df2e109e` 在 `mac:samantha` 命中 `710022004`：**277ms 秒拒、1268B 错误流**（正常生成耗时 2.4s）；
  - 下一个 Mac 账号立即被本地台账 `通道冷却中（场景 mac:samantha，剩余 120s，710022004）` 跳过，没有再把其他 Mac 账号写成账号级冷却；
  - 请求自动切到 iOS 离线通道并成功，HTTP 200、总耗时 2847ms，返回文本 `ok`；
  - `/health` 显示 `availableAccounts=1`（iOS），`channelBlocked=3`（3 个 Mac 账号共享同一通道），`manualVerification=0`；`dcd risk status` 仅 1 条 `channel:mac:samantha` 熔断，2 条事件（iOS 成功 / Mac 277ms 秒拒）。
- 生产动态策略已通过 CLI 写入 SQLite：`maxConcurrentPerChannel=1`、`channelMinIntervalMs=300`、`channelCooldownBaseMs=120000`、`channelCooldownMaxMs=900000`。
