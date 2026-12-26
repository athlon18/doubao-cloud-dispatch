# Changelog

本项目变更记录，格式参考 Keep a Changelog。移动端签名条目额外记录目标 App 版本、manifest/会话包兼容性与验证等级；状态定义见 [`docs/mobile-versioning.md`](docs/mobile-versioning.md)。

## [Unreleased]

### Added

- **跨端客户端版本态势（P0/P1）**：新增 [`src/cloud/client-versions.mjs`](src/cloud/client-versions.mjs)（统一 schema `dcd.client-version/v1` / 总览 `dcd.client-versions/v1`，覆盖 macOS / Windows / Android / iOS）与 [`src/cloud/desktop-install-info.mjs`](src/cloud/desktop-install-info.mjs)（Mac `manifest.json` + Info.plist 兜底、Windows `app/manifest.json`、Chromium 内核探测）；新增 [`scripts/client-versions.mjs`](scripts/client-versions.mjs)（`npm run versions:status`）与 [`docs/client-version-sensing.md`](docs/client-version-sensing.md)。
- `check:version` 新增 `--client-only`（无 `accounts.json` 时只查四端客户端画像），`detectVersionDrift` 增加 client 级漂移（本机新版本 vs 基线、旧同步清单 vs 本机客户端）并汇总 `clientVersions`；`GET /api/admin/overview` 增加 `clientVersions`，管理后台新增「跨端版本态势」卡片。
- `diffClientVersions(previous, current)` 字段级版本差异比较（带 `none/low/medium/high` 影响等级），作为后续 P2 差异分析/态势面板基础。
- **跨端版本态势 P2：版本差异影响分析 + 态势时间线**：新增 [`src/cloud/client-version-protocol.mjs`](src/cloud/client-version-protocol.mjs)（endpoint/query/body/headers(UA)/signing 锚点增删改与 `none/low/medium/high` 协议级影响等级，锚点取自 `protocol.mjs` / `mobile-protocol.mjs` / `signer.mjs` 真实档案）与 [`src/cloud/client-version-history.mjs`](src/cloud/client-version-history.mjs)（配置目录 `client-version-history.json`，原子写、0600、损坏容忍，只存公开版本元数据；按端汇总当前版本/待验证版本/活跃账号数/适配耗时/最近事件）。`diffClientVersions` 向后兼容地追加 `protocol` 字段；`GET /api/admin/overview` 增加 `clientVersionTimeline`，新增只读路由 `GET /api/admin/client-versions/history`；CLI 新增 `versions:history`、`versions:diff`（`scripts/client-versions.mjs history|diff`）；新增 `test/cloud-version-protocol.test.mjs` 与 `test/cloud-client-version-history.test.mjs`。
- `test/cloud-client-versions.test.mjs`：覆盖 Mac 更新清空 `hot_fix` 场景、Info.plist 兜底、Windows manifest/gecko、Android manifest、iOS 会话包版本、四端不泄露凭据/路径、client 级漂移、差异比较与 `desktop:sync` 新版清单生成。
- 文档导航：[`docs/README.md`](docs/README.md)，统一文档地图、权威来源与维护规则。
- 移动端离线签名总览：[`docs/mobile-offline-overview.md`](docs/mobile-offline-overview.md)，汇总 iOS / Android 版本矩阵、调用面、架构数据流、验证等级与已知边界。
- 移动端签名版本化 Runbook：[`docs/mobile-versioning.md`](docs/mobile-versioning.md)，定义版本对象、四档状态、Android manifest 兼容规则、iOS 模板/算法适配流程、回滚与发布前检查清单。
- Android 动态 manifest 机器可读契约：[`scripts/android-dynamic-manifest.schema.json`](scripts/android-dynamic-manifest.schema.json)（JSON Schema 2020-12，`dcd.android-dynamic-profile/v1`），示例模板增加 `$schema` 引用。
- 文档与契约一致性测试：`test/cloud-mobile-docs.test.mjs`，检查文档入口、版本矩阵关键项、示例 manifest、schema 必填字段与占位符边界。
- Android 升级预检工具：[`scripts/android-dynamic-upgrade.py`](scripts/android-dynamic-upgrade.py)，对比新 APK 元数据、`libmetasec_ml.so` 哈希与 dex 类闭包，按显式 offset/bootstrap 生成 `candidate_unverified` 私有 manifest 与报告（自动忽略过期 `native.entry`）；新增 `test/cloud-android-dynamic-upgrade.test.mjs`。
- **桌面客户端适配器**：[`src/cloud/desktop-adapters.mjs`](src/cloud/desktop-adapters.mjs) 统一 Windows / macOS 官方客户端的 surface、channel、endpoint、transport 与版本画像；新增 [`docs/desktop-client-adapters.md`](docs/desktop-client-adapters.md)、[`scripts/desktop-client-inventory.mjs`](scripts/desktop-client-inventory.mjs)（`npm run desktop:inventory`）与 `test/cloud-desktop-adapters.test.mjs`。
- 管理后台概览新增「桌面客户端适配器」面板（`src/admin/desktop-adapters-ui.js`，由 `/admin` 注入并调用概览接口）；`GET /api/admin/overview` 增加 `desktopAdapters` 公开版本矩阵（不含 Cookie/device_id/iid/fp/本地路径）。
- **升级验证闭环（P3）**：新增 [`src/cloud/version-lifecycle.mjs`](src/cloud/version-lifecycle.mjs)（状态机 `candidate_unverified → resource-inspected → live-verified`（+ `rolled_back`），账本持久化到配置目录 `client-version-lifecycle.json`，原子写、损坏容错，只存公开元数据）；新增 [`scripts/version-upgrade.mjs`](scripts/version-upgrade.mjs)（`npm run versions:upgrade`：`status / detect / inspect / verify / promote / rollback / backups`，`--json` 与非零退出码）。`verify` 必须携带真机验收证据（`ok=true` 且端 / 版本 / runtime 一致），缺证据或不匹配一律拒绝；`promote` 仅 `live-verified` 可切同步清单（复用 `desktop:sync`）；`rollback` 恢复旧清单备份并标记 `rolled_back`。
- 新增 [`test/cloud-version-lifecycle.test.mjs`](test/cloud-version-lifecycle.test.mjs)：覆盖状态机流转、无证据 / 版本不匹配拒绝、promote 前置条件、备份回滚、准入放行与拒绝、账本损坏容错、自动登记与敏感字段隔离。

