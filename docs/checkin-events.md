# 活动中心（签到限时活动与邀请）

活动中心是签到体系（`src/checkin/`）之上的**通用活动展示与动作层**，用于承载各平台的限时活动、邀请码、奖励进度与动态运营内容。Qoder 邀请、豆包小豆邀请、WorkBuddy 邀请等能力都通过同一份活动契约（schema v1）接入，页面与路由不写平台分支；后续新增平台活动只需新增适配器并在提供方上声明 `createEvents`。

## 架构

```text
src/checkin/events/
├── contract.mjs              # 活动契约 schema v1：活动 / 账号 / 指标 / 规则 / 链接 / 动作校验
├── format.mjs                # 千分位整数、长期有效时间戳归一化
├── cli.mjs                   # `dcd checkin events` 通用 CLI：筛选/JSON/刷新/动作确认
└── providers/
    ├── doubao.mjs            # 豆包「小豆邀请」活动适配器
    ├── qoder.mjs             # Qoder 邀请计划适配器
    └── workbuddy.mjs         # WorkBuddy 邀请好友适配器

src/cloud/account-invite.mjs  # 豆包小豆邀请接口客户端（查询/生成/兑换邀请码）

src/checkin/hub.mjs           # events() 聚合 + 60s 短缓存 + eventAction() 动作分发
src/checkin/providers/*.mjs   # 提供方声明 createEvents({ ..., service })，hub 自动挂载 service.events

src/admin/checkin-api.mjs     # /api/admin/checkin/events* 路由
src/admin/web/pages/events.js # 活动中心页面（通用控制器）
src/admin/web/components/events/event-card.js  # 活动卡片纯渲染组件
src/admin/web/components/events/export.js     # 活动账号筛选与 CSV 导出纯函数
src/admin/web/styles/events.css # 通用活动中心样式（桌面 + ≤760px 卡片化）
```

### 提供方扩展点

签到提供方仍只声明自己的签到能力；如需参与活动中心，在提供方定义上添加：

```js
createEvents({ configDir, logger, fetchImpl, store, service, now }) {
  return {
    async list() { return [/* 活动视图（schema v1） */]; },
    async action({ event_id, action_id, account_id, input }) { /* 可选：平台动作，input 为前端 / CLI 传入的文本 */ },
  };
}
```

- `hub.events({ refresh })` 遍历所有已挂载 `service.events` 的提供方，逐个调用 `list()`，经 `validateEventList()` 强校验后聚合返回 `{ schema_version: 1, events, providers, updated_at, from_cache }`。
- 单个提供方抛错不会拖垮整页：hub 会把它降级为一条 `status=unknown` 的“活动数据暂时不可用”卡片，并带上截断后的错误说明。
- 默认缓存 60 秒；`?refresh=1`、`POST /api/admin/checkin/events/refresh` 或动作执行后立即失效缓存。
- 动作统一走 `hub.eventAction({ provider, event_id, action_id, account_id, input? })`：核心路由只按 `provider` 找提供方并调用其 `events.action`，`input` 原样透传，新增动作不需要改核心路由。

## 活动契约（schema v1）

单个活动对象字段：

| 字段 | 说明 |
| --- | --- |
| `provider` / `provider_name` / `brand` / `icon` | 所属签到提供方与展示信息 |
| `id` | 活动唯一标识（同一提供方内唯一） |
| `kind` | `limited`（限时活动）/ `invite`（邀请活动）/ `campaign`（运营活动） |
| `title` / `subtitle` / `description` | 活动标题、副标题与说明 |
| `status` / `status_label` / `status_tone` | `active/upcoming/ended/paused/unknown`，展示标签与语气（`''/ok/warn/danger`） |
| `window_text` / `reward_text` | 活动窗口与奖励摘要 |
| `metrics[]` / `rules[]` | `{ label, value, tone? }`，分别用于顶部指标与规则说明 |
| `notice` | 活动补充提示 |
| `link` | `{ label, url }`，必须是 http(s) |
| `accounts[]` | 账号活动行：`id/name/label/meta/status/status_label/status_tone/code/code_label/code_expires_at/link/metrics/note/disabled/actions` |
| `actions[]` | 活动级预留动作（当前页面主要使用账号级 `accounts[].actions[]`） |
| `empty_text` / `updated_at` / `source` | 空态文案、更新时间与数据来源 |

