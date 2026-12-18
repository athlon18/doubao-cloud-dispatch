# doubao-cloud-dispatch (`dcd`) — 已并入 `doubao-ext`

> **2026-12-19 已并入 `doubao-ext`（`athlon18/doubao-cli` fork 的 `main`，提交 `f4d0e6c`）**：云派单代码现在位于 `src/cloud/`，统一入口为 `doubao-ext --runtime cloud`（自动管理续聊状态）；`dcd` 仅保留为同一实现上的兼容别名。本仓库不再作为主项目维护，仅作历史归档。

纯 Node.js 的**豆包工作云会话派单客户端**：不启动浏览器、不用 CDP，直接模拟豆包工作桌面端调用 `POST /chat/completion`，默认创建**豆包工作「新工作任务」（工作模式，`conversation_mode=2`）**，在请求里把执行设备选成目标设备（例如贾维斯 `.11`），云端就会把 `localTool` 任务下发给那台设备上登录的豆包客户端执行，并把回复以 SSE 流式返回。

> 不是网页版「对话」：请求体按 2026-12-19 在 3080 豆包工作客户端「新工作任务」页面抓到的真实包复刻，生成的会话在客户端「最近」里是工作图标。<br>
> 只用于操作**你自己的账号和你自己已授权的设备**。cookie 是登录凭据，绝不入库。

## 为什么是这条路

- 豆包工作里"让云端会话在指定设备上跑 shell / 读写文件"走的不是本地 CLI 的 `im_stream` 通道，而是桌面端 → 云端的 `/chat/completion`（`agent_mode=1`），云端再把 `local_runtime:shell:run_task` 之类的任务推给被选中的设备。
- 因此本工具绕开了 CLI1 那条 `710022004` 风控链路；只要目标设备上登录着同一账号的豆包工作客户端（`.11` 上是 `doubao-work.service`），任务就会由它本地执行。
- 之前 `710022004` 是账号/会话级的 im_stream 风控；`/chat/completion` 新建云会话不受影响（2026-12-19 实测）。

## 工作原理

1. **请求构造**（`src/protocol.mjs`）：复刻豆包工作桌面端 `POST https://www.doubao.com/chat/completion` 的 query 与 JSON body，默认按**新工作任务（工作模式）**构造，关键字段：
   - `client_meta.conversation_id = ""`、`need_create_conversation = true`（新建会话）
   - `option.conversation_mode = 2`、`option.aggregate_params.conversation_mode = "2"`（区分于网页版对话的空值）
   - `option.conversation_init_option = { project_id: "", need_ack_conversation: true }`、`option.conversation_init_ext`（含 `agent_task_param`、`model_item_key`、`reasoning_effort`、`mode_id`）
   - `ext.conversation_init_option`（JSON 字符串）、`ext.sub_conv_firstmet_type = "1"`；工作模式**不带**普通对话里的 `ext.fp`
   - `option.general_task_param` 与 `ext.general_task_param` 是两套不同形态：前者真实 `sandbox-<uuid>` + 双 `shared_folder_path`，后者 `deferred-sandbox-<uuid>` + `sandbox_env_id` + 单 `shared_folder_path`（两者 `client_env_id`、`agent_task_param`、`task_input_json` 一致）
   - `option.general_task_param.agent_task_param.selected_device_id/app_id` 与 `task_input_json.selected_device` 指向目标设备
   - `model_config.model_item_key = person-deepseek-v4-1-flash-261017`、`mode_id = "3"`、`reasoning_effort = 5` 等
   - 需要退回普通对话模式时可用 `dcd ask ... --chat`（或 `dispatch({ workTask: false })`），会补回 `ext.fp` 且 `conversation_mode` 置空
2. **a_bogus 签名**（`src/signer.mjs` + `src/sdk.mjs`）：
   - 豆包页面 `chat.js` 里真正签 URL 的是 **`bdms-sdk.js`**（`window.bdms.init({aid:582478, pageId:26930, paths:{include:[...],exclude:[...]}, ic:13, ddrt:13})`）。`webmssdk.es5.js` 只产 `X-Bogus`，不是这条路。
   - 我们在 `jsdom` 里执行 bdms 的 `Vye` 模块、补齐浏览器环境 shim，让它的 `fetch` 钩子按真实算法给 URL 追加 `a_bogus`（每次随机）。不修改请求 body，也不需要 `msToken`。
   - SDK 不随仓库分发，运行时从豆包 CDN 拉取并按 sha256 校验后缓存（见 `src/sdk.mjs`）。
