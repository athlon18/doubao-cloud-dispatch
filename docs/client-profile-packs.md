# 客户端画像包（Client Profile Pack）

DCD 的跨端客户端适配不能把每个版本写死成一份代码常量。**客户端画像包**把同一登录端（surface）的多个客户端版本做成可共存、可热加载的公开版本画像：每个 pack 声明版本字段、协议入口、能力（例如是否支持 `context_length` 选择及档位）、依赖约束、生命周期状态与公开指纹；请求实际使用哪个 pack 与指纹可以在管理后台、CLI 与返回元数据中核对。

> 实现：`src/cloud/client-profile-pack.mjs`；基线常量：`src/cloud/client-version-baselines.mjs`；与 [`client-version-sensing.md`](client-version-sensing.md)（版本态势/漂移/生命周期账本）配合使用。

## 1. 架构定位

```text
client-packs/ 目录（热加载）
  mac-client/2.42.12.json      ─┐
  mac-client/2.42.13.json      ─┼─▶ 多版本目录（同一 surface 可共存 N 个版本）
  windows-client/2.41.17.json  ─┘
  active.json（active / history / canary 指针）
                    │
                    ▼
        resolveClientProfilePack()
         显式 pack → canary(key 分桶) → active → 内置基线 → 最高可用版本
                    │
        ┌───────────┼────────────────────────────┐
        ▼           ▼                            ▼
  版本态势总览     桌面派发（账号身份副本叠加       管理后台 / CLI / API
  dcd.client-version 版本/UA/runtime/chromium/channel） 目录、指纹、切换、灰度、回滚
```

边界：

- **仅公开版本元数据**：Cookie、`device_id`、`iid`、`fp`、`token`、`ticket` 等凭据不进入 pack，账号身份仍由 `accounts.json` 的 `identity` 独立、按账号私有保存。派发时只把 pack 的版本字段叠加到账号身份副本，设备标识与 Cookie 保持原绑定。
- **同一端多版本共存**：不是每端只保留一个 active 版本；目录会列出全部版本及各自状态/能力/指纹。
- **热加载**：pack 文件与 `active.json` 每次解析时读取，不需要重启网关主进程；文件变更与失效回退立即生效。
- **移动端离线边界**：iOS / Android 的实际离线会话包仍由账号线路 `routes[].offlineFile` 绑定（会话包内含签名模板/登录态）；移动端 pack 用于目录、能力声明与版本对应关系展示，不自动替换离线包文件。新版本离线包仍需按 [`mobile-versioning.md`](mobile-versioning.md) 抓取并验收。

## 2. 目录与文件

配置目录默认为 `~/.config/doubao-cloud-dispatch`（`DCD_CONFIG_DIR` 可覆盖），画像包目录为：

```text
<configDir>/client-packs/
  active.json                    # 原子写入 0600：active 指针、回滚栈、灰度配置
  mac-client/2.42.13.json        # 推荐按 surface 分目录（文件名建议为版本号）
  windows-client/2.41.17.json
  ios/16.4.0.json
  android/16.5.0.json
```

也支持直接放在 `client-packs/*.json`（根目录文件必须自带 `surface`）。`active.json` 与非法 JSON 不会作为 pack 加载；非法/含敏感字段的 pack 会被忽略，并在目录 `warnings` 中给出相对文件名与原因（不回传本机绝对路径）。

### 2.1 Pack 文件字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema` | 可选 | 固定 `dcd.client-profile-pack/v1`；出现其他值拒绝加载 |
| `surface` | 是 | `mac-client` / `windows-client` / `android` / `ios`（`mac`/`windows`/`ipad` 等别名会规范化） |
| `appVersion` | 是 | 版本号（`x.y.z` 或 `x.y.z.w`），pack id 自动生成为 `<surface>@<appVersion>` |
| `state` | 是 | `supported` / `deprecated` / `blocked` |
| `stateReason` | 否 | 状态原因（如“真机验收失败”），展示到目录与错误消息 |
| `build` / `versionCode` / `packageName` | 否 | 构建号/版本代码/包名等公开元数据 |
| `runtimeVersion` / `chromiumVersion` / `channel` / `userAgent` | 否 | 桌面端版本画像与 UA；派发时覆盖请求中的对应字段 |
| `signerProfile` / `signerVersion` | 否 | 移动端签名画像标识（如 `ios-grace` / `16.2.1`） |
| `protocol` | 否 | `{ profile, endpoint, transport, signing }`，缺省继承该 surface 基线 |
| `capabilities` | 否 | 能力表，见 2.2 |
| `requires` | 否 | 依赖约束元数据（如 `{ "minGateway": "0.8.0", "sessionProfile": "ios-grace-16.2.1" }`），随目录输出供选择/审计 |
| `verification` / `verifiedAt` | 否 | 与版本态势一致的验证等级与日期（外部 pack 默认 `candidate_unverified`） |
| `lastVerifiedVersion` / `lastVerifiedAt` | 否 | 最近一次真机线上验收记录 |