账号级动作字段：`{ id, label, kind: 'primary'|'default'|'danger', confirm?, input? }`；`input` 为可选文本输入描述 `{ label, placeholder?, message?, maxLength? }`（`maxLength` 1–500，默认 120）。前端遇到带 `input` 的动作先弹统一输入框，把输入值作为 `input` 提交；带 `confirm` 的动作再弹确认框；最后 POST `/api/admin/checkin/events/action`。

## 已接入平台

### 豆包 · 小豆邀请（`doubao` / `xiaodou-invite`）

- 接口：`POST https://api-normal.doubao.com/alice/ug/campaign/onboarding/invite_code/create/` 查询/生成邀请码；`POST .../invite_code/redeem/` 兑换邀请码（来自小豆独立 App `com.larus.doubaom` 15.9.0 的 `OnboardingApi.createInviteCode(true)` / `redeemInviteCode`，body 真实为 `{ "get_only": true }` 与 `{ "code": "<6 位邀请码>" }`）。
- 邀请码输入归一化：支持纯 6 位字母数字、`M-XXXXXX`、`https://activity.doubao.com/ug/invite-share/...` 分享链接，以及包含「邀请码：XXXXXX」的整段分享文案；统一去 `M-` 并转大写，非法输入在发请求前直接报错。
- 认证与身份：复用豆包账号池账号的 `cookieHeader`（`sessionid` 同步作 `x-Tt-Token`）。活动接口必须使用小豆独立 App Android 身份并带动态签名：
  - query 基于账号的 Android 线路会话包重建，并覆盖 `aid=1068172`、`real_aid=1068172`、`app_name=nova_ai`、`version_code=15090040`、`version_name=15.9.0`、`manifest_version_code=15090040`、`update_version_code=15090040`；
  - 请求头 `X-SS-DP: 1068172`，UA 为 `com.larus.doubaom/15090040 (Linux; U; Android 12; zh_CN; 2107119DC; Build/SKQ1.220213.001; Cronet/TTNetVersion:54e7c344 2026-11-26 QuicVersion:a02c7990 2026-11-23)`；
  - 设备标识优先对齐动态签名 manifest 的 `bootstrap.deviceId/installId`，并通过 keyhub（`app_id=1068172`）实时握手生成 `ee.info` 短/长票；请求体经 Android 动态签名侧车加密签名，响应按 `x-tt-e-p` 解密并解压；
  - 无 Android 线路或签名材料不可用时回退纯 HTTP 小豆身份请求，但服务端可能返回 `RISK_REJECTED`，不再错误宣称“小豆 App 全是 710010101”或“邀请码只在 App 本地缓存”。小豆 App 也确认并不存在“真机离线包”，移动端登录态由扫码/验证码会话获得。
