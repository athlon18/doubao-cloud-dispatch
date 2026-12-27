# 云工作任务派单

通过 `dcd` / `doubao-ext` 或编程 API 向已登录账号下的在线设备派发云工作任务。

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
