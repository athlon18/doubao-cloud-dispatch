# 2026-12-21 DCD 全量旧请求清理与版本状态审计

## 1. 结论先行

用户反馈的“Mac 上发消息没有弹窗”是对的。此前把 `710022004 / semantic_reasoning / shark_admin verify` 解释为“Mac 也会弹验证码，用户必须在官方客户端点滑块”没有证据，已从 README、后台提示、错误信息和事故文档顶部撤回。`710022004` 当前只能确定为**上游账号级发送限制/风控信号**；Mac 2.41.14 本地日志出现 `verifycenter/captcha/v2?...from=shark_admin` 与 `message limit CAPTCHA verify success`，但不能证明用户手动点过验证码，隐式机制（静默 iframe/客户端自动处理/fp 豁免）仍需 Mac 客户端实机复核。

同时，DCD 侧确实存在多条**后台自动发请求的旧链路**，和本次事故时间线重叠；已全部停掉或删除，不是只改文案。

## 2. 已清理的旧后台请求

| 旧链路 | 原行为 | 处理 |
|---|---|---|
| `src/gateway/auto-checkin.mjs` | 后台调度每日自动签到；挂起账号也持续尝试/日志 | 文件已删除；`store.mjs` 强制 `autoCheckin=false`；UI 删除自动签到开关与弹窗字段 |
| `src/gateway/keepalive.mjs` | 后台每 5 分钟额度保活、启动 15 秒补全快照、自动解冻 | 文件已删除；`server.mjs` 不再导入/启动调度器；普通请求不刷额度 |
| `src/cloud/model-catalog.mjs` 旧默认身份 | 普通启动/每 5 分钟用旧 Windows `2.40.20` UA/`desktop` 拉 `/alice/user/launch` + `brief_list`，写死假 `device_id=7123456789012345` 等 | 改为本地快照优先：内存 TTL → `model-catalog-cache.json` → `config/codex-models.json`；只有显式 `forceRefresh:true` 才用账号绑定身份联网并写回缓存 |
| `src/cloud/account-quota.mjs` 旧假身份 | 额度/签到查询用 `2.40.20`、`aid=497858`、假 device/web_id、`runtime 3.41.0` | 新增 `account-request.mjs`，统一复用账号 `identity` 与当前 Mac 热更新画像；缺 identity 直接报错，不发假身份请求 |
| `src/cloud/account-profile.mjs` 旧假身份 | 资料查询用旧 Mac `2.40.20`、假设备 `714003710229497`、旧 runtime | 同上，复用账号 identity；缺 identity 不发请求 |
| `src/admin/http.mjs` 列表/用量自动刷新 | `GET /accounts`、`GET /accounts/:id/usage` 自动向非挂起账号拉额度/签到/资料；扫码成功回调自动拉 profile | 默认只读缓存；`?refresh=1` 才显式联网；扫码成功不再自动拉资料；手动 refresh/checkin 保留且走新身份 |
| `src/official/online.mjs` + `headless-device` | root guard 每 30 秒用旧 Linux headless 协议 `2.32.10 / aid=1044603` 请求 `/alice/dispatch/all_devices` | 文件与分支删除；root/db2 统一用本地日志 `log-heartbeat`（`cli_dispatch_authorization` 200，maxAge 60s），不发网络请求 |
| 生产配置 `gateway.fallbackProfiles` | 可能回退到旧 profile | 改为 `[]`；4 个生产账号全部 `profile=mac`、identity `mac-client 2.41.14 / runtime 3.50.6 / channel mac_official` |

## 3. 代码质量与防回归

- 新增 `src/cloud/account-request.mjs`，统一账号元数据 query/header/identity 解析，避免 3 个模块各写一份假身份。
- 删除死文件 `auto-checkin.mjs`、`keepalive.mjs`、`official/online.mjs` 及对应导入、测试中的旧调度器断言。
- 新增 `scripts/check-legacy-requests.mjs`（`npm run check:legacy`），禁止活跃模块重新出现假 device_id、旧 `2.40.20`、`aid=497858`、旧 headless 分支、自动调度器代号、无 identity 的元数据请求。
- `src/cloud/model-catalog.mjs` 注释/实现/健康检查统一为 `local-snapshot`；`/health` 不再自称 `catalog: dynamic`。
- UI/README/事故文档统一改为“默认读缓存、显式刷新才联网；710022004 不等同于桌面端必弹窗”。