### Changed

- **DCD 扫码登录修复与 2026-12-26 客户端基线更新**：
  - `src/cloud/signer.mjs` / `identity.mjs` / `protocol.mjs` / `samantha-runtime.mjs`：Mac 基线 `2.42.12 / runtime 3.51.3`，Windows 基线 `2.41.16 / runtime 3.50.7`，UA 跟随 `SamanthaDoubao/<pcVersion>`；`desktop-adapters.mjs` / `client-versions.mjs` 同步基线并暂标 `resource-inspected`（2026-12-26 安装包资源核对；上次真机线上验收仍为 Mac 2.41.16 / Windows 2.40.20）。
  - `samantha-runtime.mjs`：本机 `gecko` / `hot_fix` 旧缓存版本低于安装包内置 runtime 时不再覆盖内置版本（修复 Mac 旧 gecko `3.51.2` 覆盖新包内置 `3.51.3`）；`hotUpdateRuntimeVersion` 仅在高于内置 runtime 时保留。
  - `src/cloud/qr-login.mjs`：`PASSPORT_JSSDK_VERSION` 4.4.6 → **4.1.5-beta.0**，`CAPTCHA_BUILD_VERSION` 4.0.26 → **4.0.17**（`p_ca` 实包值；`p_ca_real` 在新版客户端为 vcs setting 动态下发，2026-12-27 实测当前 captcha.zip 版本为 **1.0.0.1138**，旧值 1.0.0.1105 会在确认阶段触发 2156，已更新并支持 `DCD_CAPTCHA_REAL_VERSION` 覆盖）；增加安全诊断事件环形缓冲（不存 Cookie/token/device_id），`publicView` 暴露 `errorCode` / `errorDescription`。
  - `src/admin/ui.html`：管理后台二维码约 50 秒自动刷新；仅 `waiting_scan` 时换码，`scanned`/`confirmed` 阶段不打断手机确认；刷新前再查一次状态。
  - `src/admin/http.mjs`：新增 `GET /api/admin/qr/diagnostics`，`GET /api/admin/overview` 增加 `qrDiagnostics`（最近 10 条安全诊断）。
  - 测试同步更新并新增：`test/cloud-qr-login.test.mjs` 断言新 SDK 常量与诊断脱敏；`test/cloud-admin-console.test.mjs` 覆盖诊断接口与 50 秒自动刷新静态约束；`test/cloud-client-versions.test.mjs` 覆盖旧 gecko 3.51.2 不覆盖内置 3.51.3。