- 响应归一化：`data.code="------"` 或 `data.result_code="INVITATION_DISABLED"` 视为当前不下发邀请码，前端不展示占位码；`result_code="RISK_REJECTED"` 单独归因为 `risk_rejected`；`result_code="INVITE_CODE_EXHAUSTED"` 表示邀请名额已用完，接口可能仍返回历史邀请码。
- 账号状态：
  - `code` 为有效邀请码：`status=active`，显示邀请码与复制；`remain=0` 时显示“名额已用完”，接口仍返回历史邀请码时保留展示并在备注说明。
  - `code=0` 且返回 `------ / INVITATION_DISABLED` 或 `RISK_REJECTED`：读取 `remain/max_uses/reward_summary` 展示邀请进度并说明真实 result_code，不提供生成动作。
  - 业务码 `625002011`（邀请码功能暂不可用）：`status=no_code`，显示“暂无资格”，提供 `redeem`「填写邀请码」动作（粘贴邀请码兑换后刷新活动状态），不提供 `generate`。
  - 业务码 `710010101`（暂时无法生成邀请码）：`status=no_code`，显示“暂无邀请码”，提供 `redeem`「填写邀请码」与 `generate`「生成邀请码」动作（`generate` 带二次确认）。
  - redeem 接口响应归一化：根 `code=0` 且 `data.success=true` 视为兑换成功，返回 `{ ok, code, result_code, reward_offer_visible, message }`；业务失败或 `success=false` 抛出接口 `msg`；实测未参与账号用随机无效码请求会返回业务提示“邀测名额已满，暂无法使用邀请码”，请求路径与请求体已被服务端正确处理。
- 活动规则文案：新用户通过邀请码可获得 7,200 小豆体验额度；每成功邀请 1 人获得 2,400 小豆；每位用户最多 3 次邀请奖励机会。
- 活动有效期与入口：`create` 接口不返回结束时间；官方 `invite_code/info/` 校验接口对多个有效邀请码统一返回 `expire_at=1830182399`（北京时间 `2027-12-30 23:59:59`），活动卡片按“邀请码有效期至 2027-12-30 23:59（北京时间）”展示。卡片外链改为官方产品页 `https://www.doubao.com/xiaodou/`（`https://activity.doubao.com/` 根路径实测 404，不再作为入口）；账号接口返回 `share_url` 时仍展示该账号的分享页按钮。
- 默认刷新**只读**（`get_only:true`），不会自动生成邀请码；只有显示“生成邀请码”按钮的账号才会在点击并确认后调用 `get_only:false`，禁止后台批量触发；`填写邀请码` 仅在用户输入并确认后调用 redeem 接口，成功后 hub 自动清缓存并刷新列表。
- 账号池中 `enabled=false` 的豆包账号不发起网络请求，直接显示“已停用”。

### Qoder · 邀请好友计划（`qoder` / `qoder-referral`）

- 接口：`GET https://openapi.qoder.com.cn/sash/api/v1/me/invitationCode` 与 `GET .../sash/api/v1/me/invitationRewards`。
- 认证：复用 Qoder 现有 PAT/设备令牌解析器，设备令牌轮换时按既有逻辑回写；请求头与签到保持一致。
- 数据：每账号邀请码、有效期、累计邀请、成功邀请与累计奖励积分；远期时间戳（>2100 年）归一为“长期有效”。
- 只读，无服务端动作；活动页链接指向 `https://qoder.com.cn/referral`（邀请链接参数 `referral_code` 来自 Web bundle 推断，尚未真机验证）。
- 没有昵称的邮箱型账号在活动页只展示脱敏后的名称（如 `at***@126.com`）。

### WorkBuddy · 邀请好友（`workbuddy` / `workbuddy-invite`）

- 接口：`GET /activity/workbuddy/invitation/v2/my-code`、`GET /activity/workbuddy/invitation/v2/my-progress`（按国内/国际版域名拼接）。
- 认证：复用 WorkBuddy 账号令牌与请求头；401/403 时按现有刷新令牌流程续期并回写账号库。
- 数据：邀请码、有效期（`never` 归一为“长期有效”）、累计邀请/有效邀请、累计积分、每邀奖励、奖励上限（`cap_value`）。
- 只读，无服务端动作；邀请链接格式尚未确认，当前只展示邀请码。

## 管理接口

- `GET /api/admin/checkin/events`：聚合活动列表；`?refresh=1` 强制刷新。
- `GET /api/admin/checkin/events?refresh=0`（默认）：允许命中 60 秒缓存。
- `POST /api/admin/checkin/events/refresh`：强制刷新并返回最新列表。
- `POST /api/admin/checkin/events/action`：body `{ provider, event_id, action_id, account_id?, input? }`，由对应提供方插件执行并返回 `{ ok: true, provider, ...result }`。
- 所有路由都需要管理员会话；平台动作错误统一映射为 400/404，未知提供方 404。

