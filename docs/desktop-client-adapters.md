# 桌面客户端适配器（Windows / macOS）

> 状态：实现、线上部署与真机验收已更新（2026-12-21，桌面端适配器迭代轮）。Windows 2.40.20 / runtime 3.50.3 已完成**真实官方客户端登录态 + 真实设备标识**的 Samantha 线上聊天验收（HTTP 200、`ok=true`、输出“正常”）。
>
> 2026-12-26 更新：客户端再次升级，基线对齐 **Mac 2.42.12**（`Doubao 2.app`，bundle `com.bot.pc.doubao`，内置 `entry-main` / `entry-chat-app` runtime **3.51.3**，Chromium 147.0.7727.149）与 **Windows 2.41.16**（内置 `entry-main` runtime **3.50.7**，Chromium 147.0.7727.149）。新版本当前为安装包资源核对 `resource-inspected`；上次真机线上实发验收版本为 Mac 2.41.16 / Windows 2.40.20。旧 gecko 缓存 3.51.2 不得覆盖 Mac 内置 3.51.3。跨端版本对象、四端采集口径与漂移检测见 [`client-version-sensing.md`](client-version-sensing.md)。

本文档说明 `doubao-cloud-dispatch` 如何把 **Windows 官方客户端** 与 **macOS 官方客户端** 统一抽象为可版本迭代、可热更新元数据驱动的桌面适配器，并记录当前版本证据、升级流程、兼容边界与未验证项。

## 1. 范围与目标

- **目标**：同一个账号池网关在不改业务代码的前提下，按账号绑定的登录端（`surface`）选择正确的客户端身份、通道、普通聊天协议接口与版本画像；新客户端发布或热更新 `<runtime>` 变化时，优先通过版本元数据与同步清单完成迁移。
- **覆盖对象**：
  - `windows-client`：豆包 Windows 官方客户端（当前核对版本 `2.41.16`，2026-12-26 更新）。
  - `mac-client`：豆包 macOS 官方客户端（`Doubao 2.app`，当前核对版本 `2.42.12`，2026-12-26 更新）。
- **不在范围**：网页版（`web-*`）、旧 `desktop` legacy 工作模式（无独立账号身份时仍保留现有 `/chat/completion` + `a_bogus` 路径）、移动端 iOS/Android（见 [`mobile-offline-overview.md`](mobile-offline-overview.md)；跨端版本态势见 [`client-version-sensing.md`](client-version-sensing.md)）。

## 2. 当前版本矩阵（2026-12-26 核对）

| 项目 | Windows 官方客户端 | macOS 官方客户端 |
| --- | --- | --- |
| 登录端 `surface` | `windows-client` | `mac-client` |
| 账号 profile | `desktop` | `mac` |
| 安装版本 `pc_version` | `2.41.16` | `2.42.12`（`/Applications/Doubao 2.app`，bundle `com.bot.pc.doubao`；另有旧 `Doubao.app 2.38.30` 不作为主来源） |
| 内核 `chromium_version` | `147.0.7727.149` | `147.0.7727.149` |
| 安装包内置 entry-main runtime | `3.50.7` | `3.51.3` |
| 热更新 entry-main runtime（核对时） | `3.50.7`（内置；无更高热更新） | `3.51.3`（内置；旧 gecko 缓存 `3.51.2` 已低于内置，不覆盖） |
| 热更新包 manifest version（核对时） | — | 旧 gecko 缓存 manifest `1.0.13.2640`（runtime `3.51.2`，不覆盖内置 `3.51.3`） |
| 默认 `channel` 基线 | `win`（已被真机身份线上请求接受；官方客户端逐字节抓包待补） | `mac_official` |
| 客户端 UA 基线 | `... Windows NT 10.0 ... Chrome/147.0.0.0 ... SamanthaDoubao/2.41.16` | `... Macintosh; Intel Mac OS X 10_15_7 ... Chrome/147.0.0.0 ... SamanthaDoubao/2.42.12` |
| 普通聊天通道 / transport | `win:samantha` / `samantha` | `mac:samantha` / `samantha` |
| 普通聊天接口 | `POST /samantha/chat/completion` | `POST /samantha/chat/completion` |
| 普通聊天签名 | 不追加 `a_bogus`（与 Samantha 页面请求一致） | 不追加 `a_bogus`（实机抓包请求） |
| 传统 legacy 路径（未绑定身份的 `profile=desktop`） | `desktop:work` → `POST /chat/completion` + `a_bogus` | 不适用 |
| 当前验证等级 | `resource-inspected`（2026-12-26 安装包资源核对；上次真机线上验收为 2.40.20 / 2026-12-21） | `resource-inspected`（2026-12-26 安装包资源核对；上次真机线上验收为 2.41.16 / 2026-12-22） |

