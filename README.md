# doubao-cloud-dispatch

独立的豆包云端执行底座：云端对话、云工作任务派单、豆包多账号 Cookie/profile 池、SSE 增量转发，以及 **OpenAI Responses / OpenAI Chat Completions / Anthropic Messages 三协议网关**；同时提供移动端离线协议重放（iOS Grace、Android 16.2.0 原生签名与载荷加密）、用量统计、模型目录、Token 估算与管理控制台。项目内置网页管理后台与 `dcd` CLI，账号、密钥、网关配置和运行状态都可以通过页面或命令行维护。

> 参考与致谢：OpenAI 接口壳子与网页控制台的交互思路参考了 [@xiongmiaozai/doubao-local-api](https://github.com/xiongmiaozai/doubao-local-api)。本项目为独立实现，不引入也不依赖该项目。
>
> 仅用于操作**你自己的账号和你已授权的设备**。Cookie、管理员令牌与 API 密钥都是敏感凭据，仓库不包含任何真实凭据或实例配置。

## 文档

- [文档索引](docs/README.md) — 全部设计、协议、版本与运维文档地图
- [移动端离线签名总览（iOS / Android）](docs/mobile-offline-overview.md) — 版本矩阵、调用面、验证等级与安全边界
- [移动端签名版本化与升级 Runbook](docs/mobile-versioning.md) — 状态定义、manifest/会话包兼容规则、版本适配与回滚
- [Android 16.2.0 全动态原生签名](docs/android-dynamic-signer.md) / [Android 离线协议与 ChaCha20](docs/android-chacha20-16.2.0.md)
- [iOS Grace 16.2.1 离线签名](docs/ios-grace-16.2.1.md)
- [桌面客户端适配器（Windows / macOS）](docs/desktop-client-adapters.md) — 版本矩阵、动态画像、通道映射与升级 Runbook
- [账号池多线路与自动签到](docs/account-routing-and-checkin.md) — 每账号独立 iOS 会话包、线路级冷却、balanced 分流、自动签到状态机与纯本地签到签名
- [更新日志](CHANGELOG.md)

## 特性

- **三协议网关**：同一进程提供 Responses、Chat Completions、Anthropic Messages，均支持流式与非流式。
- **标准流式**：上游 SSE 每推进一步立即转发文本增量或工具调用增量，不等整轮结束合成。
- **工具调用桥**：支持 `function`、`custom`（freeform）、`namespace` 工具及对应标准事件/历史消息。
- **本地快照模型目录**：默认从 `config/codex-models.json` 或配置目录 `model-catalog-cache.json` 读取可用模型及参数；只有显式 `?refresh=1` / 后台刷新才用账号当前身份请求官方目录并更新快照，普通聊天启动不会自动拉目录。
- **账号级独立身份**：扫码登录时按登录端（`mac-client` / `windows-client`）为每个账号生成独立的 `deviceId / iid / fp / UA / channel / 版本参数`，落盘绑定到账号；后续派发只用该账号自己的身份并锁定对应 profile，**禁止同一套 Cookie 在不同 profile/端之间 fallback 复用**。旧账号未绑定身份时仍兼容原全局身份，但建议逐个重新扫码绑定；后台只展示脱敏摘要。
- **多账号池**：多个豆包账号可独立启用、设主账号、轮询 / 优先级 / 额度均衡（`balanced`）分配；每个账号可在 `routes` 配置多条「平台线路」（例如 iOS 离线通道优先、Mac 官方通道兜底），每条线路有自己的设备身份、会话包与线路级冷却，不再要求整账号只绑一个 profile。未输出文本前失败自动切同一账号的下一条线路或下一启用账号，并记录每账号/线路统计。同账号请求强制串行并按 `accountMinIntervalMs`（默认 1200ms）节流；`710022004` 按**账号+线路**（key=`accountId:profile`）冷却，只跳过被限线路，同账号可继续走 iOS/Mac 等其它线路；短时多账号同码失败自动升级为通道熔断并撤销误伤账号冷却。只有上游明确返回人机验证挑战才按账号挂起。`balanced` 路由下存在备用账号时主账号只作最后兜底，备用账号按额度快照 + 闲置 + 临期加权抽签，确保流量真实分到备用账号而非主账号独占。冷却/熔断参数、错误码作用域、通道并发/节流全部存在 SQLite 动态策略中，可在管理后台「风控中心」实时修改。iOS 与 Mac 官方客户端均有无风控的已验证路径，上游错误不应推断为账号失效。
- **桌面客户端适配器（Mac + Windows 官方客户端）**：`mac-client` 与 `windows-client` 账号均按绑定身份走 `POST /samantha/chat/completion`，统一由 [`docs/desktop-client-adapters.md`](docs/desktop-client-adapters.md) 定义的适配器矩阵管理通道、协议与动态版本画像。Mac 2.41.16 已完成线上实发验收（manifest=2.41.16、内置 worklet 3.50.7、gecko 热更新 3.51.0；`pc_version/doubao_pc_version=2.41.16`、`channel=mac_official`、`chromium_version=147.0.7727.149`、UA `Chrome/147.0.0.0 ... SamanthaDoubao/2.41.16`；`2.41.16 / 3.50.7` 与 `2.41.16 / 3.51.0` 均真机线上通过），Mac 验证等级 `live-verified`（2026-12-22）；Windows 2.40.20 安装包/热更新资源已核对（内置 runtime 3.49.14、gecko runtime 3.50.3、Chromium 147.0.7727.149、资源含 `/samantha/chat/completion` 与公共参数），走 `win:samantha`，**2026-12-21 已用真实客户端登录态 + 设备标识完成线上验收**（`ok=true`、输出正常、runtime 来源 `hot-update`），验证等级 `live-verified`。跨端版本态势（iOS / Android / Windows / macOS）统一 schema `dcd.client-version/v1`，见 [`docs/client-version-sensing.md`](docs/client-version-sensing.md)；`npm run versions:status` 输出四端版本画像，`npm run check:version -- --client-only` 在无账号配置时也能做漂移检测。两端口径：`samantha_web=1`、`use-olympus-account=1`、`client_platform=pc_client`、`fp=verify_<deviceId>`、`tea_uuid=deviceId`、`web_tab_id=<进程级 UUID>`，按页面请求不追加 `a_bogus`；body 保留 `is_ai_playground=false`、`is_old_user=false`、`enable_commerce_credit=false`、`evaluate_option:{web_ab_params:""}`、`event_id="0"`、`need_create_conversation=!!local_conversation_id` 并透传 `attachments/references`。版本画像按端隔离：`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json`（通用 `samantha-hotupdate.json` 只兼容 Mac），也可自动发现本机 `local_webcontents` / `hot_fix` / `gecko_cache`；`npm run check:version` 做漂移检测，`npm run desktop:inventory` 只读盘点本机客户端，`npm run desktop:sync -- --surface <surface> [--write]` 一键生成/原子写入按端同步清单（默认 dry-run，写入前备份旧清单且权限 `0600`）。Samantha 返回的 `conversation_id` 为 `0`（只有 `local_conversation_id`），因此不伪造成可续聊云端会话；会话粘性仍固定账号，每次请求发送完整上下文。未绑定身份的旧 `profile=desktop` 账号仍保留 `desktop:work` → `/chat/completion` + `a_bogus` 兼容路径。2026-12-26 新客户端基线：Mac `2.42.12 / runtime 3.51.3`、Windows `2.41.16 / runtime 3.50.7`（`resource-inspected`，待真机实发验收）；扫码登录 SDK 对齐 `4.1.5-beta.0` / `p_ca=4.0.17` / `p_ca_real=1.0.0.1138`，后台二维码约 50 秒自动刷新，并新增 `GET /api/admin/qr/diagnostics` 记录确认阶段真实 `error_code`。
- **额度快照与纯 HTTP 脱机自动签到**：额度快照在后台显式刷新后持久化；签到调度器默认开启（每 60s 检查，按北京时间换日，次日 00:05 后安排下一次），先只读判断「今日已签到 / 今日可签 / 今日暂不可领 / 无活动」，可签时用现有 bdms 签名器（`createSigner` 生成 `a_bogus`）直接 POST `/alice/ug/campaign/landing/checkin`，body 为 `{"scene":"pc_incentive_task_mvp_v3"}`，不启动浏览器、不请求客户端、不抓包。2026-12-23 主账号幂等验证通过、`acc_f51968445c` 已实领 +200。`balanced` 路由按余额占比（权重 4）+ 闲置时长（每小时 +1，封顶 5）+ 72 小时内临期额度（+2）加权抽签，1.0 基线保证零额度账号不被永久饿死；主账号在存在备用账号时只作最后兜底。
- **账号健康与挂起保护**：`/health` 与后台状态返回 `availableAccounts / manualVerificationAccounts / coolingDownAccounts / allAccountsUnavailable`，全部账号不可用时 `ok=false`、`status=all_accounts_unavailable`。后台列表、用量弹窗和用量页默认只读本地缓存；管理员显式点击刷新或 `?refresh=1` 才立即请求上游。签到由独立调度器在后台刷新并自动脱机领取（账号卡片展示签到判断、领取结果与最近检查时间）；不启动浏览器、不请求客户端。旧的额度保活/目录/资料自动轮询不再保留。
- **多 API 密钥**：可生成、停用、重命名、切换多把网关密钥。
- **网页管理后台**：`/admin` 管理概览、账号池、API 密钥、网关配置、模型目录、快速测试和运行状态。
- **CLI 一键初始化**：`dcd setup` 生成配置文件、管理员令牌、默认 API 密钥，并可导入旧 Cookie 文件。
- **iOS Grace 离线签名**：`profile=ios` 在提供 `pbTemplateB64` 时离线重算 X-Helios / X-Medusa / X-Argus / X-Ladon / X-Khronos、Grace f13 与 PB 动态字段，不依赖 UI、Frida 或在线设备。
- **Android 16.2.0 离线协议**：`src/cloud/android-offline.mjs` 实现 `ee.info` KDF、ChaCha20 载荷/SSE 解密、30 对 header blob 拼装与 7 个动态头；`scripts/android-offline-signer-cli.py` 是旧的内存快照侧车桥，`scripts/android-dynamic-signer-cli.py` 是新的**全动态原生签名**侧车入口：每次请求在隔离进程中加载目标版本 `libmetasec_ml.so`，执行 `w3.a` 初始化与原生 frameSign/签名 helper，从零生成七头，不读取任何内存快照页。版本相关锚点（库 SHA-256、dex、native 方法、signer offset、bootstrap profile）全部外置在私有 `dcd.android-dynamic-profile/v1` manifest 中，便于按版本迭代；机器可读契约见 [`scripts/android-dynamic-manifest.schema.json`](scripts/android-dynamic-manifest.schema.json)，升级流程见 [`docs/mobile-versioning.md`](docs/mobile-versioning.md)，新版本 APK 预检与候选 manifest 生成见 [`scripts/android-dynamic-upgrade.py`](scripts/android-dynamic-upgrade.py)（只产出 `candidate_unverified`，不自动标为已验证）。支持 `profile: 'android'` 的离线重放、续聊与状态回写；`payloadOptions.conversationMode: 'chat'` 可切换普通聊天模式（默认 office 工作台不变）。详见 [`docs/mobile-offline-overview.md`](docs/mobile-offline-overview.md)、[`docs/android-chacha20-16.2.0.md`](docs/android-chacha20-16.2.0.md)、[`docs/android-chat-mode.md`](docs/android-chat-mode.md)、[`docs/android-dynamic-signer.md`](docs/android-dynamic-signer.md)。

## 架构

```
客户端（Codex / Qoder / Anthropic SDK / 任意 OpenAI 客户端）
        │  POST /v1/responses | /v1/chat/completions | /v1/messages
        ▼
doubao-cloud-gateway
        ├─ server.mjs        路由、鉴权、热加载配置、账号池
        ├─ responses.mjs     Responses 协议与工具桥
        ├─ chat.mjs          Chat Completions 协议
        ├─ anthropic.mjs     Anthropic Messages 协议
        ├─ streaming.mjs     标准流式事件与增量解析
        ├─ account-pool.mjs  多账号选择、线路顺序、故障切换、额度均衡、会话粘性与统计
        ├─ checkin-scheduler.mjs  自动签到调度器（启动/定时/账号间隔）
        ├─ session-affinity.mjs  会话键、暖账号列表、云端会话映射与增量续聊
        └─ /admin + /api/admin/*  内置管理后台
        ▼
src/cloud/
  ├─ protocol.mjs          桌面端 / 移动端请求构造
  ├─ model-catalog.mjs     本地模型目录快照 + 显式刷新（launch → brief_list）
  ├─ failover.mjs          profile 回退与 per-account/per-route 冷却账本
  ├─ account-routes.mjs    每账号多线路（profile × identity × offlineFile）解析与线路 key
  ├─ checkin-time.mjs      北京时间换日与次日 00:05 检查时间
  ├─ cookies.mjs / sse.mjs（含 ReplyAccumulator + SamanthaAccumulator） / sessions.mjs / signer.mjs
  ├─ samantha-runtime.mjs  按 surface 隔离的热更新/本机 worklet 版本解析、动态画像与 web_tab_id
  ├─ desktop-adapters.mjs  Windows / macOS 官方客户端适配器注册表与后台公开版本矩阵
  ├─ version-drift.mjs     账号身份/UA/版本漂移检测（按 surface）+ 四端 client 级漂移
  ├─ client-versions.mjs   四端统一版本画像（dcd.client-version/v1）、总览与版本差异比较
  ├─ client-version-protocol.mjs  协议/参数级 diff（endpoint/query/body/headers/signing 锚点与影响等级）
  ├─ client-version-history.mjs  版本态势时间线持久化（当前/待验证版本、账号数、适配耗时、最近事件）
  ├─ version-lifecycle.mjs  版本生命周期账本（candidate_unverified → resource-inspected → live-verified）与网关准入
  ├─ desktop-install-info.mjs 本机客户端安装元数据读取（Mac manifest/Info.plist、Windows manifest）
  └─ mobile-*.mjs          iOS / Android 离线协议（含 ios-grace.mjs / ios-grace-tables.mjs）
        ▼
豆包云端（需要有效账号 Cookie）
```

## 环境要求

- Node.js >= 22
- Linux / macOS / Windows 均可运行网关与 CLI

## 快速开始

```bash
git clone <repository-url> doubao-cloud-dispatch
cd doubao-cloud-dispatch
npm install
npm test

# 1. 一键初始化：生成 config.json / accounts.json / keys.json、管理员令牌和默认 API 密钥
node bin/dcd.mjs setup

# 2. 添加豆包账号（推荐启动后在 /admin 页面扫码登录；也可以先用 Cookie 文件导入）
node bin/dcd.mjs accounts add --label main --cookie-file /path/to/cookies.json --primary
# 或在 TTY 下运行后按提示粘贴/输入 Cookie：
node bin/dcd.mjs accounts add --label main

# 3. 启动网关（默认 http://127.0.0.1:18787）
node bin/doubao-cloud-gateway.mjs
```

初始化完成后，`dcd setup` 会打印一次**管理员登录令牌**（`dcd_admin_...`）和**默认 API 密钥**（`dcd_...`）。打开 `http://127.0.0.1:18787/admin`，用管理员令牌登录后即可在页面扫码添加豆包账号，并管理全部配置。

### 已有旧版 Cookie 文件时

`dcd setup` 会检查默认旧版 Cookie 路径（`~/.config/doubao-cloud-dispatch/cookies.json`）并自动导入为启用中的主账号，不会打印 Cookie 内容。也可以显式指定：

```bash
node bin/dcd.mjs setup --cookie-file /path/to/cookies.json --account-label main
```

Cookie 至少需要包含 `sessionid` 或 `sessionid_ss`。Cookie 文件解析细节见 `src/cloud/cookies.mjs`。

## 网页管理后台

- 地址：`http://<网关地址>:<端口>/admin`（访问 `/` 会 302 跳转到 `/admin`）
- 登录：使用 `dcd setup` 打印的管理员令牌；服务端只保存 token 的 scrypt 哈希和 HMAC 签名会话，浏览器写入 `HttpOnly; SameSite=Strict` 的 `dcd_admin` Cookie，有效期 24 小时
- 安全建议：默认只监听 `127.0.0.1`；如需对外监听，请配合防火墙/反向代理和 HTTPS，不要直接裸露到公网

页面包含 7 个页签：

| 页签 | 能力 |
| --- | --- |
| 概览 | 网关监听地址、管理后台入口、CLI 快速开始、账号/密钥/请求统计 |
| 账号池 | 扫码/手机号登录添加账号或续期；账号统计卡、搜索与状态筛选（全部/启用/停用/需关注）、多选批量启停/删除、排序上下移动（序号即尝试顺位，首位为主账号）、账号编辑弹窗（备注/优先级/启用/设主账号/通道 profile 覆盖）、清除该账号冷却、测试连通；账号卡片外显本地缓存额度总数与套餐/赠送分项（默认只读缓存，点刷新才请求上游）、自动签到状态（已签到 / 今日可签·待自动领取 / 暂不可领 / 无活动 / 异常）与最近检查时间；展示账号池分流策略、主/备角色、日常池权重/占比与每账号线路配置；「积分 · Token」弹窗默认读缓存，点刷新显式读取额度/签到/资料，展示上游套餐/额度使用百分比与签到判断（可签时后台自动脱机签到，无需手动点）；以及按账号持久化的 Token 消耗估算（成功请求数、输入/输出/合计、近 7 天与最近调用）；手动粘贴 Cookie 收在「高级」折叠区；展示登录态、统计与冷却状态，不回显 Cookie 原文 |
| API 密钥 | 生成、复制、显示/隐藏、设为当前、停用、重命名、删除 |
| 网关配置 | 分「基础设置 / 高级设置」两种模式：基础含网络、默认模型（可搜索模型选择器）、备用模型（`fallbackModels`，主模型返回排队提示时按顺序自动切换）、`profile`、`fallbackProfiles`、超时；高级含流式/非流式开关、SSE 心跳、强制 usage、路由策略、故障切换开关、最大尝试账号数、限流冷却基准时间、同账号最小请求间隔、三协议端点开关、请求体上限。右侧实时展示配置摘要与等效 `dcd config set` CLI 命令；`host/port` 保存后需重启网关，其余热生效 |
| 模型目录 | 默认读取本地快照；点强制刷新（`?refresh=1`）才用账号身份请求上游并更新快照 |
| 快速测试 | 选择模型发送一条消息，查看返回内容、耗时、使用的账号与通道 |
| 风控中心 | 通道级熔断、24h 延迟/响应字节遥测、事件流水、动态风控策略编辑与清除；识别「秒拒不费流量」与共享出口风控 |
| 运行状态 | 各账号请求/成功/失败/耗时统计、最近错误、通道/账号冷却/验证台账；710022004 按通道冷却自动恢复 |

管理后台 API 与页面共用同一进程和会话鉴权；除 `GET /admin`、`GET /api/admin/session`、`POST /api/admin/login`、`POST /api/admin/logout` 外，`/api/admin/*` 均需有效登录会话。

扫码登录接口：

- `POST /api/admin/accounts/qr`：创建扫码会话。body 可传 `{ "label": "主账号", "surface": "mac-client|windows-client" }` 新增账号，或 `{ "accountId": "...", "label": "...", "surface": "..." }` 更新已有账号登录态；不传 `surface` 时按已有身份或 profile 推断。每个新扫码生成一套独立设备身份；同一登录端续期复用原身份，切换登录端会生成新身份并改写账号绑定。返回一次性二维码 data URL、会话 id 与过期时间；二维码和登录态 Cookie 不会出现在列表接口之外，Cookie 明文不会回传浏览器。
- `GET /api/admin/accounts/qr/:id`：轮询扫码状态（`waiting_scan` / `scanned` / `confirmed` / `expired` / `error`）。确认后服务端自动写入账号池。
- `DELETE /api/admin/accounts/qr/:id`：取消扫码会话并清理内存中的临时登录态。

多账号管理接口：

- `PATCH /api/admin/accounts/:id`：编辑 `label` / `enabled` / `primary` / `priority` / `profile`（`''` 跟随全局，或 `auto|desktop|mac|ios|android`）/ `cookie`；已绑定独立身份的账号只能选择与该身份一致的 profile
- `POST /api/admin/accounts/batch`：body `{ "action": "enable" | "disable" | "delete", "ids": ["..."] }` 批量操作
- `POST /api/admin/accounts/reorder`：body `{ "ids": ["..."] }` 传入全部账号并按顺序重排 `priority`，首位自动设为主账号
- `POST /api/admin/accounts/:id/clear-cooldowns`：清除该账号名下的冷却记录

## CLI

安装为全局命令后可直接使用 `dcd`，开发环境可用 `node bin/dcd.mjs`。所有管理命令默认使用 `~/.config/doubao-cloud-dispatch`，可用 `DCD_CONFIG_DIR` 覆盖。

```bash
# 初始化 / 诊断
dcd setup [--host 127.0.0.1] [--port 18787] [--timeout 600]
          [--default-model <model-id>] [--fallback-models seed-lite-7b,...] [--profile auto] [--fallback-profiles desktop,mac,ios,android]
          [--cookie-file <path>] [--account-label main] [--api-key-label default]
dcd doctor [--offline]            # 本地配置/账号/密钥/冷却检查；联网时顺带拉一次模型目录
dcd admin status | url | reset-token

# 账号池
dcd accounts list
dcd accounts add --label main [--cookie <value> | --cookie-file <path>] [--primary] [--disabled]
               [--priority <n>] [--profile <inherit|auto|desktop|mac|ios|android>]
dcd accounts update <id|label> [--label <name>] [--priority <n>] [--profile <inherit|auto|desktop|mac|ios|android>] [--enable|--disable] [--primary]
dcd accounts reorder <id,id,...>      # 传入全部账号并重排尝试顺位，首位为主账号
dcd accounts enable|disable|primary|remove|test <id|label>

# API 密钥
dcd keys list [--show]
dcd keys add [--label default] [--active]
dcd keys enable|disable|remove <id|label>
dcd keys rename <id|label> <new-label>

# 网关配置
dcd config show [--json]
dcd config set [--host <host>] [--port <port>] [--default-model <id>]
               [--fallback-models <csv>] [--profile auto|desktop|mac|ios|android] [--fallback-profiles <csv>] [--timeout <seconds>]
               [--stream-enabled <bool>] [--non-stream-enabled <bool>] [--stream-keepalive-ms <ms>] [--chat-stream-include-usage <bool>]
               [--routing-strategy <round_robin|priority|balanced>] [--failover-enabled <bool>] [--session-sticky-enabled <bool>] [--context-reuse-enabled <bool>] [--max-account-attempts <n>] [--cooldown-sec <sec>]
               [--enable-responses <bool>] [--enable-chat-completions <bool>] [--enable-anthropic <bool>] [--max-body-mb <mb>]

# 限流冷却
dcd cooldown list
dcd cooldown clear <key|all>
```

`dcd keys list --show` 会显示密钥明文，适合脚本读取；日常查看建议保持默认脱敏输出。

## 网关接口

默认监听 `127.0.0.1:18787`，三协议端点：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health`、`/v1/health` | 存活检查，不需要鉴权 |
| GET | `/v1/models`、`/models` | 动态模型列表；带 `anthropic-version` 请求头时返回 Anthropic `type: "model"` 格式；`?refresh=1` 强制刷新 |
| POST | `/v1/responses`、`/responses` | OpenAI Responses API，支持 `stream`、`function` / `custom` / `namespace` 工具及对应 output 历史 |
| POST | `/v1/chat/completions`、`/chat/completions` | OpenAI Chat Completions API，支持 `stream`、`tools` / `tool_choice` / `tool_calls`、`tool` 角色历史与 `stream_options.include_usage` |
| POST | `/v1/messages`、`/messages` | Anthropic Messages API，支持 `stream`、`system`、`tools`(`input_schema`)、`tool_use` / `tool_result` 历史，返回标准 `message` / SSE 事件 |

鉴权支持 `Authorization: Bearer <key>`、`x-api-key: <key>`。密钥来源：

1. 管理后台 / `keys.json` 中启用的 API 密钥（推荐）
2. 旧版 `DOUBAO_GATEWAY_API_KEY` / `DOUBAO_GATEWAY_API_KEY_FILE` 环境变量（兼容）

> 只要 `keys.json` 中存在任意密钥（即使全部停用），网关就要求鉴权；停用最后一把密钥不会静默变成无鉴权。只有既没有存储密钥也没有旧版密钥时，才保持本机无鉴权兼容行为。

### 流式协议

流式响应按各协议标准事件实时转发：上游 SSE 每推进一步，网关立即写出文本增量或工具调用增量。上游耗时期间每 15 秒发送一次 keepalive 注释。

- **Responses**：`response.created`、`response.in_progress`、`response.output_item.added`、`response.output_text.delta`、`response.function_call_arguments.delta/done`、`response.custom_tool_call_input.delta/done`、`response.output_item.done`、`response.completed`
- **Chat Completions**：`chat.completion.chunk`，正文在 `choices[].delta.content`，工具调用在 `delta.tool_calls`，以 `data: [DONE]` 结束；`stream_options.include_usage` 追加标准 usage 块
- **Anthropic Messages**：`message_start`、`content_block_start/delta/stop`（`text_delta` / `input_json_delta`）、`message_delta`、`message_stop`

已输出文本后上游失败不会跨账号/通道重试，避免重复或错位；尚未输出任何文本时按账号池和 profile fallback 顺序自动切换。

### 工具调用桥

云端 `/chat/completion` 只有文本进出，网关按客户端协议的工具声明做双向桥接：

- `function`：模型输出 `{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"printf hi"}}]}`，回写为 `function_call` / `tool_calls` / `tool_use`
- `custom`（freeform，典型如 Codex `apply_patch`）：把自由文本格式写入提示词协议，解析后回写 `custom_tool_call` 及增量事件
- `namespace`：展开其中子工具，回写时恢复 `namespace`
- `tool_choice` 支持 `auto` / `none` / `required` / 指定工具 / `allowed_tools`；`parallel_tool_calls: false` 时提示模型只发一个调用
- 不向模型声明网关无法执行的 `web_search` / `tool_search` 等内置工具

### 模型目录快照

网关默认只读本地模型目录快照（`config/codex-models.json` 或配置目录 `model-catalog-cache.json`），**普通聊天请求不会自动访问官方模型目录接口**。需要刷新时，管理员显式调用 `GET /v1/models?refresh=1` 或在后台点击刷新：使用账号当前绑定的客户端身份与版本画像请求 `POST /alice/user/launch` → `POST /alice/slot/action_bar_v3/brief_list`，成功后将目录写回缓存；失败时回退旧快照。实现见 `src/cloud/model-catalog.mjs`。

- 网关会遍历启用账号的 Cookie 获取目录；账号 Cookie 只保存在本地 `accounts.json` 或旧版 Cookie 文件，不进入响应。
- 请求中的 `model` 必须属于当前目录，未知模型返回标准 `404 not_found_error`（Anthropic）或 `400 model_not_found`（OpenAI）。
- 请求参数按所选目录条目动态下发，不再维护静态模型参数白名单。
- `DOUBAO_GATEWAY_MODEL` / `defaultModel` 只决定默认模型，不是白名单；留空时取目录第一项。
- `fallbackModels` 是模型级排队回退链（最多 20 个，按顺序去重）：主模型返回“前方还有 N 个任务，正在排队中”或同类排队错误时，网关会自动切换到下一个目录内存在的备用模型；不会因为账号限流/人机验证切换模型。Web 管理后台「配置 → 模型与路由」可增删和排序，保存后热生效。

### 调用示例

```bash
export DOUBAO_GATEWAY_API_KEY="<你的网关 API 密钥>"
export MODEL_ID="<GET /v1/models 返回的模型 id>"

