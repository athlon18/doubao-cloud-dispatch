# 网关协议与客户端接入

三协议网关端点、流式事件、工具调用桥、模型目录快照与客户端接入说明。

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
- `fallbackModels` 是模型级排队回退链（最多 20 个，按顺序去重）：主模型返回“前方还有 N 个任务，正在排队中”或同类排队错误时，网关会自动切换到下一个目录内存在的备用模型；不会因为账号限流/人机验证切换模型。Web 管理后台「配置 → 模型与路由」可增删和排序，保存后热生效。

### 上下文窗口档位

官方模型目录里部分模型带 `context_length_config`（例如 Windows 豆包 2.43.6 的 DeepSeek V4.1 Flash 支持 `256k / 300k / 1m`，默认 `300k`）。网关解析该配置并提供两种选择方式：

- **模型能力接口**：`/v1/models` 的基础条目保留 `context_window`（默认档位数值）并附加 `context_window_options`（`key / name / context_window / default`）；同时为每个非默认档位生成虚拟模型变体 `<model-id>--ctx-<key>`（`display_name` 带档位后缀，`base_model` / `context_length_key` 标注来源，`context_window` 为该档数值）。Anthropic 格式的 `/v1/models` 也会列出这些变体。
- **请求参数**：三协议入口均接受顶层 `context_length`（别名 `contextLength` / `memory_profile_key`）或 `model_config.memory_profile_key`。使用变体模型时不传参数即按变体档位下发；变体档位与请求参数冲突、模型未声明可选档位却显式传档位、或档位不在模型 `option_list` 中，返回 `400 invalid_context_length`；不传参数且使用基础模型时不下发 `memory_profile_key`，沿用官方默认档位。
- **协议透传**：桌面 `/chat/completion`、Android/iOS 移动协议写入 `option.model_config.memory_profile_key`；Samantha 普通聊天官方 2.43.6 请求本身不带 `model_config`，仅当显式选择档位时在顶层附带 `model_config`（含 `model_item_key`、`memory_profile_key` 等），不选择时保持原请求不变。模型级 fallback 切到备用模型时会清除档位，避免给未声明该档位的模型下发；会话复用按档位隔离。
- **Codex / Qoder 等只支持选模型的客户端**：直接选 `<model-id>--ctx-<key>` 虚拟模型即可；`bin/sync-model-catalog.mjs` 从 `/v1/models` 同步时会把这些变体写入目录，并让变体继承基础模型的 reasoning 档位元数据。
- 说明：档位配置完全由上游模型目录驱动，不在网关硬编码。若当前账号身份的目录未下发 `context_length_config`（例如当前生产 Mac 账号目录），`/v1/models` 不会凭空生成档位；待上游下发或接入对应客户端身份的目录后自动出现。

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