3. **SSE 聚合**（`src/sse.mjs`）：
   - `SSE_ACK` 拿 `conversation_id / section_id / question_id`
   - `STREAM_CHUNK` 的 `patch_op[].patch_value.content_block[]`：`block_type=10000` 的 `text_block.text` 是**增量**；10040 是思考块、10024 通用工具块（如 `manage_environment` 切换设备）、10019 文件/shell 操作块
   - `CHUNK_DELTA` 的 `text` 也是增量（拼在正文后）
   - ⚠️ `FULL_MSG_NOTIFY` 是**用户消息回显**，不能把它的文本算进回复
   - `SSE_REPLY_END` 的 `end_type` 1/2/3 收尾；`msg_finish_attr.brief` 是摘要

## 安装

要求 Node.js >= 22（开发时用 v24.24.0）。

```bash
git clone https://github.com/athlon18/doubao-cloud-dispatch.git
cd doubao-cloud-dispatch
npm install
npm link          # 可选，安装全局命令 dcd
```

首次使用会从 CDN 下载 `bdms-sdk.js` 到 `~/.cache/doubao-cloud-dispatch/` 并校验 sha256。

## 准备 cookie

二选一：

```bash
# 方式 A：从本机已登录豆包工作的 Chromium profile 解密（Linux 默认密钥 v10）
node scripts/extract-cookies.mjs /path/to/browser_data/Default/Cookies
# 默认写到 ~/.config/doubao-cloud-dispatch/cookies.json（权限 600）

# 方式 B：手动放 JSON 或 Cookie 头字符串
export DCD_COOKIE_FILE=/data/homelab/var/doubao-sign/doubao-cookies.json
# 或 DCD_COOKIE='sessionid=...; sessionid_ss=...; ...'
```

cookie 至少需要 `sessionid` 或 `sessionid_ss`。`dcd cookies-check` 可自检（不打印内容）。

## 使用

```bash
# 看账号下可派单设备（online/authorized）
dcd devices

# 新建「新工作任务」并派单给默认设备（贾维斯 2108185145512795 / app 1072024）
dcd ask "用本机 shell 执行 hostname 和 date，把结果发我"

# 自动续聊最近一次会话：sectionId / lastMessageIndex 由 CLI 从本地 sessions.json 自动读取并更新
dcd ask -c last "在贾维斯上再执行一次 pwd，返回结果"

# 自动续聊指定会话
dcd ask -c 38461121062231298 "继续刚才的任务"

# 查看 CLI 保存的会话（conversationId / lastMessageIndex / turns / 更新时间）
dcd sessions

# 指定设备 / app / 模型 / 超时
dcd ask "看看磁盘占用" --device 850389825762144 --app 582478 --model person-deepseek-v4-1-flash-261017 --timeout 300

# 退回普通对话模式（非工作任务，一般不需要）
dcd ask "只回复 pong" --chat

# 完整 JSON 结果（脚本/HUB 集成用）
dcd ask "只回复 pong" --json

# 只测试签名 / SDK
dcd sign "/chat/completion?aid=582478&device_platform=web"
dcd sdk
```

一次成功的工作任务派单示例（2026-12-19 纯 Node 实测，无浏览器/CDP）：

```
$ dcd ask "无浏览器验证：在贾维斯上用本机 shell 执行 hostname，然后返回结果" --json --timeout 170
{
  "ok": true,
  "status": 200,
  "durationMs": 9241,
  "conversationId": "38461121067927554",
  "sectionId": "38461121067927810",
  "questionId": "64653501753152258",
  "text": "hostname 的返回结果是 `debian`。",
  "toolCalls": [
    { "type": "generic_tool", "tool_name": "manage_environment", "title": "已切换到设备 · 贾维斯", "is_finish": true },
    { "type": "file_operation", "tool_name": "file_operation_block", "title": "Run hostname on 贾维斯", "is_finish": true }
  ],
  "finishReason": "succeed:completion",
  "done": true
}
```