curl http://127.0.0.1:18787/health
curl -H "Authorization: Bearer $DOUBAO_GATEWAY_API_KEY" http://127.0.0.1:18787/v1/models

# Responses
curl http://127.0.0.1:18787/v1/responses \
  -H "Authorization: Bearer $DOUBAO_GATEWAY_API_KEY" \
  -H 'Content-Type: application/json' \
  -d "{
    \"model\": \"$MODEL_ID\",
    \"stream\": false,
    \"input\": [{\"role\":\"user\",\"content\":[{\"type\":\"input_text\",\"text\":\"只回复 OK\"}]}]
  }"

# Chat Completions
curl http://127.0.0.1:18787/v1/chat/completions \
  -H "Authorization: Bearer $DOUBAO_GATEWAY_API_KEY" -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL_ID\",\"messages\":[{\"role\":\"user\",\"content\":\"只回复 OK\"}]}"

# Anthropic Messages
curl http://127.0.0.1:18787/v1/messages \
  -H "x-api-key: $DOUBAO_GATEWAY_API_KEY" \
  -H 'anthropic-version: 2023-06-01' -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL_ID\",\"max_tokens\":256,\"messages\":[{\"role\":\"user\",\"content\":\"只回复 OK\"}]}"
```

## 接入客户端

### Qoder CN（Anthropic Compatible）

Qoder `settings.json` 中新增自定义 provider，配置 `protocol: "anthropic"`、`authType: "api-key"`、`baseUrl: "http://127.0.0.1:18787/v1"`，再用同步脚本把网关的模型目录快照写入 `models` 数组：

```bash
export DOUBAO_GATEWAY_API_KEY="<你的网关 API 密钥>"
node bin/sync-model-catalog.mjs --target qoder \
  --gateway http://127.0.0.1:18787 \
  --key "$DOUBAO_GATEWAY_API_KEY"
