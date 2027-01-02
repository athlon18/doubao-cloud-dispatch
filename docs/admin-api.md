# 管理后台与接口

网页管理后台页面、扫码登录与账号池管理接口说明。后台默认访问 `http://<host>:<port>/admin`，除登录/会话接口外，`/api/admin/*` 均需有效登录会话。

## 网页管理后台

- 地址：`http://<网关地址>:<端口>/admin`（访问 `/` 会 302 跳转到 `/admin`）
- 登录：使用 `dcd setup` 打印的管理员令牌；服务端只保存 token 的 scrypt 哈希和 HMAC 签名会话，浏览器写入 `HttpOnly; SameSite=Strict` 的 `dcd_admin` Cookie，有效期 24 小时
- 安全建议：默认只监听 `127.0.0.1`；如需对外监听，请配合防火墙/反向代理和 HTTPS，不要直接裸露到公网

页面包含 10 个页签（前端为原生 ES 模块组件 + Vite 打包，源码 `src/admin/web/`，产物 `src/admin/web-dist/`，通过 `/api/admin/ui.js`、`/api/admin/ui.css` 提供；支持 `#/<tab>` 哈希深链、`⌘K` / `Ctrl+K` 命令面板、浅色 / 深色 / 跟随系统三态主题菜单、页面切换骨架屏与统一确认 / 输入弹窗）：

| 页签 | 能力 |
| --- | --- |
| 概览 | 网关监听地址、管理后台入口、CLI 快速开始、账号/密钥/请求统计与「版本与客户端」快捷入口 |
| 版本中心 | 桌面客户端适配器、跨端版本态势、客户端画像包（历史版本表格、详情展开、新增/编辑/删除/设为当前/灰度/回滚）、版本巡检 |
| 账号池 | 扫码/手机号登录添加账号或续期；账号统计卡、搜索与状态筛选（全部/承担流量/未接流量/需关注）、多选批量启停/删除、排序上下移动（序号即尝试顺位，首位为主账号）、账号编辑弹窗（备注/优先级/启用/设主账号/通道 profile 覆盖）、清除该账号冷却、测试连通；账号卡片外显本地缓存额度总数与套餐/赠送分项（默认只读缓存，点刷新才请求上游）、自动签到状态（已签到 / 今日可签·待自动领取 / 暂不可领 / 无活动 / 异常）与最近检查时间，停用账号仍会自动签到且状态未决时提供手动检查/签到按钮；展示账号池分流策略、主/备角色、日常池权重/占比与每账号线路配置；「积分 · Token」弹窗默认读缓存，点刷新显式读取额度/签到/资料，展示上游套餐/额度使用百分比与签到判断（可签时后台自动脱机签到，无需手动点）；以及按账号持久化的 Token 消耗估算（成功请求数、输入/输出/合计、近 7 天与最近调用）；手动粘贴 Cookie 收在「高级」折叠区；展示登录态、统计与冷却状态，不回显 Cookie 原文 |
| API 密钥 | 生成、复制、显示/隐藏、设为当前、停用、重命名、删除 |
| 网关配置 | 分「基础设置 / 高级设置」两种模式：基础含网络、默认模型（可搜索模型选择器）、备用模型（`fallbackModels`，主模型返回排队提示时按顺序自动切换）、`profile`、`fallbackProfiles`（仅作用于未绑定账号线路的账号）、超时；高级含流式/非流式开关、SSE 心跳、首包 / 流空闲超时、强制 usage、路由策略、零额度权重、故障切换开关、最大尝试账号数、限流冷却基准时间、同账号最小请求间隔、三协议端点开关、请求体上限。字段标签、顺序、类型、范围、默认值、选项与 CLI 参数均由 `GET /api/admin/meta` 下发，前端 schema 驱动渲染并生成等效 `dcd config set` CLI 预览、摘要与保存 payload（清空默认模型 / 备用模型 / 后备通道也会输出对应的空值参数）；`host/port` 保存后需重启网关，其余热生效 |
| 模型目录 | 默认读取本地快照；点强制刷新（`?refresh=1`）才用账号身份请求上游并更新快照；模型声明 `context_length_config` 时在「上下文窗口」列展示全部档位并标出默认档 |
| 快速测试 | 选择模型发送一条消息，查看返回内容、耗时、使用的账号与通道；协议下拉选项来自 `/api/admin/meta` 的 `protocols`；带多档上下文的模型会显示「上下文窗口」选择器并通过 `contextLength` 透传 |
| 风控中心 | 通道级熔断、24h 延迟/响应字节遥测、事件流水、动态风控策略编辑与清除；策略表单字段、数值范围、默认值与 JSON 字段布局由 `/api/admin/meta` 的 `riskPolicy` schema 下发（含共享失败升级时自动撤销误伤账号冷却开关）；识别「秒拒不费流量」与共享出口风控 |
| 自动签到 | 多平台签到提供方页签（Qoder / 豆包 / WorkBuddy），页签展示各自调度时刻；Qoder 扫码/PAT/立即签到/启停/改名/删除/日志；豆包账号池签到快照与手动检查；WorkBuddy 账号/令牌/网页扫码授权/立即签到/启停/改名/删除/日志 |
| 运行状态 | 各账号请求/成功/失败/耗时统计、最近错误、通道/账号冷却/验证台账；710022004 按通道冷却自动恢复 |

