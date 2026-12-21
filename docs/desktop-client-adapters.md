# 桌面客户端适配器（Windows / macOS）

> 状态：实现与文档已更新（2026-12-21，桌面端适配器迭代轮）；Mac 基线为历史实机验收，Windows 2.40.20 为**安装包与热更新资源静态核对**，尚未完成真实 Windows 线上聊天验收。

本文档说明 `doubao-cloud-dispatch` 如何把 **Windows 官方客户端** 与 **macOS 官方客户端** 统一抽象为可版本迭代、可热更新元数据驱动的桌面适配器，并记录当前版本证据、升级流程、兼容边界与未验证项。

## 1. 范围与目标

- **目标**：同一个账号池网关在不改业务代码的前提下，按账号绑定的登录端（`surface`）选择正确的客户端身份、通道、普通聊天协议接口与版本画像；新客户端发布或热更新 `<runtime>` 变化时，优先通过版本元数据与同步清单完成迁移。
- **覆盖对象**：
  - `windows-client`：豆包 Windows 官方客户端（当前主机核对版本 `2.40.20`）。
  - `mac-client`：豆包 macOS 官方客户端（`Doubao 2.app`，当前核对版本 `2.41.14`）。
- **不在范围**：网页版（`web-*`）、旧 `desktop` legacy 工作模式（无独立账号身份时仍保留现有 `/chat/completion` + `a_bogus` 路径）、移动端 iOS/Android（见 [`mobile-offline-overview.md`](mobile-offline-overview.md)）。

## 2. 当前版本矩阵（2026-12-21 核对）

| 项目 | Windows 官方客户端 | macOS 官方客户端 |
| --- | --- | --- |
| 登录端 `surface` | `windows-client` | `mac-client` |
| 账号 profile | `desktop` | `mac` |
| 安装版本 `pc_version` | `2.40.20` | `2.41.14`（`/Applications/Doubao 2.app`；另有旧 `Doubao.app 2.38.30` 不作为主来源） |
| 内核 `chromium_version` | `147.0.7727.149` | `147.0.7727.149` |
| 安装包内置 entry-main runtime | `3.49.14` | `3.50.6` |
| 热更新 entry-main runtime（核对时） | `3.50.3` | `3.50.7` |
| 热更新包 manifest version（核对时） | `1.0.12.5243` | `1.0.12.9127`（hot_fix 与 gecko 同版本） |
| 默认 `channel` 基线 | `win`（静态基线，待实机抓包复核） | `mac_official` |
| 客户端 UA 基线 | `... Windows NT 10.0 ... Chrome/147.0.0.0 ... SamanthaDoubao/2.40.20` | `... Macintosh; Intel Mac OS X 10_15_7 ... Chrome/147.0.0.0 ... SamanthaDoubao/2.41.14` |
| 普通聊天通道 / transport | `win:samantha` / `samantha` | `mac:samantha` / `samantha` |
| 普通聊天接口 | `POST /samantha/chat/completion` | `POST /samantha/chat/completion` |
| 普通聊天签名 | 不追加 `a_bogus`（与 Samantha 页面请求一致） | 不追加 `a_bogus`（实机抓包请求） |
| 传统 legacy 路径（未绑定身份的 `profile=desktop`） | `desktop:work` → `POST /chat/completion` + `a_bogus` | 不适用 |
| 当前验证等级 | `resource-inspected`（仅资源静态核对） | `live-verified-baseline`（2.41.14/3.50.6 有历史实机验收；3.50.7 为后续资源检测） |

### 2.1 资源证据（只读）

- **Windows（本机 `%LOCALAPPDATA%\\Doubao`）**
  - `Application\\app\\manifest.json`：`version=2.40.20`。
  - `Application\\app\\147.0.7727.149.manifest`：Chromium `147.0.7727.149`。
  - `Application\\app\\local_webcontents\\apps\\entry-main\\main.js`：`web_package_version:"3.49.14"`、`runtime_version:()=>"3.49.14"`。
  - `User Data\\gecko_cache\\...\\desktop2_web_resource\\..._unzip\\cn\\apps\\entry-main\\main.js`：`web_package_version:"3.50.3"`、`runtime_version:()=>"3.50.3"`；同目录 `manifest.json` 的更新包 version 为 `1.0.12.5243`。
  - 客户端资源中存在 `/samantha/chat/completion`（`local_webcontents\\extensions\\ai-views\\static\\js\\*.js`、`local_webcontents\\biz\\ahalets\\doubao\\worklet\\doubao_omni_sdk_main.js` 等）与 `/chat/completion` 路由表；entry-main 中构造 `samantha_web:1`、`use-olympus-account:1`、`client_platform:pc_client`、`pc_version/doubao_pc_version`、`runtime_version`、`chromium_version`、`channel`、`fp=verify_<device_id>` 等公共参数。
