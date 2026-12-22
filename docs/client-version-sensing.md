# 跨端客户端版本态势（iOS / Android / Windows / macOS）

> 状态：P0（统一采集器）+ P1（统一版本对象、漂移检测、管理后台概览）+ P2（版本差异影响分析 / 完整态势时间线面板）已实现，2026-12-22。P3（自动升级验证闭环：版本准入 / 自动升级收口）待后续迭代。

## 1. 目标

DCD 依赖官方客户端的版本画像（App 版本、热更新 runtime、Chromium、协议入口、签名方式）来构造账号身份与请求。官方客户端一升级，版本画像就可能滞后。本模块把「版本兼容矩阵 + 版本态势感知」做成跨端基础能力，统一回答：

1. 四端官方客户端当前是什么版本，本机是否已探测到？
2. 与 DCD 已登记基线相比，哪些字段变了（漂移）？
3. 当前验证等级是什么（`live-verified` / `resource-inspected` / `candidate_unverified`）？
4. 管理后台与 CLI 如何查看，新版本应如何进入验证流程？

## 2. 统一 Schema

单端画像：`dcd.client-version/v1`；四端总览：`dcd.client-versions/v1`。

单端画像核心字段（公开元数据，不含 Cookie / device_id / iid / fp / 本机路径）：

| 字段 | 说明 |
| --- | --- |
| `surface` | `mac-client` / `windows-client` / `android` / `ios` |
| `detected` / `source` | 本机是否探测到；来源 `app-manifest`、`info-plist`、`android-manifest`、`mobile-bundle` 或 `baseline` |
| `appVersion` / `build` / `versionCode` | 客户端版本；桌面为 `manifest.json`（Info.plist 兜底）；移动端为 manifest / 会话包 version 字段 |
| `runtimeVersion` / `runtimeSource` | 桌面端生效 worklet runtime（热更新优先于内置）；来源 `hot-update` / `bundled` / `baseline` |
| `bundledRuntimeVersion` / `hotUpdateRuntimeVersion` | 安装包内置与热更新 runtime 分列，便于发现「安装包升级后 hot_fix 被清空」等场景 |
| `chromiumVersion` | 桌面端内核版本（macOS 从 framework `Versions/` 读取，Windows 从 `*.manifest` 读取） |
| `signerProfile` / `signerVersion` | 移动端签名画像（Android `dcd.android-dynamic-profile/v1`、iOS Grace 版本） |
| `protocol` | 协议入口、transport、签名方式 |
| `verification` / `verifiedAt` | 基线验证等级与最近验收日期 |
| `lastVerifiedVersion` / `lastVerifiedAt` | 最近一次真机线上验收的版本与日期 |
| `compatibility` | `verified`（本机探测与已验证基线一致）/ `candidate_unverified`（有漂移或基线未完成实发验收）/ `baseline`（仅基线，本机未探测） |
| `drift` | `{ isDrifted, fields: [{ field, expected, actual, severity }] }` |

## 3. 四端采集口径（P0）

| 端 | 主来源 | 兜底 / 叠加 |
| --- | --- | --- |
| macOS `mac-client` | `Doubao 2.app/Contents/Resources/manifest.json`（`version`、`commitId`、`updateChannel`） | `Contents/Info.plist`（`CFBundleShortVersionString` / `CFBundleVersion`）；`Doubao Browser Framework.framework/Versions/<chromium>/Resources/local_webcontents/apps/entry-main/main.js`；`~/Library/Application Support/Doubao/hot_fix` 与 `gecko_cache` |
| Windows `windows-client` | `%LOCALAPPDATA%/Doubao/Application/app/manifest.json` | `app/*.manifest` 取 Chromium；`local_webcontents/.../entry-main/main.js` 内置；`User Data/gecko_cache/.../entry-main/main.js` 热更新 |
| Android `android` | `DCD_ANDROID_DYNAMIC_MANIFEST`（或 `DCD_ANDROID_MANIFEST`、配置目录 `android-dynamic-manifest.json`、移动端会话包引用的 manifest） | 移动端会话包 `url` 的 `version_name` / `version_code` / `manifest_version_code` 等参数；无本机来源时回退登记基线 |
| iOS `ios` | `DCD_IOS_OFFLINE_PROFILE`（或配置目录 `mobile-ios.json`）中会话 `url` 的 `version_name` / `version_code` / `build_number` / `flow_git_commit_id` | 登记基线（Grace `16.2.1`）；`ipados` 归并到 iOS 版本线 |

重要：macOS 2.41.16 更新时 `hot_fix/` 会被更新器清空，旧逻辑靠 `hot_fix/<version>` 目录名推断 PC 版本会得到空值；现在 PC 版本以安装包 `manifest.json` 为权威来源，不再依赖 `hot_fix` 是否残留。

## 4. 当前基线（2026-12-22）