管理后台 API 与页面共用同一进程和会话鉴权；除 `GET /admin`、`GET /api/admin/session`、`POST /api/admin/login`、`POST /api/admin/logout` 外，`/api/admin/*` 均需有效登录会话。

扫码登录接口：

- `POST /api/admin/accounts/qr`：创建扫码会话。body 可传 `{ "label": "主账号", "surface": "mac-client|windows-client" }` 新增账号，或 `{ "accountId": "...", "label": "...", "surface": "..." }` 更新已有账号登录态；不传 `surface` 时按已有身份或 profile 推断。每个账号通过官方桌面 `device_register` + `app_alert_check` 协议注册独立设备身份（DID / IID / device token）；同一登录端续期复用原身份，切换登录端会注册新身份并改写账号绑定。返回一次性二维码 data URL、会话 id 与过期时间；二维码和登录态 Cookie 不会出现在列表接口之外，Cookie 明文不会回传浏览器。
- `GET /api/admin/accounts/qr/:id`：轮询扫码状态（`waiting_scan` / `scanned` / `confirmed` / `expired` / `error`）。确认后服务端自动写入账号池。
- `DELETE /api/admin/accounts/qr/:id`：取消扫码会话并清理内存中的临时登录态。

多账号管理接口：

- `PATCH /api/admin/accounts/:id`：编辑 `label` / `enabled` / `primary` / `priority` / `profile`（`''` 跟随全局，或 `auto|desktop|mac|ios|android`）/ `cookie`；已绑定独立身份的账号只能选择与该身份一致的 profile
- `POST /api/admin/accounts/batch`：body `{ "action": "enable" | "disable" | "delete", "ids": ["..."] }` 批量操作
- `POST /api/admin/accounts/reorder`：body `{ "ids": ["..."] }` 传入全部账号并按顺序重排 `priority`，首位自动设为主账号
- `POST /api/admin/accounts/:id/clear-cooldowns`：清除该账号名下的冷却记录

签到提供方接口（均需管理员会话，写操作使用 `POST`，错误统一 `{ ok:false, error:{ message }, message }`）：

