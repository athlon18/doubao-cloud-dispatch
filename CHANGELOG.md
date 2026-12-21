# Changelog

本项目变更记录，格式参考 Keep a Changelog。移动端签名条目额外记录目标 App 版本、manifest/会话包兼容性与验证等级；状态定义见 [`docs/mobile-versioning.md`](docs/mobile-versioning.md)。

## [Unreleased]

### Added

- 文档导航：[`docs/README.md`](docs/README.md)，统一文档地图、权威来源与维护规则。
- 移动端离线签名总览：[`docs/mobile-offline-overview.md`](docs/mobile-offline-overview.md)，汇总 iOS / Android 版本矩阵、调用面、架构数据流、验证等级与已知边界。
- 移动端签名版本化 Runbook：[`docs/mobile-versioning.md`](docs/mobile-versioning.md)，定义版本对象、四档状态、Android manifest 兼容规则、iOS 模板/算法适配流程、回滚与发布前检查清单。
- Android 动态 manifest 机器可读契约：[`scripts/android-dynamic-manifest.schema.json`](scripts/android-dynamic-manifest.schema.json)（JSON Schema 2020-12，`dcd.android-dynamic-profile/v1`），示例模板增加 `$schema` 引用。
- 文档与契约一致性测试：`test/cloud-mobile-docs.test.mjs`，检查文档入口、版本矩阵关键项、示例 manifest、schema 必填字段与占位符边界。
- Android 升级预检工具：[`scripts/android-dynamic-upgrade.py`](scripts/android-dynamic-upgrade.py)，对比新 APK 元数据、`libmetasec_ml.so` 哈希与 dex 类闭包，按显式 offset/bootstrap 生成 `candidate_unverified` 私有 manifest 与报告（自动忽略过期 `native.entry`）；新增 `test/cloud-android-dynamic-upgrade.test.mjs`。
- **桌面客户端适配器**：[`src/cloud/desktop-adapters.mjs`](src/cloud/desktop-adapters.mjs) 统一 Windows / macOS 官方客户端的 surface、channel、endpoint、transport 与版本画像；新增 [`docs/desktop-client-adapters.md`](docs/desktop-client-adapters.md)、[`scripts/desktop-client-inventory.mjs`](scripts/desktop-client-inventory.mjs)（`npm run desktop:inventory`）与 `test/cloud-desktop-adapters.test.mjs`。
- 管理后台概览新增「桌面客户端适配器」面板（`src/admin/desktop-adapters-ui.js`，由 `/admin` 注入并调用概览接口）；`GET /api/admin/overview` 增加 `desktopAdapters` 公开版本矩阵（不含 Cookie/device_id/iid/fp/本地路径）。
- **生产 hotfix 回移（`deploy/desktop-adapters-20261221` → `main`）**：账号池新增单账号首包/流式空闲超时（`firstByteTimeoutSec` / `streamIdleTimeoutSec`，超时自动中止当前账号并切换下一个，定时器保持 ref 防止等待期间事件循环提前退出）；均衡路由新增可配置零额度权重（`zeroQuotaWeight`，默认 0.1）；Mac 客户端账号可对齐宿主机可信设备标识（`DCD_MAC_DEVICE_ID` / `DCD_MAC_IID`，规避 710022004 异常设备）；管理后台新增 `account-overview.json` 账号页快照持久化与账号池可用性告警，真实测试升级为 OpenAI Responses / Chat Completions / Anthropic Messages 三协议 + SSE 流式。
- **Jarvis 版本巡检 Phase 1（`VersionMonitor`）**：新增 [`src/gateway/version-monitor.mjs`](src/gateway/version-monitor.mjs)，随网关进程内定时循环（不使用系统 cron / 个人定时任务），默认 30 分钟周期、60 秒启动延迟，支持 `enabled` / `intervalSec` / `jitterSec` / `cooldownSec` / `startupDelaySec` 配置及 `DCD_VERSION_MONITOR_*` 环境变量；状态原子写入 `version-monitor.json`（目录 `0700` / 文件 `0600`），记录 `lastCheckAt`、版本快照、漂移、版本变化与告警状态，相同告警冷却去重；对比 Windows/Mac 适配器清单、网关 health、账号池可用性与可选客户端公开版本上报。新增管理 API `GET /api/admin/version-monitor`、`POST /api/admin/version-monitor/check`（沿用 admin 会话鉴权）、客户端上报 `POST /api/client/version/report`（严格白名单，拒绝 Cookie/Token/device_id/fp 及未知字段）、管理后台概览「版本巡检」卡片与「立即检查」按钮，以及 `npm run version:monitor:status` / `npm run version:monitor:check` CLI 入口；新增 `test/cloud-version-monitor.test.mjs`（8 项单测）。

