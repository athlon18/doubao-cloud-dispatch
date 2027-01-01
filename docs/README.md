# 文档索引

本目录是 `doubao-cloud-dispatch` 的设计、协议、版本与运维文档入口。根目录 [`README.md`](../README.md) 面向安装与使用；本目录面向实现细节、版本演进、验证证据与故障复盘；项目级变更记录见 [`CHANGELOG.md`](../CHANGELOG.md)。

## 文档地图

| 文档 | 内容 | 何时阅读 |
| --- | --- | --- |
| [mobile-offline-overview.md](mobile-offline-overview.md) | **移动端离线签名总览**：iOS / Android 能力边界、当前版本矩阵、数据流、会话包与验证等级 | 第一次接触移动端离线协议，或确认当前支持范围 |
| [account-routing-and-checkin.md](account-routing-and-checkin.md) | **账号池多线路与自动签到**：每账号 `routes`、独立 iOS 会话包与 `x-Tt-Token` 约束、线路级冷却、`balanced` 分流、自动签到状态机与纯本地签到签名 | 排查账号池流量分布、修改线路/签到策略或确认签到是否自动执行 |
| [mobile-versioning.md](mobile-versioning.md) | **移动端签名版本化与升级 Runbook**：版本对象、状态定义、Android manifest schema、iOS 模板兼容规则、适配与回滚流程 | 应用升级、新增版本、调整签名锚点或准备发布 |
| [android-dynamic-signer.md](android-dynamic-signer.md) | Android 16.2.0 全动态原生签名：Golem/Unicorn 侧车、stdio 契约、私有 manifest 字段、升级预检、构建与真实验收 | 维护 Android 动态签名、升级新版本或排查 `MOBILE_OFFLINE_ANDROID_*` 错误 |
| [android-chacha20-16.2.0.md](android-chacha20-16.2.0.md) | Android 16.2.0 离线协议：`ee.info` KDF、ChaCha20 载荷/SSE、30 对 header blob 与旧快照侧车说明 | 需要理解载荷加密、KDF 或历史快照路径 |
| [android-chat-mode.md](android-chat-mode.md) | Android 16.2.0 普通聊天模式（`conversationMode: 'chat'`）字段对照与验证 | 切换 Android 普通聊天 / 工作台载荷模式 |
| [ios-grace-16.2.1.md](ios-grace-16.2.1.md) | iOS Grace 16.2.1 离线签名：X-Helios / X-Medusa / Grace f13 / PB 重写、会话包、边界与验证证据 | 维护 iOS 离线签名或排查 iOS 会话包问题 |
| [AUDIT-20261221-LEGACY-REQUESTS.md](AUDIT-20261221-LEGACY-REQUESTS.md) | 旧版请求路径审计记录 | 核对历史请求形态与清理结果 |
| [INCIDENT-20261221-CHANNEL-SLOT-WEDGE.md](INCIDENT-20261221-CHANNEL-SLOT-WEDGE.md) | 通道槽位卡死事件复盘 | 排查通道并发/调度异常 |
| [INCIDENT-20261221-MAIN-CONVERSATION-CROSSTALK.md](INCIDENT-20261221-MAIN-CONVERSATION-CROSSTALK.md) | 主会话串话事件复盘 | 核对会话隔离与并发约束 |
| [INCIDENT-20261221-MANUAL-VERIFY-CROSSTALK.md](INCIDENT-20261221-MANUAL-VERIFY-CROSSTALK.md) | 人工验证串话事件复盘 | 核对风控/验证状态隔离 |
| [INCIDENT-20261221-SHARED-710022004-RISK-CHANNEL.md](INCIDENT-20261221-SHARED-710022004-RISK-CHANNEL.md) | 共享 `710022004` 风控通道事件复盘 | 理解风控熔断与通道级冷却 |
| [SAMANTHA-REQUEST-ALIGNMENT-20261221.md](SAMANTHA-REQUEST-ALIGNMENT-20261221.md) | Mac Samantha 通道请求对齐记录 | 对照官方 Mac 客户端请求形态 |
| [admin-api.md](admin-api.md) | 管理后台页签、扫码登录与账号管理接口 | 使用网页后台或调用 `/api/admin/*` |
| [admin-ui-architecture.md](admin-ui-architecture.md) | 管理后台前端组件分层、页面编排与扩展约定 |
| [workbuddy-checkin.md](workbuddy-checkin.md) | **WorkBuddy 签到（0.18.0）**：WorkBuddy 5.14.2 国内版/国际版协议与官方登录页、刷新令牌续期、账号资料补齐、完整活动/余额明细、数据/脱敏/0600、通用调度器 00:05 执行、强契约与通用签到页面、管理接口/CLI/后台页签、测试与真实账号验证边界 | 接入或排查 WorkBuddy 签到、调用 `/api/admin/checkin/workbuddy/*` 或 `dcd checkin workbuddy` |
| [checkin-providers.md](checkin-providers.md) | 自动签到提供方契约（Qoder / 豆包 / WorkBuddy）、Hub/路由/CLI、前端注册表与新提供方接入清单 | 新增签到平台或排查签到中心鉴权/路由/页签扩展 |
| [checkin-scheduling.md](checkin-scheduling.md) | 多平台签到调度（Qoder 10:00 / 豆包与 WorkBuddy 00:00）、通用调度器与签到池/账号池边界 | 调整换日/执行时刻、退避策略或确认各平台调度归属 |
| [configuration.md](configuration.md) | 配置目录、数据文件、网关配置、环境变量与 systemd 部署 | 部署、迁移或调整网关参数 |
| [container.md](container.md) | 单镜像容器部署：`/data` 与 `/cache` 布局、`/healthz` `/readyz`、扫码/设备身份、配置迁移、systemd 切换与回滚 | 用 Docker/Compose 部署、迁移旧配置或做容器验收 |
| [gateway-protocol.md](gateway-protocol.md) | 三协议网关端点、SSE 事件、工具调用桥、模型目录与客户端接入 | 接入 OpenAI / Anthropic SDK、Codex 或排查协议差异 |
| [cli.md](cli.md) | `dcd` CLI 完整命令参考 | 使用命令行初始化、管理账号、密钥与配置 |
| [cloud-dispatch.md](cloud-dispatch.md) | 云工作任务派单（`dcd` / `doubao-ext`） | 向已登录账号下的在线设备派发云任务 |
| [known-limitations.md](known-limitations.md) | 当前能力边界、风控冷却语义与已知限制 | 评估适用范围或排查预期外行为 |
| [desktop-client-adapters.md](desktop-client-adapters.md) | **桌面客户端适配器（Windows / macOS）**：版本矩阵、surface/通道/接口映射、动态画像与同步清单、升级 Runbook、验证状态与未验证项 | 维护 Windows/Mac 官方客户端适配、升级客户端版本或排查桌面 Samantha 通道 |
| [client-version-sensing.md](client-version-sensing.md) | **跨端客户端版本态势（iOS / Android / Windows / macOS）**：统一 version schema、四端采集口径、基线、漂移检测、`versions:status` / `check:version` 与管理后台概览；P3 升级验证闭环（生命周期账本、证据验收、准入与回滚，`versions:upgrade`） | 新客户端版本发布、版本漂移排查、更新基线、验收晋升或回滚版本 |
| [client-profile-packs.md](client-profile-packs.md) | **客户端画像包（Client Profile Pack）**：同一 surface 多版本共存、能力矩阵（如 `context_length` 256k/1m）、公开指纹、配置目录热加载、active 切换、key 分桶灰度、失效回退与回滚；CLI `packs` 与管理后台接口/面板 | 新增客户端版本画像、灰度切版、回退/回滚或排查请求实际使用的版本与指纹 |