- **macOS（`/Applications/Doubao 2.app` 与 `~/Library/Application Support/Doubao`）**
  - App 版本 `2.41.14`；内置 `.../Doubao Browser Framework.framework/Versions/147.0.7727.149/Resources/local_webcontents/apps/entry-main/main.js` 为 `3.50.6`。
  - `hot_fix/2.41.14/desktop2_web_resource/1.0.12.9127/apps/entry-main/main.js` 与 `gecko_cache/.../desktop2_web_resource/..._unzip/cn/apps/entry-main/main.js` 已更新到 `3.50.7`；对应 `apps/env.json` 的 `ScmProductionVersion=1.0.10.5503`。
  - 旧 `flow_web_entries` 的 `2.22.3` 仍只作为 legacy 兜底，不承载当前 `chrome://doubao-chat/chat` worklet。

> 以上证据来自只读文件检查；具体绝对路径随安装目录与用户 Profile 变化，代码按候选路径自动发现，不写死本机路径。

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

- `src/cloud/desktop-adapters.mjs`：桌面适配器注册表；输出公开版本矩阵（不包含 Cookie、`device_id`、`iid`、`fp` 或本地绝对路径），供管理后台概览使用。
- `src/cloud/samantha-runtime.mjs`：按 `surface` 隔离的版本源码发现、30s 缓存、完整版本画像读取、`web_tab_id` 生成。
- `src/cloud/channels.mjs`：`win:samantha` / `mac:samantha` 通道归一化、接口与 transport 映射。
- `src/cloud/protocol.mjs`：`buildSamanthaQuery` / `buildSamanthaHeaders` 对 Windows 与 macOS 同时读取对应 `surface` 的动态画像并生成平台化 UA-CH / `sec-ch-ua-platform`。
- `src/cloud/identity.mjs`：`freshClientIdentity` / `backfillClientIdentity` 对两端均支持同步画像覆盖；旧账号启动自动回填。
- `src/gateway/cloud.mjs`：绑定 `windows-client` 或 `mac-client` 身份的账号均走 Samantha 普通聊天；传统 `profile=desktop` 无身份账号保持工作模式 legacy。
- `src/cloud/account-request.mjs`：账号元数据查询按 `surface` 返回 `desktop` / `mac` 请求上下文，避免 Windows 账号错误套用 Mac 请求形态。
- `src/cloud/version-drift.mjs`：版本漂移检测按 `surface` 分别计算期望 runtime / 画像。
- `src/admin/http.mjs` + `src/admin/desktop-adapters-ui.js`：`GET /api/admin/overview` 返回 `desktopAdapters`，管理后台概览通过独立脚本挂载「桌面客户端适配器」矩阵（`/admin` 响应注入脚本标签，CSP 允许同源脚本）。
- `scripts/desktop-client-inventory.mjs`（`npm run desktop:inventory`）：本机只读盘点入口，打印脱敏版本/来源摘要。

## 4. 动态版本解析与同步清单

### 4.1 runtime_version 解析顺序

按 `surface` 独立解析（Mac/Windows 不互相污染）：

1. 调用方显式参数 / `DCD_SAMANTHA_RUNTIME_VERSION` 环境变量；
2. `DCD_SAMANTHA_HOTUPDATE_MANIFEST` 显式指定的清单或 entry-main JS；
3. 配置目录的按端同步清单：`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json`；
4. 兼容旧部署的通用清单 `samantha-hotupdate.json`（**只对 Mac 生效**；若 JSON 内带 `surface` 字段则仅匹配对应端）；
5. 本机官方客户端资源自动发现：
   - Mac：`gecko_cache/.../desktop2_web_resource` → `hot_fix/<pcVersion>/desktop2_web_resource` → 安装包内置 `local_webcontents` → 旧 `flow_web_entries`；
   - Windows：`gecko_cache/.../desktop2_web_resource` → 安装包内置 `Application/app/local_webcontents` → 旧 `flow_web_entries`；
6. 账号身份上记录的 `samanthaRuntimeVersion`；
7. 按端静态兜底：Mac `3.50.7`，Windows `3.50.3`。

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

## 5. 兼容边界与未验证项（诚实清单）