# 也可指定 --settings <path/to/settings.json> --provider-id <provider-id>
```

脚本会保留已有 `apiKey`、默认 `model` 等字段并自动备份，按 `/v1/models` 的显示名与上下文窗口生成模型条目。修改后需完全退出并重启 Qoder CN。

### Codex CLI / 桌面端（Responses）

用同步脚本生成标准 `model_catalog_json` 模型目录：

```bash
node bin/sync-model-catalog.mjs --target codex \
  --gateway http://127.0.0.1:18787 \
  --key "$DOUBAO_GATEWAY_API_KEY"
# 默认写入 ~/.codex/models.json，也可 --models <path> --template <path>
```

然后在 `~/.codex/config.toml` 中引用生成的目录，并把 `model` 设置为目录中的任意 `slug`：

```toml
model = "<model-id>"
model_provider = "doubao_cloud"
model_catalog_json = "~/.codex/models.json"
web_search = "disabled"

[model_providers.doubao_cloud]
name = "Doubao Cloud Gateway"
base_url = "http://127.0.0.1:18787/v1"
wire_api = "responses"
env_key = "DOUBAO_GATEWAY_API_KEY"
```

仓库内 `config/codex-models.json` 仅是目录快照/模板示例，实际以同步生成结果为准。模型输出为纯文本，不含服务端搜索与 reasoning 参数，因此模板声明纯文本输入并关闭 `web_search`。修改目录或配置后需重启 Codex。

## 配置与数据文件

默认目录 `~/.config/doubao-cloud-dispatch/`（可用 `DCD_CONFIG_DIR` 覆盖），文件均以 `0600` 权限原子写入：

| 文件 | 内容 |
| --- | --- |
| `config.json` | `gateway`: `host` / `port` / `defaultModel` / `fallbackModels` / `profile` / `fallbackProfiles` / `timeoutSec`，以及高级字段 `streamEnabled` / `nonStreamEnabled` / `streamKeepaliveMs` / `chatStreamIncludeUsage` / `routingStrategy` / `failoverEnabled` / `sessionStickyEnabled` / `contextReuseEnabled` / `maxAccountAttempts` / `cooldownSec` / `accountMinIntervalMs` / `enableResponses` / `enableChatCompletions` / `enableAnthropic` / `maxBodyMb`；`admin`: 管理员令牌哈希与签名密钥 |
| `accounts.json` | 豆包账号池：`id` / `label` / `cookieHeader` / `enabled` / `primary` / `priority` / `profile` / `identity` / `routes[]` / `createdAt` / `updatedAt`；`routes` 每项含 `profile`、`label`、`enabled`、自己的 `identity` 与可选 `offlineFile`（iOS 独立会话包），按声明顺序尝试 |
| `keys.json` | 网关 API 密钥：`keys[]`（`id` / `label` / `key` / `enabled` / 时间戳）与 `activeKeyId` |
| `cookies.json` | 旧版 Cookie 文件（若存在会被 `dcd setup` 导入） |
| `risk-ledger.sqlite3` | SQLite 风控台账（`risk_blocks` 冷却/挂起、`risk_events` 延迟与响应字节事件、`risk_policies` 动态策略）：通道条目按 `channel:<profile>:<transport>`，账号条目按 `accountId:*`；启动时一次性迁移旧 `rate-limit.json`，仅保留人工验证挂起、丢弃会误伤整池的旧 710022004 瞬态账号冷却 |
| `sessions.json` | 云派单续聊状态 |
| `quota.json` | 各账号最近一次成功的额度快照（`totalRemaining` / `expiringAt` / `fetchedAt`），供 `balanced` 路由使用；快照超过 6 小时不参与余额权重 |
| `account-overview.json` | 账号页快照：本地缓存的额度/签到/资料与 `checkinAuto`、`checkinPending`、`checkinNextAttemptAt`、快照时间；后台默认读它，显式刷新才更新 |
| `mobile-ios.json` / `mobile-ios-<accountSuffix>.json` | iOS 离线会话包（`0600`）：主账号与每个备用账号各自独立，绝不能共用同一份 Cookie / `x-Tt-Token`；每账号通过 `routes[].offlineFile` 绑定 |
| `gateway-sessions.json` | `/v1` 网关会话映射（仅保存账号 ID、云端 `conversationId/sectionId/lastMessageIndex` 与历史块数量/摘要，不保存提示词正文；TTL 30 分钟、LRU 512 条） |

`gateway` 高级配置项（均可在管理后台「高级设置」或 `dcd config set` 中调整）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `streamEnabled` | `true` | 允许流式输出；关闭后 `stream: true` 请求返回 400 `streaming_disabled` |
| `nonStreamEnabled` | `true` | 允许非流式输出；关闭后 `stream: false` / 未传 stream 返回 400 `non_streaming_disabled` |
| `streamKeepaliveMs` | `15000` | SSE `: keepalive` 心跳间隔（0–300000，0 关闭） |
| `chatStreamIncludeUsage` | `false` | 为 true 时 Chat Completions 流式强制附带 usage 统计块 |
| `routingStrategy` | `round_robin` | `round_robin` 轮询启用账号；`priority` 按主账号与排序顺位优先；`balanced` 按额度快照加权抽签（余额占比×4 + 闲置小时封顶 5 + 72h 内临期 +2，1.0 基线不饿死低额度号）；有备用账号时主账号仅作最后兜底 |
| `failoverEnabled` | `true` | 账号在输出前失败时是否切换下一个账号；单请求连续 2 个账号触发人机验证会提前熔断 |
| `sessionStickyEnabled` | `true` | 同一会话键优先固定同账号；暖账号列表保留最多 3 个最近成功账号，失败时先接力再 promote |
| `contextReuseEnabled` | `true` | 同账号且历史严格前缀增长时复用云端 `conversationId` 并只发送新增 block；换号、协议变化、历史压缩或续聊失败自动回退全量新会话 |
| `maxAccountAttempts` | `0` | 单请求最多尝试账号数，0 为不限制（0–100） |
| `cooldownSec` | `0` | 仅覆盖网关限流 `710022002` / 普通 429 的基准冷却秒数；0 沿用内置默认值（`710022002` 首档至少 120 秒，连续命中指数退避，封顶 15 分钟；普通 429 默认 60 秒起）；`retryAfter` 优先。人机验证不由此项控制（0–86400） |
| `accountMinIntervalMs` | `1200` | 同账号请求强制串行，并保持最小请求间隔；命中 `710022002` 后间隔自适应翻倍（上限 15000ms），成功后每次只回落 20%；0 表示关闭最小间隔但仍串行（0–600000） |
| `enableResponses` / `enableChatCompletions` / `enableAnthropic` | `true` | 对应协议端点开关；关闭后返回 404 `endpoint_disabled` |
| `maxBodyMb` | `20` | 网关请求体上限（1–200 MB），超限返回 413 |

环境变量作为兼容/兜底配置保留，推荐优先使用 `dcd setup`、`dcd config set` 或管理后台页面：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `18787` | 监听地址与端口 |
| `DOUBAO_GATEWAY_API_KEY` / `DOUBAO_GATEWAY_API_KEY_FILE` | 空 | 旧版网关鉴权密钥/密钥文件 |
| `DOUBAO_GATEWAY_MODEL` / `DCD_MODEL_KEY` | 目录第一项 | 默认模型 |
| `DCD_FALLBACK_MODELS`（或 `DOUBAO_GATEWAY_FALLBACK_MODELS`） | 空 | 模型排队回退链，逗号分隔（Web 配置亦可） |
| `DOUBAO_GATEWAY_PROFILE` | `auto` | `auto\|desktop\|mac\|ios\|android` |
| `DCD_FALLBACK_PROFILES` | `desktop,mac,ios,android` | auto 模式 profile 顺序 |
| `DOUBAO_GATEWAY_TIMEOUT_SEC` / `DCD_TIMEOUT_SEC` | `600` | 单次云端请求超时秒数 |
| `DCD_COOKIE_FILE` / `DCD_COOKIE` | — | 旧版 Cookie 文件/字符串兜底 |
| `DCD_STATE_FILE` | `~/.config/doubao-cloud-dispatch/sessions.json` | 续聊状态文件 |
| `DCD_CONFIG_DIR` | `~/.config/doubao-cloud-dispatch` | 管理配置目录 |
| `DCD_DEVICE_ID` / `DCD_APP_ID` | — | 云派单目标设备/应用 ID |
| `DCD_CLIENT_APP_ID` / `DCD_CLIENT_DEVICE_ID` / `DCD_DEVICE_NAME` / `DCD_BOT_ID` | 通用占位值 | 云派单本地客户端身份 |
| `DCD_WORKSPACE` / `DCD_AGENT_WORKSPACE` / `DCD_HOME_DIR` / `DCD_SKILL_PATHS` | 通用占位路径 | 云派单/云对话中本机工作区、主目录与技能路径（技能路径用逗号分隔） |
| `DCD_IOS_OFFLINE_PROFILE` / `DCD_ANDROID_OFFLINE_PROFILE` | `~/.config/doubao-cloud-dispatch/mobile-<profile>.json` | 全局移动端离线会话包默认路径；多账号池在 `accounts.json` 的 `routes[].offlineFile` 为每个账号指定独立包，不要用全局环境变量覆盖多账号线路 |
| `DCD_CHECKIN_SCHEDULER` | 开启 | 自动签到调度器开关（`false` / `0` / `off` 关闭；也可用 `gateway.checkinScheduler.enabled`） |
| `DCD_CHECKIN_INITIAL_DELAY_MS` / `DCD_CHECKIN_TICK_MS` / `DCD_CHECKIN_JITTER_MS` / `DCD_CHECKIN_ACCOUNT_GAP_MS` | `5000` / `60000` / `20000` / `3000` | 自动签到启动延迟、检查间隔、随机抖动、账号间隔（毫秒） |
| `DCD_CHECKIN_COOLING_RETRY_MS` / `DCD_CHECKIN_ERROR_RETRY_MS` / `DCD_CHECKIN_NO_TASK_RETRY_MS` / `DCD_CHECKIN_AUTH_RETRY_MS` | `120000` / `300000` / `21600000` / `21600000` | 账号冷却、临时失败、无活动、登录失效后的下轮重试等待（毫秒）；每日领取提交上限 2 次 |
| `DCD_ANDROID_DYNAMIC_MANIFEST` | 空 | 全动态 Android 签名 manifest 路径（`dcd.android-dynamic-profile/v1`）；也可用 sidecar `--manifest` 传入，manifest 及 bootstrap 材料必须私有 |
| `DCD_RATE_LIMIT_FILE` / `DCD_RATE_LIMIT_COOLDOWN_SEC` | 配置目录下 `risk-ledger.sqlite3` / 策略默认值 | 风控 SQLite 台账位置（`.json` 自动映射为 `.json.sqlite3`）；冷却基准优先读取数据库 `risk_policies`，环境变量仅作兼容兜底 |
| `DCD_ACCOUNT_MIN_INTERVAL_MS` | `1200` | 同账号最小请求间隔兜底值 |
| `DOUBAO_GATEWAY_DEBUG=1` | — | 打印云端原始回复（排障用） |
| `DOUBAO_GATEWAY_DUMP_REQUEST=<path>` | — | 写出最后一次网关请求体（排障用，含对话内容） |

## Systemd 部署示例

```ini
[Unit]
Description=Doubao Cloud Gateway
After=network-online.target

