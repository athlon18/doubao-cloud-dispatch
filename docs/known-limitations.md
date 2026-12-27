# 已知限制

当前版本的边界、风控/冷却语义、移动端离线协议与客户端版本相关限制。

## 已知限制

- **Cookie 过期与限流冷却**：`710022004` 是 `/samantha/chat/completion` 场景/共享出口级风控（线上表现为 HTTP 200 SSE `STREAM_ERROR`、约 395ms 秒拒、响应很小、不消耗生成流量），官方 Mac/iOS 实机在同账号上无弹窗；网关按通道 `mac:samantha` 熔断并将账号保持可用，多账号同窗同码失败会自动升级为通道熔断，通道闸门限制同通道并发/间隔避免再次触发。`710022002` 等按动态映射处理。只有上游显式返回其他验证挑战（非 `710022004`）才写人工验证挂起。策略、事件、冷却均在「风控中心」及 `dcd risk` 动态维护。
- **CDN SDK 更新**：`BDMS_SDK_URL` / `BDMS_SDK_SHA256` 在 `src/cloud/sdk.mjs` 固定；豆包前端发版后若更换 SDK 文件，哈希不匹配会报错，需要先回归聊天与本地签到签名再更新 URL/哈希（或 `DCD_SKIP_SDK_SHA=1` 临时跳过，仅限排障）。目前官方活动页与本地固定 SDK 的签到返回一致，但 SDK 升级属于独立变更，不能静默替换。
- **纯 HTTP 脱机签到参数**：写请求必须用账号桌面身份 query（`aid=582478`、`web_tab_id`、`Agw-Js-Conv: str`）、`a_bogus` 签名和 `{"scene":"pc_incentive_task_mvp_v3"}` 请求体；`biz_params` / `AgwCommonParam` 在该签到接口未传，序列化后不存在。旧写法用 `aid=1044603` / 空 `biz_params` 才返回 `710010702`。2026-12-23 幂等与首次签到均已实测通过；改动后用已签账号做幂等回归，再对未签账号执行。
- **版本巡检 Phase 1**：`VersionMonitor` 运行在网关进程内，状态在 `version-monitor.json`；客户端上报只接收公开版本字段，不采集设备标识或凭据。
- **设备离线/未授权**：云派单前用 `dcd devices` 查看 `authorized` / `is_online`；目标设备需登录同一账号且豆包工作客户端在线。
- **能力边界**：网关不代理由服务端执行的 `web_search` / `tool_search`；云端文字对话不接收图片；思考档位会从 Responses `reasoning.effort` / Chat `reasoning_effort` 归一化传入上游，但不代理 `reasoning.summary` 与 `verbosity`。
- **流式粒度**：云端按文本块推送，网关逐块实时转发，不保证逐 token；模型输出 `{"tool_calls":[...]}` 时，单个调用对象闭合即转换发出；代码围栏内的工具 JSON 与 `apply_patch` 补丁需收齐后一次发出。
- **会话退出**：管理后台 `logout` 清除浏览器 Cookie；会话令牌为无状态 HMAC 令牌，不维护服务端黑名单，泄露时可通过 `dcd admin reset-token` 重置管理员令牌与签名密钥使全部旧会话失效。
- **超时**：默认 600 秒，可在后台配置或 `dcd config set --timeout` 调整；设备执行过久时云端可能转后台。
- **iOS Grace 离线签名**：仅恢复 Grace 16.2.1 的 f13 variant 12 分支（通过 `_rticket` 搜索命中）；PB 的 `f23.field1` 已按 `2*T-C` 同步，`f3` 可随机化，`f15`/`f16`/`f23` 其他子字段/`f24` 仍复用抓包模板。已验证模板抓取 6,406 秒后仍可用；`expiresAt` 是本地保护期，到期后先延长并用真实请求验证，只有上游拒绝或登录态失效时才需要重新导出会话包；Android 不在该签名路径内。多账号池中每个账号使用独立 `mobile-ios-<suffix>.json`、独立 Cookie 与 `x-Tt-Token`，不要共用主账号模板作为登录态替代；详见 [ios-grace-16.2.1.md](ios-grace-16.2.1.md) 与 [account-routing-and-checkin.md](account-routing-and-checkin.md)。
- **Android 16.2.0 离线协议**：面向协议研究与离线回归，不是官方 SDK；`ee.info`、载荷格式与 30 对 header 顺序绑定 16.2.0（`16020040`，`armeabi-v7a`），默认工作台模式 `conversation_mode: 'office'`，普通聊天需显式传 `payloadOptions: { conversationMode: 'chat' }`。全动态签名已把库哈希、dex、native 方法、signer offset 与 bootstrap 材料外置为私有 manifest，但当前仅在 16.2.0 完成真实服务端验收；升级版本仍需按 [`android-dynamic-signer.md`](android-dynamic-signer.md) 重新定位并校验锚点。上游结构变化需重新抓包更新材料。
