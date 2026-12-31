# 跨端客户端版本态势（iOS / Android / Windows / macOS）

> 状态：P0（统一采集器）+ P1（统一版本对象、漂移检测、管理后台版本中心）+ P2（版本差异影响分析 / 完整态势时间线面板）+ P3（升级流程自动化 / 升级验证闭环）已实现，2026-12-22；P4（客户端画像包 Client Profile Pack：多版本共存、能力矩阵、指纹、热加载、灰度、回退/回滚）已实现，2026-12-31，见 [client-profile-packs.md](client-profile-packs.md)。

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
| iOS `ios` | 账号线路 `routes[].offlineFile` 指向的独立会话包（主账号为 `mobile-ios.json`，备用账号为 `mobile-ios-<suffix>.json`；单账号可用 `DCD_IOS_OFFLINE_PROFILE` 覆盖）中 `url` 的 `version_name` / `version_code` / `build_number` / `flow_git_commit_id` | 登记基线（Grace `16.2.1`）；`ipados` 归并到 iOS 版本线；多账号读取各自线路包，不能用主账号包代替 |

重要：macOS 2.41.16 更新时 `hot_fix/` 会被更新器清空，旧逻辑靠 `hot_fix/<version>` 目录名推断 PC 版本会得到空值；现在 PC 版本以安装包 `manifest.json` 为权威来源，不再依赖 `hot_fix` 是否残留。

## 4. 当前基线（2026-12-26）

| 端 | App 版本 | Runtime / 签名 | Chromium | 验证等级 | 备注 |
| --- | --- | --- | --- | --- | --- |
| `mac-client` | `2.42.12` | `3.51.3`（安装包内置 `entry-main` / `entry-chat-app`；旧 gecko 缓存 3.51.2 不覆盖） | `147.0.7727.149` | `resource-inspected` | 2026-12-26 安装包资源核对；上次真机线上验收版本为 `2.41.16`（2026-12-22） |
| `windows-client` | `2.41.16` | `3.50.7`（安装包内置） | `147.0.7727.149` | `resource-inspected` | 2026-12-26 安装包资源核对；上次真机线上验收版本为 `2.40.20`（2026-12-21） |
| `android` | `16.2.0`（`16020040`） | `dcd.android-dynamic-profile/v1` @ 16.2.0 | — | `verified-live` | 见 `docs/mobile-offline-overview.md` |
| `ios` | `16.2.1` | `ios-grace` @ 16.2.1 | — | `verified-live` | 见 `docs/ios-grace-16.2.1.md` |

基线常量定义在 `src/cloud/client-version-baselines.mjs` 的 `CLIENT_VERSION_BASELINES`（`client-versions.mjs` 继续 re-export）；桌面静态缺省画像在 `src/cloud/signer.mjs` 的 `CLIENT_VERSION_DEFAULTS`。2026-12-31 起基线由 **客户端画像包（Client Profile Pack）** 承载：每个 surface 的内置基线是一个 `supported` pack，可在配置目录 `client-packs/` 添加多版本 pack、切换 `active.json` 指针、灰度或回滚，无需重启；可选的 `routes[].clientPack` 可让单条账号线路固定使用指定版本画像。详见 [client-profile-packs.md](client-profile-packs.md)。注意：安装包内置 runtime 高于本机遗留 `gecko`/`hot_fix` 缓存时，以安装包内置为准。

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

`GET /api/admin/overview` 新增 `clientVersions`（`dcd.client-versions/v1`，无敏感字段与本机路径）与 `clientVersionTimeline`（`dcd.client-version-history/v1`，每端当前版本、待验证版本、活跃账号数、适配耗时、最近事件）；每个 surface 快照带 `clientPack`（当前生效 pack、指纹与 selection），总览带 `clientProfilePacks` 目录。管理后台「版本中心」页展示「桌面客户端适配器」「跨端版本态势」卡片（四端当前版本、待验证版本、活跃账号数、适配耗时、runtime / 签名、协议入口、来源、验证等级、最近事件与漂移字段）及「客户端画像包」「版本巡检」面板。只读历史路由：`GET /api/admin/client-versions/history?surface=&limit=`；画像包路由：`GET /api/admin/client-packs`、`POST /api/admin/client-packs/activate|canary|rollback`。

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

## 7. 升级验证闭环（P3，已实现）

### 7.1 状态机

每个 `surface` 的每个客户端版本在生命周期账本中独立流转：

```
candidate_unverified ──inspect──▶ resource-inspected ──verify(证据)──▶ live-verified
        ▲                            │                                  │
        └───────────── retry ────────┴────────────── rollback ────────┘
                                                                rolled_back
```