### Changed

- 管理后台配置面板与 `dcd admin` 暴露首包超时、流式空闲超时与零额度权重；账号页重启后直接从快照恢复额度/签到并标注快照时间，未刷新签到不再误报异常。
- `/api/admin/test` 改为经本机网关三协议端点发起，支持系统提示词、SSE 流式与 usage/原始响应展示；仅带 `x-dcd-admin-test: 1` 的请求返回 `x-dcd-*` 通道元数据，普通 `/v1` 响应头保持不变。
- Windows 测试兼容：desktop-sync 用例显式隔离 `HOME`/`LOCALAPPDATA`/`DCD_*` 本机环境；冷却台账锁与 `markProfileRateLimited` 拆到轻量 `src/cloud/rate-limit-lock.mjs`，测试子进程不再被动加载 signer→jsdom 导致冷启动超时；bundle lifecycle 的 POSIX `0600` 权限断言在 Windows 按平台跳过。
- 网关 `createGatewayServer` 创建并启动版本巡检（`server.close` 时停止），新增 `versionMonitor` 返回项与客户端上报路由；`src/admin/store.mjs` 的 `configPaths` 增加 `version-monitor.json`；`src/admin/http.mjs` 注入 `/api/admin/version-monitor-ui.js` 并提供巡检管理路由；`package.json` 增加 `version:monitor:status` / `version:monitor:check` 脚本；`README.md` 补充版本巡检、管理 API、状态文件与环境变量说明。

- `README.md` 增加文档索引入口，并在 iOS / Android 离线签名章节链接到总览、版本化 Runbook 与 manifest schema。
- `docs/android-dynamic-signer.md` 对齐 manifest schema（`native.entry` 标注为可选审计字段）并补充版本化、总览链接与升级预检工具说明。
- `docs/ios-grace-16.2.1.md` 增加“版本化与升级”章节，修正 Android 独立动态签名路径说明。
- `docs/android-chacha20-16.2.0.md`、`docs/android-chat-mode.md` 增加总览与版本化文档回链。
- 桌面 Samantha 版本画像按 `surface` 隔离：`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json` 优先，旧 `samantha-hotupdate.json` 只兼容 Mac；`identity` / `protocol` / `version-drift` 两端统一读取动态画像。
- `channels.mjs` 将 `windows-client` 映射到 `win:samantha`（`/samantha/chat/completion`，不签 `a_bogus`）；未绑定身份的传统 `desktop` profile 仍走 `desktop:work`。
- Mac 静态兜底基线更新为 `3.50.7`（2026-12-21 晚些时候 hot_fix/gecko 热更新实测版本）；Windows 静态基线保持 `2.40.20 / 3.50.3`。
- `detectVersionDrift` 改为按端计算期望 runtime / 画像，避免 Windows 账号被 Mac 清单误判。
- 两端桌面适配器验证等级更新为 `live-verified`：Windows 2.40.20 / runtime 3.50.3 用 Windows 3080 官方客户端真实 Profile Cookie 与设备标识完成 `/samantha/chat/completion` 线上验收（`ok=true`、文本“正常”、来源 `hot-update`）；Mac 2.41.14 / runtime 3.50.7 用 MacBook Pro 官方客户端真实 Cookie 与设备标识完成线上验收（`hot-update` 自动解析成功）。管理后台徽标显示“实机验证通过”；文档补充真机验收记录与“未做官方抓包逐字节比对 / Windows 账号未导入生产网关账号池”的诚实边界。

### Verification