禁止字段：顶层出现包含 `cookie` / `token` / `device_id` / `iid` / `fp` / `verify` / `secret` / `password` / `web_id` / `tea_uuid` / `ticket` 等凭据类键时整份 pack 被拒绝；`capabilities` / `requires` 内层也会剔除敏感键。

### 2.2 能力声明（动态数据）

能力是开放对象，值可以是 `true` / `false`，或带 `supported`、`options`、`default` 的对象。例如某个新版本开始支持上下文窗口选择（`256k` / `1m` 档位）：

```json
{
  "schema": "dcd.client-profile-pack/v1",
  "surface": "mac-client",
  "appVersion": "2.42.13",
  "state": "supported",
  "build": "2.42.13",
  "runtimeVersion": "3.51.4",
  "chromiumVersion": "147.0.7727.150",
  "channel": "mac_official",
  "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.42.13",
  "capabilities": {
    "chat_completion": true,
    "streaming": true,
    "samantha_chat": true,
    "context_length": {
      "supported": true,
      "options": ["256k", "1m"],
      "default": "256k"
    }
  },
  "requires": { "minGateway": "0.8.0" },
  "verification": "resource-inspected",
  "verifiedAt": "2026-12-31"
}
```

能力匹配规则：

- 未指定 `capability` 时不按能力过滤；
- `capability` 对应值为 `true` 且未指定 `capabilityValue` → 支持；
- 指定 `capabilityValue`（如 `1m`）→ 必须命中 `options`（大小写不敏感）；无选项列表则返回不支持；
- 对象含 `supported: false` 或 `enabled: false` → 不支持。

这样同一个 surface 下“支持上下文选择的旧版/新版”可以共存：调用方或线路可以用 `capability` 参数解析到能力满足的版本，不会把不支持该能力的版本误选出来。

## 3. 状态、选择、灰度与回退

### 3.1 状态

| 状态 | 自动选择 | 显式选择 | 说明 |
| --- | --- | --- | --- |
| `supported` | 参与 | 允许 | 正常运行版本，也是内建基线状态 |
| `deprecated` | 跳过 | 允许（带提示） | 仍可显式使用/兼容旧账号，但默认回退到 supported |
| `blocked` | 跳过 | 拒绝（`CLIENT_PACK_BLOCKED`） | 验收失败/已失效版本；`active` 或 `canary` 指向它时自动回退 |

### 3.2 选择优先级

`resolveClientProfilePack({ surface, packId, appVersion, capability, capabilityValue, key, env })`：

1. **显式指定**（账号线路 `routes[].clientPack`、账号身份 `clientPack`、请求 `clientPack`/`clientPackId`）：直接匹配 pack；`blocked`/`deprecated`（`allowDeprecated=false`）/能力不满足直接返回结构化错误；
2. **灰度 canary**：`active.json` 中存在该端的 `canary: { packId, percent }` 且调用方提供稳定 `key`（派发默认取 `sessionKey` → `accountId` → 设备 ID → `clientDeviceId` → `conversationId`），按 `sha256(surface:key) % 100 < percent` 确定性分桶；同一 key 稳定命中；`key` 缺失时不参与灰度；灰度目标失效时静默忽略并继续正常选择；
3. **active 指针**：`active.json` 的 `active[surface]` 指向 `supported` 且能力满足的 pack 时生效；
4. **回退与默认**：active 或 canary 指向不可用 pack 时回退到内置基线（或其他最高可用 `supported` 版本），并在 `selection.fallbackReason` 返回 `active_pack_missing` / `active_pack_blocked` / `active_pack_deprecated` / `active_pack_capability_unsupported` 等；没有 active 指针时使用内置基线，基线被外部文件覆盖或标记 blocked 时选最高可用 supported 版本。

解析结果 `selection.mode` 取值：`explicit` / `canary` / `active` / `fallback` / `default`。派发结果与管理后台会返回当前 pack、指纹与 `selection`，用于核对“这次请求实际用的是哪个版本、哪个指纹”。

### 3.3 active / 回滚 / 灰度文件

`active.json`（由 CLI/API 原子写入，`0600`）：

