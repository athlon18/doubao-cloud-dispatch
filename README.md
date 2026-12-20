# doubao-cloud-dispatch

独立的**豆包云端执行底座**：云端对话、云工作任务派单、多账号 Cookie/profile、SSE 聚合与 **OpenAI Responses API 网关** 全部自研，不依赖 `doubao-local-api` 或 `codex-relay`。`dcd official` 同时是 DCD 内置的**官方豆包 CLI 多账号治理能力**：按账号托管官方工作客户端（如目标设备在线所需的 `doubao-work` 服务）、在线守护和跟随官方 npm 版本自动升级；网关进程本身不调用官方 CLI。

> 参考与致谢：本项目的 OpenAI 接口壳子与网页控制台思路参考了 [@xiongmiaozai/doubao-local-api](https://github.com/xiongmiaozai/doubao-local-api)。本仓库是独立实现，不引入、不运行也不依赖该项目；`doubao-cli` fork 已不再维护。
>
> 仅用于操作**你自己的账号和你自己已授权的设备**。Cookie 是登录凭据，绝不入库。

## 架构

```
Codex CLI / 任意 OpenAI 客户端
        │  POST /v1/responses (OpenAI Responses API, tools / function_call_output)
        ▼
doubao-cloud-gateway (src/gateway/)
        │  把 Responses 请求扁平化成文本 + 工具协议；解析 function_calls 回写给客户端
        ▼
src/cloud/  (doubao-ext / dcd 共用内核)
  ├─ bdms-sdk a_bogus 签名
  ├─ Cookie / auto profile (desktop → mac → ios/android 离线协议) / 冷却账本
  ├─ 普通云端对话 /chat/completion (workTask=false)
  ├─ 新工作任务派单 conversation_mode=2 + localTool 下发
  └─ SSE 聚合、续聊状态
        ▼
豆包云端（需要有效账号 Cookie；云派单还要求目标设备上登录同一账号的豆包工作客户端）

DCD 内置旁路：dcd official（src/official/）
  读取仓库本地 config/official-cli.json 的多账号配置
  ├─ 官方 CLI 状态 / 版本 / 在线检测（内置 headless-device / log-heartbeat）
  ├─ 官方 CLI 守护进程（systemd: doubao-work / doubao-work2）
  └─ 自动跟随官方 @bytedance/doubao-cli npm 版本升级（空闲时安全重启）
```

- **云端聊天**：`doubao-cloud-gateway` 直接调用 `src/cloud/`，无需本地 `doubao` 进程。
- **云派单**：`dcd` / `doubao-ext --runtime cloud` 新建「新工作任务」，把 `localTool` 任务下发给指定设备并流式聚合结果。
- **云端多账号/profile**：全部使用本仓库自己的 `cookies.json`、`sessions.json` 与 profile/cooldown 配置，不共用官方 CLI 的登录态。
- **官方 CLI 多账号治理**：DCD 子命令 `dcd official` 统一管理各账号的官方 `@bytedance/doubao-cli` 安装、服务守护与升级；在线检测也内置在 `src/official/online.mjs`，不依赖 homelab 脚本或系统配置；只负责目标设备的官方工作客户端在线，不参与云端 chat 请求。
- **`doubao-local-ext`**：随仓库提供的兼容适配脚本，只模拟旧式 CLI 参数（`-p - --output-format json ...`）；新网关进程**不走**这个脚本，而是进程内直调 core。

## 安装

要求 Node.js >= 22（开发时用 v24.24.0）。

```bash
git clone https://github.com/athlon18/doubao-cloud-dispatch.git
cd doubao-cloud-dispatch
npm install
npm test
```

首次签名时会从豆包 CDN 下载 `bdms-sdk.js` 到 `~/.cache/doubao-cloud-dispatch/` 并校验 sha256；也可 `npm run fetch-sdk` 预拉。

## 准备 Cookie

二选一：

```bash
# 方式 A：从本机已登录豆包工作的 Chromium profile 解密导出（Linux 默认 v10）
node scripts/extract-cookies.mjs /path/to/browser_data/Default/Cookies
# 默认写到 ~/.config/doubao-cloud-dispatch/cookies.json（权限 600）

# 方式 B：手动文件或 Cookie 头字符串
export DCD_COOKIE_FILE=/data/homelab/var/doubao-sign/doubao-cookies.json
# 或 DCD_COOKIE='sessionid=...; sessionid_ss=...; ...'
```

Cookie 至少需要 `sessionid` 或 `sessionid_ss`。`node bin/dcd.mjs cookies-check` 可自检（不打印内容）。

## 启动 Responses API 网关

```bash
# 本地鉴权 key（可选；不设则仅监听 127.0.0.1 时关闭鉴权）
export DOUBAO_GATEWAY_API_KEY="$(cat /root/.codex/doubao-work.key)"

# 默认 127.0.0.1:18787，模型默认 person-deepseek-v4-1-flash-261017
node bin/doubao-cloud-gateway.mjs
# 或 npm start / 全局安装后用 doubao-cloud-gateway
```

检查与调用：

```bash
curl http://127.0.0.1:18787/health
curl -H "Authorization: Bearer $DOUBAO_GATEWAY_API_KEY" http://127.0.0.1:18787/v1/models

curl http://127.0.0.1:18787/v1/responses \
  -H "Authorization: Bearer $DOUBAO_GATEWAY_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "person-deepseek-v4-1-flash-261017",
    "stream": false,
    "input": [{"role":"user","content":[{"type":"input_text","text":"只回复 OK"}]}]
  }'
```

接口：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health`、`/v1/health` | 存活检查，不需要鉴权 |
| GET | `/v1/models`、`/models` | 返回配置的云端模型列表 |
| POST | `/v1/responses`、`/responses` | OpenAI Responses API，支持 `stream: true/false`、`tools`、`function_call` / `function_call_output` 历史 |

流式响应输出标准 Responses SSE 事件（`response.created`、`response.output_item.added`、`response.output_text.delta` / `response.function_call_arguments.delta`、`response.output_item.done`、`response.completed`；上游耗时期间每 15 秒发 keepalive 注释）。云端返回后一次性写出完整结果，不是逐 token 转发。

### 工具调用桥

云端 `/chat/completion` 只有文本进出，所以网关把 Responses 请求里的顶层 `function` 工具（Codex 下是 `exec_command`、`write_stdin`、`view_image`、`list_agent_models`）注入提示词协议；模型需要调用时只输出：

```json
{"tool_calls":[{"name":"exec_command","arguments":{"cmd":"printf hi"}}]}
```

网关解析后按 Responses API 的 `function_call` 项通过 SSE 回给 Codex；Codex 本机执行工具并把结果放进下一轮 `function_call_output`，网关再拼进提示词继续对话。未支持 native `custom` 工具（如 `apply_patch`）、namespace 工具和 `web_search`；需要改文件时模型会走 `exec_command` 里的 shell 命令。

### 接入 Codex CLI

`~/.codex/config.toml` 示例（直接指向本网关，不再经过 `codex-relay`）：

```toml
model = "person-deepseek-v4-1-flash-261017"
model_provider = "doubao_cloud"

[model_providers.doubao_cloud]
name = "Doubao Cloud Gateway"
base_url = "http://127.0.0.1:18787/v1"
wire_api = "responses"
env_key = "DOUBAO_GATEWAY_API_KEY"
```

```bash
export DOUBAO_GATEWAY_API_KEY="$(cat /root/.codex/doubao-work.key)"
codex exec --skip-git-repo-check --sandbox read-only "用 shell 执行 printf hello 并原样返回输出"
```

### Systemd 示例

```ini
[Unit]
Description=Doubao Cloud Gateway (OpenAI Responses API)
After=network-online.target

[Service]
EnvironmentFile=/etc/doubao-gateway.env
ExecStart=/usr/bin/node /data/opt/doubao-cloud-dispatch/bin/doubao-cloud-gateway.mjs
Restart=on-failure
RestartSec=2

[Install]
WantedBy=multi-user.target
```

### 网关环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `18787` | 监听端口 |
| `DOUBAO_GATEWAY_API_KEY` / `DOUBAO_GATEWAY_API_KEY_FILE` | 空 | Bearer / `X-API-Key` 鉴权；空则不校验 |
| `DOUBAO_GATEWAY_MODEL` / `DCD_MODEL_KEY` | `person-deepseek-v4-1-flash-261017` | 云端 `model_item_key`，多个用逗号分隔；第一个为默认模型。网关只接受此列表中的模型，其他 `model` 直接返回 400 `model_not_found`，不会透传给云端兜底 |
| `DOUBAO_GATEWAY_MODEL_ALIASES` | 空 | 显式模型别名，如 `gpt-6.3-astra=person-deepseek-v4-1-flash-261017`；别名目标必须在 `DOUBAO_GATEWAY_MODEL` 列表中，仅用于兼容 Codex 桌面端固定发送的内置模型名，日志会记录别名映射 |
| `DOUBAO_GATEWAY_PROFILE` | `auto` | `auto\|desktop\|mac\|ios\|android` |
| `DCD_FALLBACK_PROFILES` | `desktop,mac,ios,android` | auto 模式 profile 顺序 |
| `DOUBAO_GATEWAY_TIMEOUT_SEC` / `DCD_TIMEOUT_SEC` | `600` | 单次云端请求超时秒数 |
| `DCD_COOKIE_FILE` / `DCD_COOKIE` | — | Cookie 文件/字符串 |
| `DCD_STATE_FILE` | `~/.config/doubao-cloud-dispatch/sessions.json` | 续聊状态 |
| `DCD_DEVICE_ID` / `DCD_APP_ID` | — | 仅云工作任务派单的默认目标设备 |
| `DOUBAO_GATEWAY_DEBUG=1` | — | 在日志打印云端原始回复（排障用） |
| `DOUBAO_GATEWAY_DUMP_REQUEST=<path>` | — | 把最后一次 `/v1/responses` 请求体写到文件（排障用，注意含对话内容） |

## 官方豆包 CLI 多账号治理（dcd official）

官方 `@bytedance/doubao-cli` 在本仓库里作为 **DCD 的内置治理能力**（`dcd official`）管理，不进入 Responses 网关调用链。适合需要云派单且目标设备必须登录豆包工作客户端在线的场景；不需要官方客户端的纯云端对话/Codex 用法可完全忽略这一节。

### 账号配置

本机账号配置默认放在**仓库内** `config/official-cli.json`（已 gitignore，权限建议 `600`），也可用 `--config` 或 `DCD_OFFICIAL_CONFIG` 覆盖；仓库只保留脱敏模板 `config/official-cli.example.json`。运行日志和升级锁也默认落在仓库内 `var/log/` 与 `var/run/`，不写 `/etc` 或 homelab 目录。

每账号包含 `name`/`user`/`home`/`cli`/`service`，`packageDir` 和 `npmPrefix` 可从 `cli` 的 npm 全局 symlink 自动推导；`onlineCheck` 支持：

- `headless-device`：DCD 内置检测，读取 headless `session.json` 的 cookies，直接查询 `/alice/dispatch/all_devices` 按 `deviceId` / `deviceName` 判断在线；
- `log-heartbeat`：解析官方客户端 native 日志中的 `cli_dispatch_authorization` 200 心跳；
- `none`：只用 systemd 服务状态守护。

```bash
cp config/official-cli.example.json config/official-cli.json
chmod 600 config/official-cli.json
# 按本机账号修改 home / cli / user / service / onlineCheck
```

### 命令

`dcd official` 是唯一入口（不再有单独的 `doubao-official` 脚本/命令）：

```bash
# 查看所有账号：包版本、运行时版本、最新版本、服务/在线/忙碌状态
node bin/dcd.mjs official status
node bin/dcd.mjs official status --json

# 只看版本升级计划
node bin/dcd.mjs official check

# 查最新版本并升级全部/单个账号（--dry-run 只计划不改动）
node bin/dcd.mjs official update --all --dry-run
node bin/dcd.mjs official update --all --auto
node bin/dcd.mjs official update --account db2

# 重启某账号守护服务
node bin/dcd.mjs official restart --account db2

# systemd 使用的守护入口
node bin/dcd.mjs official guard root
node bin/dcd.mjs official guard db2
```

升级行为：仅当 npm 包或 native runtime 版本落后于官方 `latest` 才更新；有运行中任务（`doubao -C ...`）时 `--auto` 会跳过该账号，不打断任务；更新前停守护服务，通过官方 `doubao update --yes` 更新并退出旧实例，若仅 npm 包落后会补装该账号 prefix，最后无论成功失败都重新拉起守护服务并等待就绪。全局互斥锁默认 `var/run/official-cli-update.lock`。

### Systemd 托管与自动升级

仓库 `deploy/systemd/` 提供四个 unit，只是宿主部署适配层，核心逻辑全部在 `dcd official` 里：

- `doubao-work.service`：`dcd official guard root`
- `doubao-work2.service`：`dcd official guard db2`
- `doubao-official-update.service`：`dcd official update --all --auto`
- `doubao-official-update.timer`：每日 03:30（随机延迟 1 小时）检查并跟随官方升级

```bash
cp deploy/systemd/doubao-work.service deploy/systemd/doubao-work2.service \
   deploy/systemd/doubao-official-update.service deploy/systemd/doubao-official-update.timer \
   /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now doubao-official-update.timer
```

## 云工作任务派单（dcd / doubao-ext）

```bash
# 看账号下可派单设备
node bin/dcd.mjs devices

# 新建「新工作任务」并派单给默认设备
node bin/dcd.mjs ask "用本机 shell 执行 hostname 和 date，把结果发我"

# 自动续聊最近会话 / 指定会话
node bin/dcd.mjs ask -c last "再执行一次 pwd"
node bin/dcd.mjs ask -c 38461121062231298 "继续刚才的任务"

# 查看保存的会话
node bin/dcd.mjs sessions

# 指定设备 / 模型 / 超时 / JSON 输出
node bin/dcd.mjs ask "看看磁盘占用" --device <deviceId> --app <appId> --model person-deepseek-v4-1-flash-261017 --timeout 300 --json

# 统一入口（local runtime 默认；云派单加 --runtime cloud）
node bin/doubao-ext.mjs --runtime cloud --new --json "只回复 pong"
```

云派单的关键请求字段：`option.conversation_mode=2`、`conversation_init_option/ext`、`general_task_param.agent_task_param.selected_device_id/app_id` 与 `task_input_json.selected_device` 指向目标设备；`ext.fp` 在普通对话中保留、工作任务中不带。完整说明见 `src/cloud/protocol.mjs`。

### 编程调用

```js
import { dispatch, listDevices, createSigner } from './src/index.mjs';

const signer = await createSigner();
try {
  const r = await dispatch({
    text: '用本机 shell 执行 echo hello',
    signer,
    selectedDeviceId: '2108185145512795',
    selectedAppId: 1072024,
  });
  console.log(r.conversationId, r.text, r.toolCalls);
} finally { signer.close(); }
```

## 目录结构

```
bin/doubao-cloud-gateway.mjs   OpenAI Responses API 网关入口
bin/doubao-ext.mjs             unified 入口（local ACP / cloud runtime）
bin/dcd.mjs                    DCD CLI：云派单 + official 官方 CLI 多账号治理
bin/doubao-local-ext           旧式 CLI 参数兼容脚本（非网关依赖）
src/official/                 官方 CLI 配置 / 版本 / 在线检测 / 升级 / 守护模块
config/official-cli.example.json  官方 CLI 多账号配置模板（本机配置放 config/official-cli.json，不入库）
deploy/systemd/               官方 CLI 守护与每日自动升级 unit
src/gateway/responses.mjs      Responses 请求扁平化、工具协议、解析器、SSE
src/gateway/cloud.mjs          网关配置 + 云端 chat 封装
src/gateway/server.mjs         HTTP 服务（/health、/v1/models、/v1/responses）
src/cloud/protocol.mjs         请求构造（普通对话 / 工作任务）
src/cloud/sdk.mjs + signer.mjs bdms-sdk 下载校验与 a_bogus 签名
src/cloud/dispatch.mjs         dispatch / listDevices
src/cloud/cookies.mjs          Cookie 解析/加载
src/cloud/sse.mjs              SSE 解析聚合
src/cloud/sessions.mjs         本地会话状态（自动续聊）
src/cloud/failover.mjs         profile 回退与冷却
src/cloud/mobile-*.mjs         iOS/Android 离线协议适配
src/ext.mjs                    local/cloud 统一运行时
src/index.mjs                  核心导出
scripts/extract-cookies.mjs    从 Chromium Cookies 导出
scripts/import-mobile-offline.mjs  导入移动端离线 profile 包
test/cloud-*.test.mjs          node:test 离线单测
test/official-cli.test.mjs     官方 CLI 多账号治理单测
```

## 测试

```bash
npm test              # 云核心 + 网关单测（离线）
npm run test:live     # 真实网络（默认跳过，需 DCD_LIVE=1 + 已配置 cookie）
```

## 已知限制

- **Cookie 过期**：登录态会过期或触发验证码风控（`needs_captcha`）；失效时重新登录并导出 Cookie。
- **CDN SDK 更新**：`BDMS_SDK_URL` / `BDMS_SDK_SHA256` 固定在 `src/cloud/sdk.mjs`；豆包前端发版后哈希不匹配会报错，需要更新 URL/哈希（或 `DCD_SKIP_SDK_SHA=1` 临时跳过并确认格式仍匹配）。
- **设备离线/未授权**：云派单前用 `dcd devices` 看 `authorized` / `is_online`；目标设备必须登录同一账号且豆包工作客户端在线。
- **工具覆盖**：网关只桥接顶层 `function` 工具；`apply_patch` 等 custom 工具、namespace 工具、`web_search` 不直接透传，文件修改走 `exec_command`。
- **流式延迟**：云端文本接口非 token 流，网关在完整结果返回后一次性输出 SSE 事件；期间用 keepalive 维持连接。
- **超时**：默认 600 秒（`DOUBAO_GATEWAY_TIMEOUT_SEC` / `--timeout`）；设备执行过久时云端可能转后台。

## License

MIT © 2026 athlon18
