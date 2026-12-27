# 2026-12-21 DCD 全量旧请求清理与版本状态审计

> 本轮最终更新：2026-12-21 15:45（CST）。更正并替代本文件此前把所有账号写成 `mac`、把 iOS 写成“未接通/未验证”的旧结论。
>
> **2026-12-23 后续状态注记（历史快照，不覆盖上文事实）**：四个账号均已配置独立 iOS 离线会话包与 `routes`（iOS 优先、Mac 兜底），不再只有主账号跑 iOS。签到已改为纯 HTTP 脱机自动领取：`src/gateway/checkin-scheduler.mjs` 调度，`claimCheckinOffline()` 用 bdms SDK 生成 `a_bogus` 直接请求；不启动浏览器、不请求客户端、不抓包。最新状态以 [account-routing-and-checkin.md](account-routing-and-checkin.md) 与 [README](../README.md) 为准。

## 1. 结论先行

- 用户实机验证：**Mac 官方客户端发消息没有弹窗、没有风控；iOS Grace 16.2.1 离线签名通道已验证无风控**。不能把上游 `710022004` 解释成“必须人工滑块验证/账号失效”。
- `710022004` 在线上文案是 `rate limited`，官方 Mac 客户端日志里也会出现并自行恢复。DCD 已改为把它归入 `rate_limit`：按账号级指数退避冷却（首档至少 120 秒，连续命中翻倍，封顶 15 分钟），到期自动恢复；仅上游显式返回其他验证挑战时才写入手动验证挂起。
- 官方 CLI 治理体系已全部拆除：`src/official/`、`dcd official`、guard、多账号 `work2`、自动更新 timer、生产 `config/official-cli.json` 与旧日志均已删除/备份。只保留 `doubao-work.service` 最小挂机单元，直接执行 `doubao --service-start`，用于让 Linux 云端设备保持在线。

## 2. 已清理的旧后台请求与垃圾代码

| 旧链路 | 原行为 | 处理 |
|---|---|---|
| `src/gateway/auto-checkin.mjs` | 后台调度每日自动签到 | 2026-12-21 文件已删除；**2026-12-23 已由独立的 `checkin-scheduler.mjs` + 本地签到驱动重新启用自动签到**，详见 [account-routing-and-checkin.md](account-routing-and-checkin.md) |
| `src/gateway/keepalive.mjs` | 后台定时额度保活、启动补全快照 | 文件已删除；`server.mjs` 不再启动调度器；普通请求不刷额度 |
| `src/cloud/model-catalog.mjs` 旧默认身份 | 启动/定时用旧 Windows `2.40.20` UA 和假设备拉目录 | 改为本地快照优先：内存 TTL → `model-catalog-cache.json` → `config/codex-models.json`；只有显式 `forceRefresh` 才用账号绑定身份联网 |
| `src/cloud/account-quota.mjs` 旧假身份 | 额度/签到用 `2.40.20`、`aid=497858`、假 device/web_id、旧 runtime | 新增 `account-request.mjs`，统一复用账号 `identity`；缺 identity 直接报错 |
| `src/cloud/account-profile.mjs` 旧假身份 | 资料查询用旧 Mac 版本与假设备 | 同上，复用账号 identity |
| `src/admin/http.mjs` 列表/用量自动刷新 | 列表/用量自动拉额度、签到、资料 | 默认只读缓存；只有显式 `refresh=1` 才请求；手动 refresh/checkin 走新身份 |
| `src/official/*` 与 `dcd official` | guard 每 30 秒查在线、多账号、自动更新 CLI | 整个目录与命令/导出/帮助/测试/配置模板/unit 全部删除；备份在 `/data/backup/` |
| 生产旧网关进程 | 15:43 前一直在跑旧代码，仍把 `710022004` 写成人工验证并持续拦账号 | 15:43:42 停止，15:43:48 以新代码重启；旧内存状态已清除 |
| 生产旧 `rate-limit.json` | 4 条 `710022004` 人工验证挂起（含主账号 `710022002` 冷却） | 备份后清空台账（`profiles: {}`）；重启后 `/health` 显示 4 个账号全部可用 |
| 旧 systemd 单元 | `doubao-work2.service`、`doubao-official-update.service/.timer`、废弃 `doubao-work-gateway.service`、空 `doubao-api.service.d` | 已 stop/disable 并删除文件，`daemon-reload`；当前仅剩 `doubao-work.service` 与 `doubao-cloud-gateway.service` 两个豆包单元 |
| `server.stopAutoCheckin?.()` | 调度器删除后的死调用 | 本轮删除；显式验证记录默认 code 也不再回落到 `710022004` |

## 3. 各版本/端状态矩阵（截至 15:45）