同时 `.11` 的 `/root/.local/share/doubao_cli/logs/native/doubao-YYYYMMDD.log` 会出现同一 `conversation_id` 的：
`WriteSdkLog [bash] sdk input, method=local_runtime:shell:run_task` —— 这就是设备侧已执行的硬证据。

### 工作任务 vs 普通对话（抓包对照）

2026-12-19 用临时 CDP 在 3080 豆包工作客户端点「新工作任务」、选「贾维斯」发 `hostname` 抓到真实请求（会话 `38461155419538946`）；客户端侧日志带 `mode_type: "work_task"`、`chat_scene: "generic_start_page_new_conversation"`，.11 上落 `local_runtime:shell:run_task`。抓包归档在本地 `samples/work-task-38461155419538946/`（未入库），结构摘要见 `samples/work-task-request-shape.json`。

与网页版普通对话相比，工作任务的关键区别就是上面「工作原理」列出的 `conversation_mode=2`、`conversation_init_option/ext`、两套不同 `general_task_param` 以及去掉 `ext.fp`。`task_input_json.localConnectors` 在抓包里是 3080 当前 4 个本地连接器的工具清单（约 140KB），本工具默认传 `[]`，实测服务端接受且能正常下发 .11 执行。

### 编程调用

```js
import { dispatch, listDevices, createSigner } from 'doubao-cloud-dispatch';

const signer = await createSigner();          // 初始化一次，多条消息可复用
try {
  const r = await dispatch({
    text: '用本机 shell 执行 echo hello',
    signer,
    selectedDeviceId: '2108185145512795',
    selectedAppId: 1072024,
    onEvent: ({ event, data, state }) => { /* 实时事件 */ },
  });
  console.log(r.conversationId, r.text, r.toolCalls);
} finally { signer.close(); }
```

`dispatch()` 返回：

```json
{
  "ok": true,
  "status": 200,
  "durationMs": 8508,
  "conversationId": "38461120822668034",
  "sectionId": "38461120822668290",
  "questionId": "64652995776332290",
  "messageId": "64655439126525954",
  "messageIndex": 1,
  "assistantMessageIndex": 2,
  "lastMessageIndex": 2,
  "text": "dcd-e2e-ok",
  "brief": "...",
  "toolCalls": [{ "block_id": "...", "type": "file_operation", "tool_name": "file_operation_block", "title": "执行本地Shell命令", "is_finish": true }],
  "finishReason": "succeed:completion",
  "done": true,
  "events": { "SSE_ACK": 1, "STREAM_CHUNK": 25, "CHUNK_DELTA": 1, "SSE_REPLY_END": 4 }
}
```

## 续聊（CLI 自动管理会话状态）

续聊不需要调用方记 `sectionId / lastMessageIndex`。每次 `dcd ask` 成功后，CLI 会把会话状态写入 `~/.config/doubao-cloud-dispatch/sessions.json`（权限 600，仅存 conversationId、sectionId、lastMessageIndex、turns 等元数据，不存 cookie）：

```bash
# 新建工作会话并自动保存状态
dcd ask "第一轮：在贾维斯上执行 hostname，返回结果"

# 自动续聊最近会话；不需要 --section / --last-index
dcd ask -c last "第二轮：在贾维斯上执行 date，返回结果"

# 继续指定会话；CLI 自动使用上次更新后的 lastMessageIndex
dcd ask -c 38461121062231298 "第三轮：在贾维斯上执行 pwd，返回结果"

# 查看已保存会话
dcd sessions
```

2026-12-19 实测同一会话 `38461121062231298` 连续三轮（新建 → `-c last` → `-c <id>`）均成功，`.11` 上分别执行 `hostname`、`date`、`pwd`；SSE 里的 `query_list[0].message_index` 与 `STREAM_MSG_NOTIFY` 的 `meta.index_in_conv` 被自动采集为 `lastMessageIndex`（实测首轮 2 → 第二轮 7 → 第三轮 12），每轮完成后自动更新供下一轮使用。原来的 `--section / --last-index` 仅保留作排障或旧脚本兼容的手动覆盖，常规调用不用传。