### 2.1 资源证据（只读）

- **Windows（本机 `%LOCALAPPDATA%\\Doubao`）**
  - `Application\\app\\manifest.json`：`version=2.40.20`。
  - `Application\\app\\147.0.7727.149.manifest`：Chromium `147.0.7727.149`。
  - `Application\\app\\local_webcontents\\apps\\entry-main\\main.js`：`web_package_version:"3.49.14"`、`runtime_version:()=>"3.49.14"`。
  - `User Data\\gecko_cache\\...\\desktop2_web_resource\\..._unzip\\cn\\apps\\entry-main\\main.js`：`web_package_version:"3.50.3"`、`runtime_version:()=>"3.50.3"`；同目录 `manifest.json` 的更新包 version 为 `1.0.12.5243`。
  - 客户端资源中存在 `/samantha/chat/completion`（`local_webcontents\\extensions\\ai-views\\static\\js\\*.js`、`local_webcontents\\biz\\ahalets\\doubao\\worklet\\doubao_omni_sdk_main.js` 等）与 `/chat/completion` 路由表；entry-main 中构造 `samantha_web:1`、`use-olympus-account:1`、`client_platform:pc_client`、`pc_version/doubao_pc_version`、`runtime_version`、`chromium_version`、`channel`、`fp=verify_<device_id>` 等公共参数。
- **macOS（`/Applications/Doubao 2.app` 与 `~/Library/Application Support/Doubao`）**
  - App 版本 `2.41.16`（`Contents/Resources/manifest.json`，commitId `e6b3fe72…`）；内置 `.../Doubao Browser Framework.framework/Versions/147.0.7727.149/Resources/local_webcontents/apps/entry-main/main.js` 为 `3.50.7`。
  - 2026-12-22 15:17 `gecko_cache/.../desktop2_web_resource/7721982768682385417_unzip/cn/apps/entry-main/main.js` 热更新到 `3.51.0`；`hot_fix/2.41.16/desktop2_web_resource/1.0.13.352/apps/entry-main/main.js` 同为 `3.51.0`。
  - 2.41.14 时期证据（历史）：内置 `3.50.6`，`hot_fix/2.41.14/.../1.0.12.9127` 与 gecko 为 `3.50.7`。
  - 旧 `flow_web_entries` 的 `2.22.3` 仍只作为 legacy 兜底，不承载当前 `chrome://doubao-chat/chat` worklet。

> 以上证据来自只读文件检查；具体绝对路径随安装目录与用户 Profile 变化，代码按候选路径自动发现，不写死本机路径。

### 2.2 真实线上验收记录（2026-12-21）

验收方法：在两端官方客户端本机读取真实 Profile Cookie 与 `sdk_storage/common.db` 中的 `device_id` / `install_id`，经 `freshClientIdentity(surface)` 生成与实机一致的账号身份，由本仓库 `dispatch({ useSamanthaChat: true, clientProfile, accountIdentity })` 直连 `POST /samantha/chat/completion`，请求文本“只回复两个字：正常”。Cookie、`device_id`、`iid` 等敏感值只保存在本机私有文件（`0600`），不进入仓库、日志或文档。

| 项目 | Windows 验收结果 | macOS 验收结果 |
| --- | --- | --- |
| 客户端与设备口径 | Windows 3080 本机官方客户端，`pc=2.40.20`、`channel=win` | MacBook Pro 本机 `Doubao 2.app`，`pc=2.41.14`、`channel=mac_official` |
| runtime 版本与来源 | `3.50.3`，`hot-update` | `3.50.7`，`hot-update`（由实际 `hot_fix/2.41.14/desktop2_web_resource/1.0.12.9127/apps/entry-main/main.js` 自动解析） |
| 请求通道 / transport | `/samantha/chat/completion` / `samantha`，不签 `a_bogus` | `/samantha/chat/completion` / `samantha`，不签 `a_bogus` |
| 响应结果 | `ok=true`，文本 `正常`，`finishReason=stop`，约 1.4s | `ok=true`，文本 `正常`，`finishReason=stop`，约 1.95s |
| 会话字段 | `conversationId` 为空，`localConversationId` 存在 | `conversationId` 为空，`localConversationId` 存在 |

补充说明：

