# 2026-12-21 17:17–17:47 通道并发槽被挂起请求堵死（客户端断开未中止上游）

## 现象

- 17:17–17:28 期间 `codex-ext` 连续出现 23 次 `idle timeout waiting for SSE` / `stream disconnected`，自迭代 wake/planner/worker 批量失败。
- 网关 `journalctl -u doubao-cloud-gateway` 17:17:52 之后长时间没有完成日志；进程只挂着 1 条到 `api-normal.doubao.com:443` 的 ESTAB 连接（17:39 检查确认）。
- 17:34 用真实 key 发 `只回复ok` 请求 65s 无响应；其他账号均显示 `跳过 通道冷却中（mac:samantha）`，只有 1 个 iOS 账号可用。
- 重启网关后同一探针 3.27s 返回 `ok`，确认是单条上游请求永久挂起把通道堵死。

## 根因

1. 风控台账把 3 个 Mac 账号合并到同一 `mac:samantha` 通道并设置 `maxConcurrentPerChannel=1`，唯一可用的 iOS 账号通道也只能同时跑 1 个请求。
2. 网关 `timeoutSec=0`（有意允许超长思考），`dispatchWithFallback` 把 `timeoutMs=0` 传给 `dispatchMobileOffline`，覆盖了它 180s 的默认值 → 上游单个请求挂住时没有任何超时。
3. 网关没有监听客户端断开并传递 `AbortSignal`：Codex 的 300s SSE 空闲超时断开后，服务端仍在等上游；通道槽不释放，后续请求全部排队（且客户端等到超时也会离开），形成死锁式堆积。
4. 账号级队列（`enqueue`）和通道闸门队列（`enqueueChannel`）都不感知取消，排队中的请求也要等前面请求跑完。

## 修复（提交 `90869b6`）

- `createGatewayServer` 为每个推理请求创建 `AbortSignal`，在 `res.close` 且未正常写完时触发 abort，覆盖 Responses / Chat Completions / Anthropic 的流式与非流式调用。
- 信号透传链路：`server.mjs` → `streamGatewayChat` → `account-pool.mjs` → `cloud.mjs`（`cloudChat`）→ `failover.mjs`（`dispatchWithFallback`）→ `dispatch.mjs` / `mobile-offline.mjs` 的 `AbortController`。
- `account-pool.mjs`：账号队列与通道闸门队列都支持 `signal`，排队中断开立即返回 `{__aborted:true}`，不再占通道槽；`invoke` 前二次检查。
- 中止归类为 `CLIENT_ABORTED`（`AbortError`）：不写风控冷却台账、不切换其他 profile/账号，直接结束；`session-affinity` 在客户端中止时保留续聊游标。
- 流式 writer 增加 `res.destroyed` 保护，keepalive 与 `res.end()` 避免写已销毁响应。
- 测试：`cloud-risk-ledger.test.mjs` 新增通道闸门排队中止用例；`cloud-gateway-streaming.test.mjs` 新增流式客户端断开中止上游用例；`cloud-mobile-offline.test.mjs` 新增 `timeoutMs:0` 下外部 AbortSignal 立即中止与 failover 不重试用例。
- 全量 `node --test test/cloud-*.test.mjs`：235 通过 / 0 失败；`check:legacy` 干净。

## 部署与线上验证（17:46 CST）

- `systemctl restart doubao-cloud-gateway.service` 加载新代码；`/health` ok。
- 真实流式请求（约300字生成）在收到 200 头后 1.5s 主动 abort：日志出现 `req_5b75609e... cloud error: client disconnected`，随后的 `/v1/responses` 请求 3s 内正常返回，通道未再堵死。
- 非流式探针在排队 35s 后被客户端断开，日志 `req_0c1ab191... POST /v1/chat/completions error: client disconnected`，确认非流式路径同样中止。
- 生产风控策略保持不变（`maxConcurrentPerChannel=1`、`channelMinIntervalMs=300`）；本次修复只解决“客户端离开后仍占槽”的问题。若单通道吞吐仍不足，应另行评估并发度或分流账号。