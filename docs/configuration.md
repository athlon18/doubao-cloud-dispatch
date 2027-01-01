# 配置与部署

配置目录、数据文件、网关参数、环境变量与 systemd 部署说明。默认配置目录为 `~/.config/doubao-cloud-dispatch/`（可用 `DCD_CONFIG_DIR` 覆盖），敏感文件保持 `0600`。

## 配置与数据文件

默认目录 `~/.config/doubao-cloud-dispatch/`（可用 `DCD_CONFIG_DIR` 覆盖），文件均以 `0600` 权限原子写入：

| 文件 | 内容 |
| --- | --- |
| `config.json` | `gateway`: `host` / `port` / `defaultModel` / `fallbackModels` / `profile` / `fallbackProfiles` / `timeoutSec`，以及高级字段 `firstByteTimeoutSec` / `streamIdleTimeoutSec` / `zeroQuotaWeight` / `streamEnabled` / `nonStreamEnabled` / `streamKeepaliveMs` / `chatStreamIncludeUsage` / `routingStrategy` / `failoverEnabled` / `sessionStickyEnabled` / `contextReuseEnabled` / `maxAccountAttempts` / `cooldownSec` / `accountMinIntervalMs` / `enableResponses` / `enableChatCompletions` / `enableAnthropic` / `maxBodyMb`；`admin`: 管理员令牌哈希与签名密钥 |
| `accounts.json` | 豆包账号池：`id` / `label` / `cookieHeader` / `enabled` / `primary` / `priority` / `profile` / `identity` / `routes[]` / `createdAt` / `updatedAt`；`routes` 每项含 `profile`、`label`、`enabled`、自己的 `identity`、可选 `offlineFile`（iOS 独立会话包）与可选 `clientPack`（固定客户端版本画像），按声明顺序尝试 |
| `keys.json` | 网关 API 密钥：`keys[]`（`id` / `label` / `key` / `enabled` / 时间戳）与 `activeKeyId` |
| `cookies.json` | 旧版 Cookie 文件（若存在会被 `dcd setup` 导入） |
| `risk-ledger.sqlite3` | SQLite 风控台账（`risk_blocks` 冷却/挂起、`risk_events` 延迟与响应字节事件、`risk_policies` 动态策略）：通道条目按 `channel:<profile>:<transport>`，账号条目按 `accountId:*`；启动时一次性迁移旧 `rate-limit.json`，仅保留人工验证挂起、丢弃会误伤整池的旧 710022004 瞬态账号冷却 |
| `sessions.json` | 云派单续聊状态 |
| `quota.json` | 各账号最近一次成功的额度快照（`totalRemaining` / `expiringAt` / `fetchedAt`），供 `balanced` 路由使用；快照超过 6 小时不参与余额权重 |
| `account-overview.json` | 账号页快照：本地缓存的额度/签到/资料与 `checkinAuto`、`checkinPending`、`checkinNextAttemptAt`、快照时间；后台默认读它，显式刷新才更新 |
| `mobile-ios.json` / `mobile-ios-<accountSuffix>.json` | iOS 离线会话包（`0600`）：主账号与每个备用账号各自独立，绝不能共用同一份 Cookie / `x-Tt-Token`；每账号通过 `routes[].offlineFile` 绑定 |
| `gateway-sessions.json` | `/v1` 网关会话映射（仅保存账号 ID、云端 `conversationId/sectionId/lastMessageIndex` 与历史块数量/摘要，不保存提示词正文；TTL 30 分钟、LRU 512 条） |
| `version-monitor.json` | 版本巡检状态：`lastCheckAt`、版本快照、`drifts`、`changes`、告警状态与公开客户端上报；不含 Cookie/Token/device_id/fp |
| `client-packs/` | 客户端画像包目录（热加载）：`<surface>/<版本>.json` 多版本 pack 与 `active.json`（active 指针/回滚栈/灰度）；仅公开版本元数据与指纹，不含账号凭据，详见 [client-profile-packs.md](client-profile-packs.md) |
| `qoder/` | Qoder 签到独立数据目录：`config.json`、`accounts.json`、`state.json`、`checkin.log`、`machine_id_<realm>` 等（凭据文件 `0600`），不写入豆包账号池 |
| `workbuddy/` | WorkBuddy 签到独立数据目录（`0700`）：`config.json`（时区/超时/账号间隔）、`accounts.json`（国内版/国际版令牌与账号，`0600`）、`state.json`（每账号最近结果/成功日期/余额/完整活动与资源包快照/连续失败，`0600`）、`checkin.log`（最近 240 行脱敏日志，`0600`） |
| `checkin-scheduler.json` | 通用签到调度器状态（`0600`）：各 `driver=hub` 提供方的业务日、尝试次数、退避时间与结果摘要，不含凭据；重启后同日防重复 |

