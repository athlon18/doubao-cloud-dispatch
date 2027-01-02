# Doubao Cloud Dispatch

豆包云端多账号网关与任务派单运行时。把豆包桌面 / 移动端协议封装成 **OpenAI Responses、OpenAI Chat Completions、Anthropic Messages** 三套兼容接口，内置多账号池、线路级冷却、风控台账、自动签到、离线会话包自检和网页管理后台。

> 仅用于操作**你自己的账号和你已授权的设备**。Cookie、管理员令牌、API 密钥与设备材料均为敏感凭据，仓库不包含任何真实凭据或实例配置。
>
> 接口外壳与网页控制台交互参考 [@xiongmiaozai/doubao-local-api](https://github.com/xiongmiaozai/doubao-local-api)；本项目为独立实现，不依赖该项目。

## 核心能力

- **三协议网关**：同一端口提供 `/v1/responses`、`/v1/chat/completions`、`/v1/messages`，支持流式 SSE、工具调用、模型目录与会话亲和。
- **多账号池**：`round_robin` / `priority` / `balanced` 三种路由策略，账号级失败切换、暖账号接力、云端会话上下文复用。
- **独立设备身份**：每个账号通过官方桌面 `device_register` + `app_alert_check` 协议注册自己的 DID / IID / device token，不做本地伪造，也不跨账号共用设备标识。
- **多线路传输**：桌面端（macOS / Windows）与移动端离线线路（iOS Grace 16.2.1、Android 16.2.0 动态签名）按账号声明顺序尝试。
- **风控与冷却**：`710022004` 按通道线路熔断，`710022002` 指数退避；风控台账、延迟遥测与人工验证状态统一落在 `risk-ledger.sqlite3`。
- **自动签到与生命周期自检**：后台自动执行脱机签到；离线会话包到期、临期、缺失或损坏会进入 `/health` 与后台概览。
- **进程内版本巡检**：`VersionMonitor` 默认每 30 分钟检查一次客户端/网关版本漂移，状态落盘 `version-monitor.json`，后台可查看并手动触发，客户端可上报公开版本元数据。
- **客户端画像包（Client Profile Pack）**：macOS / Windows / Android / iOS 同一端多版本共存，每版声明版本字段、协议入口、能力（如 `context_length` 档位）、依赖、状态与公开指纹；配置目录 `client-packs/` 热加载，支持管理后台/API 新增/编辑/删除外部 pack、active 切换、key 分桶灰度、失效自动回退与回滚，派发结果回传实际使用的 pack/指纹。见 [docs/client-profile-packs.md](docs/client-profile-packs.md)。
- **通用活动中心与限时邀请（0.20.0）**：签到体系新增活动中心（schema v1 活动契约 + 提供方 `createEvents` 可选扩展 + hub 聚合/短缓存/动作分发），统一承载各平台限时活动与邀请（0.21.0 起支持页面搜索账号/邀请码、导出筛选后 CSV，以及 `dcd checkin events` CLI 列表/筛选/刷新/动作与 `--yes` 确认）：豆包「小豆邀请」（每账号邀请码、新用户 7,200 小豆、每邀 2,400 小豆、最多 3 次机会，默认只读查询，按账号二次确认生成；使用小豆独立 App Android 身份 `aid=1068172`/`com.larus.doubaom` 15.9.0 + keyhub 1068172 票据 + Android 动态签名请求真实 `create/` 与 `redeem/` 接口，按账号路由签名并展示真实 result_code；支持填写/兑换邀请码，接受 6 位码、M- 前缀、分享链接或整段分享文案）、Qoder「邀请好友计划」（邀请码/累计邀请/成功邀请/奖励积分）、WorkBuddy「邀请好友」（邀请码/有效邀请/累计积分/每邀奖励/上限）。管理后台新增「活动中心」页签（`#/events`）：平台筛选、刷新全部、邀请码复制、账号进度与统一动作确认，卡片/表格/移动端布局与签到页一致，前端不写平台专属分支；接口 `/api/admin/checkin/events`、`/events/refresh`、`/events/action`，详见 [docs/checkin-events.md](docs/checkin-events.md)。
- **多平台自动签到提供方框架与调度池（0.18.2）**：签到能力按提供方插件组织（`src/checkin/`：强契约（能力声明/服务方法/标准状态视图）+ 调度元数据 + hub + 通用调度器 + `BUILTIN_CHECKIN_PROVIDERS`；前端 `provider-contract.js` + `generic-checkin-view.js` + `checkin-provider-controller.js` 由标准字段/能力声明驱动），核心统一负责生命周期、鉴权后的 `/api/admin/checkin/<provider>/*` 路由分发、`dcd checkin <provider>` CLI 与后台页签编排。每个提供方声明 `schedule: { timezone, reset_at, run_at, catch_up, driver }`：Qoder 以北京时间 10:00 换日（`driver=service`，保留独立 cron/重试链与 OAuth 设备扫码登录、旧版数据迁移，见 [docs/qoder-checkin.md](docs/qoder-checkin.md)）；豆包以 00:00 换日（`driver=gateway`，`doubao` 提供方只读账号池签到快照并复用既有 `checkinScheduler`，不迁移账号、不新建第二套调度）；**WorkBuddy（0.18.2）** 以 00:00 换日、00:05 由 `src/checkin/scheduler.mjs` 通用调度器驱动（`driver=hub`，失败指数退避与 0600 状态落盘 `checkin-scheduler.json`），独立领域模块 `src/workbuddy/` 支持国内版 `www.workbuddy.cn` / 国际版 `www.workbuddy.ai` 分池、WorkBuddy 5.14.2 客户端画像与官方 WorkBuddy 登录页（`platform=workbuddy|workbuddy-ai`）、网页授权二维码登录、手动令牌、刷新令牌自动续期、`/v2/plugin/accounts` 账号资料补齐、完整活动/余额资源包明细与 `dry-run`，详见 [docs/workbuddy-checkin.md](docs/workbuddy-checkin.md)。管理后台「自动签到」页提供方页签展示各平台调度时刻；**0.19.0 起 Qoder / 豆包 / WorkBuddy 统一为同一套 UI 描述契约（schema v1）+ 共享标准状态视图构建器 + 通用签到页面/控制器**（4 统计卡、同一套 7 列账号表、详情抽屉、结果与日志），平台差异只由 `ui / capabilities / schedule` 元数据与数据驱动，Qoder 仅保留 PAT/扫码弹窗、WorkBuddy 仅保留令牌/网页授权弹窗，豆包只读账号池。调度与「签到池 / 账号池」边界见 [docs/checkin-scheduling.md](docs/checkin-scheduling.md) 与 [docs/checkin-providers.md](docs/checkin-providers.md)。
- **管理后台与 CLI**：`/admin` 覆盖概览、版本中心、账号池、密钥、配置、模型目录、快速测试、风控中心、自动签到、活动中心与运行状态，支持浅色/深色主题切换；前端按「`components/ui/` 无状态基础组件 + `components/<domain>/` 有状态功能组件 + `pages/` 编排」组织（配置/风控/账号池/快速测试/版本中心/登录弹窗均已完成组件化，风控表格与分页事件表在 `components/risk/`，版本中心面板在 `components/version-center/`，登录画布与短信状态机在 `components/login/`，见 [docs/admin-ui-architecture.md](docs/admin-ui-architecture.md)）；`dcd` 提供完整命令行入口。

## 架构

```text
SDK / Codex / CLI / Admin UI
             │
             ▼
  HTTP Gateway  ── 鉴权 · 协议适配 · SSE · 会话 · 工具桥
             │
             ├── 账号池 / 分流 / 失败切换 / 风控与冷却
             ├── 桌面传输（mac / windows）
             ├── 移动端离线传输（ios / android）
             ├── 自动签到 · 离线包自检
             └── 本地配置与台账（config / accounts / keys / risk-ledger）
             │
             ▼
       豆包上游接口
```

## 环境要求

- Node.js >= 22
- Linux / macOS / Windows 均可运行网关与 CLI（systemd 部署见配置文档；容器部署见 [docs/container.md](docs/container.md)）

## 快速开始

```bash
git clone https://github.com/athlon18/doubao-cloud-dispatch.git
cd doubao-cloud-dispatch
npm install

# 1. 初始化配置、管理员令牌与默认 API 密钥
node bin/dcd.mjs setup

# 2. 添加账号（推荐启动后在 /admin 扫码登录）
node bin/dcd.mjs accounts add --label main --cookie-file /path/to/cookies.json --primary

# 3. 启动网关（默认 http://127.0.0.1:18787）
node bin/doubao-cloud-gateway.mjs
```

`setup` 会一次性打印管理员登录令牌（`dcd_admin_...`）与默认 API 密钥（`dcd_...`）。打开 `http://127.0.0.1:18787/admin`，用管理员令牌登录后，可在「账号池」扫码添加或续期账号。Cookie 至少需要包含 `sessionid` 或 `sessionid_ss`。

### 调用示例

```bash
curl http://127.0.0.1:18787/v1/chat/completions \
  -H "Authorization: Bearer $DCD_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"seed-lite-7b","messages":[{"role":"user","content":"你好"}]}'
```

Codex / OpenAI SDK 将 `base_url` 指向 `http://127.0.0.1:18787/v1` 即可；Anthropic SDK 使用 `http://127.0.0.1:18787` 并携带对应 API 密钥。端点、流式事件、工具桥与模型目录细节见 [docs/gateway-protocol.md](docs/gateway-protocol.md)。

模型目录声明了 `context_length_config`（如 `256K / 300K / 1M` 上下文窗口）时，`/v1/models` 会同时暴露 `context_window_options` 与各档位虚拟模型 `<model-id>--ctx-<key>`，Codex 等客户端可直接选择档位；请求也可用 `context_length` 参数指定，管理后台模型目录与快速测试同步支持。详见 [上下文窗口档位](docs/gateway-protocol.md#上下文窗口档位)。

## 容器运行

仓库提供单镜像 `Dockerfile` 与 `compose.yaml`。扫码登录、桌面设备身份注册、管理后台、账号池、自动签到与风控台账全部在容器内脱机完成，不依赖宿主机官方客户端或 GUI：

```bash
node scripts/migrate-config.mjs --from ~/.config/doubao-cloud-dispatch --to ./data --apply
cp deploy/docker/gateway.env.example .env.gateway
docker compose up -d --build
curl http://127.0.0.1:18787/healthz
curl http://127.0.0.1:18787/readyz
```

数据卷 `/data` 保存配置、账号身份、离线包与风控库，`/cache` 保存预校验 SDK 缓存；`/healthz` 为存活探针，`/readyz` 检查账号池可用性。完整迁移与回滚步骤见 [docs/container.md](docs/container.md)。

## 管理后台

- 地址：`http://<host>:<port>/admin`（访问 `/` 会跳转到 `/admin`）
- 登录：使用 `dcd setup` 打印的管理员令牌；服务端仅保存令牌的 scrypt 哈希和 HMAC 会话，Cookie 为 `HttpOnly; SameSite=Strict`，24 小时过期
- 默认只监听 `127.0.0.1`；对外监听时请配置防火墙 / 反向代理 / HTTPS，不要直接裸露到公网

后台采用原生 ES 模块组件 + Vite 打包（运行时无 React/Vue 依赖），源码位于 `src/admin/web/`，按 `core/`（基础设施）、`components/ui/`（无状态基础组件）、`components/config|risk|accounts|version-center|test|login|shell|checkin|events/`（有状态业务组件、登录/主题壳与签到提供方注册表）、`pages/`（页面编排）、`panels/`（显式 `mount*` 功能面板）、`dialogs/`、`styles/` 分层；配置页由 `config-field-renderer`（schema 字段纯渲染）/ `gateway-config-form`（挂载与收集）/ `config-summary-card` / `cli-preview-card` / `fallback-models-editor` 组件组合而成，风控策略表单、账号池卡片/批量动作/手动导入表单、版本中心四面板（画像包列表/详情/表单视图、版本巡检视图与面板控制器）、扫码/手机号登录弹窗（`components/login/login-dialog.js` 与 `sms-login.js` 状态机 + `login-dialog-view.js` / `sms-login-view.js` 纯视图 + `qr-canvas.js`）已组件化，命令面板与模型组合框均支持方向键/`Home`/`End` 与 `combobox`/`aria-activedescendant` 语义（模型组合框支持 `Enter` 选中、`Escape` 关闭归还焦点），统一确认弹窗关闭后归还焦点，应用壳哈希导航路由拆在 `components/shell/nav-router.js`，顶栏主题菜单支持方向键/`Home`/`End` 导航与 `Escape` 焦点归还，静态弹窗补齐 `aria-modal` 语义，移动端侧栏抽屉支持遮罩/外部点击/`Escape` 关闭并同步 `aria-expanded`，登录弹窗标题/阶段/状态文案统一收敛到视图组件并补 `aria-live` 与步骤 `aria-current`，当前版本 `0.22.5`，不再使用 IIFE + `MutationObserver` 挂载。构建产物 `src/admin/web-dist/admin.js` 与 `admin.css` 由 `/api/admin/ui.js`、`/api/admin/ui.css` 提供；组件边界与扩展约定见 [docs/admin-ui-architecture.md](docs/admin-ui-architecture.md)。UI 为中性色 shadcn/ui 风格，顶栏主题菜单可在浅色 / 深色 / 跟随系统间切换并持久化（默认跟随系统 `prefers-color-scheme`），支持 `#/<tab>` 哈希深链与 `⌘K` / `Ctrl+K` 命令面板（快速搜索跳转页面、刷新、复制网关/后台/当前页面地址、切换主题、退出登录），页面切换带骨架屏，确认与输入操作统一使用后台弹窗；桌面与移动端自适应。提供概览、版本中心、账号池、API 密钥、网关配置、模型目录、快速测试、风控中心、自动签到、活动中心、运行状态 11 个页签；「版本中心」集中展示桌面客户端适配器、跨端版本态势、客户端画像包与版本巡检，画像包面板可按端查看历史版本表、新增/编辑/删除/切换/灰度/回滚；「活动中心」按统一活动契约聚合各平台限时活动/邀请码/奖励进度，支持平台筛选、搜索账号/邀请码、导出 CSV、刷新、复制邀请码、账号级动作确认与填写邀请码弹窗。账号页支持扫码新增与续期、独立设备注册、线路配置（含「+ 添加线路」用账号当前登录态一键生成 iOS / Android 移动端线路——`sessionid` 即 `x-Tt-Token`；iOS 套共享 iPad 模板，Android 通过 keyhub 实时握手生成 `ee.info` 并由原生动态签名侧车签名、票据临近过期自动刷新；均无需真机离线包；或补加已绑定端官方通道）、额度/签到状态、批量操作、排序与冷却清理；停用账号、停用线路或停用全部线路（账号挂起）都只停止网关转发：账号仍留在池里，后台自动签到走账号自身 Cookie 的纯 HTTP 脱机签名照常执行，小豆活动查询/生成/兑换也照常；签到页仍展示今日状态并计入统计（另以「网关不接流量 · 后台照常」标识），账号池把零启用线路账号显示为「已挂起 · 不接流量」；网关配置、快速测试协议与风控策略表单由 `GET /api/admin/meta` 下发的字段 schema / 枚举动态驱动（后端新增配置项只需补元数据与校验，前端自动渲染并参与 CLI 预览、保存 payload 与摘要），页面注册表与前端路由仍由组件模块静态注册。扫码登录、管理接口与元数据 schema 见 [docs/admin-api.md](docs/admin-api.md)。

## 运行与健康检查

```bash
# 本地配置 / 账号 / 密钥 / 冷却诊断；联网时拉一次模型目录
dcd doctor

# 查看网关健康状态；/health 同时返回每个账号的线路状态与最近一次自检结果
curl http://127.0.0.1:18787/health

# 账号与冷却
dcd accounts list
dcd cooldown list

# 测试与静态检查
npm test
npm run secret:scan
npm run check:legacy
npm run build:admin            # 重建管理后台前端产物（改 src/admin/web/ 后执行）
npm run smoke:admin            # 真实 Chromium 渲染冒烟（逐页渲染、主题、弹窗、元数据 schema 渲染与保存、自动签到页签/Qoder 页面与弹窗、豆包签到页与调度时刻、WorkBuddy 令牌/网页扫码授权/签到/启停改名删除全流程、活动中心三平台卡片/筛选/搜索/导出/复制/移动端、旧版数据迁移、移动端、移动端顶栏单行，103 项）
```

离线包自检默认在启动 10 秒后首检、之后每 10 分钟检查一次，检查结果写入 `/health.selfCheck` 和后台概览；`expiresAt` 是本地保护期，到期后先延长并用真实请求验证，只有上游拒绝或登录态失效才需要重新导出会话材料。账号池路由、线路冷却与签到策略见 [docs/account-routing-and-checkin.md](docs/account-routing-and-checkin.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [docs/README.md](docs/README.md) | 文档索引与维护规则 |
| [docs/admin-api.md](docs/admin-api.md) | 管理后台页签、扫码登录与账号管理接口 |
| [docs/admin-ui-architecture.md](docs/admin-ui-architecture.md) | 管理后台前端组件分层、页面编排与扩展约定 |
| [docs/configuration.md](docs/configuration.md) | 配置目录、数据文件、环境变量、systemd 部署 |
| [docs/container.md](docs/container.md) | 单镜像容器部署、数据卷迁移、探针与 systemd 切换回滚 |
| [docs/gateway-protocol.md](docs/gateway-protocol.md) | 三协议端点、SSE、工具调用桥、客户端接入 |
| [docs/cli.md](docs/cli.md) | `dcd` CLI 完整命令 |
| [docs/account-routing-and-checkin.md](docs/account-routing-and-checkin.md) | 账号池线路、分流、冷却、自动签到 |
| [docs/qoder-checkin.md](docs/qoder-checkin.md) | Qoder 每日签到模块、契约、接口、旧版数据迁移与合并边界 |
| [docs/checkin-providers.md](docs/checkin-providers.md) | 自动签到提供方契约（Qoder / 豆包 / WorkBuddy）、Hub/路由/CLI、前端注册表与新提供方接入清单 |
| [docs/checkin-scheduling.md](docs/checkin-scheduling.md) | 多平台签到调度（Qoder 10:00 / 豆包与 WorkBuddy 00:00）、通用调度器与签到池/账号池边界 |
| [docs/workbuddy-checkin.md](docs/workbuddy-checkin.md) | WorkBuddy 签到：双区域协议、网页授权登录、存储/调度/接口/CLI/后台页签与验证边界 |
| [docs/mobile-offline-overview.md](docs/mobile-offline-overview.md) | iOS / Android 移动端离线协议总览 |
| [docs/mobile-versioning.md](docs/mobile-versioning.md) | 移动端签名版本化与升级 Runbook |
| [docs/desktop-client-adapters.md](docs/desktop-client-adapters.md) | 桌面客户端适配器与版本基线 |
| [docs/client-profile-packs.md](docs/client-profile-packs.md) | **客户端画像包（Client Profile Pack）**：多版本共存、能力矩阵、指纹、热加载、active 切换、灰度、回退与回滚 |
| [docs/cloud-dispatch.md](docs/cloud-dispatch.md) | 云工作任务派单（`dcd` / `doubao-ext`） |
| [docs/known-limitations.md](docs/known-limitations.md) | 当前能力边界与已知限制 |

项目变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 开发

```bash
npm test                       # 单元 / 集成测试
npm run test:live              # 真实上游回归（需自行配置账号与 DCD_LIVE=1）
npm run check:version          # 客户端版本漂移检查
npm run packs -- list          # 客户端画像包目录（active / 指纹 / 多版本 / 能力）
npm run secret:scan            # 敏感信息扫描
npm run check:legacy           # 旧请求路径审计
```

- 运行时：Node.js >= 22，ESM，网关运行时无构建步骤；管理后台前端由 Vite 预构建并提交 `src/admin/web-dist/`
- 入口：`src/gateway/server.mjs`（网关）、`src/admin/http.mjs`（后台）、`bin/dcd.mjs`（CLI）
- 新增协议字段、配置或文档时，同步更新 `docs/` 与 `CHANGELOG.md`；凭据、Cookie、Token、真实设备标识与私有签名材料不得入库

## License

MIT