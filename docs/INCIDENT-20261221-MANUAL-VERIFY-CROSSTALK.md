# 2026-12-21 DCD 事故复查：710022004 误判为人工验证 + 会话串话

> **2026-12-23 状态注记**：本文是 2026-12-21 事故快照。此后账号池已升级为每账号 `routes` 多线路：四个账号都配置独立 iOS 离线会话包（`ios` 优先、`mac` 兜底），限流按 `accountId:profile` 线路冷却；自动签到也已通过独立调度器与纯本地签名恢复。现行规则见 [account-routing-and-checkin.md](account-routing-and-checkin.md)。

> **最终更正（2026-12-21 15:45，以此为准）**：此前把 `710022004 / shark_admin verify / semantic_reasoning` 解释为“官方客户端弹滑块/必须人工验证/账号失效”是错误判断，已从代码、UI、README 与运维流程撤回。用户实机验证：Mac 官方客户端发消息**没有弹窗、没有风控**；iOS Grace 16.2.1 离线签名通道也已验证无风控。`710022004` 线上文案就是 `rate limited`，官方客户端日志同样会出现并自行恢复，应作为普通限流冷却处理。

## 1. 事故经过与根因

1. **旧网关进程仍在跑旧代码**：15:43 前 `doubao-cloud-gateway.service`（PID 2108205，14:47 启动）一直驻留旧内存逻辑，继续把 `710022004` 标成 `kind=verification`、`requiresManualVerification=true`、`blockedUntil=0`，并在 15:04、15:12、15:34 的请求中反复把所有账号挡掉；即使文件里的账号已切到 iOS/Mac 也无济于事。15:43:42 已停止旧进程，15:43:48 用新代码重启。
2. **旧的官方 CLI 治理体系与后台定时请求**：`src/official/` guard 每 30 秒检查在线、`official update` timer、`doubao-work2.service` 多账号守卫，以及历史自动签到/额度保活/目录刷新/资料刷新都曾持续发请求。此前已删除自动签到、keepalive、旧目录身份与旧额度/资料假身份；本轮又把 `src/official/`、`dcd official`、guard、work2、update timer、生产 `official-cli.json` 和旧日志全部清理，只保留 `doubao --service-start` 让 Linux 云端在线。
3. **`710022004` 分类错误**：`src/cloud/failover.mjs` 原先在解析到 `shark_admin verify` 时把它当永久人工验证，导致 4 个账号被无限挂起。本轮改为：`710022004` 始终归为 `rate_limit`，按账号级指数退避冷却（首档 120 秒，连续命中翻倍，封顶 15 分钟），到期自动恢复，并允许账号池切换到下一个健康账号；仅其他显式验证挑战才写入手动验证台账。
4. **会话串话（已修复）**：12:17 的串话请求源于 `session-affinity.mjs` 的 `samanthaResume` 旧逻辑只校验账号和 `localConversationId`，未校验协议摘要与历史前缀；同一 sessionKey 换 system/prompt 时误续旧本地会话。现已要求同账号、同协议摘要、blocks 前缀严格增长且前缀摘要匹配，否则新建会话；回归测试已覆盖。

## 2. 13:45 历史快照（仅作事故记录）

当时 `rate-limit.json` 4 条全部是旧代码写入的 `kind=verification`、`code=710022004`、`requiresManualVerification=true`：

| 账号 ID | 标签 | 旧代码挂起时间 |
|---|---|---|
| acc_2ec16ff390 | 助手 | 10:54:00 |
| acc_1ffe7103d2 | 主账号 | 12:14:28 |
| acc_f51968445c | 😏😏😏 | 13:13:52 |
| acc_41df2e109e | 用户12364656519 | 13:21:57 |

这些记录已被证实是旧逻辑误判，不是账号真的被风控/失效；备份后已清空。

## 3. 生产清理与当前状态（15:45）

- 备份：`/data/backup/dcd-cleanup-round2-20261221-154342`（含配置、systemd unit、`official-cli.json`、旧日志）。
- 已删除/停用：`doubao-work2.service`、`doubao-official-update.service`、`doubao-official-update.timer`、废弃 `doubao-work-gateway.service`、空 `doubao-api.service.d`；`src/official/` 与 repo 内 `config/official-cli.json`、`var/log/official-cli-*.log` 已删除。
- 当前 systemd 只保留：
  - `doubao-work.service`：最小官方 CLI 挂机 unit，`Type=oneshot` + `RemainAfterExit=yes`，`/usr/local/bin/doubao --service-start`；已 active，`--service-status` 显示运行中，Linux 云端环境已恢复在线。
  - `doubao-cloud-gateway.service`：新代码运行中。
- 账号配置：主账号 `acc_1ffe7103d2` 已绑定 `profile=ios` / `surface=ios` / `mobile-ios.json`（iOS Grace 16.2.1）；其余 3 个账号为 `profile=mac` / `mac-client`。`routingStrategy=balanced`，`fallbackProfiles=[]`。
- 台账：`rate-limit.json` 已清空；`/health` 实测 `ok=true, accounts=4, availableAccounts=4, manualVerificationAccounts=0, coolingDownAccounts=0`。
- 端到端验证：重启后通过生产 `POST /v1/responses`（非流式，提示“只回复 OK”）返回 **200 OK，2.86 秒，回复 `OK`**，日志 `profile=ios`；没有再写人工验证记录。
- 15:52 balanced 路由下真实命中一次 `710022004`（Mac 账号 `acc_f51968445c`）：新代码写入 `kind=rate_limit`、首档 120 秒冷却，`manualVerificationAccounts=0`；15:54:50 冷却到期后 `/health` 自动恢复 `availableAccounts=4, coolingDownAccounts=0`，证明不会再误挂人工验证。

## 4. 处理原则（不再走弯路）

- `710022004` / `710022002` / `429`：按限流冷却，等待到期或账号池自动切下一启用账号，不需要人工滑块，也不要判定账号失效。
- 只有上游返回真正的显式验证挑战（且不是 `710022004`）时，才暂停该账号并在后台手动确认恢复。
- Mac / iOS 均已有无风控可用路径；Android 目前只有协议代码和 ChaCha20 文档，尚无 `mobile-android.json` 未接入生产，不冒充已验证。
- 排查旧请求时先确认进程实际启动时间和代码版本；只改磁盘配置不重启服务，旧进程仍会继续按旧逻辑写台账。