| 端 | App 版本 | Runtime / 签名 | Chromium | 验证等级 | 备注 |
| --- | --- | --- | --- | --- | --- |
| `mac-client` | `2.41.16` | `3.50.7`（内置 + gecko） | `147.0.7727.149` | `resource-inspected` | 安装包资源已核对；2.41.16 线上实发验收待做，最近真机验收为 `2.41.14`（2026-12-21） |
| `windows-client` | `2.40.20` | `3.50.3`（gecko） | `147.0.7727.149` | `live-verified` | 2026-12-21 线上验收通过 |
| `android` | `16.2.0`（`16020040`） | `dcd.android-dynamic-profile/v1` @ 16.2.0 | — | `verified-live` | 见 `docs/mobile-offline-overview.md` |
| `ios` | `16.2.1` | `ios-grace` @ 16.2.1 | — | `verified-live` | 见 `docs/ios-grace-16.2.1.md` |

基线常量定义在 `src/cloud/client-versions.mjs` 的 `CLIENT_VERSION_BASELINES`；桌面静态缺省画像在 `src/cloud/signer.mjs` 的 `CLIENT_VERSION_DEFAULTS`。新版本完成真机线上验收后，再更新基线与 `verification: 'live-verified'`、`verifiedAt`。

## 5. 漂移检测与命令（P1）

### 5.1 四端版本态势

```bash
npm run versions:status                 # 人类可读摘要
node scripts/client-versions.mjs --json # 机器可读 dcd.client-versions/v1
node scripts/client-versions.mjs --surface mac-client --json
```

输出包含 `summary`（`total` / `detected` / `verified` / `candidateUnverified` / `baselineOnly` / `drifted`）、`drifts`（client 级漂移）与四端 `surfaces`。

### 5.2 账号 + 客户端漂移检测

```bash
npm run check:version -- --client-only  # 无账号配置时仅检查四端客户端画像
npm run check:version                   # 有 accounts.json 时同时检查账号身份漂移
npm run check:version -- --json
```

`detectVersionDrift()` 现在返回：

- `drifts`：账号级漂移（`scope: 'account'`，PC 版本 / UA / Chromium / runtime / channel / teaUuid / fp，以及移动账号版本字段若存在）+ 客户端级漂移（`scope: 'client'`，本机安装版本或同步清单与基线不一致）；
- `clientVersions`：完整的四端版态势总览；
- `runtime` / `runtimes`：仅含 `version` 与 `source`，不再输出本机绝对路径。

客户端级漂移字段示例：

- `appVersion` / `runtimeVersion` / `chromiumVersion` / `build` / `versionCode`：本机探测版本与基线不一致（新版本出现时会自动标为 `candidate_unverified`）；
- `configuredPcVersion` / `configuredRuntimeVersion` / `configuredChromiumVersion` / `configuredChannel`：本机已升级，但同步清单（`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json`）仍是旧版；
- `gatewayRuntimeVersion`：无显式同步清单时，网关解析出的 runtime 与本机版本不一致。

### 5.3 同步清单自动生成

```bash
npm run desktop:sync -- --surface mac-client          # dry-run
npm run desktop:sync -- --surface mac-client --write  # 原子写入并备份旧清单
```

`scripts/desktop-sync-manifest.mjs` 现在从安装包 `manifest.json` 读取 PC 版本，并叠加本机热更新 runtime；如果旧同步清单里的 UA 还是旧版 `SamanthaDoubao/<old>`，会跟随新的 `pc_version` 与 Chromium major 自动刷新，避免「`pc_version` 新、UA 旧」的撕裂。

### 5.4 管理后台

`GET /api/admin/overview` 新增 `clientVersions`（`dcd.client-versions/v1`，无敏感字段与本机路径）与 `clientVersionTimeline`（`dcd.client-version-history/v1`，每端当前版本、待验证版本、活跃账号数、适配耗时、最近事件）。概览页在「桌面客户端适配器」下方新增「跨端版本态势」卡片，展示四端当前版本、待验证版本、活跃账号数、适配耗时、runtime / 签名、协议入口、来源、验证等级、最近事件与漂移字段。只读历史路由：`GET /api/admin/client-versions/history?surface=&limit=`。

## 6. 版本差异影响分析与态势时间线（P2）

### 6.1 字段级 + 协议/参数级 diff

`diffClientVersions(previous, current)` 保持向后兼容：原返回 `{ changed, impact, changes }` 结构不变，`changes` 覆盖 `appVersion`、`build`、`versionCode`、`runtimeVersion`、`chromiumVersion`、`channel`、`signerProfile`、`signerVersion`、`protocol.profile`、`protocol.endpoint`、`protocol.signing`；新增 `protocol` 字段为协议/参数级 diff（`src/cloud/client-version-protocol.mjs`）。

协议锚点来自仓库内真实档案：桌面 query/header/body 键表取自 `protocol.mjs` 的 Samantha 公共参数与 payload 结构，移动端 query 键表取自 `mobile-protocol.mjs` 的真机抓包键表（`ANDROID_QUERY_KEYS` / `IOS_QUERY_KEYS`），桌面 UA 锚点取自 `signer.mjs` 的 `samanthaUserAgentFor`，签名锚点取自版本画像的 `signerProfile` / `signerVersion` / `protocol.signing`。`device_id` / `iid` / `tea_uuid` / `fp` / `web_tab_id` 等账号或进程身份键不进入版本比较。