- **Mac 客户端基线升级到 2.41.16 / runtime 3.51.0，验证等级 live-verified（2026-12-22）**：`src/cloud/signer.mjs` 默认 `pcVersion=2.41.16` / UA `SamanthaDoubao/2.41.16` / `runtimeVersion=3.51.0`（内置 3.50.7，gecko 热更新 3.51.0）；`desktop-adapters.mjs`、`client-versions.mjs` 的 Mac 验证等级更新为 `live-verified`，`verifiedAt=2026-12-22`。真机线上实发验收：`2.41.16 / 3.50.7`（HTTP 200、`ok=true`、`正常`、约 1640ms）与 `2.41.16 / 3.51.0`（gecko 热更新后，HTTP 200、`ok=true`、`正常`、约 1413ms）均通过。
- Mac 本机版本发现改为读取 `Doubao 2.app/Contents/Resources/manifest.json`（Info.plist 兜底），不再依赖 `hot_fix/<version>` 目录；`hot_fix` 被客户端更新清空后仍能探测到真实 PC 版本，并继续叠加 `hot_fix` / `gecko_cache` / 内置 `local_webcontents` 的 runtime。
- `desktop:sync` / `desktop:inventory` 支持从安装包读取 PC 版本与 Chromium 版本；同步清单若已有旧 `SamanthaDoubao/<old>` UA，会随 `pc_version` 与 Chromium major 自动刷新，修复「`pc_version` 新、UA 旧」撕裂。
- `detectVersionDrift` 返回的 runtime 元数据不再包含本机绝对路径，仅保留 `version` / `source`。
- `README.md` 增加文档索引入口，并在 iOS / Android 离线签名章节链接到总览、版本化 Runbook 与 manifest schema。
- `docs/android-dynamic-signer.md` 对齐 manifest schema（`native.entry` 标注为可选审计字段）并补充版本化、总览链接与升级预检工具说明。
- `docs/ios-grace-16.2.1.md` 增加“版本化与升级”章节，修正 Android 独立动态签名路径说明。
- `docs/android-chacha20-16.2.0.md`、`docs/android-chat-mode.md` 增加总览与版本化文档回链。
- 桌面 Samantha 版本画像按 `surface` 隔离：`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json` 优先，旧 `samantha-hotupdate.json` 只兼容 Mac；`identity` / `protocol` / `version-drift` 两端统一读取动态画像。
- `channels.mjs` 将 `windows-client` 映射到 `win:samantha`（`/samantha/chat/completion`，不签 `a_bogus`）；未绑定身份的传统 `desktop` profile 仍走 `desktop:work`。
- Mac 静态兜底基线更新为 `3.51.0`（2026-12-22 gecko 热更新实测版本；内置 `3.50.7` 亦已实发验收）；Windows 静态基线保持 `2.40.20 / 3.50.3`。
- `detectVersionDrift` 改为按端计算期望 runtime / 画像，避免 Windows 账号被 Mac 清单误判。
- 派单路径（`dispatch.mjs`）接入版本生命周期准入：账本中未达 `live-verified` 的版本拒绝自动路由（错误码 `version_not_verified`）；无账本 / 未知历史版本 / 开关关闭（`DCD_VERSION_ADMISSION=off`）时保持现有行为，生产已验收基线不受影响。
- 版本采集总览（`getClientVersionOverview`）探测到漂移 / 未验收新版本时自动登记 `candidate_unverified` 并留事件。
- 两端桌面适配器验证等级更新为 `live-verified`：Windows 2.40.20 / runtime 3.50.3 用 Windows 3080 官方客户端真实 Profile Cookie 与设备标识完成 `/samantha/chat/completion` 线上验收（`ok=true`、文本“正常”、来源 `hot-update`）；Mac 2.41.14 / runtime 3.50.7 用 MacBook Pro 官方客户端真实 Cookie 与设备标识完成线上验收（`hot-update` 自动解析成功）。管理后台徽标显示“实机验证通过”；文档补充真机验收记录与“未做官方抓包逐字节比对 / Windows 账号未导入生产网关账号池”的诚实边界。

### Verification