## 4. 各版本/端状态矩阵（截至 14:47）

| 端/通道 | 当前代码状态 | 真实运行/验证状态 |
|---|---|---|
| Mac 2.41.14 | 生产 4 个账号全部绑定 `mac-client`，`samantha` 走 `/samantha/chat/completion`，runtime `3.50.6`、chromium `147.0.7727.149`、channel `mac_official`、`pc_version/doubao_pc_version=2.41.14`，不加 `a_bogus`；热更新画像来自 `samantha-hotupdate.json`，`check:version drifts=0` | 用户确认 Mac 发消息正常且**无弹窗**；Jarvis 当前环境列表没有 Mac，无法本轮直接读 Mac 客户端 bundle/实时日志，静默验证机制未证实 |
| Windows 2.40.20 legacy | `src/cloud/protocol.mjs` / `signer.mjs` 仍保留 Windows 默认常量和 `/chat/completion` 旧分支，仅显式 `desktop/windows` profile、`dispatch()` CLI 或旧测试会走；生产 4 账号均非此路径 | 本轮未核查 3080/2080 上安装的官方豆包版本，不能宣称 Windows 已对齐；无生产账号使用旧 Windows 请求 |
| iOS | `src/cloud/mobile-offline.mjs`、`mobile-protocol.mjs`、`mobile-request-diff.mjs` 存在；`~/.config/doubao-cloud-dispatch/mobile-ios.json` 存在但**未绑定任何 DCD 账号**，网关没有启用 iOS 调度 | 仅代码/配置包存在，未接通生产路由，未验证无风控 |
| Android | `mobile-protocol.mjs` 中有 Android 构造与测试；`mobile-android.json` 不存在；网关未启用 Android 调度 | “安卓也在做”尚未落地到 DCD 运行态；未验证无风控 |
| 官方 CLI（root / db2） | 独立于网关聊天账号；root `doubao-work.service`、db2 `doubao-work2.service` 由 guard 看护；`onlineCheck=log-heartbeat` 只读本地日志 | root/daemon/worker 运行中，最新 `cli_dispatch_authorization status:200` 正常；此通道不发 `all_devices` |
| DCD 网关 | 4 账号 `autoCheckin=false`、profile `mac`、fallbackProfiles `[]`；目录 `local-snapshot`；无自动签到/保活/后台目录/自动资料刷新 | `doubao-cloud-gateway.service` active；`/health` 显示 `catalog=local-snapshot, accounts=4, manualVerification=4, available=0`；4 账号挂起状态未清、未发探针 |

## 5. 验证记录

- `npm run check:legacy`：`legacy-request scan clean`
- `npm run check:version`：`runtime_version=3.50.6 source=hot-update`，`accounts_checked=4 drifts=0`
- `npm test`：212 pass / 0 fail
- 14:42–14:43 网关日志：只有 Jarvis 每分钟请求被 4 个挂起账号本地 skip 的记录，**无** `[auto-checkin]`、`[keepalive]`、catalog/quota 自动请求；重启后 `listening ... catalog=local-snapshot/manual-refresh`
- 14:33:27 后 root guard 无重启、无 `online check unknown`；14:44 daemon 仍有 `cli_dispatch_authorization status:200`
- 配置备份：`/data/backup/dcd-old-request-cleanup-20261221-142520/`

## 6. 仍需确认/未完成

1. 用户所说“有 ROS 的没有风控的方式”具体指哪套（iOS 脱机协议、RPA 真机自动化、其他）尚未确认；在确认前不把 iOS/Android 包说成已接通或已验证无风控。
2. `710022004` 在 Mac 无弹窗条件下的真实机制未证实；当前已排除“DCD 旧后台轮询持续污染”这一来源，但不能宣称已证明根因。
3. 3080/2080 上官方 Windows 客户端实际版本未核查；Mac 环境当前离线/未挂载，未直接检查 Mac bundle。
4. 4 个生产账号仍挂起；未清 `rate-limit.json`、未发任何上游探针或真实消息，需人工确认后再做受控验证。