- `GET /api/admin/checkin` / `GET /api/admin/checkin/providers`：返回 `{ providers: hub.list() }`，含 `id` / `title` / `short_title` / `description` / `icon` / `enabled` / `capabilities` / `schedule` / `ui`（schema v1 界面描述）等公开元信息（不含凭据）。
- `GET|POST /api/admin/checkin/<provider>/<suffix...>`：统一分发给内置提供方（`qoder` / `doubao` / `workbuddy`），未知提供方 404、未启用 503；旧 `/api/admin/qoder/*` 保留兼容别名。
- 活动中心：`GET /api/admin/checkin/events`（聚合各平台活动，支持 `?refresh=1`）、`POST /api/admin/checkin/events/refresh`（强制刷新）、`POST /api/admin/checkin/events/action`（body `{ provider, event_id, action_id, account_id?, input? }`，由对应提供方活动插件执行；`input` 用于带输入框的动作如填写邀请码；未知提供方 404、平台不支持动作 400）。
- 豆包：`GET /api/admin/checkin/doubao/status`、`GET /api/admin/checkin/doubao/accounts`、`POST /api/admin/checkin/doubao/run`。
- WorkBuddy：`GET /api/admin/checkin/workbuddy/status|results|logs|accounts|login/sites`、`GET /api/admin/checkin/workbuddy/login/status?state=`、`GET /api/admin/checkin/workbuddy/login/qr?state=`（PNG）；`POST /api/admin/checkin/workbuddy/run`（`{ account?, force?, dry_run?, wait? }`）、`/accounts`（`{ name, region: 'cn'|'intl', access_token|token, refresh_token?, access_expires_at?, refresh_expires_at?, domain?, token_type?, user_id?, enterprise_id?, enterprise_name?, nickname?, account_type?, phone_masked?, avatar_url?, uin? }`）、`/accounts/delete|toggle|rename`、`/login/start`（`{ region?, name? }`，返回二维码 data URL 与授权链接）、`/login/cancel`。`/status` 返回标准状态视图（schema v1：`provider/title/brand/description/icon/now/ui/capabilities/schedule/accounts[]/stats/results/last_manual/last_scheduled`），账号含标准字段 `status_label/status_tone/today_done/facts[]/activity/balance_detail/token`，只返回脱敏凭证；完整字段见 [workbuddy-checkin.md](workbuddy-checkin.md)。

版本巡检接口：

- `GET /api/admin/version-monitor`：查询巡检配置、上次/下次检查时间、版本快照、漂移、告警与客户端上报（沿用管理后台登录会话鉴权）。
- `POST /api/admin/version-monitor/check`：立即执行一次版本巡检并把状态原子写入 `version-monitor.json`。
- `POST /api/client/version/report`：客户端公开版本上报，严格白名单，只接收 `surface` 与公开版本字段，拒绝 Cookie/Token/device_id/fp/iid 及未知字段。

客户端画像包接口：

- `GET /api/admin/client-packs?surface=<surface>`：返回 `dcd.client-profile-catalog/v1` 目录（每端 active pack、指纹、canary 灰度、回滚栈 `rollbackHistory[]`、全部版本/状态/能力与告警；仅公开元数据，不返回 Cookie/device_id/iid/fp 与绝对路径）。
- `POST /api/admin/client-packs`：新增外部版本画像 pack（写入 `<configDir>/client-packs/<surface>/<appVersion>.json`）；body 为 pack 公开字段（`surface` / `appVersion` / `state` / 版本字段 / `protocol` / `capabilities` / `requires` 等），缺省字段继承当前 active 或基线 pack。返回 `201` 与目录；重复或与内置同 id 返回 `409`，含凭据类字段返回 `400 CLIENT_PACK_FORBIDDEN_FIELD`。
- `PUT /api/admin/client-packs/<packId>`：更新外部 pack（可改状态/能力/依赖/版本字段/UA/协议；`surface` 与 `appVersion` 不可变，内置 pack 返回 `409 CLIENT_PACK_BUILTIN_IMMUTABLE`）。
- `DELETE /api/admin/client-packs/<packId>`：删除外部 pack；自动清理指向它的 active/canary/history 并回落基线；内置 pack 返回 `409 CLIENT_PACK_BUILTIN_IMMUTABLE`。
- `POST /api/admin/client-packs/activate`：body `{ "surface": "mac-client", "packId": "mac-client@2.42.13" }` 原子切换 active 指针（立即热生效）；`packId` 也可只传版本号。blocked/deprecated（除非 `allowDeprecated: true`）拒绝。
- `POST /api/admin/client-packs/canary`：body `{ "surface": "mac-client", "packId": "mac-client@2.42.14", "percent": 20 }` 设置按稳定 key 分桶的灰度流量；`percent: 0` 清除。
- `POST /api/admin/client-packs/rollback`：body `{ "surface": "mac-client" }` 回滚到历史栈上一个可用 pack；无目标返回 `409`。
- `GET /api/admin/overview` 新增 `clientVersionPacks`（与 `clientVersions.clientProfilePacks` 同源），管理后台「版本中心」的「客户端画像包」面板支持查看、新增、编辑、删除外部 pack 及设为当前/灰度/回滚。