## 移动端文档的权威来源

移动端离线签名相关结论按以下优先级引用，避免在多个文档里维护互相漂移的数字：

1. **当前支持矩阵与验证等级**：以 [`mobile-offline-overview.md`](mobile-offline-overview.md) 为准；
2. **版本升级规则与 manifest / 会话包兼容策略**：以 [`mobile-versioning.md`](mobile-versioning.md) 为准；
3. **平台算法与配置细节**：分别以 [`android-dynamic-signer.md`](android-dynamic-signer.md)、[`android-chacha20-16.2.0.md`](android-chacha20-16.2.0.md) 和 [`ios-grace-16.2.1.md`](ios-grace-16.2.1.md) 为准；
4. **Android manifest 机器可读契约**：[`scripts/android-dynamic-manifest.schema.json`](../scripts/android-dynamic-manifest.schema.json)，占位符模板见 [`scripts/android-dynamic-manifest.example.json`](../scripts/android-dynamic-manifest.example.json)。

## 文档维护规则

- 改签名算法、manifest schema、会话包字段或版本状态时，同步更新对应平台文档、总览矩阵和 [`CHANGELOG.md`](../CHANGELOG.md)。
- 改账号池线路（`accounts.json` / `account-routes.mjs`）、路由策略/冷却、签到判断/脱机签名或调度退避时，同步更新 [`account-routing-and-checkin.md`](account-routing-and-checkin.md) 与 [`README.md`](../README.md)；必须真实发请求验证分流，并运行 `test/cloud-account-usage.test.mjs`、`test/cloud-checkin-scheduler.test.mjs` 等相关测试。签到保持纯 HTTP 脱机签名，不引入客户端 CDP 点击、无头浏览器或代理抓包。
- 只写脱敏结论：Cookie、Token、真实 `ee.info`、KDF 密钥、PB 模板、签名输出、真实请求头与设备标识一律不入库；示例值使用 `REPLACE_WITH_*`、`private/...` 或合成测试数据。
- 新增文档需在本索引登记，并使用相对链接；跨文档引用优先指向权威来源，不复制易过期的完整字段表。
- 版本状态只能使用 [`mobile-versioning.md`](mobile-versioning.md) 定义的四档：`verified-live`、`verified-offline`、`experimental`、`unadapted`。没有真实服务端验收证据时不得写 `verified-live`。
- 文档改动的最小验证：`node --test test/cloud-mobile-docs.test.mjs test/cloud-android-dynamic-signer.test.mjs test/cloud-ios-grace.test.mjs`；桌面适配器相关改动至少运行 `node --test test/cloud-desktop-adapters.test.mjs test/cloud-samantha.test.mjs test/cloud-version-drift.test.mjs`。