`gateway` 高级配置项（均可在管理后台「高级设置」或 `dcd config set` 中调整）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `streamEnabled` | `true` | 允许流式输出；关闭后 `stream: true` 请求返回 400 `streaming_disabled` |
| `nonStreamEnabled` | `true` | 允许非流式输出；关闭后 `stream: false` / 未传 stream 返回 400 `non_streaming_disabled` |
| `streamKeepaliveMs` | `15000` | SSE `: keepalive` 心跳间隔（0–300000，0 关闭） |
| `firstByteTimeoutSec` | `45` | 单账号尝试首包超时秒数（0–600，0 关闭）；流式与非流式均从尝试开始计时，收到首个事件后切换为流空闲计时 |
| `streamIdleTimeoutSec` | `60` | 流式输出期间相邻事件最长空闲秒数（0–600，0 关闭）；超时按账号输出前失败处理，可切换账号 |
| `zeroQuotaWeight` | `0.1` | `balanced` 路由下零额度账号的参与权重（0–20，0 表示不参与）；调高后零额度账号仍能分到请求 |
| `chatStreamIncludeUsage` | `false` | 为 true 时 Chat Completions 流式强制附带 usage 统计块 |
| `routingStrategy` | `round_robin` | `round_robin` 轮询启用账号；`priority` 按主账号与排序顺位优先；`balanced` 按额度快照加权抽签（余额占比×4 + 闲置小时封顶 5 + 72h 内临期 +2，1.0 基线不饿死低额度号）；有备用账号时主账号仅作最后兜底 |
| `failoverEnabled` | `true` | 账号在输出前失败时是否切换下一个账号；单请求连续 2 个账号触发人机验证会提前熔断 |
| `sessionStickyEnabled` | `true` | 同一会话键优先固定同账号；暖账号列表保留最多 3 个最近成功账号，失败时先接力再 promote |
| `contextReuseEnabled` | `true` | 同账号且历史严格前缀增长时复用云端 `conversationId` 并只发送新增 block；换号、协议变化、历史压缩或续聊失败自动回退全量新会话 |
| `maxAccountAttempts` | `0` | 单请求最多尝试账号数，0 为不限制（0–100） |
| `cooldownSec` | `0` | 仅覆盖网关限流 `710022002` / 普通 429 的基准冷却秒数；0 沿用内置默认值（`710022002` 首档至少 120 秒，连续命中指数退避，封顶 15 分钟；普通 429 默认 60 秒起）；`retryAfter` 优先。人机验证不由此项控制（0–86400） |
| `accountMinIntervalMs` | `1200` | 同账号请求强制串行，并保持最小请求间隔；命中 `710022002` 后间隔自适应翻倍（上限 15000ms），成功后每次只回落 20%；0 表示关闭最小间隔但仍串行（0–600000） |
| `enableResponses` / `enableChatCompletions` / `enableAnthropic` | `true` | 对应协议端点开关；关闭后返回 404 `endpoint_disabled` |
| `maxBodyMb` | `20` | 网关请求体上限（1–200 MB），超限返回 413 |

`profile` / `fallbackProfiles` 是未绑定账号线路时的默认通道配置：账号自身已绑定客户端身份（`identity` / `profile`）或配置了 `routes[]` 线路时，始终按账号自身线路派发，不会因为这里的全局默认值跨端串用身份。

风控策略（`risk_policies`）的可编辑字段、数值范围与默认值由 `src/cloud/risk-ledger.mjs`（`DEFAULT_RISK_POLICY` / `RISK_POLICY_INT_LIMITS`）定义，并通过 `GET /api/admin/meta` 的 `riskPolicy` schema 下发到管理后台表单；包含 `enabled`、`autoClearAccountsOnShared`、关联窗口/共享失败阈值、账号与通道冷却基准/上限、连续命中倍率、每通道并发与最小间隔、事件保留天数及 `codeScopes` 错误码作用域映射。

