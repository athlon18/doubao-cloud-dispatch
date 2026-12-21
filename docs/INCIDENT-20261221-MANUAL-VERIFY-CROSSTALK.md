# 2026-12-21 DCD 事故复查：4 账号人工验证挂起 + samantha 会话串话

> **2026-12-21 14:45 更正（以此为准）**：下文早期把 `710022004` 写成“必须在官方客户端点滑块/语义验证”“Mac 也会弹窗”，与用户实机事实冲突。用户在 Mac 官方客户端发消息**没有任何弹窗**；Mac 2.41.14 日志中虽然出现 `verifycenter/captcha/v2?...from=shark_admin&type=verify&subtype=semantic_reasoning` 与 `message limit CAPTCHA verify success`，但不能据此证明用户手动点过验证码，也不能证明桌面端一定弹窗。另一方面，DCD 侧早先的自动签到/额度保活/5 分钟目录拉取/30 秒 `all_devices` 在线检查确实在用旧版本、假设备身份持续发请求，已在 14:25–14:40 全部删除并停用；详见 `docs/AUDIT-20261221-LEGACY-REQUESTS.md`。旧文的“官方客户端完成验证后手动恢复”仅保留为历史记录，不再作为对 710022004 机制的解释。

## 1. 账号池真实状态（13:45 快照）
`/root/.config/doubao-cloud-dispatch/rate-limit.json` 4 条全部 `kind=verification`、`code=710022004`、`subtype=semantic_reasoning`、`verifyScene=doubao_message_web`、`requiresManualVerification=true`、`scope=account`、`blockedUntil=0`：

| 账号 ID | 标签 | 首次挂起时间 | logId | 当前额度快照 |
|---|---|---|---|---|
| acc_2ec16ff390 | 助手 | 10:54:00 | 2026122110540070A89BD412779F21EC5F | 2142 |
| acc_1ffe7103d2 | 主账号 | 12:14:28 | 202612211214284055D2E58B3A1C82B18B | 9310 |
| acc_f51968445c | 😏😏😏 | 13:13:52 | 20261221131352AE87641C3CF341193C04 | 3183 |
| acc_41df2e109e | 用户12364656519 | 13:21:57 | 20261221132157DD6A43C7992ABC2848D5 | 0 |

- 触发均为 Jarvis 长上下文流式请求（`/v1/responses` stream，`tools=31`），不是 r4 小请求：
  - acc_2ec：10:54:00 失败（r4 改动前；前后日志是 10:53:18 `promptChars=56250`、10:53:43 `promptChars=48544` 的 Jarvis 请求）。
  - acc_1ffe：12:14:28 `req_0d1f7d72f82d57fcbdabf4f7`，`promptChars=47434`、`promptTokens=14019`、`kind=tool_calls tools=function:exec_command`、`dur=4030ms` 失败。r4 实测请求在 12:02:39–43（16/15 字短请求）已成功，间隔约 12 分钟；r4 重启触发的 keepalive/auto-checkin 是额度/签到请求，不是 samantha 聊天。
  - acc_f519：13:13:52 `req_5de4d69fdc79ba8c3fe66265`，`promptChars=66848`、`promptTokens=22473`、`dur=135709ms` 失败（前一请求 `req_f9d71...` 42151 字/141169ms）。
  - acc_41df：13:21:57 `req_8e6b87d6313abc72d2bfe0b6`，`promptChars=48666`、`promptTokens=14837`、`kind=tool_calls tools=function:exec_command`、`dur=10509ms` 失败。
- 结论：不是 r4 协议实测或 keepalive 直接触发；主因是 Jarvis 长程/高上下文流式请求触发上游 `shark_admin verify`。r4 期间的网关重启确实让 keepalive/auto-checkin 对已挂起的 acc_2ec 等继续发了额度/签到请求（日志 `verification=still_required`），已修。