`dispatch()` 返回的 `messageIndex / assistantMessageIndex / lastMessageIndex` 也可供库调用方自行落库；需要手动管理时可用 `rememberDispatch()` / `resolveSession()`。

### CLI 与 MCP 的关系

核心协议、SSE 聚合、会话状态都在 `src/`（core）里，`bin/dcd.mjs` 只是薄壳：

- 终端、脚本、HUB、定时任务可以直接调 CLI（或直接 import core），不需要常驻进程或模型参与。
- 如果要给模型当工具用，加一个 MCP server 复用同一套 `dispatch / rememberDispatch / resolveSession` 即可，协议和续聊状态不用重写，模型也不需要接触 `sectionId / last-index`。
- 所以不是二选一：CLI 是核心的可执行入口，MCP 只是可选的适配层。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `DCD_COOKIE_FILE` | cookie 文件路径（默认 `~/.config/doubao-cloud-dispatch/cookies.json`） |
| `DCD_STATE_FILE` | 会话状态文件路径（默认 `~/.config/doubao-cloud-dispatch/sessions.json`） |
| `DCD_COOKIE` | 直接给 cookie 字符串（优先级高于文件） |
| `DCD_DEVICE_ID` / `DCD_APP_ID` | 目标设备（默认 `2108185145512795` / `1072024`，即贾维斯） |
| `DCD_CLIENT_DEVICE_ID` / `DCD_CLIENT_APP_ID` | 会话归属的本地客户端身份（默认 `3854264040480409` / `582478`） |
| `DCD_DEVICE_NAME` | 客户端设备名（默认 `3080`） |
| `DCD_MODEL_KEY` | `model_item_key` 覆盖 |
| `DCD_CACHE_DIR` | SDK 缓存目录（默认 `~/.cache/doubao-cloud-dispatch`） |
| `DCD_BDMS_SDK` | 指定本地 bdms-sdk.js 文件 |
| `DCD_SKIP_SDK_SHA=1` | 跳过 sha256 校验（仅 CDN SDK 更新后临时用） |

## 测试

```bash
npm test              # 离线单测：协议构造 / SSE 聚合 / cookie 解析 / 会话状态
npm run test:live     # 真实网络（默认跳过，需 DCD_LIVE=1 + 已配置 cookie）
```

## 已知限制与排错

- **cookie 过期**：`doubao2api` 的登录态会过期或有验证码风控（`needs_captcha`）；cookie 失效时先重新登录/重新提取。
- **CDN SDK 更新**：`BDMS_SDK_URL`/`BDMS_SDK_SHA256` 固定在 `src/sdk.mjs`；豆包前端发版后哈希不匹配会报错，需要更新 URL/哈希（或 `DCD_SKIP_SDK_SHA=1` 临时跳过并确认 Vye 模块格式仍匹配）。
- **设备离线/未授权**：`dcd devices` 看 `authorized` 和 `is_online`；设备侧必须登录同一账号且豆包工作客户端在跑。
- **请求体里含 Windows 客户端身份字段**（`device_name=3080`、workspace 等）：这是为了与真实桌面端抓包一致；目标设备由 `selected_device_id/selected_app_id` 决定，与这两个客户端身份不冲突（已实测跨设备下发到 `.11`）。
- **超时**：默认 600s（`--timeout`）；设备执行太久时云端可能转后台，但 SSE 流仍会结束。

## 目录结构

```
bin/dcd.mjs              CLI 入口
src/index.mjs            导出
src/sdk.mjs              bdms-sdk.js 下载/缓存/sha256 校验
src/signer.mjs           jsdom + bdms 签名器
src/cookies.mjs          cookie 解析/加载
src/protocol.mjs         buildPayload / buildQuery
src/sse.mjs              SSE 帧解析与回复聚合（含 message_index 采集）
src/dispatch.mjs         dispatch / listDevices
src/sessions.mjs         本地会话状态（自动保存/解析 lastMessageIndex）
scripts/fetch-sdk.mjs    预拉 SDK
scripts/extract-cookies.mjs 从 Chromium Cookies 解密导出 cookie
test/                    node:test 测试与合成 SSE fixture
```

## License

MIT © 2026 athlon18
