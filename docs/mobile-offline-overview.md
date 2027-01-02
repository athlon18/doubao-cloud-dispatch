# 移动端离线签名总览（iOS / Android）

本页把 iOS Grace 与 Android 全动态原生签名放在同一套工程视图下：当前支持什么、边界在哪里、请求怎么构造、哪些材料可以入库、什么状态才算“已验证”。平台算法细节仍以各自专题文档为准；版本升级规则见 [`mobile-versioning.md`](mobile-versioning.md)。

> **安全边界**：本仓库只包含算法实现、公开契约、占位符模板与脱敏结论。Cookie、`x-Tt-Token`、`ee.info`、KDF 密钥、`pbTemplateB64`、APK/dex、`libmetasec_ml.so`、bootstrap profile、manifest、真实签名头及真实会话包全部是私有材料，必须保存在本机 `0700` 目录 / `0600` 文件中，不得提交到 Git、日志、聊天或工单。

## 1. 当前版本矩阵

状态定义见 [`mobile-versioning.md`](mobile-versioning.md#2-状态定义)，只允许以下四档：

| 平台 | 目标应用版本 | ABI / 形态 | 签名路径 | 版本驱动方式 | 状态 | 最近验收摘要 |
| --- | --- | --- | --- | --- | --- | --- |
| iOS | Grace `16.2.1` | iPad 抓包会话 / 离线 Node | `pbTemplateB64` + `ticketGuard`：X-Helios / X-Medusa / Grace f13 / PB 动态字段 + X-Argus / X-Ladon / X-Khronos | `IOS_GRACE_VERSION`、`IOS_GRACE_AID=482431`、`IOS_GRACE_F13_VARIANT=12`；每次请求使用私有 PB 模板 | `verified-live` | 独立 Node 进程实发 `/chat/completion` HTTP 200，SSE 正常返回；模板复用已测 9.49h 与 27.66h，24h 整点复测待补 |
| Android | `com.larus.nova` `16.2.0`（`16020040`） | `armeabi-v7a` / Golem + Unicorn 侧车 | 每次请求全新进程执行 `libmetasec_ml.so` 原生初始化与签名 helper，生成七个 `X-*` 头；载荷用 `ee.info` KDF + ChaCha20 | 私有 manifest `dcd.android-dynamic-profile/v1`（库哈希、dex、native、offset、scene、bootstrap） | `verified-live` | `/chat/completion` HTTP 200，响应加密可解密，`finishReason=succeed:completion`；动态七头为 `480/328/52/48/8/8/10` 字节 |
| Android | 其他版本 | — | 需按 Runbook 重新定位锚点 | 尚无 manifest | `unadapted` | 不宣称可用 |
| iOS | 其他版本 | — | 需重新抓取模板并校验 f13/表 | 尚无验证 | `unadapted` | 不宣称可用 |

**不要把“代码能跑”当成“已验证”。** 状态速查：`verified-live`（真实服务端验收通过）、`verified-offline`（仅离线单测/固定向量/隔离动态运行）、`experimental`（实验性研究代码）、`unadapted`（尚无该版本配置与记录）。只有完成 `verified-live` 的真实服务端验收，才能在矩阵中标记为已验证。

## 2. 共同调用面

两个平台都通过 `src/cloud/mobile-offline.mjs` 暴露同一组入口：

```js
import {
  buildMobileOfflineRequestPreview,
  dispatchMobileOffline,
  loadMobileOfflineBundle,
} from './src/cloud/mobile-offline.mjs';

const preview = buildMobileOfflineRequestPreview('ios', bundle, { text: '只回复 OK' });
const result = await dispatchMobileOffline('ios', { text: '只回复 OK' });
```

- `profile`：`ios` 或 `android`。
- 默认会话包位置：`~/.config/doubao-cloud-dispatch/mobile-ios.json`、`mobile-android.json`，可用 `DCD_IOS_OFFLINE_PROFILE` / `DCD_ANDROID_OFFLINE_PROFILE` 或 `DCD_MOBILE_OFFLINE_PROFILE` 覆盖。多账号池不要依赖全局环境变量：每个账号在 `accounts.json` 的 `routes[].offlineFile` 指向自己的会话包（如 `mobile-ios-<accountSuffix>.json`、`mobile-android-<accountSuffix>.json`），由线路解析器按账号加载。
- `config/mobile-android.json`（兼容旧路径 `mobile-android.json`）是共享模板：只保留 KDF 密钥、协议头模板、Android 身份模板（空 uid/deviceId/iid）与原生签名侧车配置，不含 Cookie/`ee.info`/票据；每条账号 Android 线路由 `POST /api/admin/accounts/:id/routes/android`（或管理后台「+ 添加线路」）用账号 Cookie 的 `sessionid` + keyhub 实时握手生成独立会话包 `mobile-android-<suffix>.json`（0600）。
- Android 动态签名 manifest 可由会话包 `android.signer.args` 传入，或设 `DCD_ANDROID_DYNAMIC_MANIFEST`。
- `buildMobileOfflineRequestPreview` 只做本地构造与签名（Android 会调用侧车），不发网络请求；返回值可能含敏感头，禁止直接打印。
- 结构化错误以 `MOBILE_OFFLINE_*` 前缀返回；缺材料、签名失败或 manifest 不匹配时**失败关闭**，不会悄悄退回旧快照路径。

### 2.1 会话包与私有材料

| 材料 | 归属 | 入库？ | 典型位置 |
| --- | --- | --- | --- |
| `mobile-ios.json` / `mobile-android.json` | iOS 共享会话包 / Android 共享模板（KDF、协议头模板、签名侧车配置，不含 Cookie 与票据） | 否 | `~/.config/doubao-cloud-dispatch/`，`0600` |
| `mobile-ios-<accountSuffix>.json` | 备用账号独立 iOS 登录态、Cookie、会话头、会话包字段；禁止复用主账号包 | 否 | `~/.config/doubao-cloud-dispatch/`，`0600`，由 `accounts.json` 的 `routes[].offlineFile` 绑定 |
| `mobile-android-<accountSuffix>.json` | 账号独立 Android 会话包：账号 Cookie/`x-Tt-Token`、随机 `deviceId`/`iid` 重建的 query、keyhub 握手生成的短票 + 长票 `ee.info` 与 `android.autoRefresh` 标记 | 否 | `~/.config/doubao-cloud-dispatch/`，`0600`，由 `accounts.json` 的 `routes[].offlineFile` 绑定 |
| iOS `pbTemplateB64` | Grace PB 模板（209–463 B，含 f12/f13/f14/f17） | 否 | 会话包内，`0600` |
| iOS `ticketGuard.hmacKeyB64` / `tsSignRee` | REE ticket guard 动态材料 | 否 | 会话包内，`0600` |
| Android `android.eeInfo` / `android.kdf` | keyhub 握手生成的 `ee.info` 条目与 16B manager 密钥 | 否 | 账号独立 `mobile-android-<suffix>.json` 内，`0600` |
| Android 动态 manifest | 版本锚点与 bootstrap 路径 | 否 | 私有目录，`0600` |
| `libmetasec_ml.so` / dex / `msb_profile.json` / `msb_init_config.json` | 目标版本原生材料 | 否 | 私有目录，`0600` |
| Golem 可执行文件 / Unicorn 动态库 | 签名执行环境 | 否（仓库不打包第三方二进制） | 部署机私有目录 |

公共仓库里的 `scripts/android-dynamic-manifest.example.json` 只使用 `REPLACE_WITH_*`、`private/...` 与 `0x0` 占位符；真实 manifest 由部署方在本机生成。

### 2.2 多账号池：每账号独立移动端会话包

- 一个账号可以有多条线路（`routes`），按声明顺序尝试（当前生产账号配置为 iOS 移动端通道 → Android 移动端通道 → Mac 官方通道，iOS 可单独停用）；每条线路由 `src/cloud/account-routes.mjs` 展开并独立冷却（`accountId:profile`）。
- 每个账号的 iOS 线路必须有自己独立的 `mobile-ios-<suffix>.json`：`identity.uid`、`device_id` / `iid`、Cookie 与 `x-Tt-Token` 必须属于同一个账号。**禁止把主账号的 `mobile-ios.json` 复制给备用账号，或只替换 Cookie 却沿用主账号的 `x-Tt-Token`。**
- 每个账号的 Android 线路也必须有自己独立的 `mobile-android-<suffix>.json`：生成器读取账号 Cookie 的 `sessionid` 作为 `x-Tt-Token`，为线路随机生成新的 `deviceId`/`iid` 并按新身份重建 query，再向 `keyhub.zijieapi.com/handshake` 发纯协议握手（不携带 Cookie）生成短票（`uid+chat_complet`，type1，3h）与长票（`6a15c5844fffc436`，type2，72h），调用部署机上的原生动态签名侧车；短票过期自动回落长票，`android.autoRefresh` 线路在临近过期（12h 内）或过期时由 `dispatchMobileOffline` 先重新握手并原子写回 0600 文件。禁止把共享模板 `mobile-android.json` 当作账号会话包使用。
- `x-Tt-Token` 必须与当前账号 Cookie 的登录态匹配；文档、日志和后台不输出真实值。
- 多账号环境下，`DCD_IOS_OFFLINE_PROFILE` 只适合单账号脚本；生产账号池以 `accounts.json` 的 `routes[].offlineFile` 为准。
- iOS 离线响应解析兼容顶层 `content.content_block`，并在事件 `text` 为空时回退到 `brief`（`sse.mjs` / `mobile-offline.mjs` / `cloud.mjs` / `account-pool.mjs`）。

完整的线路结构、`balanced` 权重、线路级冷却与排障步骤见 [`account-routing-and-checkin.md`](account-routing-and-checkin.md)。

## 3. 两条签名链路

### 3.1 iOS：模板 + 纯算法重算

```
mobile-ios.json (0600)
  ├─ ticketGuard.hmacKeyB64 / tsSignRee → 动态重算 bd-ticket-guard-client-data
  └─ pbTemplateB64 (209–463 B, 含 f12/f13/f14/f17)
        │
        ▼
mobile-offline.mjs::buildMobileOfflineRequestForUrl
  ├─ 构造 /chat/completion query/body/header
  ├─ 搜索 _rticket 后缀使 Grace f13 命中 variant 12
  ├─ signIosGraceRequest()
  │    ├─ 重写 PB：f12/f17=2T、f13、f14=SM3(raw_query)[:6]，同步 f23.field1，可选随机化 f3
  │    └─ 生成 X-Khronos / X-Helios / X-Medusa / X-Argus / X-Ladon，默认移除旧 X-Gorgon
  └─ dispatch / SSE 解析
```

关键实现：`src/cloud/ios-grace.mjs`、`src/cloud/ios-grace-tables.mjs`、`src/cloud/mobile-protocol.mjs`。详细算法与真实复测见 [`ios-grace-16.2.1.md`](ios-grace-16.2.1.md)。

### 3.2 Android：私有 manifest + 全动态原生侧车

```
mobile-android-<suffix>.json (0600，由账号 Cookie + keyhub 握手生成)
  ├─ headers / identity / query → 账号 Cookie 与独立 deviceId/iid
  ├─ eeInfo（短票 chat_complet type1 + 长票 type2） / kdf → 选择条目并派生 32B 会话密钥
  └─ signer: { command, args, cwd, timeoutMs }（来自共享模板 mobile-android.json）
        │  autoRefresh 线路临近过期时先向 keyhub 重新握手并原子写回 eeInfo
        ▼
mobile-offline.mjs::buildMobileOfflineRequestForUrl
  ├─ 构造 query/body/header，ChaCha20 加密 body，刷新 _rticket / trace / content-length
  ├─ buildAndroidHeaderBlob() → 30 对 header（保留原始 CRLF）
  ├─ runAndroidSigner() → stdin JSON {url, headerBlob, nowMs}
  │      ▼
  │  scripts/android-dynamic-signer-cli.py --manifest <private>/profile.json
  │      ├─ 校验 manifest schema / 文件存在 / 库 SHA-256 / timeout
  │      └─ spawn golem_doubao（全新 Unicorn 进程）
  │             ├─ 加载 libmetasec_ml.so + dex 元数据 + bootstrap profile/initConfig
  │             ├─ 执行 w3.a 初始化序列与原生 frameSign
  │             └─ 调用 manifest.signer.offset 生成七个 X-* 头
  ├─ SSE 响应按字节偏移用同一会话密钥与响应 x-tt-e-p 解密
  └─ dispatch / SSE 解析
```

关键实现：`src/cloud/android-offline.mjs`、`scripts/android-dynamic-signer-cli.py`、`scripts/android-dynamic-manifest.example.json`、`scripts/android-dynamic-manifest.schema.json`。详细流程与错误码见 [`android-dynamic-signer.md`](android-dynamic-signer.md) 与 [`android-chacha20-16.2.0.md`](android-chacha20-16.2.0.md)。

## 4. 验证等级与证据

移动端签名使用四级证据，从低到高：

| 等级 | 名称 | 含义 | 可以得出的结论 |
| --- | --- | --- | --- |
| L0 | 离线单测 | `node --test` 覆盖纯算法、边界校验、契约和错误路径 | 代码契约与边界成立 |
| L1 | 固定向量 | 合成/脱敏向量逐字节匹配 | 算法实现自洽 |
| L2 | 隔离动态运行 | 新进程执行侧车或签名函数，输出七头/签名结构合理 | 签名链在本机可运行 |
| L3 | 真实服务端验收 | 真实 `/chat/completion` 请求返回 HTTP 200、SSE 可解析/解密、`finishReason=succeed:completion` | 可用于 `verified-live` 结论 |

当前已完成的 L3 证据（脱敏摘要）：

- **iOS 16.2.1**：独立 Node 进程、不携带 `X-Gorgon`，真实请求返回 HTTP 200；覆盖模板 9.49h、27.66h 复用与对照请求；专项测试 23 项通过。
- **Android 16.2.0**：动态侧车生成的七头被真实服务端接受，响应加密可解密，SSE 完整，`finishReason=succeed:completion`；`cloud-android-dynamic-signer.test.mjs` 与 `cloud-android-offline.test.mjs` 通过。

原始 cookie、token、请求头、签名输出、`ee.info`、PB 模板、SSE 解密正文只保存在私有备份目录，不在仓库或日志中。

## 5. 已知边界与后续项

- **版本覆盖有限**：只有上表标记 `verified-live` 的版本可以作为生产依据；其他版本按 [`mobile-versioning.md`](mobile-versioning.md) 适配后重新登记。
- **iOS 模板不是无限期承诺**：已验证 27.66h 仍可复用，但 24h 整点复测尚未完成；App 进程重启或模板损坏时应重新抓取会话包。
- **Android 新版本仍有手工定位步骤**：`scripts/android-dynamic-upgrade.py` 已自动化 APK 元数据、库哈希、dex 类闭包对比与候选 manifest 生成，但仍没有自动定位 signer helper offset 的脚本；offset、bootstrap profile/initConfig 与 `ee.info` 会随版本/环境变化，升级时按 Runbook 人工验证并完成真实服务端验收。
- **平台验证范围**：Android Golem + Unicorn 端到端验收在 Windows x64（3080）完成；Linux/macOS 需要按本机调整动态库后缀与路径后重新验证。
- **性能与并发**：Android 每次签名启动独立 Golem 进程，冷启动约 0.5–1 s，不建议在同一进程内并发复用；上层需串行或池化调度。
- **旧快照侧车只作回归对照**：新生产路径应使用动态侧车；自定义 manifest 出错时不会回退到快照，避免把版本不匹配藏起来。

## 6. 推荐阅读顺序

1. [`mobile-versioning.md`](mobile-versioning.md) — 版本状态、manifest 兼容规则与升级/回滚 Runbook；
2. 平台专题：[`ios-grace-16.2.1.md`](ios-grace-16.2.1.md) 或 [`android-dynamic-signer.md`](android-dynamic-signer.md)；
3. Android 载荷与模式：[`android-chacha20-16.2.0.md`](android-chacha20-16.2.0.md)、[`android-chat-mode.md`](android-chat-mode.md)；
4. 测试与发布前检查清单见 [`mobile-versioning.md`](mobile-versioning.md#7-发布与-pr-检查清单)。