环境变量作为兼容/兜底配置保留，推荐优先使用 `dcd setup`、`dcd config set` 或管理后台页面：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` / `PORT` | `127.0.0.1` / `18787` | 监听地址与端口 |
| `DOUBAO_GATEWAY_API_KEY` / `DOUBAO_GATEWAY_API_KEY_FILE` | 空 | 旧版网关鉴权密钥/密钥文件 |
| `DOUBAO_GATEWAY_MODEL` / `DCD_MODEL_KEY` | 目录第一项 | 默认模型 |
| `DCD_FALLBACK_MODELS`（或 `DOUBAO_GATEWAY_FALLBACK_MODELS`） | 空 | 模型排队回退链，逗号分隔（Web 配置亦可） |
| `DOUBAO_GATEWAY_PROFILE` | `auto` | `auto\|desktop\|mac\|ios\|android` |
| `DCD_FALLBACK_PROFILES` | `desktop,mac,ios,android` | auto 模式 profile 顺序 |
| `DOUBAO_GATEWAY_TIMEOUT_SEC` / `DCD_TIMEOUT_SEC` | `0` | 单次云端请求超时秒数；0 表示不限制总时长（默认） |
| `DCD_FIRST_BYTE_TIMEOUT_SEC` | `45` | 单账号尝试首包超时秒数；0 关闭 |
| `DCD_STREAM_IDLE_TIMEOUT_SEC` | `60` | 流式输出相邻事件空闲超时秒数；0 关闭 |
| `DCD_ZERO_QUOTA_WEIGHT` | `0.1` | `balanced` 路由下零额度账号权重 |
| `DCD_COOKIE_FILE` / `DCD_COOKIE` | — | 旧版 Cookie 文件/字符串兜底 |
| `DCD_STATE_FILE` | `~/.config/doubao-cloud-dispatch/sessions.json` | 续聊状态文件 |
| `DCD_CONFIG_DIR` | `~/.config/doubao-cloud-dispatch` | 管理配置目录 |
| `DCD_DEVICE_ID` / `DCD_APP_ID` | — | 云派单目标设备/应用 ID |
| `DCD_CLIENT_APP_ID` / `DCD_CLIENT_DEVICE_ID` / `DCD_DEVICE_NAME` / `DCD_BOT_ID` | 通用占位值 | 云派单本地客户端身份 |
| `DCD_WORKSPACE` / `DCD_AGENT_WORKSPACE` / `DCD_HOME_DIR` / `DCD_SKILL_PATHS` | 通用占位路径 | 云派单/云对话中本机工作区、主目录与技能路径（技能路径用逗号分隔） |
| `DCD_IOS_OFFLINE_PROFILE` / `DCD_ANDROID_OFFLINE_PROFILE` | `~/.config/doubao-cloud-dispatch/mobile-<profile>.json` | 全局移动端离线会话包默认路径；多账号池在 `accounts.json` 的 `routes[].offlineFile` 为每个账号指定独立包，不要用全局环境变量覆盖多账号线路 |
| `DCD_CHECKIN_SCHEDULER` | 开启 | 自动签到调度器开关（`false` / `0` / `off` 关闭；也可用 `gateway.checkinScheduler.enabled`） |
| `DCD_WORKBUDDY_SCHEDULER` | 开启 | 仅关闭 WorkBuddy 提供方的自动调度（`0` / `false` / `off`）；不影响 Qoder/豆包，手动签到仍可用 |
| `DCD_CHECKIN_INITIAL_DELAY_MS` / `DCD_CHECKIN_TICK_MS` / `DCD_CHECKIN_JITTER_MS` / `DCD_CHECKIN_ACCOUNT_GAP_MS` | `5000` / `60000` / `20000` / `3000` | 自动签到启动延迟、检查间隔、随机抖动、账号间隔（毫秒） |
| `DCD_CHECKIN_COOLING_RETRY_MS` / `DCD_CHECKIN_ERROR_RETRY_MS` / `DCD_CHECKIN_NO_TASK_RETRY_MS` / `DCD_CHECKIN_AUTH_RETRY_MS` | `120000` / `300000` / `21600000` / `21600000` | 账号冷却、临时失败、无活动、登录失效后的下轮重试等待（毫秒）；每日领取提交上限 2 次 |
| `DCD_SELFCHECK` | 开启 | 后台离线会话包自检开关（`false` / `0` / `off` 关闭） |
| `DCD_SELFCHECK_INITIAL_DELAY_MS` / `DCD_SELFCHECK_TICK_MS` | `10000` / `600000` | 自检启动延迟与检查周期（毫秒） |
| `DCD_BUNDLE_EXPIRING_SOON_DAYS` | `3` | 离线包距离 `expiresAt` 不足该天数时给出临期告警 |
| `DCD_VERSION_MONITOR_ENABLED` | `true` | 是否随网关进程启用版本巡检定时循环 |
| `DCD_VERSION_MONITOR_INTERVAL_SEC` | `1800` | 版本巡检周期（秒） |
| `DCD_VERSION_MONITOR_JITTER_SEC` | `30` | 版本巡检周期随机抖动上限（秒） |
| `DCD_VERSION_MONITOR_COOLDOWN_SEC` | `1800` | 相同告警冷却去重窗口（秒） |
| `DCD_VERSION_MONITOR_STARTUP_DELAY_SEC` | `60` | 网关启动后首次巡检延迟（秒） |
| `DCD_VERSION_MONITOR_STATE_FILE` | `<configDir>/version-monitor.json` | 版本巡检状态文件路径 |
| `DCD_ANDROID_DYNAMIC_MANIFEST` | 空 | 全动态 Android 签名 manifest 路径（`dcd.android-dynamic-profile/v1`）；也可用 sidecar `--manifest` 传入，manifest 及 bootstrap 材料必须私有 |
| `DCD_RATE_LIMIT_FILE` / `DCD_RATE_LIMIT_COOLDOWN_SEC` | 配置目录下 `risk-ledger.sqlite3` / 策略默认值 | 风控 SQLite 台账位置（`.json` 自动映射为 `.json.sqlite3`）；冷却基准优先读取数据库 `risk_policies`，环境变量仅作兼容兜底 |
| `DCD_ACCOUNT_MIN_INTERVAL_MS` | `1200` | 同账号最小请求间隔兜底值 |
| `DOUBAO_GATEWAY_DEBUG=1` | — | 打印云端原始回复（排障用） |
| `DOUBAO_GATEWAY_DUMP_REQUEST=<path>` | — | 写出最后一次网关请求体（排障用，含对话内容） |