1. **Windows 未完成线上验收**：当前仅确认安装包/热更新资源版本、公共参数构造与路由表；未在 Windows 官方客户端上抓到真实 `/samantha/chat/completion` 请求，也未用 Windows 账号完成真实 HTTP 200 验收。因此状态是 `resource-inspected`，不能写成 `verified-live`。
2. **Windows `channel` 取值待实机确认**：基线沿用旧 `win`；entry-main 读取宿主 `buildChannel`，真实运行值需通过实机页面日志或抓包确认。
3. **query 字段残余差异**：当前 Samantha query 复用与 Mac 对齐的公共字段集合（含 `tea_uuid`、`web_tab_id`）；Windows 3.50.3 资源的 `getCommonParams` 片段未显式列出这两个字段，可能由上层 Flow API/请求管线追加。真实 Windows 请求字节级比对前，不宣称逐字段完全一致。
4. **签名边界**：Samantha 普通聊天不追加 `a_bogus`；传统 `desktop:work` 仍使用 `bdms` `a_bogus`。Windows 官方身份默认不再进入 legacy 工作模式；若上游需要新的签名/风控头，以实机抓包为准另开适配项。
5. **Mac 当前热更新版本 3.50.7**：历史实机验收针对 2.41.14 + 3.50.6；本轮 3.50.7 来自 hot_fix/gecko 只读资源核对，未重新发真实聊天请求。生产网关同步清单需按 Runbook 更新后再进行线上验收。
6. **多账号/多端共存**：同一网关同时挂 Mac 与 Windows 账号时，必须分别维护按端清单；不要把 Mac 的 `samantha-hotupdate.json` 复制成 Windows 清单，也不要把同一套 Cookie 在不同 `surface` 间复用。

## 6. 升级 Runbook

1. **盘点新客户端**：在目标机器安装/热更新完成后运行
   ```bash
   npm run desktop:inventory -- --surface windows-client
   # 或 --surface mac-client
   ```
   记录 `baseline`、`localBuild`（安装包内置 runtime 与热更新 runtime）与 `effective` 来源。
2. **确认资源版本**：只读检查 `entry-main/main.js` 的 `web_package_version` / `runtime_version`、安装包 `manifest.json` 或 `Info.plist`、Chromium 版本与热更新包 version。
3. **更新同步清单**：分别写入 `samantha-hotupdate-windows.json` / `samantha-hotupdate-mac.json`（或更新通用 `samantha-hotupdate.json` 仅用于单 Mac 节点）；字段使用第 4.2 节 schema，不留空值和真实凭据。
4. **重启网关并回填**：网关启动时 `backfillClientIdentity` 将已绑定账号的身份同步到新画像；确认日志与 `accounts.json` 更新。
5. **自动验证**：
   ```bash
   npm test
   npm run check:legacy
   npm run check:version
   npm run desktop:inventory -- --surface windows-client
   ```
6. **线上验收门禁**：用独立测试账号/会话走真实 `/v1/responses` 非流式+流式，检查 HTTP 200、输出正常与账号身份 `surface`/runtime 来源；未完成前保持验证状态为 `resource-inspected` 或实验状态，禁止写入 `verified-live`。
7. **回滚**：恢复上一份同步清单并重启网关即可回退版本画像；若涉及客户端安装版本回退，按同样流程重新盘点并同步清单。

## 7. 管理后台与安全边界

- 管理后台 → 概览 → 「桌面客户端适配器」卡片展示：平台/登录端、`profile`、通道/transport、普通聊天接口、生效版本画像（`pc` / `runtime` / `chromium`）、runtime 来源与校验状态。
- 后台 API `GET /api/admin/overview` 的 `desktopAdapters` 只包含公开版本元数据；不返回任何 Cookie、`device_id`、`iid`、`fp`、`web_id`、`tea_uuid` 或本地绝对路径。
- 本机 `desktop:inventory` 命令输出同样不包含上述凭据或设备标识。

## 8. 相关文档

- [`SAMANTHA-REQUEST-ALIGNMENT-20261221.md`](SAMANTHA-REQUEST-ALIGNMENT-20261221.md)：Mac 2.41.14 请求对齐历史证据与未验证项。
- [`AUDIT-20261221-LEGACY-REQUESTS.md`](AUDIT-20261221-LEGACY-REQUESTS.md)：旧请求清理与端状态快照。
- [`README.md`](../README.md) 与 [`docs/README.md`](docs/README.md)：项目概览与文档索引。