- `candidate_unverified`：采集器探测到与基线不一致 / 未知版本，自动登记并留事件；
- `resource-inspected`：静态资源核对完成（manifest、runtime、协议锚点）；
- `live-verified`：真机线上验收通过，附带验收证据；
- `rolled_back`：已回滚到旧清单；重新验收后可重新登记为 `candidate_unverified`。

未达 `live-verified` 的版本不允许自动路由（见 7.5）。

### 7.2 账本结构

账本文件：配置目录下 `client-version-lifecycle.json`（目录解析：`XDG_CONFIG_HOME/doubao-cloud-dispatch` → `DCD_CONFIG_DIR` → `~/.config/doubao-cloud-dispatch`）。原子写入（临时文件 + rename，`0600`）；文件缺失 / JSON 损坏时按空账本容错处理，不阻断采集与请求。

单条记录只存公开版本元数据，不含 Cookie、`device_id`、`iid`、`fp`、本机绝对路径：

```json
{
  "schema": "dcd.client-version-lifecycle/v1",
  "updatedAt": "2026-12-22T08:00:00.000Z",
  "records": {
    "mac-client:2.41.17": {
      "surface": "mac-client",
      "appVersion": "2.41.17",
      "runtimeVersion": "3.50.8",
      "chromiumVersion": "147.0.7727.150",
      "signerProfile": "samantha",
      "state": "live-verified",
      "registeredAt": "2026-12-22T07:00:00.000Z",
      "lastSeenAt": "2026-12-22T08:00:00.000Z",
      "verifiedAt": "2026-12-22T08:00:00.000Z",
      "promotedAt": "2026-12-22T08:05:00.000Z",
      "rolledBackAt": "",
      "evidence": {
        "ok": true,
        "surface": "mac-client",
        "appVersion": "2.41.17",
        "runtimeVersion": "3.50.8",
        "source": "live",
        "note": "真机线上验收通过",
        "verifiedAt": "2026-12-22T08:00:00.000Z"
      },
      "events": [
        { "at": "2026-12-22T07:00:00.000Z", "type": "registered", "detail": "source=overview" },
        { "at": "2026-12-22T07:30:00.000Z", "type": "transition:resource-inspected", "detail": "resource-inspected" },
        { "at": "2026-12-22T08:00:00.000Z", "type": "transition:live-verified", "detail": "evidence=live" }
      ]
    }
  }
}
```

采集器（`getClientVersionOverview`）探测到漂移 / 未验收新版本时自动登记 `candidate_unverified` 并写入 `registered` 事件；账本不可写不阻断态势采集。

### 7.3 CLI（`npm run versions:upgrade`）

脚本：[`scripts/version-upgrade.mjs`](../scripts/version-upgrade.mjs)，所有子命令支持 `--json`；退出码 `0` 成功、`1` 前置条件 / 证据拒绝、`2` 参数错误。

| 命令 | 作用 | 前置条件 |
| --- | --- | --- |
| `status` | 各端当前版本 / runtime / 账本状态 / 可否路由 | — |
| `detect` | 读取本机画像，把探测到的新版本登记为候选 | — |
| `inspect` | 资源核对后 `candidate_unverified → resource-inspected` | 记录为 `candidate_unverified` |
| `verify --surface S --app-version V [--runtime-version R] --evidence FILE` | 证据驱动验收，切 `live-verified` | 记录为 `resource-inspected`；证据校验通过 |
| `promote --surface S --app-version V [--runtime-version R] [--write]` | 已验收版本切基线 / 同步清单（复用 `desktop:sync` 逻辑；缺省 dry-run） | 记录为 `live-verified` |
| `rollback --surface S --app-version V [--backup FILE]` | 恢复旧同步清单备份并标记 `rolled_back` | 存在可用备份 |
| `backups` | 列出桌面端可回滚的同步清单备份 | — |

示例：

```bash
npm run versions:upgrade -- status --json
npm run versions:upgrade -- detect --surface mac-client
npm run versions:upgrade -- inspect --surface mac-client --app-version 2.41.17
npm run versions:upgrade -- verify --surface mac-client --app-version 2.41.17 \
  --runtime-version 3.50.8 --evidence ./verify-mac-2.41.17.json
npm run versions:upgrade -- promote --surface mac-client --app-version 2.41.17 --write
npm run versions:upgrade -- rollback --surface mac-client --app-version 2.41.17
```

### 7.4 验收证据（verify 必须证据驱动）