- 2026-12-22 Mac 2.41.16 复验（同一方法，真实客户端登录态 + 设备标识）：
  - `2.41.16 / runtime 3.50.7`（gecko 热更新前）：HTTP 200、`ok=true`、文本 `正常`、`transport=samantha`、约 1640ms；
  - `2.41.16 / runtime 3.51.0`（15:17 gecko 热更新后）：HTTP 200、`ok=true`、文本 `正常`、`transport=samantha`、约 1413ms，identity 与 query 的 `runtime_version` 均为 `3.51.0`。取证：`../new-chat-22/mac_24116_3507_live_result.json`、`../new-chat-22/mac_24116_35100_live_result.json`。
- 上述验收证明：当前两端的安装版本、runtime 3.50.3 / 3.50.7 / 3.51.0、`channel`、UA 与 `freshClientIdentity` 生成的设备口径能被线上 `/samantha/chat/completion` 接受并返回正常文本；不是仅做静态资源核对。
- Windows 与 macOS 的验收均使用**官方客户端本机真实登录态与真实设备标识**，但并非对官方客户端网络流量做 MITM 抓包，因此不宣称 Header 顺序、未显式字段等逐字节完全一致（见第 5 节）。
- 贾维斯生产网关（`/data/opt/doubao-cloud-dispatch`）已合并桌面适配器分支并部署：Mac/Windows 按端清单分别为 `3.50.7` / `3.50.3`，3 个 Mac 账号身份已回填 `2.41.14 / 3.50.7`，`check:version` 为 `0 drift`，部署目录定向测试 `46/46` 通过；后续含 QR 回归测试 `49/49` 通过。
- 生产网关 Mac 账号池复测：共享出口下的 Mac 账号曾遇到上游 `710022004`（`rate limited ... semantic_reasoning`），冷却后重试 `acc_2ec16ff390` 成功返回 `ok=true`、文本“正常”、`transport=samantha`、runtime `3.50.7` 来源 `hot-update`、`localConversationId` 存在，约 1.87 秒。说明 `710022004` 属于账号/出口侧临时风控可用性问题，冷却后可恢复，与适配器请求形态无关；Windows 账号尚未导入生产网关账号池，避免跨主机明文搬运 Cookie。

## 3. 架构与请求路由

```text
账号 identity.surface
  ├─ windows-client ──► channel win:samantha  ──► transport samantha ──► POST /samantha/chat/completion
  │                       (profile=desktop)        （不签 a_bogus）
  ├─ mac-client     ──► channel mac:samantha  ──► transport samantha ──► POST /samantha/chat/completion
  │                       (profile=mac)            （不签 a_bogus）
  └─ 无身份 / 传统 desktop profile ──► channel desktop:work ──► transport work ──► POST /chat/completion + a_bogus
```

关键实现位置：

- `src/cloud/desktop-adapters.mjs`：桌面适配器注册表；输出公开版本矩阵（不包含 Cookie、`device_id`、`iid`、`fp` 或本地绝对路径），供管理后台版本中心使用。
- `src/cloud/samantha-runtime.mjs`：按 `surface` 隔离的版本源码发现、30s 缓存、完整版本画像读取、`web_tab_id` 生成。
- `src/cloud/channels.mjs`：`win:samantha` / `mac:samantha` 通道归一化、接口与 transport 映射。
- `src/cloud/protocol.mjs`：`buildSamanthaQuery` / `buildSamanthaHeaders` 对 Windows 与 macOS 同时读取对应 `surface` 的动态画像并生成平台化 UA-CH / `sec-ch-ua-platform`。
- `src/cloud/identity.mjs`：`freshClientIdentity` / `backfillClientIdentity` 对两端均支持同步画像覆盖；旧账号启动自动回填。
- `src/gateway/cloud.mjs`：绑定 `windows-client` 或 `mac-client` 身份的账号均走 Samantha 普通聊天；传统 `profile=desktop` 无身份账号保持工作模式 legacy。
- `src/cloud/account-request.mjs`：账号元数据查询按 `surface` 返回 `desktop` / `mac` 请求上下文，避免 Windows 账号错误套用 Mac 请求形态。
- `src/cloud/version-drift.mjs`：版本漂移检测按 `surface` 分别计算期望 runtime / 画像。
- `src/admin/http.mjs` + `src/admin/web/panels/desktop-adapters-ui.js`：`GET /api/admin/overview` 返回 `desktopAdapters`，管理后台「版本中心」页通过组件模块挂载「桌面客户端适配器」矩阵（由 Vite 打包进 `/api/admin/ui.js`）。
- `scripts/desktop-client-inventory.mjs`（`npm run desktop:inventory`）：本机只读盘点入口，打印脱敏版本/来源摘要。
- `scripts/desktop-sync-manifest.mjs`（`npm run desktop:sync`）：按端生成/写入同步清单（默认 dry-run，`--write` 原子写入 `0600` 并备份旧清单），不读写任何 Cookie/设备标识。