[Service]
User=doubao
WorkingDirectory=/opt/doubao-cloud-dispatch
Environment=HOME=/home/doubao
EnvironmentFile=-/etc/doubao-cloud-gateway.env
ExecStart=/usr/bin/node /opt/doubao-cloud-dispatch/bin/doubao-cloud-gateway.mjs
Restart=on-failure
RestartSec=2

[Install]
WantedBy=multi-user.target
```

配置目录跟随 `HOME`/`XDG_CONFIG_HOME`；如以独立服务账号运行，请先以该账号执行 `dcd setup`，并确保 `accounts.json`、`keys.json`、`config.json` 仅该账号可读（`0600`）。

## 官方 CLI 只保留 Linux 云端挂机

DCD 不再提供 `dcd official` 治理命令、guard 守护、多账号管理或自动更新 timer。若只需要让 Linux 云端作为在线设备挂在豆包里，直接用官方 CLI 的后台服务能力：

```bash
/usr/local/bin/doubao --service-start
/usr/local/bin/doubao --service-status
/usr/local/bin/doubao --service-stop
```

`deploy/systemd/doubao-work.service` 仅保留这一最小挂机 unit（`Type=oneshot` + `RemainAfterExit=yes`，直接调用 `doubao --service-start`；模板按 Jarvis 的 `root` / `HOME=/root` 环境编写，其他部署按实际用户调整 `User`、`HOME` 和 `PATH`）。不再有 `doubao-work2.service`、`doubao-official-update.service` 或 `doubao-official-update.timer`。

## 云工作任务派单（dcd / doubao-ext）

```bash
# 查看账号下可派单设备（设备 ID 与应用 ID 以实际返回为准）
node bin/dcd.mjs devices