## 2. 12:17:31 串话请求核查
- 请求：`req_557fdc764f1c75e4fa9d91d4`（12:17:31，promptChars=48566，completionChars=316，deltas=34，dur=15030ms）。
- 账号：`usage.json` 精确匹配 `acc_f51968445c`，2026-12-21T04:17:31.637Z，promptTokens=14795 / completionTokens=268 / promptChars=48566 / completionChars=316。
- 根因：`src/gateway/session-affinity.mjs` 的 `samanthaResume` 旧逻辑仅校验 `prev.accountId === accountId && prev.samantha && prev.localConversationId`，**没有校验协议摘要/历史前缀**。同一 sessionKey（显式会话头复用、Jarvis 并发分支/重试、或弱会话键碰撞——无显式会话头时按 `model + 首个 [USER] block` 生成的 `weak:` 键，同一工作区/模板的多轮 builder 重试容易撞键）下，只要换了 system/prompt，仍会把新请求发到旧的 `local_conversation_id`；豆包本地会话仍保留旧话题，模型就可能答出「甲流吃奥司他韦」等旧上下文内容。`sessionSticky` 只负责选账号，不负责上游上下文；本次串话是 `samanthaResume` 上下文复用缺陷，不是换号/账号串话。
- 注：request 发生于 12:17，当前 `gateway-sessions.json` TTL=30min，原条目已过期，无法反查当时的 `localConversationId`；但旧代码路径缺陷可确定复现。
- 修复：`samanthaResume` 现在与云续聊同样要求：同账号、同协议摘要、`blockCount > 0`、`historyDigest` 非空、blocks 严格前缀增长且前缀摘要匹配；不满足则丢弃旧 `localConversationId` 开新本地会话。`contextReuseEnabled=false` 仍不会传 blocks，自然禁用续聊；无需全局关闭 contextReuse。
- 回归测试：`test/cloud-samantha.test.mjs` 新增同 sessionKey 换 system/prompt、改写历史、协议变更、弱会话键同首条 user 但不同 system 均不复用旧会话；全量 `npm test` **217/217 通过**。

## 3. 本轮改动
- 新增 `src/gateway/account-health.mjs`；`GET /health` 与 `/v1/health` 返回：`ok`（有可用账号才 true）、`status`（`ok`/`no_accounts`/`all_accounts_unavailable`）、`accounts`、`accountsEnabled`、`availableAccounts`/`usableAccounts`、`manualVerificationAccounts`、`coolingDownAccounts`、`allAccountsUnavailable`、`accountStatus`。
- 后台 `GET /api/admin/status` 增加 `accountSummary/availableAccounts/manualVerificationAccounts/allAccountsUnavailable`；状态页顶部显示可用/启用/待人工验证/冷却数量。
- `keepalive.mjs`、`auto-checkin.mjs`：`requiresManualVerification=true` 账号直接跳过，不发额度/签到上游请求；`/api/admin/accounts` 自动刷新跳过人工验证账号（管理员显式 `refresh=1` 仍可手动查）。
- `session-affinity.mjs`：修复 samantha 本地会话误复用（前缀+协议校验）。
- 改前备份：`/data/backup/dcd-recovery-20261221-134326`（含 `rate-limit.json` 0600）。

## 4. 恢复方式判断（合规）
- **官方客户端验证：唯一根治**。在 Mac/Windows 官方豆包或网页版分别登录各账号，发短消息触发并完成 `semantic_reasoning` 验证（滑块/语义题）；确认该账号在官方端能正常回复后，再到 DCD 后台点「已验证·恢复账号」或调 `/api/admin/accounts/<id>/clear-cooldowns`。
- **重新扫码登录**：可能刷新登录态，但 `710022004 / shark_admin verify` 是账号级风控挂起，重扫不保证解除；若官方端登录已过期，重扫后仍需完成官方验证。本轮未实测真实扫码回调。
- **后台 clear-cooldowns**：只删本地台账，不解除上游风控；验证前清除会使下一次请求再次触发 710022004 并重新挂起，不能当绕过手段。验证通过后按账号单独清除，避免 `all=true` 误清未验证账号。
- 最少步骤：优先 restore 1 个账号即可恢复派发，建议先处理额度最高且最近的 **acc_1ffe7103d2（主账号，额度 9310）**；若要恢复 4 账号池，则按上表 4 个标签逐个人工验证。每恢复一个，检查 `/health` 的 `availableAccounts` 应从 0 变正数、`manualVerificationAccounts` 递减；再跑一条短 `/v1/responses` 验证。

## 5. 无用重试检查与恢复证据
- 修复后 13:46 重启：日志出现 4 条 `[auto-checkin] ... skipped: requires manual verification (no checkin request sent)`、4 条 `[keepalive] ... skipped: requires manual verification (no quota request sent)`；无 `[admin] quotaDelta` 自动刷新。
- `/health` 实测：`ok=false, status=all_accounts_unavailable, accounts=4, availableAccounts=0, manualVerificationAccounts=4, allAccountsUnavailable=true`。
- 仍存在的调用：Jarvis 的 `jarvis-self-iter`/`jarvis-dispatcher`/定时服务仍每 30s 左右调用 gateway（13:41:33/34 出现大量请求）；gateway 在本地逐账号 skip，不会发上游聊天请求，但会产生日志/排队开销。建议在至少 1 个账号恢复前，由主 Agent/Jarvis 侧暂停 `jarvis-self-iter.timer`（及必要的 failover 重试）；本轮按要求未动 Jarvis 本体/定时器。
- 官方 CLI 的 `doubao-work*.service` guard 与 `doubao-official-update.timer` 属独立官方 CLI 通道：update timer 下次 12-22 03:33，当前未触发；gateway 的 keepalive/auto-checkin 已停止对挂起账号上游请求。
