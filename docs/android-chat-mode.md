# Android 16.2.0 普通聊天模式（`conversationMode: 'chat'`）

> 跨平台总览与版本矩阵见 [`mobile-offline-overview.md`](mobile-offline-overview.md)；版本适配与校验流程见 [`mobile-versioning.md`](mobile-versioning.md)。

默认 `buildAndroidPayload` 仍生成工作台（`conversation_mode: 'office'`）载荷，保持既有网关调用不变。
需要走 App「对话」Tab 的普通聊天模式时，传入 `conversationMode: 'chat'`：

```js
await dispatchMobileOffline('android', {
  text: '你好',
  file: 'mobile-android.json',
  payloadOptions: { conversationMode: 'chat', needCreateConversation: false },
});
```

## 字段对照（与 `fresh295` 真机新对话抓包一致）

| 字段 | office 默认 | chat 预设 |
|---|---|---|
| `option.aggregate_params.conversation_mode` | `office` | `chat` |
| `option.aggregate_params.mode_id` | `3` | `1` |
| `option.aggregate_params.model_item_key` | `person-deepseek-v4-1-flash-261017` | `0` |
| `option.aggregate_params.computer_status/type` | `online/cloud` | 不发送 |
| `option.agent_mode` / `ext.agent_mode` | `1` / `'1'` | `2` / `'2'` |
| `option.need_deep_think` / `ext.need_deep_think` | `10001` / `'10001'` | `0` / `'0'` |
| `option.conversation_init_ext` | 带 `agent_task_param` | 仅 `mode_id/model_item_key/reasoning_effort` |
| `option.model_config.model_extra_params` | 默认模型参数 | `{}` |
| `ext.general_task_param` | 工作台字段 | `need_modify_conversation/server_do_compare/task_input_json` |
| `option.general_task_param` | `source_type: 1` + 工作台字段 | `source_type: 0`，无 `agent_task_param/runtime_type` |

## 验证

- 单元测试：`test/cloud-android-offline.test.mjs` 新增 chat 预设断言（默认 office 不变）。
- 本地结构对比：生成载荷与 `fresh295_chat_request_plain.json` 深度比较（忽略时间戳/消息 ID/随机 unique_key）差异数为 0。
- 真实服务端 E2E（2026-12-21）：网关使用 `conversationMode: 'chat'` 发送 `301`，HTTP 200，`responseEncrypted=true`，`SSE_ACK=1`、`CHUNK_DELTA=18`、`finishReason=succeed:completion`，新会话 `conversationId=38461260339464962`。敏感材料只保留在本机私有目录。