## CLI 命令

活动中心 CLI 与后台页面共用同一份 hub 聚合与活动契约，不按平台写分支：

```bash
# 列出全部活动（默认命中 60 秒内存缓存）
dcd checkin events

# 仅看指定平台 / 活动，或强制刷新；--json 输出完整契约数据供脚本消费
dcd checkin events --provider qoder
dcd checkin events --event xiaodou-invite --refresh --json

# 执行账号级动作：带副作用的操作必须显式加 --yes
dcd checkin events action doubao xiaodou-invite generate --account <account-id> --yes
# 填写/兑换邀请码：--input 支持 6 位码、M- 前缀、分享链接或整段分享文案
dcd checkin events action doubao xiaodou-invite redeem --account <account-id> --input <code-or-share-text> --yes
```

- 文本输出按活动列出状态、指标、奖励、时间、入口与逐账号邀请码/有效期/进度/备注/可执行动作。
- 未知 `--provider` / `--event` 会直接报错，避免拼写错误被静默当成空结果。
- 动作确认语义与后台的二次确认对齐：CLI 未传 `--yes` 时拒绝执行，传了才调用 `hub.eventAction()`。

## 前端页面

- 主导航「活动中心」（`#/events`），页面 `pages/events.js` 只做取数、筛选、搜索、导出、刷新、复制与动作提交；卡片结构全部由 `components/events/event-card.js` 按契约渲染，CSV 导出由 `components/events/export.js` 纯函数生成。
- 顶部 4 张统计卡：进行中活动、已连接账号、可用邀请码、最近刷新；下方为平台筛选 chips、账号/邀请码搜索框、「导出 CSV」与「刷新全部」。
- 搜索与平台筛选可叠加：搜索只隐藏不匹配的账号行，没有匹配账号的活动卡片隐藏并展示统一空态；导出 CSV 按当前筛选/搜索条件导出（带 BOM、标准引号/换行转义）。
- 活动卡片统一包含：平台图标、标题、状态/平台/类型徽标、说明、指标、奖励条、账号表格（账号 / 邀请码 / 状态 / 活动进度 / 操作）、规则折叠区、数据来源与更新时间。
- 邀请码支持一键复制；链接按钮新窗口打开；账号动作按钮读取契约 `actions[]`，`input` 动作先弹统一输入框并把值放入 `input` 提交，`confirm` 动作再弹确认框，提交后自动强制刷新列表。
- ≤760px 时账号表折叠为逐账号卡片；搜索框独占一行、导出/刷新按钮等宽排布；长邀请码允许换行，不横向溢出。

## 测试与验收

- `test/cloud-checkin-events.test.mjs`：契约校验/拒绝（含 `actions[].input`）、格式化、小豆主 App 身份参数、占位码/资格状态、兑换邀请码输入归一化/成功/失败/无效请求与有效邀请码动作、Qoder/WorkBuddy 解析器、hub 聚合/缓存/动作/降级、前端无平台分支静态检查。
- `test/cloud-checkin-events-cli.test.mjs`：CLI 列表/筛选/JSON/刷新、动作 `--yes` 确认与 `--input` 分发、`dcd checkin events` 管理 CLI 接入、筛选与 CSV 转义。
- `scripts/admin-ui-smoke.mjs`：mock 三方活动接口，逐页渲染活动中心、校验三平台卡片/统计卡/筛选/搜索过滤/无结果空态/导出按钮/刷新、WorkBuddy 邀请码复制按钮、未参与豆包账号「填写邀请码」输入弹窗与提交 `input`、390px 移动端无横向溢出。
- 每个新轮次仍需 `npm test`、`npm run build:admin`、`npm run check:legacy`、`npm run smoke:admin`、`npm run secret:scan`。