## 4. 动态版本解析与同步清单

### 4.1 runtime_version 解析顺序

按 `surface` 独立解析（Mac/Windows 不互相污染）：

1. 调用方显式参数 / `DCD_SAMANTHA_RUNTIME_VERSION` 环境变量；
2. `DCD_SAMANTHA_HOTUPDATE_MANIFEST` 显式指定的清单或 entry-main JS；
3. 配置目录的按端同步清单：`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json`；
4. 兼容旧部署的通用清单 `samantha-hotupdate.json`（**只对 Mac 生效**；若 JSON 内带 `surface` 字段则仅匹配对应端）；
5. 本机官方客户端资源自动发现：
   - Mac：`gecko_cache/.../desktop2_web_resource` → `hot_fix/<pcVersion>/desktop2_web_resource` → 安装包内置 `local_webcontents`（默认扫描 `/Applications`，可用 `DCD_MAC_APP_DIR` 覆盖）→ 旧 `flow_web_entries`；
   - Windows：`gecko_cache/.../desktop2_web_resource` → 安装包内置 `Application/app/local_webcontents` → 旧 `flow_web_entries`；
6. 账号身份上记录的 `samanthaRuntimeVersion`；
7. 按端静态兜底：Mac `3.51.0`，Windows `3.50.3`。

### 4.2 同步清单 schema（占位符示例）

```json
{
  "surface": "windows-client",
  "runtime_version": "REPLACE_WITH_ENTRY_MAIN_RUNTIME_VERSION",
  "pc_version": "REPLACE_WITH_CLIENT_VERSION",
  "chromium_version": "REPLACE_WITH_CHROMIUM_VERSION",
  "channel": "REPLACE_WITH_CAPTURED_CHANNEL",
  "user_agent": "REPLACE_WITH_CAPTURED_USER_AGENT"
}
```

- 文件名：`<configDir>/samantha-hotupdate-windows.json` 与 `<configDir>/samantha-hotupdate-mac.json`；`configDir` 默认为 `~/.config/doubao-cloud-dispatch`，可用 `DCD_CONFIG_DIR` 覆盖。
- 仅写公开版本元数据；禁止写 Cookie、Token、`device_id`、`iid`、`fp`、真实设备清单。
- 文件更新有 30s 缓存；身份字段落盘回填在网关重启时执行，`buildSamanthaQuery` / `buildSamanthaHeaders` 在运行中会读取最新画像。升级后按第 6 节 Runbook 执行回填与漂移检查。

### 4.3 一键生成/写入按端清单

```bash
# 在安装官方客户端的机器上：先看将要写入什么（默认 dry-run，不落盘）
npm run desktop:sync -- --surface mac-client
npm run desktop:sync -- --surface windows-client

# 确认后原子写入 $DCD_CONFIG_DIR/samantha-hotupdate-<surface>.json（默认 ~/.config/doubao-cloud-dispatch）
npm run desktop:sync -- --surface mac-client --write

# 在没有客户端的网关机（如 Linux）上，可由运维显式传版本号写入
npm run desktop:sync -- --surface windows-client \
  --pc-version 2.40.20 --runtime-version 3.50.3 --write
```

- 版本来源优先级：命令行显式版本 > 本机官方客户端资源自动发现（Mac hot_fix/gecko > 安装包内置；Windows gecko > 安装包内置）> 报错退出，不回退到静态常量，避免把旧版本写成新清单。
- 输出只含公开版本元数据与 `manifestFile` 文件名，不打印绝对路径、Cookie、`device_id`、`iid`、`fp`。
- `--write` 仅在版本画像实际变化时落盘；已有目标文件会先备份为 `samantha-hotupdate-<surface>.json.bak-<UTC时间戳>`（`0600`），再原子替换目标文件（`0600`）。
- 写入后按第 6 节第 4–6 步重启网关、回填账号身份、跑 `npm run check:version` 与线上验收。

### 4.4 升级验证闭环（P3）

桌面端新版本上线走 `candidate_unverified → resource-inspected → live-verified` 闭环，未验收版本不自动路由：