| 端/通道 | 当前代码状态 | 真实运行/验证状态 |
|---|---|---|
| iOS Grace 16.2.1 | `profile=ios`、`surface=ios`、`platform=ios`；生产主账号 `acc_1ffe7103d2` 已绑定 `/root/.config/doubao-cloud-dispatch/mobile-ios.json`，离线重算 Grace 签名 | 用户实机验证无风控；15:44 生产网关 `/v1/responses` 非流式实测 **200 OK，2.86s，回复 `OK`**，日志 `profile=ios` |
| Mac 2.41.14 | 其余 3 个生产账号为 `profile=mac` / `mac-client`，走 `/samantha/chat/completion`，runtime 3.50.6、chromium 147.0.7727.149、channel `mac_official`、不加 `a_bogus` | 用户确认 Mac 官方客户端发消息正常且**无弹窗**；账号池可正常路由；`check:version` 无漂移 |
| Android | `mobile-protocol.mjs` 有 Android 构造与 ChaCha20 文档/测试；**生产无 `mobile-android.json`，未绑定任何账号** | 尚未落地到生产路由，不能宣称已接通或已验证；需要等 Android 离线包/抓包补齐后再接入 |
| Windows 2.40.20 legacy | `protocol.mjs` / `signer.mjs` 保留旧 Windows 分支，仅显式 `desktop/windows` 或 CLI/旧测试会走；生产账号不走此路径 | 本轮未核查 3080/2080 官方客户端版本，不宣称已对齐 |
| 官方 CLI | 仅保留 `/etc/systemd/system/doubao-work.service` 最小 unit（`Type=oneshot`、`RemainAfterExit=yes`、`ExecStart=/usr/local/bin/doubao --service-start`） | `systemctl is-active doubao-work.service=active`；`doubao --service-status` 显示服务任务运行中；不再有 guard/work2/update timer |
| DCD 网关 | 4 账号启用，`routingStrategy=balanced`，主账号 iOS、其余 Mac，`fallbackProfiles=[]`，目录 `local-snapshot`，无自动签到/保活/后台目录/自动资料刷新 | `doubao-cloud-gateway.service` active；`/health`：`ok=true, availableAccounts=4, manualVerificationAccounts=0, coolingDownAccounts=0` |

## 4. 验证记录

- `npm test`：211 pass / 0 fail（本轮最终回归）
- `npm run check:legacy`：`legacy-request scan clean`
- `npm run check:version`：`runtime_version=3.50.6 source=hot-update`，`accounts_checked=3 (Mac accounts) drifts=0`
- 生产网关重启日志：`listening ... catalog=local-snapshot/manual-refresh, profile=mac`；15:44 实测请求 `profile=ios` 返回 200；15:52 balanced 路由下 Mac 账号 `acc_f51968445c` 真实命中 `710022004`，台账写入 `kind=rate_limit` / `cooldownMs=120000` / `strikes=1`，`manualVerificationAccounts=0`；15:54:50 冷却到期后 `/health` 自动恢复 `availableAccounts=4, coolingDownAccounts=0`，确认不再误挂人工验证。
- 生产清理备份：`/data/backup/dcd-cleanup-round2-20261221-154342`（含全部配置、旧 systemd unit、`official-cli.json` 与旧日志）；更早备份 `/data/backup/dcd-ios-grace-cleanup-20261221-150515`。

## 5. 仍需确认/未完成

1. Android：只有协议代码与 ChaCha20 参考文档，没有生产 `mobile-android.json`，未绑定账号；下一步需抓包/离线包补齐后再验证，不能提前写成“已支持”。
2. Windows 官方客户端版本未核查；旧 `desktop` 分支仅作为显式 legacy 保留，不影响当前 iOS/Mac 生产账号。
3. `710022004` 现在按普通限流冷却处理，遇到时等待冷却或切换下一账号即可；如果后续出现真正的显式验证挑战（非 `710022004`），才走手动验证台账。

## 6. 2026-12-21 晚些时候补记（桌面适配器迭代轮）

- 上文 15:45 的端状态矩阵保留为历史快照。后续已完成 **Windows 2.40.20 官方客户端资源只读核对**：安装包内置 runtime 3.49.14、gecko 热更新 runtime 3.50.3（更新包 1.0.12.5243）、Chromium 147.0.7727.149；未完成真实 Windows 线上聊天验收，因此状态为 `resource-inspected`，不是 `verified-live`。
- 新增统一桌面适配器：`windows-client` → `win:samantha`（`/samantha/chat/completion`，不签 `a_bogus`），`mac-client` → `mac:samantha`；传统无身份 `desktop` 分支继续保留为 `desktop:work` legacy。
- 版本画像按 `surface` 隔离（`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json`，旧通用文件只兼容 Mac）；Mac 当前 hot_fix/gecko 资源已到 3.50.7；`detectVersionDrift` 按端计算；管理后台概览新增桌面适配器矩阵。完整证据、升级 Runbook 与未验证项见 [`desktop-client-adapters.md`](desktop-client-adapters.md)。

## 7. 2026-12-21 真机验收更新

- 上文 Windows `resource-inspected` 为当轮历史状态。随后已用 Windows 3080 官方客户端真实 `Profile 2` Cookie 与 `sdk_storage` 设备标识，经 `win:samantha` 完成 `/samantha/chat/completion` 线上验收（`ok=true`、文本“正常”、runtime `3.50.3` 来源 `hot-update`）；Mac 也已用本机官方客户端真实 Cookie 与设备标识完成 `2.41.14 / 3.50.7` 线上验收（来源 `hot-update`）。
- 两端 `verification` 均更新为 `live-verified`；未做官方客户端抓包逐字节比对、Windows 账号尚未导入生产网关账号池等边界，以 [`desktop-client-adapters.md`](desktop-client-adapters.md) 第 2.2 与第 5 节为准。