- **版本巡检 Phase 1（`feat/version-monitor`，基于 `main` `b757db6`）**：`node --test test/cloud-version-monitor.test.mjs` **8/8 通过**（默认配置、无变化快照与 0700/0600 权限、漂移/变化/冷却去重、客户端上报白名单、网关健康/账号池告警、进程内定时循环、admin 鉴权与客户端上报校验、CLI status/check）；全量 `npm test` **277/277 通过**、`npm run check:legacy` 输出 `legacy-request scan clean`、`npm run secret:scan` 输出 `secret-scan: clean`。
- `node --test test/cloud-mobile-docs.test.mjs test/cloud-android-dynamic-signer.test.mjs test/cloud-android-dynamic-upgrade.test.mjs test/cloud-ios-grace.test.mjs`
- `node --test test/cloud-desktop-adapters.test.mjs test/cloud-samantha.test.mjs test/cloud-version-drift.test.mjs test/cloud-account-identity.test.mjs test/cloud-protocol.test.mjs`
- `npm test`
- `npm run check:legacy`
- `npm run desktop:inventory -- --surface windows-client`（3080 本机只读核对：pc 2.40.20 / bundled 3.49.14 / hot-update 3.50.3）
- **全量测试**：macOS 与贾维斯 Linux 本机 `npm test` 均 **263/263 通过**（含新增桌面清单同步脚本 3 项）；测试中的 `0600` 权限断言在 Windows 上按平台跳过 POSIX mode 比较，修复此前 Windows 全量测试的 8 项环境断言失败。
- **生产网关 Mac 账号池复测**：冷却后 `acc_2ec16ff390` 真实请求成功返回 `ok=true`、文本“正常”、runtime `3.50.7` 来源 `hot-update`，约 1.87 秒；`710022004` 可冷却恢复的结论已回填文档。
- **2026-12-21 真机线上验收**：Windows `pc=2.40.20 / runtime=3.50.3 / channel=win` 返回 `ok=true`、`正常`、`samantha`、`hot-update`、`localConversationId` 存在（约 1.4s）；Mac `pc=2.41.14 / runtime=3.50.7 / channel=mac_official` 返回 `ok=true`、`正常`、`samantha`、`hot-update`（由 hot_fix entry-main 自动解析，约 1.95s）。贾维斯部署目录测试 **46/46 通过**、`check:legacy` clean、`check:version` 0 drift。
- 本轮 Windows 3080 实跑结果：桌面适配器 + 文档定向测试 **41/41 通过**，QR 复测 **7/7 通过**，`npm test` **252 pass / 8 fail**（8 项均为 Windows 无 POSIX 0600 权限位导致 `438 !== 384` 的既有环境断言：`cloud-account-usage`、`cloud-admin-console`、`cloud-failover-p1`、`cloud-mobile-import`、`cloud-mobile-offline`×2、`cloud-sessions`、`cloud-model-catalog`）；`npm run check:version` 在本机因无 `accounts.json` 返回 ENOENT（需在部署账号配置的节点运行）；管理后台本地 HTTP 冒烟 `/admin` 200 且 `/api/admin/overview` 200，概览包含 `desktopAdapters` 且无敏感身份字段。
- **生产 hotfix 回移验证**：分支 `chore/backport-production-hotfix-20261221` 在贾维斯 Linux 上 `npm test` **269/269 通过**、`npm run check:legacy` clean（legacy-request scan clean）。

## [2026-12-21]

### Added

- **PR #6 — Android 16.2.0 全动态原生签名**：`scripts/android-dynamic-signer-cli.py` 每次请求启动独立 Golem/Unicorn 进程，加载目标版本 `libmetasec_ml.so`，执行 `w3.a` 初始化与原生签名 helper，从零生成七个 `X-*` 头；版本锚点外置到私有 manifest。真实 `/chat/completion` 验收 HTTP 200、响应加密可解密、`finishReason=succeed:completion`。新增 `docs/android-dynamic-signer.md`、占位符 manifest 示例与专项测试。
- **PR #5 — iOS Grace 边界加固与模板复用复测**：拒绝 `uint32` 越界/负时间戳，校验同步后的 PB 长度窗口；补充 11 项边界测试与 9.5h/27.7h 模板复用真实验收记录。
- **PR #4 — Android 16.2.0 离线协议**：新增 ChaCha20 载荷/SSE 解密、`ee.info` KDF、30 对 header blob 与普通聊天模式支持。
- **PR #3 — Android ChaCha20 / KDF 文档**：记录载荷加密与 `ee.info` KDF 结论。
- **PR #2 / #1 — iOS Grace 16.2.1 离线签名**：实现 X-Helios / X-Medusa / Grace f13 / PB 动态字段与 `ticketGuard` 动态重算。

### Changed

- `main` 同时包含 iOS Grace 离线签名与 Android 全动态签名两条移动端路径；旧 Android 内存快照侧车保留为回归对照，不作为新生产路径。

### Verification

- iOS 专项测试 23 项、全量离线测试 242+ 项通过（PR #5）。
- Android 动态侧车 manifest/输入校验测试 4 项通过，Android 离线协议测试 5 项通过（PR #6）。
- Android 16.2.0 与 iOS 16.2.1 均完成真实服务端验收并登记为 `verified-live`；其他版本保持 `unadapted`。