- **2026-12-22 合并 P2/P3 + Mac 2.41.16 实发验收后全量**：`npm test` **296/296 通过**（既有 270 + P2 13 + P3 13），`npm run check:legacy` clean。
- **Mac 2.41.16 线上实发验收（2026-12-22）**：`2.41.16 / runtime 3.50.7` HTTP 200、`ok=true`、`正常`、`samantha`、约 1640ms；gecko 热更新到 `3.51.0` 后 `2.41.16 / runtime 3.51.0` HTTP 200、`ok=true`、`正常`、约 1413ms（identity 与 query `runtime_version` 均为 3.51.0）。取证：`../new-chat-22/mac_24116_3507_live_result.json`、`../new-chat-22/mac_24116_35100_live_result.json`。
- `npm run versions:status`（本机 2026-12-22 更新后：mac-client 探测到 2.41.16 / runtime 3.51.0 `hot-update` / 0 drift / `verified`（live-verified@2026-12-22）；其余三端 baseline）
- `node --test test/cloud-version-lifecycle.test.mjs`（13 项全过：状态机 / 证据拒绝 / 晋升前置 / 回滚 / 准入 / 容错 / CLI 全链路）
- `npm test`（全量 283 项，含新增生命周期 13 项与既有 270 项；本机若 gecko 热更新到未登记 runtime，`cloud-samantha` 协议解析用例可能出现环境性偏差，该偏差在基线提交 `e7588a5` 上同样复现，非 P3 回归）
- `npm run check:legacy`（clean）
- `node --test test/cloud-client-versions.test.mjs`
- `npm test`（本轮 Mac 2.41.16 版本态势迭代后全量 **270/270 通过**，含新增 `cloud-client-versions` 7 项与既有 263 项）
- `npm run versions:status`（本机 2026-12-22：mac-client 探测到 2.41.16 / runtime 3.50.7 `hot-update` / 0 drift / `candidate_unverified`（resource-inspected）；其余三端 baseline）
- `npm run check:version -- --client-only`（本机 0 drift；`--client-only` 适配本机无 `accounts.json` 场景）
- `npm run desktop:sync -- --surface mac-client`（dry-run：pc_version=2.41.16 / runtime_version=3.50.7 / UA `... SamanthaDoubao/2.41.16`）
- `node --test test/cloud-mobile-docs.test.mjs test/cloud-android-dynamic-signer.test.mjs test/cloud-android-dynamic-upgrade.test.mjs test/cloud-ios-grace.test.mjs`
- `node --test test/cloud-desktop-adapters.test.mjs test/cloud-samantha.test.mjs test/cloud-version-drift.test.mjs test/cloud-account-identity.test.mjs test/cloud-protocol.test.mjs`
- `npm test`
- `npm run check:legacy`
- `npm run desktop:inventory -- --surface windows-client`（3080 本机只读核对：pc 2.40.20 / bundled 3.49.14 / hot-update 3.50.3）
- **全量测试**：macOS 与贾维斯 Linux 本机 `npm test` 均 **263/263 通过**（含新增桌面清单同步脚本 3 项）；测试中的 `0600` 权限断言在 Windows 上按平台跳过 POSIX mode 比较，修复此前 Windows 全量测试的 8 项环境断言失败。
- **生产网关 Mac 账号池复测**：冷却后 `acc_2ec16ff390` 真实请求成功返回 `ok=true`、文本“正常”、runtime `3.50.7` 来源 `hot-update`，约 1.87 秒；`710022004` 可冷却恢复的结论已回填文档。
- **2026-12-21 真机线上验收**：Windows `pc=2.40.20 / runtime=3.50.3 / channel=win` 返回 `ok=true`、`正常`、`samantha`、`hot-update`、`localConversationId` 存在（约 1.4s）；Mac `pc=2.41.14 / runtime=3.50.7 / channel=mac_official` 返回 `ok=true`、`正常`、`samantha`、`hot-update`（由 hot_fix entry-main 自动解析，约 1.95s）。贾维斯部署目录测试 **46/46 通过**、`check:legacy` clean、`check:version` 0 drift。
- 本轮 Windows 3080 实跑结果：桌面适配器 + 文档定向测试 **41/41 通过**，QR 复测 **7/7 通过**，`npm test` **252 pass / 8 fail**（8 项均为 Windows 无 POSIX 0600 权限位导致 `438 !== 384` 的既有环境断言：`cloud-account-usage`、`cloud-admin-console`、`cloud-failover-p1`、`cloud-mobile-import`、`cloud-mobile-offline`×2、`cloud-sessions`、`cloud-model-catalog`）；`npm run check:version` 在本机因无 `accounts.json` 返回 ENOENT（需在部署账号配置的节点运行）；管理后台本地 HTTP 冒烟 `/admin` 200 且 `/api/admin/overview` 200，概览包含 `desktopAdapters` 且无敏感身份字段。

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