# 新建「新工作任务」并派单给默认设备（默认设备由 DCD_DEVICE_ID/DCD_APP_ID 或参数指定）
node bin/dcd.mjs ask "用本机 shell 执行 hostname 和 date，把结果发我" \
  --device <device-id> --app <app-id>

# 自动续聊最近会话 / 指定会话
node bin/dcd.mjs ask -c last "再执行一次 pwd" --device <device-id> --app <app-id>
node bin/dcd.mjs ask -c <conversation-id> "继续刚才的任务" --device <device-id> --app <app-id>

# 查看保存的会话
node bin/dcd.mjs sessions

# 统一入口（local runtime 默认；云派单加 --runtime cloud）
node bin/doubao-ext.mjs --runtime cloud --new --json --device <device-id> --app <app-id> "只回复 pong"
```

云派单关键请求字段：`option.conversation_mode=2`、`conversation_init_option/ext`、`general_task_param.agent_task_param.selected_device_id/app_id` 与 `task_input_json.selected_device` 指向目标设备；`ext.fp` 在普通对话中保留、工作任务中不带。结构示例见 `samples/work-task-request-shape.json`（全部为占位符）。

### 编程调用

```js
import { dispatch, listDevices, createSigner } from './src/index.mjs';

const signer = await createSigner();
try {
  const r = await dispatch({
    text: '用本机 shell 执行 echo hello',
    signer,
    selectedDeviceId: process.env.DCD_DEVICE_ID,
    selectedAppId: Number(process.env.DCD_APP_ID),
  });
  console.log(r.conversationId, r.text, r.toolCalls);
} finally { signer.close(); }
```

## 移动端离线签名（iOS Grace 16.2.1）

iOS 脱机会话包在原有 `ticketGuard`（REE `bd-ticket-guard-client-data`）基础上，支持通过 `pbTemplateB64` 启用 Grace 16.2.1 全离线动态签名：

- 自动选择 `_rticket` 查询后缀，使 Grace `f13` 命中 variant 12；
- 重写 PB 的 `f12`、`f13`、`f14`、`f17`（可选随机化 `f3`）；模板含嵌套 `f23.field1` 时同步推进该进程时钟字段；
- 生成 `X-Khronos`、`X-Helios`、`X-Medusa`、`X-Argus`、`X-Ladon`，默认移除旧快照的 `X-Gorgon`；
- 不提供 `pbTemplateB64` 时保持旧快照兼容路径，不影响既有会话包。

```bash
# 从抓包导入 iOS 会话包并附带 PB 模板（写入 0600，不入库）
node scripts/import-mobile-offline.mjs \
  --profile ios \
  --capture /path/to/ios_capture.json \
  --ticket-guard /path/to/ios-ticket-material.json \
  --pb-template /path/to/ios_grace_pb.json \
  --ttl-days 7