`--evidence` 指向真机线上验收结果 JSON，约定字段：

```json
{
  "ok": true,
  "surface": "mac-client",
  "appVersion": "2.41.17",
  "runtimeVersion": "3.50.8",
  "chromiumVersion": "147.0.7727.150",
  "source": "live",
  "note": "线上聊天返回 ok=true",
  "verifiedAt": "2026-12-22T08:00:00.000Z"
}
```

校验规则（任一不满足即拒绝、非零退出，绝不冒充 `live-verified`）：`ok === true`；`surface` 一致；`appVersion` 一致；证据 `runtimeVersion` 与目标版本一致（两者都非空时）。也接受真机实发验收结果 JSON 的字段别名：`pcVersion` / `app_version` 视同 `appVersion`，`samanthaRuntimeVersion` / `runtime_version` 视同 `runtimeVersion`，`chromium` 视同 `chromiumVersion`（2026-12-22 Mac 2.41.16 的真实结果 JSON 已走通 `detect → inspect → verify`）。缺文件 / 损坏 / `ok=false` / 端或版本 / runtime 不一致分别对应 `evidence-missing`、`evidence-ok-false`、`evidence-surface-mismatch`、`evidence-app-version-mismatch`、`evidence-runtime-mismatch`。

### 7.5 网关准入规则

请求派单路径（`dispatch`）在版本解析附近做保守准入判断（`src/cloud/version-lifecycle.mjs` 的 `checkVersionAdmission`）：

| 情形 | 结论 |
| --- | --- |
| 账本缺失 / 损坏 | 放行（`ledger-missing`，向后兼容） |
| 账本存在但无该端 + 版本记录 | 放行（`record-unknown`，历史版本不破坏现有行为） |
| 记录 `live-verified` | 放行 |
| 记录 `candidate_unverified` / `resource-inspected` / `rolled_back` | 拒绝，错误码 `version_not_verified` |
| 记录 runtime 与请求 runtime 不一致 | 拒绝，`runtime-mismatch` |

开关：`DCD_VERSION_ADMISSION=off`（`0/false/no/disabled`）关闭准入判断，全部放行；默认开启。现有生产 `live-verified` 基线（如 Windows `2.40.20`、Mac `2.41.16`）在账本无记录时按 `record-unknown` 放行，不受影响。

### 7.6 回滚

- 同步清单备份由 `desktop:sync --write` 在覆盖旧清单时自动保留：`samantha-hotupdate-<mac|windows>.json.bak-<UTC时间戳>`（`0600`）。
- `rollback` 缺省取最新备份恢复到当前清单；`--backup FILE` 指定备份。恢复后账本记录标记 `rolled_back`，该版本不再自动路由。
- 回滚后若要重新上线，需重新 `detect → inspect → verify` 走完闭环。

## 8. 本轮 Mac 2.41.16 实测结论（2026-12-22）

- `/Applications/Doubao 2.app/Contents/Resources/manifest.json`：`version=2.41.16`、`commitId=e6b3fe72ae0b1e5f8537dcb9085043917e6181ac`；
- 安装包内置 `entry-main/main.js` 为 `3.50.7`；15:17 官方客户端 gecko 热更新到 `3.51.0`（随后落地的 `hot_fix/2.41.16/desktop2_web_resource/1.0.13.352` entry-main 同为 `3.51.0`）；
- Chromium `147.0.7727.149`；Samantha 端点与公共参数字段仍在本地资源中；
- 真机线上实发验收（MacBook Pro 真实登录态 + 设备标识，`useSamanthaChat: true`，见 `../new-chat-22/mac_24116_3507_live_result.json` 与 `mac_24116_35100_live_result.json`）：
  - `2.41.16 / runtime 3.50.7`：HTTP 200、`ok=true`、文本 `正常`、`transport=samantha`、约 1640ms；
  - `2.41.16 / runtime 3.51.0`（gecko 热更新后）：HTTP 200、`ok=true`、文本 `正常`、`transport=samantha`、约 1413ms，identity 与请求 query 的 `runtime_version` 均为 `3.51.0`；
- `npm run versions:status`：macOS 探测到 `2.41.16`、runtime `3.51.0`（`hot-update`）、0 漂移、`verified`（`live-verified@2026-12-22`）；
- `npm run check:version -- --client-only`：0 drift，其余三端本机未探测显示 `baseline`；
- `npm run desktop:sync -- --surface mac-client`：dry-run 生成 `pc_version=2.41.16`、`runtime_version=3.51.0`、UA `... SamanthaDoubao/2.41.16`。