```json
{
  "schema": "dcd.client-profile-active/v1",
  "updatedAt": "2026-12-31T12:00:00.000Z",
  "active": { "mac-client": "mac-client@2.42.13" },
  "history": { "mac-client": ["mac-client@2.42.12"] },
  "canary": { "mac-client": { "packId": "mac-client@2.42.14", "percent": 20 } }
}
```

- `activate` 会把原生效版本压入 `history`（栈，最多保留 20 条），写 `active` 指针；
- `rollback` 从 `history` 弹出最近一个仍为 `supported` 的版本（跳过 blocked/deprecated/不存在的记录），无目标时返回 `CLIENT_PACK_NO_ROLLBACK_TARGET`；
- `canary` 设置百分比灰度；`percent <= 0` 清除该端灰度；
- 直接编辑 pack 文件的状态（如改成 `blocked`）也会在下一次解析时热生效，无需重启。

### 3.4 公开指纹

每个 pack 生成稳定指纹：

```json
{
  "id": "cp_626139746c178227",
  "algorithm": "sha256",
  "components": {
    "surface": "mac-client",
    "appVersion": "2.42.12",
    "build": "2.42.12",
    "versionCode": "",
    "runtimeVersion": "3.51.3",
    "chromiumVersion": "147.0.7727.149",
    "channel": "mac_official",
    "userAgentHash": "<sha256 of UA or empty>",
    "signerProfile": "samantha",
    "signerVersion": "",
    "protocol": { "profile": "mac", "endpoint": "/samantha/chat/completion", "transport": "samantha", "signing": "none (samantha)" },
    "capabilities": { "chat_completion": true, "streaming": true, "samantha_chat": true },
    "requires": {}
  }
}
```

`id = "cp_" + sha256(stableJson(components)).slice(0, 16)`（对象键排序后序列化）。版本字段、UA、协议、能力与依赖任一变化都会生成不同指纹，便于审计“当前到底用的哪份画像”。

## 4. 运行时接入

- **版本态势**：`getClientVersion()` / `getClientVersionOverview()` 以当前解析到（active/fallback/default）的 pack 作为基线视图，快照新增 `clientPack`（id/source/state/selection/fingerprint/capabilities）；总览新增 `clientProfilePacks` 目录。
- **桌面派发**：`dispatch()` 在桌面 surface 存在显式 pack 或 `active.json` 指针时解析 pack，并在账号身份副本上覆盖 `pcVersion` / `runtimeVersion` / `samanthaRuntimeVersion` / `chromiumVersion` / `channel` / `userAgent`；同时显式传入 query 版本字段，避免本机 hot-profile 覆写选中的 pack。设备 `deviceId/iid/fp` 与 Cookie 不变。返回 `res.clientPack = { id, surface, state, source, fingerprint, capabilities, selection }`；`cloudChat` 将结果透传到 `meta.clientPack`。
- **账号线路**：`accounts.json` 的 `routes[]` 支持可选 `clientPack`（例如 `"clientPack": "windows-client@2.41.17"`）或线路 `identity.clientPack`，`resolveAccountRoutes()` 保留该字段；账号池逐线路传给 `cloudChat` → `dispatchWithFallback` → `dispatch`。这允许同一账号不同线路固定使用不同客户端版本画像。
- **账号线路示例**：

```json
{
  "profile": "desktop",
  "enabled": true,
  "clientPack": "windows-client@2.41.17",
  "identity": { "surface": "windows-client", "profile": "desktop", "deviceId": "<private>", "iid": "<private>" }
}
```

显式 pack 不存在/blocked/能力不满足时，派发直接失败并返回 `409` + 错误 code（不会悄悄退回别的版本）；`active` 指针失效属于配置漂移，按 3.2 自动回退并带 `fallbackReason`。

## 5. CLI、后台接口与页面

### 5.1 CLI

```bash
npm run packs -- list                              # 四端目录：active、指纹、全部版本与能力
npm run packs -- list --json --surface mac-client  # 机器可读
npm run packs -- show --surface mac-client         # 当前生效 pack 解析详情 + 指纹
npm run packs -- show --surface mac-client --require-capability context_length --capability-value 1m
npm run packs -- activate mac-client@2.42.13       # 原子切换 active（热生效）
npm run packs -- canary mac-client@2.42.14 --percent 20  # 20% 灰度；--percent 0 清除
npm run packs -- rollback --surface mac-client     # 回滚到历史栈上一个可用版本
```

（等价于 `node scripts/client-packs.mjs ...`；全部命令支持 `--json`，只输出公开元数据。）