```bash
npm run versions:upgrade -- detect --surface mac-client      # 登记候选
npm run versions:upgrade -- inspect --surface mac-client --app-version <新版本>
npm run versions:upgrade -- verify --surface mac-client --app-version <新版本> \
  --runtime-version <runtime> --evidence ./verify-<版本>.json   # 真机证据验收
npm run versions:upgrade -- promote --surface mac-client --app-version <新版本> --write
npm run versions:upgrade -- rollback --surface mac-client --app-version <新版本>  # 回滚旧清单
```

- `verify` 必须携带真机验收证据（`ok=true` 且端 / 版本 / runtime 一致），缺证据或不匹配拒绝晋升；`promote` 仅 `live-verified` 可写同步清单；`rollback` 恢复 4.3 保留的 `.bak-<时间戳>` 备份。
- 准入细节、账本结构与开关（`DCD_VERSION_ADMISSION`）见 [`client-version-sensing.md`](client-version-sensing.md) 第 7 节。

## 5. 兼容边界与未验证项（诚实清单）

1. **未做官方客户端抓包逐字节比对**：当前两端都已用真实客户端登录态 + 真实设备标识完成线上请求验收，但没有对官方客户端发出的请求做 MITM 抓包；Header 顺序、Cookie 顺序、未显式列出的可选字段等字节级细节不宣称完全一致。若上游后续收紧校验，应以真实抓包补齐差异。
2. **Windows `channel` 运行值仍建议抓包复核**：`channel=win` 已随真实 Windows 客户端身份被线上接口接受并成功返回；但尚未从运行中的 Windows 官方客户端页面日志/抓包直接确认宿主 `buildChannel` 的实际取值。
3. **query 字段残余差异**：当前 Samantha query 复用与 Mac 对齐的公共字段集合（含 `tea_uuid`、`web_tab_id`）；Windows 3.50.3 资源的 `getCommonParams` 片段未显式列出这两个字段，可能由上层 Flow API/请求管线追加。真实 Windows 抓包字节级比对前，不宣称逐字段完全一致。
4. **签名边界**：Samantha 普通聊天不追加 `a_bogus`；传统 `desktop:work` 仍使用 `bdms` `a_bogus`。Windows 官方身份默认不再进入 legacy 工作模式；若上游需要新的签名/风控头，以实机抓包为准另开适配项。
5. **动态版本仍以清单与资源为准**：Mac `2.41.16 / 3.51.0`（及内置 `3.50.7`）与 Windows `2.40.20 / 3.50.3` 已通过真实线上请求验证；客户端再次热更新后，必须按第 6 节 Runbook 更新按端清单或重启让资源自动发现生效，并重新跑 `check:version` 与线上验收。静态兜底只用于资源缺失时的保守回退，不代表最新线上版本。
6. **多账号/多端共存**：同一网关同时挂 Mac 与 Windows 账号时，必须分别维护按端清单；不要把 Mac 的 `samantha-hotupdate.json` 复制成 Windows 清单，也不要把同一套 Cookie 在不同 `surface` 间复用。
7. **生产账号池的可用性与导入边界**：真机直连验收通过不等于生产网关账号池随时可用；共享出口下的账号可能被上游临时限流/风控（如 `710022004`），需要冷却、换账号或独立出口（Mac 账号已实测冷却后恢复成功）。Windows 真机账号目前未导入贾维斯账号池；导入前应设计安全导入流程（私有文件 `0600`、不跨公共通道传递），并避免与已有账号重复绑定导致设备冲突。

## 7. 管理后台与安全边界

- 管理后台 → 版本中心 → 「桌面客户端适配器」卡片展示：平台/登录端、`profile`、通道/transport、普通聊天接口、生效版本画像（`pc` / `runtime` / `chromium`）、runtime 来源与校验状态。
- 后台 API `GET /api/admin/overview` 的 `desktopAdapters` 只包含公开版本元数据；不返回任何 Cookie、`device_id`、`iid`、`fp`、`web_id`、`tea_uuid` 或本地绝对路径。
- 本机 `desktop:inventory` 命令输出同样不包含上述凭据或设备标识。

## 8. 相关文档

- [`SAMANTHA-REQUEST-ALIGNMENT-20261221.md`](SAMANTHA-REQUEST-ALIGNMENT-20261221.md)：Mac 2.41.14 请求对齐历史证据与未验证项。
- [`AUDIT-20261221-LEGACY-REQUESTS.md`](AUDIT-20261221-LEGACY-REQUESTS.md)：旧请求清理与端状态快照。
- [`README.md`](../README.md) 与 [`docs/README.md`](README.md)：项目概览与文档索引。