`protocol` 返回 `{ changed, impact, findings, summary }`，每条 `finding` 带：`area`（`endpoint` / `query` / `body` / `headers` / `signing`）、`kind`（`scalar` / `signer` / `footprint`）、`op`（`added` / `removed` / `changed`）、`key`、`from`、`to`、`severity`。

影响等级口径（`none/low/medium/high`）：

| 变化 | 等级 |
| --- | --- |
| 端点 / transport / 协议 profile / 签名方式 / signer 画像 / signer 版本变化 | `high` |
| query 静态版本锚点（pc_version / runtime_version / chromium_version / channel / version_code / signer_version）值变化；UA 变化；公开头移除 | `medium` |
| query / body / header 档案足迹新增键；公开头新增 | `low` |
| 无差异 | `none` |

顶层 `impact` 为字段级最高等级；`protocol.impact` 为协议级最高等级，二者独立保留。

### 6.2 态势历史 / 时间线持久化

模块：`src/cloud/client-version-history.mjs`。历史文件位于配置目录（`DCD_CONFIG_DIR` 或 `~/.config/doubao-cloud-dispatch`）下的 `client-version-history.json`，原子写入、权限 `0600`、JSON 损坏时回退为空历史不抛错。只存公开版本元数据：`surface` / 事件类型 / `appVersion` / `runtimeVersion` / `signerVersion` / `verification` / 备注；**绝不**写 Cookie、`device_id`、`iid`、`fp`、`tea_uuid`、`web_id`、token/ticket 或本机绝对路径。

事件类型（`HISTORY_EVENT_TYPES`）：

| 类型 | 含义 |
| --- | --- |
| `first_seen` | 本机/概览首次探测到该端某版本 |
| `baseline_registered` | 仅登记基线、本机未探测 |
| `candidate_unverified` | 进入待验证（有漂移或基线未实发验收） |
| `resource_inspected` | 静态资源已核对，待真机线上验收 |
| `live_verified` | 真机线上验收通过 |
| `drift_changed` | 漂移字段发生变化 |

`getVersionTimeline({ env, configDir, accounts, snapshots })` 按端汇总：`currentVersion`（live 快照优先，否则取最近事件版本）、`candidateVersion`（最近进入待验证/漂移、且之后未被 `live_verified` 收口的版本）、`activeAccounts`（`accounts.json` 中按端归并的启用账号计数；网页端 `web-*` 不计入四端，只输出计数不带身份字段）、`adaptationDurationMs` / `adaptationDuration`（当前版本 `first_seen` 或 `baseline_registered` → `live_verified` 的耗时；未验收为 `null`）、`recentEvents`（最近 5 条事件）、`lastEvent`（最近一条事件摘要）。

`recordOverviewEvents(overview)` 在采集后幂等落盘事件（同端同版本同类型不重复追加）；后台概览只读取，不在 GET 轮询里写盘。

### 6.3 CLI 与后台接口

```bash
npm run versions:status    # 四端态势摘要（采集后派生事件入历史）
npm run versions:history    # 时间线：当前版本 / 待验证版本 / 账号数 / 适配耗时 / 最近事件
npm run versions:diff        # 基线 vs 当前快照：字段级 + 协议级差异与影响等级
node scripts/client-versions.mjs diff --surface mac-client --json
```

- `GET /api/admin/overview`：`clientVersionTimeline` 携带上述时间线汇总；
- `GET /api/admin/client-versions/history?surface=&limit=`：只读事件列表（默认 50 条）。

## 7. 升级闭环（约定，P3 落地）

1. 新版本被本机采集器探测到，或人工登记新基线但未实发验收 → `candidate_unverified` + 漂移字段；
2. 静态资源核对（manifest、runtime、协议锚点）→ `resource-inspected`；
3. 真机线上验收通过 → 更新基线 `verification: 'live-verified'`、`verifiedAt`，并同步账号身份/同步清单；
4. 保留旧同步清单备份用于回滚；未验证版本不自动标为已验证。

## 8. 本轮 Mac 2.41.16 实测结论

- `/Applications/Doubao 2.app/Contents/Resources/manifest.json`：`version=2.41.16`、`commitId=e6b3fe72ae0b1e5f8537dcb9085043917e6181ac`；
- 内置 `entry-main/main.js` 与 `gecko_cache` 均为 `3.50.7`；`hot_fix/` 已被更新清空；
- Chromium `147.0.7727.149`；Samantha 端点与公共参数字段仍在本地资源中；
- `npm run versions:status`：macOS 探测到 `2.41.16`、runtime `3.50.7`（`hot-update`）、0 漂移、`candidate_unverified`（`resource-inspected`，待 2.41.16 线上实发验收）；
- `npm run check:version -- --client-only`：0 drift，其余三端本机未探测显示 `baseline`；
- `npm run desktop:sync -- --surface mac-client`：dry-run 生成 `pc_version=2.41.16`、`runtime_version=3.50.7`、UA `... SamanthaDoubao/2.41.16`。