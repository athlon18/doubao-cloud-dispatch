# doubao-cloud-dispatch

独立的豆包云端执行底座：云端对话、云工作任务派单、豆包多账号 Cookie/profile 池、SSE 增量转发，以及 **OpenAI Responses / OpenAI Chat Completions / Anthropic Messages 三协议网关**。项目内置网页管理后台与 `dcd` CLI，账号、密钥、网关配置和运行状态都可以通过页面或命令行维护。

> 参考与致谢：OpenAI 接口壳子与网页控制台的交互思路参考了 [@xiongmiaozai/doubao-local-api](https://github.com/xiongmiaozai/doubao-local-api)。本项目为独立实现，不引入也不依赖该项目。
>
> 仅用于操作**你自己的账号和你已授权的设备**。Cookie、管理员令牌与 API 密钥都是敏感凭据，仓库不包含任何真实凭据或实例配置。

## 特性

- **三协议网关**：同一进程提供 Responses、Chat Completions、Anthropic Messages，均支持流式与非流式。
- **标准流式**：上游 SSE 每推进一步立即转发文本增量或工具调用增量，不等整轮结束合成。
- **工具调用桥**：支持 `function`、`custom`（freeform）、`namespace` 工具及对应标准事件/历史消息。
- **本地快照模型目录**：默认从 `config/codex-models.json` 或配置目录 `model-catalog-cache.json` 读取可用模型及参数；只有显式 `?refresh=1` / 后台刷新才用账号当前身份请求官方目录并更新快照，普通聊天启动不会自动拉目录。
- **账号级独立身份**：扫码登录时按登录端（`mac-client` / `windows-client`）为每个账号生成独立的 `deviceId / iid / fp / UA / channel / 版本参数`，落盘绑定到账号；后续派发只用该账号自己的身份并锁定对应 profile，**禁止同一套 Cookie 在不同 profile/端之间 fallback 复用**。旧账号未绑定身份时仍兼容原全局身份，但建议逐个重新扫码绑定；后台只展示脱敏摘要。
- **多账号池**：多个豆包账号可独立启用、设主账号、轮询 / 优先级 / 额度均衡（`balanced`）分配；未输出文本前失败自动切下一启用账号，并记录每账号统计。同账号请求强制串行并按 `accountMinIntervalMs`（默认 1200ms）节流；`710022002` 网关限流按 120 秒起指数退避（封顶 15 分钟）；`710022004` / `shark_admin verify` 按**账号级持久挂起**、绝不自动重试，避免继续耗尽账号状态；后台只在人工显式操作后清除本地挂起记录（清除台账本身不解除上游风控）。Mac 2.41.14 实机日志中，同账号仍可正常回复且用户端无弹窗；客户端日志里的 `verifycenter/captcha/v2?...from=shark_admin` 不能据此解释为“用户手动点了滑块”。单次请求连续 2 个账号触发挂起即熔断。
- **Mac 普通聊天通道（2026-12-21 第四轮复核）**：`mac-client` 账号走官方 Mac 2.41.14 内置 worklet 同一形态的 `POST /samantha/chat/completion`（`messages` + `completion_option`、`content_type=2001`、`runtime=web`、`runtime_version=3.50.6`、`os=macOS`、`pc_version`/`doubao_pc_version=2.41.14`、`channel=mac_official`、`client_platform=pc_client`、`chromium_version=147.0.7727.149`、`fp=verify_<deviceId>`、`tea_uuid=deviceId`、`web_tab_id=<进程级 UUID>`；query 不含 `web_id/iid/tz_name`），**不追加 `a_bogus` 签名**（加签会触发 `710022004 / semantic_reasoning` 人机验证）。UA 为实机形态 `Chrome/147.0.0.0 ... SamanthaDoubao/2.41.14`；body 补 `is_ai_playground=false`、`is_old_user=false`、`enable_commerce_credit=false`、`evaluate_option:{web_ab_params:""}`、`event_id="0"`、`need_create_conversation=!!local_conversation_id`，并透传 `attachments/references`。版本基线由配置目录 `samantha-hotupdate.json`（runtime 3.50.6 / pc 2.41.14 / chromium 147.0.7727.149 / UA / channel）动态驱动，`npm run check:version` 做漂移检测；gecko `flow_web` 2.22.3 仅作 legacy 兜底。该通道返回的 `conversation_id` 为 `0`（只有 `local_conversation_id`），因此不伪造成可续聊云端会话；会话粘性仍固定账号，但每次请求发送完整上下文。
- **额度快照**：管理后台显式刷新额度时才持久化账号额度快照；后台不再有每日保活/自动签到轮询。`balanced` 路由按余额占比（权重 4）+ 闲置时长（每小时 +1，封顶 5）+ 72 小时内临期额度（+2）加权抽签，1.0 基线保证零额度账号不被永久饿死。
- **账号健康与挂起保护**：`/health` 与后台状态返回 `availableAccounts / manualVerificationAccounts / coolingDownAccounts / allAccountsUnavailable`，全部账号不可用时 `ok=false`、`status=all_accounts_unavailable`。后台列表、用量弹窗和用量页只读本地缓存；额度/签到/资料只在管理员显式点击刷新或 `?refresh=1` 时用账号当前绑定身份请求上游。旧的自动签到、额度保活调度器已删除。
- **多 API 密钥**：可生成、停用、重命名、切换多把网关密钥。
- **网页管理后台**：`/admin` 管理概览、账号池、API 密钥、网关配置、模型目录、快速测试和运行状态。
- **CLI 一键初始化**：`dcd setup` 生成配置文件、管理员令牌、默认 API 密钥，并可导入旧 Cookie 文件。
- **官方 CLI 多账号治理**：`dcd official` 管理官方豆包 CLI 的账号守护与版本跟随（可选，不影响纯网关用法）。
- **iOS Grace 离线签名**：`profile=ios` 在提供 `pbTemplateB64` 时离线重算 X-Helios / X-Medusa / X-Argus / X-Ladon / X-Khronos、Grace f13 与 PB 动态字段，不依赖 UI、Frida 或在线设备。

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
        ├─ account-pool.mjs  多账号选择、故障切换、额度均衡、会话粘性与统计
        ├─ session-affinity.mjs  会话键、暖账号列表、云端会话映射与增量续聊
        └─ /admin + /api/admin/*  内置管理后台
        ▼
src/cloud/
  ├─ protocol.mjs          桌面端 / 移动端请求构造
  ├─ model-catalog.mjs     本地模型目录快照 + 显式刷新（launch → brief_list）
  ├─ failover.mjs          profile 回退与 per-account 冷却账本
  ├─ cookies.mjs / sse.mjs（含 ReplyAccumulator + SamanthaAccumulator） / sessions.mjs / signer.mjs
  ├─ samantha-runtime.mjs  热更新清单/本机 worklet 版本解析、动态画像与 web_tab_id
  ├─ version-drift.mjs     账号身份/UA/版本漂移检测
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
| 账号池 | 扫码/手机号登录添加账号或续期；账号统计卡、搜索与状态筛选（全部/启用/停用/需关注）、多选批量启停/删除、排序上下移动（序号即尝试顺位，首位为主账号）、账号编辑弹窗（备注/优先级/启用/设主账号/通道 profile 覆盖）、清除该账号冷却、测试连通；账号卡片外显本地缓存额度总数与套餐/赠送分项（默认只读缓存，点刷新才请求上游）、今日签到状态；「积分 · Token」弹窗默认读缓存，点刷新显式读取额度/签到/资料，展示上游套餐/额度使用百分比与手动「立即签到」入口；后台不再自动签到，以及按账号持久化的 Token 消耗估算（成功请求数、输入/输出/合计、近 7 天与最近调用）；手动粘贴 Cookie 收在「高级」折叠区；展示登录态、统计与冷却状态，不回显 Cookie 原文 |
| API 密钥 | 生成、复制、显示/隐藏、设为当前、停用、重命名、删除 |
| 网关配置 | 分「基础设置 / 高级设置」两种模式：基础含网络、默认模型（可搜索模型选择器）、`profile`、`fallbackProfiles`、超时；高级含流式/非流式开关、SSE 心跳、强制 usage、路由策略、故障切换开关、最大尝试账号数、限流冷却基准时间、同账号最小请求间隔、三协议端点开关、请求体上限。右侧实时展示配置摘要与等效 `dcd config set` CLI 命令；`host/port` 保存后需重启网关，其余热生效 |
| 模型目录 | 默认读取本地快照；点强制刷新（`?refresh=1`）才用账号身份请求上游并更新快照 |
| 快速测试 | 选择模型发送一条消息，查看返回内容、耗时、使用的账号与通道 |
| 运行状态 | 各账号请求/成功/失败/耗时统计、最近错误、限流冷却 / 人工验证台账；710022004 项显示「需人工验证」且不自动过期，确认上游已放行后由管理员单条或全部手动恢复 |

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
          [--default-model <model-id>] [--profile auto] [--fallback-profiles desktop,mac,ios,android]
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
               [--profile auto|desktop|mac|ios|android] [--fallback-profiles <csv>] [--timeout <seconds>]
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
| `config.json` | `gateway`: `host` / `port` / `defaultModel` / `profile` / `fallbackProfiles` / `timeoutSec`，以及高级字段 `streamEnabled` / `nonStreamEnabled` / `streamKeepaliveMs` / `chatStreamIncludeUsage` / `routingStrategy` / `failoverEnabled` / `sessionStickyEnabled` / `contextReuseEnabled` / `maxAccountAttempts` / `cooldownSec` / `accountMinIntervalMs` / `enableResponses` / `enableChatCompletions` / `enableAnthropic` / `maxBodyMb`；`admin`: 管理员令牌哈希与签名密钥 |
| `accounts.json` | 豆包账号池：`id` / `label` / `cookieHeader` / `enabled` / `primary` / `priority` / `profile` / `createdAt` / `updatedAt` |
| `keys.json` | 网关 API 密钥：`keys[]`（`id` / `label` / `key` / `enabled` / 时间戳）与 `activeKeyId` |
| `cookies.json` | 旧版 Cookie 文件（若存在会被 `dcd setup` 导入） |
| `rate-limit.json` | 限流冷却与人工验证台账：账号池条目按 `accountId:*` 整号记录；人工验证条目带 `requiresManualVerification: true`，没有自动过期时间，只能后台显式清除；兼容旧版 `accountId:profile` 记录 |
| `sessions.json` | 云派单续聊状态 |
| `quota.json` | 各账号最近一次成功的额度快照（`totalRemaining` / `expiringAt` / `fetchedAt`），供 `balanced` 路由与保活使用 |
| `gateway-sessions.json` | `/v1` 网关会话映射（仅保存账号 ID、云端 `conversationId/sectionId/lastMessageIndex` 与历史块数量/摘要，不保存提示词正文；TTL 30 分钟、LRU 512 条） |

`gateway` 高级配置项（均可在管理后台「高级设置」或 `dcd config set` 中调整）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `streamEnabled` | `true` | 允许流式输出；关闭后 `stream: true` 请求返回 400 `streaming_disabled` |
| `nonStreamEnabled` | `true` | 允许非流式输出；关闭后 `stream: false` / 未传 stream 返回 400 `non_streaming_disabled` |
| `streamKeepaliveMs` | `15000` | SSE `: keepalive` 心跳间隔（0–300000，0 关闭） |
| `chatStreamIncludeUsage` | `false` | 为 true 时 Chat Completions 流式强制附带 usage 统计块 |
| `routingStrategy` | `round_robin` | `round_robin` 轮询启用账号；`priority` 按主账号与排序顺位优先；`balanced` 按额度快照加权抽签（余额占比×4 + 闲置小时封顶 5 + 72h 内临期 +2，1.0 基线不饿死低额度号） |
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
| `DOUBAO_GATEWAY_PROFILE` | `auto` | `auto\|desktop\|mac\|ios\|android` |
| `DCD_FALLBACK_PROFILES` | `desktop,mac,ios,android` | auto 模式 profile 顺序 |
| `DOUBAO_GATEWAY_TIMEOUT_SEC` / `DCD_TIMEOUT_SEC` | `600` | 单次云端请求超时秒数 |
| `DCD_COOKIE_FILE` / `DCD_COOKIE` | — | 旧版 Cookie 文件/字符串兜底 |
| `DCD_STATE_FILE` | `~/.config/doubao-cloud-dispatch/sessions.json` | 续聊状态文件 |
| `DCD_CONFIG_DIR` | `~/.config/doubao-cloud-dispatch` | 管理配置目录 |
| `DCD_DEVICE_ID` / `DCD_APP_ID` | — | 云派单目标设备/应用 ID |
| `DCD_CLIENT_APP_ID` / `DCD_CLIENT_DEVICE_ID` / `DCD_DEVICE_NAME` / `DCD_BOT_ID` | 通用占位值 | 云派单本地客户端身份 |
| `DCD_WORKSPACE` / `DCD_AGENT_WORKSPACE` / `DCD_HOME_DIR` / `DCD_SKILL_PATHS` | 通用占位路径 | 云派单/云对话中本机工作区、主目录与技能路径（技能路径用逗号分隔） |
| `DCD_IOS_OFFLINE_PROFILE` / `DCD_ANDROID_OFFLINE_PROFILE` | `~/.config/doubao-cloud-dispatch/mobile-<profile>.json` | 移动端离线会话包 |
| `DCD_RATE_LIMIT_FILE` / `DCD_RATE_LIMIT_COOLDOWN_SEC` | 配置目录下 `rate-limit.json` / 默认 60 秒（`710022002` 首档 120 秒） | 冷却账本位置与限流基准时长 |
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

## 官方豆包 CLI 多账号治理（dcd official）

`dcd official` 是可选能力，用于需要“目标设备上官方豆包工作客户端保持在线”的云派单场景；纯云端对话/网关用法可以忽略本节。网关进程本身不调用官方 CLI。

### 账号配置

复制脱敏模板并按本机账号信息修改：

```bash
cp config/official-cli.example.json config/official-cli.json
chmod 600 config/official-cli.json
```

每账号字段：`name` / `user` / `home` / `cli` / `service`，`packageDir` 与 `npmPrefix` 可从 `cli` 的 npm 全局 symlink 自动推导。`onlineCheck` 支持：

- `log-heartbeat`：解析官方客户端日志中的 `cli_dispatch_authorization` 200 心跳（本地读取，不发网络请求；root/db2 当前均用此项）
- `none`：仅使用 systemd 服务状态守护

可用 `--config` 或 `DCD_OFFICIAL_CONFIG` 指定配置文件；日志与升级锁默认写到仓库内 `var/log/` 与 `var/run/`。

```bash
# 账号状态（版本、在线、忙碌）
dcd official status
dcd official status --json

# 版本升级计划与执行
dcd official check
dcd official update --all --dry-run
dcd official update --all --auto
dcd official update --account account2

# 重启某个账号守护服务
dcd official restart --account account2

# systemd 守护入口
dcd official guard account1
dcd official guard account2
```

升级行为：仅当 npm 包或 native runtime 版本落后于官方 `latest` 才更新；有运行中任务时 `--auto` 跳过该账号；更新前停守护服务，通过官方 CLI 更新并退出旧实例，若仅 npm 包落后则补装对应 prefix，最后无论成功失败都重新拉起守护服务；全局互斥锁默认 `var/run/official-cli-update.lock`。

### Systemd 托管示例

`deploy/systemd/` 提供四个模板 unit，路径与账号名请按本机实际安装位置修改：

- `doubao-work.service`：`dcd official guard account1`
- `doubao-work2.service`：`dcd official guard account2`
- `doubao-official-update.service`：`dcd official update --all --auto`
- `doubao-official-update.timer`：每日 03:30（随机延迟 1 小时）检查更新

```bash
cp deploy/systemd/doubao-work.service deploy/systemd/doubao-work2.service \
   deploy/systemd/doubao-official-update.service deploy/systemd/doubao-official-update.timer \
   /etc/systemd/system/
# 按实际路径、用户与账号名修改 unit 文件后：
systemctl daemon-reload
systemctl enable --now doubao-official-update.timer
```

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

// bundle 来自 ~/.config/doubao-cloud-dispatch/mobile-ios.json
const result = await dispatchMobileOffline('ios', { text: '只回复 OK' });
```

算法细节、会话包字段、固定向量、验证记录与限制见 **[docs/ios-grace-16.2.1.md](docs/ios-grace-16.2.1.md)**。

> `pbTemplateB64`、Cookie、`x-Tt-Token` 与会话头均属于敏感材料；请只保存在 `0600` 会话包中，不要提交到仓库或写入日志。

## 测试

```bash
npm test                                  # 离线单测（含 iOS Grace 固定向量与本地分发测试）
node --test test/cloud-ios-grace.test.mjs # iOS Grace 专项测试
npm run test:live                         # 真实网络（默认跳过，需 DCD_LIVE=1 且已配置账号 Cookie）
npm run check:version                     # 核对账号身份/UA/channel/runtime 与 samantha-hotupdate.json 是否漂移
npm run check:legacy                      # 扫描活跃模块是否重新混入假设备/旧版本/旧轮询代号
```

## 已知限制

- **Cookie 过期与 710022004 挂起**：登录态过期或触发 `710022004` / `semantic_reasoning` / `shark_admin verify` 时，网关会把该账号按账号级持久挂起并停止自动重试。该错误不等于账号失效，也不等于桌面端一定弹出验证码：2026-12-21 Mac 2.41.14 实机在同账号、无任何弹窗的情况下仍能正常回复（客户端本地日志同时出现 `verifycenter/captcha/v2?...from=shark_admin` 和 `message limit CAPTCHA verify success`，但无法确认用户手动验证，不能把它当作“用户点了滑块”）。恢复前应先确认上游是否放行；后台清除本地台账只清除 DCD 侧记录，不等于解除上游状态。官方规则未公开，不要用自动打码或高频探测。
- **CDN SDK 更新**：`BDMS_SDK_URL` / `BDMS_SDK_SHA256` 在 `src/cloud/sdk.mjs` 固定；豆包前端发版后哈希不匹配会报错，需要更新 URL/哈希（或 `DCD_SKIP_SDK_SHA=1` 临时跳过）。
- **设备离线/未授权**：云派单前用 `dcd devices` 查看 `authorized` / `is_online`；目标设备需登录同一账号且豆包工作客户端在线。
- **能力边界**：网关不代理由服务端执行的 `web_search` / `tool_search`；云端文字对话不接收图片，不支持 reasoning effort/summary 与 verbosity 参数。
- **流式粒度**：云端按文本块推送，网关逐块实时转发，不保证逐 token；模型输出 `{"tool_calls":[...]}` 时，单个调用对象闭合即转换发出；代码围栏内的工具 JSON 与 `apply_patch` 补丁需收齐后一次发出。
- **会话退出**：管理后台 `logout` 清除浏览器 Cookie；会话令牌为无状态 HMAC 令牌，不维护服务端黑名单，泄露时可通过 `dcd admin reset-token` 重置管理员令牌与签名密钥使全部旧会话失效。
- **超时**：默认 600 秒，可在后台配置或 `dcd config set --timeout` 调整；设备执行过久时云端可能转后台。
- **iOS Grace 离线签名**：仅恢复 Grace 16.2.1 的 f13 variant 12 分支（通过 `_rticket` 搜索命中）；PB 的 `f23.field1` 已按 `2*T-C` 同步，`f3` 可随机化，`f15`/`f16`/`f23` 其他子字段/`f24` 仍复用抓包模板。已验证模板抓取 6,406 秒后仍可用，但进程重启后仍应重新抓取有效会话包；Android 不在该签名路径内。详见 [docs/ios-grace-16.2.1.md](docs/ios-grace-16.2.1.md)。

## License

MIT