网关版本状态接口：

- `GET /api/admin/release-version`：返回当前运行版本与 GitHub 最新 Release 的对比结果（`currentVersion` / `latestVersion` / `updateAvailable` / `status` / `ahead` / `releaseUrl` / `checkedAt` / `stale` / `error?`），结果缓存 1 小时；`?force=1` 强制刷新。GitHub 不可用时返回 `status: "unknown"`，不阻塞管理后台。
- `GET /api/admin/overview` 的 `releaseVersion` 字段同步返回最近一次检查结果（只读缓存，不触发网络请求）；概览页侧边栏和「版本」卡片显示「当前 / 最新 / 已是最新或未升级」。

模型与快速测试接口补充：

- `GET /api/admin/models`：每个模型条目在原有 `id / name / modeName / contextWindow` 外，若解析到上下文档位则附带 `contextLength: { defaultKey, options: [{ key, name, contextWindow, default }] }`（未声明档位的模型不含该字段，保持兼容）。
- `POST /api/admin/test`：请求体新增可选 `contextLength`（也接受 `context_length` / `memory_profile_key`）；快速测试构造的 Responses / Chat / Anthropic 请求都会透传 `context_length`，经本机网关校验后下发。

管理后台元数据接口：

- `GET /api/admin/meta`：返回管理后台动态元数据（需登录会话），供配置页、风控策略表单与快速测试页渲染；不包含任何账号凭据。字段：
  - `protocols[]`：协议端点选项 `{ value, label, endpoint, desc }`（`openai-chat-completions` / `openai-responses` / `anthropic-messages`）；
  - `profiles` / `fallbackProfiles` / `routingStrategies[]` / `surfaces[]`：profile、后备通道、路由策略（含展示标签）与客户端登录端标签；
  - `gatewayConfig.sections[]`：按 `group: basic|advanced` 分组的配置表单 schema，每组含 `blocks[]`（布局 `form-grid` / `stack` / `setting-grid`）与 `fields[]`（`key` / `id` / `type` / `label` / `cliFlag` / `help` / `placeholder` / `min` / `max` / `step` / `default` / `unit` / `options` / `endpoint` 等）；字段 key 与 `GET/PUT /api/admin/config` 的 `gateway` 键一一对应；
  - `riskPolicy.fields[]` / `defaults` / `scopes[]`：风控策略表单字段（`layout: top|grid|bottom`、`type: checkbox|number|json`、`min` / `max` / `step` / `default` / `help`）、后端默认策略与错误码作用域枚举。
- 配置页按 schema 渲染全部字段并自动生成 CLI 预览、摘要与 `PUT /api/admin/config` payload；新增配置项时只需在后端 `src/admin/ui-meta.mjs` 补充字段定义并在 store 校验/默认值中支持，前端无需改模板。风控策略提交仍使用 `PUT /api/admin/risk/policy`（body `{ policy: { ... } }`），JSON 字段 `codeScopes` 在页面内校验后提交。

## CLI

安装为全局命令后可直接使用 `dcd`，开发环境可用 `node bin/dcd.mjs`。所有管理命令默认使用 `~/.config/doubao-cloud-dispatch`，可用 `DCD_CONFIG_DIR` 覆盖。