```

```js
import { dispatchMobileOffline } from './src/cloud/mobile-offline.mjs';

// 单账号脚本：bundle 来自 ~/.config/doubao-cloud-dispatch/mobile-ios.json
// 多账号池：每个账号的 route.offlineFile 指向各自的 mobile-ios-<suffix>.json，互不复用
const result = await dispatchMobileOffline('ios', { text: '只回复 OK' });
```

算法细节、会话包字段、固定向量、验证记录与限制见 **[docs/ios-grace-16.2.1.md](docs/ios-grace-16.2.1.md)**；跨平台矩阵见 **[docs/mobile-offline-overview.md](docs/mobile-offline-overview.md)**，版本适配与回滚见 **[docs/mobile-versioning.md](docs/mobile-versioning.md)**；多账号独立 iOS 会话包、线路级冷却与自动签到见 **[docs/account-routing-and-checkin.md](docs/account-routing-and-checkin.md)**。

> `pbTemplateB64`、Cookie、`x-Tt-Token` 与会话头均属于敏感材料；请只保存在 `0600` 会话包中，不要提交到仓库或写入日志。多账号池中每个账号使用自己的 `mobile-ios-<suffix>.json`，`x-Tt-Token` 必须与该账号自己的 Cookie `sessionid` 一致，禁止复制主账号会话包给备用账号。

## Android 16.2.0 全动态原生签名

旧路径（`scripts/android-offline-signer-cli.py` + 内存快照）继续保留用于回归对照；新路径（`scripts/android-dynamic-signer-cli.py`）**不依赖任何内存快照页**：

- 每次签名请求启动一个全新的隔离 Golem/Unicorn 进程，加载目标版本真实的 `libmetasec_ml.so` 与 dex 元数据；
- 执行 `ms/bd/c/w3.a` 原生初始化序列（init ctx → report host → init config → get handle → post-init commands）并调用原生 frameSign / 签名 helper，从零生成 `X-Perseus`、`X-Medusa`、`X-Gorgon`、`X-Helios`、`X-Ladon`、`X-Argus`、`X-Khronos` 七头；
- 版本差异全部由私有 manifest（`schema: dcd.android-dynamic-profile/v1`）驱动：库 SHA-256、dex 列表、native 方法/签名、signer helper offset、scene、bootstrap profile/initConfig 与设备身份字段；应用升级时更新 manifest 并重新校验，不改 sidecar 代码；
- 输出契约与旧桥一致，Node 侧 `src/cloud/android-offline.mjs` 的 `runAndroidSigner()` 无需改动。

在 `0600` 会话包（`mobile-android.json`）的 `android.signer` 中配置：

```json
{
  "command": "python",
  "args": [
    "scripts/android-dynamic-signer-cli.py",
    "--manifest",
    "/private/dcd/android_dynamic_profile_16.2.0.json"
  ],
  "cwd": "/opt/doubao-cloud-dispatch",
  "timeoutMs": 30000
}
```

当前已验证版本为豆包 Android `16.2.0`（`16020040`，`armeabi-v7a`）：真实 `/chat/completion` 请求返回 HTTP 200、加密响应可正常解密、`finishReason=succeed:completion`。动态输出七头长度（`480/328/52/48/8/8/10`）与旧快照（`600/368/52/48/8/8/10`）不同，但服务端接受。**其他版本尚未验证**；跨平台版本矩阵见 **[docs/mobile-offline-overview.md](docs/mobile-offline-overview.md)**，新版本适配流程、manifest schema/字段、错误码、安全边界与回滚策略见 **[docs/mobile-versioning.md](docs/mobile-versioning.md)** 与 **[docs/android-dynamic-signer.md](docs/android-dynamic-signer.md)**。

> `libmetasec_ml.so`、APK/dex、`msb_profile.json`、`msb_init_config.json`、manifest、`ee.info`、Cookie 与会话包均属于私有材料，只能保存在 `0600`/`0700` 目录中，不能提交到仓库或写入日志。

## 测试

```bash
npm test                                  # 离线单测（含 iOS Grace 固定向量与本地分发测试）
node --test test/cloud-ios-grace.test.mjs # iOS Grace 专项测试
node --test test/cloud-checkin-scheduler.test.mjs test/cloud-account-usage.test.mjs # 自动签到判断/脱机领取与调度器专项测试
npm run test:live                         # 真实网络（默认跳过，需 DCD_LIVE=1 且已配置账号 Cookie）
npm run check:version                     # 核对账号身份/UA/channel/runtime 与 samantha-hotupdate*.json 是否漂移
npm run check:version -- --client-only    # 无账号配置时仅检查四端客户端版本画像
npm run versions:status                   # 四端版本态势（macOS/Windows/Android/iOS）
npm run versions:history                  # 版本时间线：当前/待验证版本、账号数、适配耗时、最近事件
npm run versions:diff                     # 基线 vs 当前快照的字段级 + 协议级差异与影响等级
npm run versions:upgrade -- status         # 升级闭环：状态 / 登记候选 / 资源核对 / 证据验收 / 晋升 / 回滚
npm run check:legacy                      # 扫描活跃模块是否重新混入假设备/旧版本/旧轮询代号
```

## 已知限制

- **Cookie 过期与限流冷却**：`710022004` 是 `/samantha/chat/completion` 场景/共享出口级风控（线上表现为 HTTP 200 SSE `STREAM_ERROR`、约 395ms 秒拒、响应很小、不消耗生成流量），官方 Mac/iOS 实机在同账号上无弹窗；网关按通道 `mac:samantha` 熔断并将账号保持可用，多账号同窗同码失败会自动升级为通道熔断，通道闸门限制同通道并发/间隔避免再次触发。`710022002` 等按动态映射处理。只有上游显式返回其他验证挑战（非 `710022004`）才写人工验证挂起。策略、事件、冷却均在「风控中心」及 `dcd risk` 动态维护。
- **CDN SDK 更新**：`BDMS_SDK_URL` / `BDMS_SDK_SHA256` 在 `src/cloud/sdk.mjs` 固定；豆包前端发版后若更换 SDK 文件，哈希不匹配会报错，需要先回归聊天与本地签到签名再更新 URL/哈希（或 `DCD_SKIP_SDK_SHA=1` 临时跳过，仅限排障）。目前官方活动页与本地固定 SDK 的签到返回一致，但 SDK 升级属于独立变更，不能静默替换。
- **纯 HTTP 脱机签到参数**：写请求必须用账号桌面身份 query（`aid=582478`、`web_tab_id`、`Agw-Js-Conv: str`）、`a_bogus` 签名和 `{"scene":"pc_incentive_task_mvp_v3"}` 请求体；`biz_params` / `AgwCommonParam` 在该签到接口未传，序列化后不存在。旧写法用 `aid=1044603` / 空 `biz_params` 才返回 `710010702`。2026-12-23 幂等与首次签到均已实测通过；改动后用已签账号做幂等回归，再对未签账号执行。
- **设备离线/未授权**：云派单前用 `dcd devices` 查看 `authorized` / `is_online`；目标设备需登录同一账号且豆包工作客户端在线。
- **能力边界**：网关不代理由服务端执行的 `web_search` / `tool_search`；云端文字对话不接收图片，不支持 reasoning effort/summary 与 verbosity 参数。
- **流式粒度**：云端按文本块推送，网关逐块实时转发，不保证逐 token；模型输出 `{"tool_calls":[...]}` 时，单个调用对象闭合即转换发出；代码围栏内的工具 JSON 与 `apply_patch` 补丁需收齐后一次发出。
- **会话退出**：管理后台 `logout` 清除浏览器 Cookie；会话令牌为无状态 HMAC 令牌，不维护服务端黑名单，泄露时可通过 `dcd admin reset-token` 重置管理员令牌与签名密钥使全部旧会话失效。
- **超时**：默认 600 秒，可在后台配置或 `dcd config set --timeout` 调整；设备执行过久时云端可能转后台。
- **iOS Grace 离线签名**：仅恢复 Grace 16.2.1 的 f13 variant 12 分支（通过 `_rticket` 搜索命中）；PB 的 `f23.field1` 已按 `2*T-C` 同步，`f3` 可随机化，`f15`/`f16`/`f23` 其他子字段/`f24` 仍复用抓包模板。已验证模板抓取 6,406 秒后仍可用，但进程重启后仍应重新抓取有效会话包；Android 不在该签名路径内。多账号池中每个账号使用独立 `mobile-ios-<suffix>.json`、独立 Cookie 与 `x-Tt-Token`，不要共用主账号模板作为登录态替代；详见 [docs/ios-grace-16.2.1.md](docs/ios-grace-16.2.1.md) 与 [docs/account-routing-and-checkin.md](docs/account-routing-and-checkin.md)。
- **Android 16.2.0 离线协议**：面向协议研究与离线回归，不是官方 SDK；`ee.info`、载荷格式与 30 对 header 顺序绑定 16.2.0（`16020040`，`armeabi-v7a`），默认工作台模式 `conversation_mode: 'office'`，普通聊天需显式传 `payloadOptions: { conversationMode: 'chat' }`。全动态签名已把库哈希、dex、native 方法、signer offset 与 bootstrap 材料外置为私有 manifest，但当前仅在 16.2.0 完成真实服务端验收；升级版本仍需按 `docs/android-dynamic-signer.md` 重新定位并校验锚点。上游结构变化需重新抓包更新材料。

## License

[MIT](LICENSE)