### 5.2 管理后台接口（CRUD）

- `GET /api/admin/client-packs?surface=<surface>`：返回 `dcd.client-profile-catalog/v1` 目录（`summary` / `surfaces[].activePackId` / `activeFingerprint` / `canary` / `packs[]` / `warnings`）。
- `POST /api/admin/client-packs`：**新增**外部 pack，body 如 `{ "surface": "mac-client", "appVersion": "2.43.0", "state": "supported", "capabilities": { "context_length": { "supported": true, "options": ["256k", "1m"] } } }`。未提供字段继承该端当前 active/基线 pack 的公开画像；返回 `201`，重复/与内置同 id 返回 `409 CLIENT_PACK_ALREADY_EXISTS`，含凭据字段返回 `400 CLIENT_PACK_FORBIDDEN_FIELD`。
- `PUT /api/admin/client-packs/<packId>`：**更新**已有外部 pack 的版本字段、状态、能力、依赖、UA/协议等；内置 pack 不可改（`409 CLIENT_PACK_BUILTIN_IMMUTABLE`），`surface`/`appVersion` 不可变（`409 CLIENT_PACK_IDENTITY_IMMUTABLE`）。
- `DELETE /api/admin/client-packs/<packId>`：**删除**外部 pack 文件；若 `active`/`canary`/`history` 引用它则自动清理并回落内置基线；内置 pack 不可删。
- `POST /api/admin/client-packs/activate`：body `{ "surface": "mac-client", "packId": "mac-client@2.42.13" }`（`packId` 也可只传版本号，由 `surface` 推断）。
- `POST /api/admin/client-packs/canary`：body `{ "surface": "mac-client", "packId": "mac-client@2.42.14", "percent": 20 }`；`percent: 0` 清除。
- `POST /api/admin/client-packs/rollback`：body `{ "surface": "mac-client" }`。
- `GET /api/admin/overview` 新增 `clientVersionPacks`（同时保留 `clientVersions.clientProfilePacks`）。

管理后台「版本中心」页在「桌面客户端适配器」「跨端版本态势」下方展示「客户端画像包（Client Profile Pack）」面板，按登录端拆成独立卡片：
- 卡片头部显示当前生效版本、指纹、版本数量，以及 `active.json` 来源 / 灰度 / 自动回退提示；
- **历史回滚栈**来自目录接口 `surfaces[].rollbackHistory`（最近上一版在前，含 `id / appVersion / state / source / fingerprintId`），可点击 chip 展开对应历史版本详情；无记录时显示暂无切换记录；
- **版本明细表格**一列一个版本：版本号 + 当前/灰度标记、状态、来源（内置基线/外部文件）、运行时/签名、协议入口、能力标签、指纹、操作（查看详情 / 设为当前 / 灰度 / 编辑 / 删除），内置基线只读；表格采用自适应固定列宽，桌面 1440 宽度下全列及操作列完整可见，窄屏横向滚动；
- 每行「查看详情」展开完整公开画像：版本与文件字段、协议与签名、校验信息、公开指纹、`capabilities` / `requires` JSON、折叠的 userAgent / 指纹组件 / 完整 pack JSON；
- 提供 **新增版本**（分组表单：基本信息、版本与文件、校验信息、协议、请求头与能力 JSON）、**编辑**、**删除**（仅外部 file pack，内置只读）、**设为当前**、**灰度**、**回滚** 按钮，操作完成即热更新面板；错误（重复版本、非法 JSON、凭据字段等）在面板内提示。

## 6. 验证与测试

```bash
node --test test/cloud-client-profile-packs.test.mjs
node --test test/cloud-client-versions.test.mjs test/cloud-version-lifecycle.test.mjs test/cloud-desktop-adapters.test.mjs
npm test
```

`test/cloud-client-profile-packs.test.mjs`（11 项）覆盖：内置四端基线 pack 与指纹、多版本共存与能力过滤、热加载/blocked 回退、灰度分桶/100%/清除/失效忽略、回滚栈、非法与含凭据 pack 隔离、桌面派发版本字段/UA 覆盖与 `meta.clientPack`、CLI 全链路、管理后台 HTTP（鉴权、目录/CRUD/activate/canary/rollback、overview 同源且按 `store.configDir` 读取）、外部 pack CRUD（继承基线、状态/能力更新、指纹变化、删除清理 active/canary/history、内置只读、凭据字段拒绝），以及管理后台面板 DOM 端到端（表格/历史回滚栈/详情展开、点击新增/编辑/删除并落盘真实外部 pack 文件）。