```bash
# 初始化 / 诊断
dcd setup [--host 127.0.0.1] [--port 18787] [--timeout 600]
          [--default-model <model-id>] [--fallback-models seed-lite-7b,...] [--profile auto] [--fallback-profiles desktop,mac,ios,android]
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
               [--fallback-models <csv>] [--profile auto|desktop|mac|ios|android] [--fallback-profiles <csv>] [--timeout <seconds>]
               [--stream-enabled <bool>] [--non-stream-enabled <bool>] [--stream-keepalive-ms <ms>] [--first-byte-timeout-sec <sec>] [--stream-idle-timeout-sec <sec>] [--chat-stream-include-usage <bool>]
               [--routing-strategy <round_robin|priority|balanced>] [--failover-enabled <bool>] [--session-sticky-enabled <bool>] [--context-reuse-enabled <bool>] [--max-account-attempts <n>] [--zero-quota-weight <n>] [--cooldown-sec <sec>] [--account-min-interval-ms <ms>]
               [--enable-responses <bool>] [--enable-chat-completions <bool>] [--enable-anthropic <bool>] [--max-body-mb <mb>]

# 限流冷却
dcd cooldown list
dcd cooldown clear <key|all>
```

`dcd keys list --show` 会显示密钥明文，适合脚本读取；日常查看建议保持默认脱敏输出。


## 账号线路启停

`GET /api/admin/accounts` 的 `accounts[].routes[]` 返回全部已配置线路（含 `enabled: false` 的停用线路），字段含 `profile/label/enabled/surface/channel/identity/identityBound/hasCookie/offlineConfigured/blocked/block`；`routeSummary` 只统计启用线路的可用情况。

`PATCH /api/admin/accounts/:id` 支持 `{ "routeEnabled": { "profile": "ios", "enabled": false } }`：只切换该账号对应线路的启用状态，沿用已持久化的身份、Cookie 与离线包；允许停用全部线路，此时账号仍留在池里但不再参与网关派发（挂起），`routing.accounts[].routable=false`、`inDailyPool=false`，后台签到与小豆活动照常。

`GET /api/admin/accounts/offline-bundles` 列出 config 目录中可绑定的移动端脱机会话包摘要（仅返回文件名、平台、有效期、是否过期、占用账号；不返回 Cookie/设备码/签名材料）。

`PATCH /api/admin/accounts/:id` 支持 `{ "routeAdd": { "profile": "ios", "offlineFile": "mobile-ios-<account>.json", "label": "iOS 离线通道" } }` 为账号追加线路：`ios` / `android` 必须传已导入且有效、未过期、未被其它账号占用的纯文件名，从离线包生成对应端身份并写入 `offlineFile`；`mac` / `desktop` 仅在账号基础身份匹配该端时可追加；重复 profile 返回 409。

移动端线路一键生成（管理后台「添加线路」弹窗使用）：

- `POST /api/admin/accounts/:id/routes/ios`：读取账号当前登录 Cookie 的 `sessionid` 作为 `x-Tt-Token`，校验/读取真实 UID 后套用 config 目录共享 iPad 模板 `mobile-ios.json` 生成/刷新独立 `mobile-ios-<后缀>.json`（0600）；不要求离线包，不覆盖共享模板。
- `POST /api/admin/accounts/:id/routes/android`：读取账号当前登录 Cookie 的 `sessionid` 作为 `x-Tt-Token`，为线路生成独立 `deviceId/iid` 并重建 Android query，调用 keyhub 握手生成短票 `uid+chat_complet`（3h）与长票 type2（72h）的 `ee.info` 条目，套用 config 目录共享模板 `mobile-android.json`（KDF + 原生动态签名侧车配置）生成/刷新独立 `mobile-android-<后缀>.json`（0600）；线路标记 `android.autoRefresh: true`，派发前若 `ee.info` 临近/已经过期会自动重新握手并原子写回，不改账号 Cookie 或其他线路。`GET /api/admin/accounts` 与生成接口只返回脱敏摘要，不返回 Cookie/sessionid/ee.info 票据或密钥。
