# 2026-12-21 官方账号「主对话」被网关工作请求污染

## 现象

豆包桌面端「主对话」出现 `[GATEWAY TOOL PROTOCOL — HIGHEST PRIORITY]` 原始提示词、工作模式产物（summary.md/document.md/evidence.json）和任务进度。

## 根因

- `mobile-ios.json` 是抓包生成的 iOS 离线会话包，包含抓包当时的官方客户端会话状态：`conversationId=189787789067778`（用户账号里的「主对话」）、`lastSectionId`、`lastMessageIndex`。
- `buildMobileOfflineRequestForUrl` 在调用方未传 `conversationId` 时隐式回退到 `bundle.conversationId`，且把返回的新游标回写进会话包；`dispatchWithFallback` 的 iOS/Android 分支又把 `conversationId` 固定写成 `undefined`，导致所有网关会话都落进同一个「主对话」。
- 网关使用 DeepSeek / 2.1 Lite 模型，这两个模型在官方目录里只在「工作」模式提供（mode_id=3, agent_mode=1），所以这些内部网关 prompt 在官方客户端里被渲染成工作模式任务页面。
- iOS `/chat/completion` 新建会话需要 `client_meta.local_conversation_id` + `option.need_create_conversation=true`；只发空 `conversation_id` 会报 `710020202 common invalid param`。

## 修复

1. 离线会话包只保留登录态/设备身份；`buildMobileOfflineRequestForUrl` 默认不再读取 `bundle.conversationId/lastSectionId/lastMessageIndex`，除非显式 `allowBundleConversation:true`。
2. 新建会话时发送 `local_conversation_id` + `need_create_conversation:true`；续聊必须显式携带 `conversationId + lastSectionId + lastMessageIndex`。
3. `session-affinity` 缓存增加 `profile`，续聊时传 `conversationProfile` 且要求与当前账号 profile 兼容；`dispatchWithFallback` 只在 `conversationProfile === profile` 时把会话状态透传给 iOS/Android 离线通道，桌面会话 ID 不会串入移动端。
4. `dispatchMobileOffline` 默认 `persistState=false`，网关请求不再改写会话包。
5. 清理生产 `mobile-ios.json` 中抓包带入的会话字段，清空 `gateway-sessions.json` 里指向 `189787789067778` 的映射（备份在 `/data/backup/dcd-conversation-isolation-*`）。

## 验证

- 单元测试 221/221 通过；`check:legacy` clean；`check:version` 0 drift。
- 线上 iOS 新建会话成功：返回新 `conversationId`，续聊复用同一会话，不再写入 `189787789067778`。
- 网关 `/v1/responses` 200 返回 `OK`；重启后新会话映射全部为独立的新 conversationId，`profile=ios`。
