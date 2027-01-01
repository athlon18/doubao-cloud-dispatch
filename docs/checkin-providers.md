# 自动签到提供方框架（Check-in Provider Hub）

DCD 的签到能力按 **提供方插件** 组织：核心只负责注册、调度元数据、共享调度器/生命周期、鉴权后的路由分发与前端页签编排，每个平台（Qoder、豆包、WorkBuddy）把自己的账号存储、协议、管理接口、CLI 与后台页面作为独立模块挂进来。**新增平台不需要改网关、HTTP 路由、CLI 分发器、主导航或签到中心页面。** 多平台调度策略、换日时刻（Qoder 10:00 / 豆包与 WorkBuddy 00:00）与「签到池 / 账号池」边界见 [checkin-scheduling.md](checkin-scheduling.md)。

## 目录结构

```text
src/checkin/
  contract.mjs          # normalizeCheckinProvider()/normalizeCheckinSchedule()：校验并规范化提供方与调度元数据
  hub.mjs               # createCheckinHub() + BUILTIN_CHECKIN_PROVIDERS（当前 qoder、doubao、workbuddy）
  scheduler.mjs         # 通用调度器：按 reset_at/run_at 换日到点、catch_up、指数退避、0600 状态落盘
  index.mjs             # 对外导出
  providers/
    qoder.mjs           # Qoder 提供方描述（服务/接口/CLI 入口，driver=service）
    qoder-admin.mjs     # Qoder 管理接口实现（相对路径分发）
    qoder-cli.mjs       # Qoder CLI 实现
    doubao.mjs          # 豆包提供方适配器（只读账号池快照 + 复用既有 checkinScheduler，driver=gateway）
    workbuddy.mjs       # WorkBuddy 提供方描述（id=workbuddy，icon=workbuddy，env_disable=DCD_WORKBUDDY_SCHEDULER，driver=hub）
    workbuddy-admin.mjs # WorkBuddy 管理接口（status/results/logs/accounts/run/login/sites/qr）
    workbuddy-cli.mjs   # WorkBuddy CLI（status/add/remove/enable/disable/rename/run/logs/login）
src/workbuddy/          # WorkBuddy 领域模块：constants/redact/time/store/client/login/runner/index
src/admin/
  checkin-api.mjs       # 通用管理路由：/api/admin/checkin[...]
  qoder-api.mjs         # 旧 /api/admin/qoder/* 兼容别名
src/admin/web/
  pages/checkin.js      # 签到中心页面（通用编排；合并后端元数据 ui/capabilities/schedule）
  pages/checkin-provider-controller.js # 通用控制器：取数/动作/运行中刷新/弹窗适配
  pages/qoder.js        # Qoder 薄配置（注入通用控制器 + 账号/登录弹窗）
  pages/doubao-checkin.js # 豆包薄配置（注入通用控制器，无账号/登录弹窗）
  pages/workbuddy.js    # WorkBuddy 薄配置（注入通用控制器 + 令牌/网页授权弹窗）
  components/checkin/
    provider-contract.js  # defineCheckinProvider()/normalizeCheckinUi()/normalizeCheckinStatus()
    generic-checkin-view.js # 通用签到页纯视图（4 统计卡/7 列账号表/详情/结果/日志）
    provider-registry.js  # CHECKIN_PROVIDER_VIEWS：前端提供方注册表
    checkin-tabs.js       # 提供方页签纯渲染（展示各平台调度时刻）
    doubao-view.js        # 豆包薄视图适配（全部委托通用视图，仅默认文案/能力）
  components/qoder/     # qoder-view.js（通用视图适配）、qoder-model.js、qoder-dialogs.js（PAT/扫码弹窗）
  components/workbuddy/ # workbuddy-view.js（通用视图适配）、workbuddy-model.js、workbuddy-dialogs.js（令牌/扫码弹窗）
  styles/checkin-provider.css # 通用签到页样式（含 ≤760px 卡片化）
  styles/qoder.css / doubao.css / workbuddy.css # 仅保留各自弹窗/兼容样式
```

## 后端契约

`normalizeCheckinProvider(def)` 产出 `{ id, title, short_title, description, icon, env_disable, schedule, createService, service, admin, cli }`：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | `/^[a-z][a-z0-9_-]{1,31}$/`，用于路由 `/api/admin/checkin/<id>`、CLI `dcd checkin <id>` 与前端页签标识 |
| `title` | 是 | 管理后台页签标题，如 `Qoder 签到` |
| `short_title` / `description` / `icon` | 否 | 页签展示信息；`icon` 对应 `core/icons.js` 图标名（缺省 `check`） |
| `env_disable` | 否 | 关闭调度的环境变量名；`start()` 时该变量为 `0` 则跳过该提供方并记录日志 |
| `schedule` | 否 | 调度元数据：`{ timezone, reset_at, run_at, catch_up, driver, jitter_seconds, account_gap_seconds, note }`；缺省 `Asia/Shanghai`、`00:00` 换日、`00:05` 执行、`driver=service`；`run_at` 不得早于 `reset_at`，`driver` 只能是 `service`（提供方自带调度器）/`gateway`（宿主网关既有调度器）/`hub`（通用调度器） |
| `createService(ctx)` | 是* | 工厂，返回 `{ start?, stop?, close?, ... }`；`ctx = { configDir, logger, fetchImpl, context }`。*也允许直接给 `service` 单例用于测试注入 |
| `admin.handle(args)` | 是* | 管理接口处理器：`{ service, req, res, sub, url, readBody, sendJson, logger }`；`sub` 是去掉 `/api/admin/checkin/<id>` 前缀后的相对路径（如 `''`、`/status`、`/accounts`）；必须使用传入的 `sendJson` 与 DCD 管理员会话鉴权，禁止自行鉴权。*也可只在 `createService` 返回对象上挂 `handleAdmin` |
| `cli.run(args)` | 否 | CLI 处理器：`{ service, action, flags, positional, stdout, ArgError, ... }`；返回退出码。`dcd checkin <id> ...` 与兼容别名 `dcd qoder ...` 共用 |
| `createEvents(ctx)` | 否 | 活动中心扩展工厂，返回 `{ list(), action?(payload) }`；hub 自动挂载为 `service.events`，用于聚合限时活动/邀请码，详见 [checkin-events.md](checkin-events.md) |

### Hub

```js
createCheckinHub({ configDir, logger, fetchImpl, providers, overrides, context })
// 返回 { entries, get(id), has(id), getService(id), list(), start(), stop(), close(), scheduler, events({refresh}), eventAction(payload) }
```

- `list()` 返回公开元信息 `[{ id, title, short_title, description, icon, enabled, schedule }]`，**不得包含任何凭据**。
- `start()` 逐个调用服务 `start()`（遵守 `env_disable`）并启动通用调度器；`stop()`/`close()` 反向统一释放并按需启停调度器；已启动的服务不会重复启动。通用调度器只为 `schedule.driver === 'hub'` 且服务实现 `runScheduled({ trigger, dayKey, schedule, nowMs })` 的提供方执行（详见 [checkin-scheduling.md](checkin-scheduling.md)）。
- 活动中心：声明 `createEvents` 的提供方由 hub 自动挂载 `service.events`；`events({ refresh })` 聚合全部活动并经 schema v1 强校验，默认 60s 缓存、单提供方失败降级为“暂不可用”卡片；`eventAction({ provider, event_id, action_id, account_id })` 按提供方分发动作并在执行后失效缓存。路由与前端页面不写平台分支，详见 [checkin-events.md](checkin-events.md)。
- `overrides` 可按提供方 id 注入替身服务（测试常用）；`providers` 可替换默认列表；`BUILTIN_CHECKIN_PROVIDERS` 是内置提供方数组（当前为 `[qoderCheckinProvider, doubaoCheckinProvider, workbuddyCheckinProvider]`）；`context` 会展开传给 `createService(ctx)`（网关默认传入 `{ store: adminStore }` 供豆包适配器读账号池快照，adminHandler 创建后再 `bind({ quotaOverview, checkinScheduler })` 晚绑定运行时）。
- `createGatewayServer({ ..., checkinHub })` 支持注入自定义 hub；未注入且有 `configDir`/`qoder` 时自动创建默认 hub，并把它暴露为返回值的 `checkinHub`。
- 服务构造函数应为纯依赖注入（`configDir`、`fetchImpl`、`logger`、`now`、`store` 等），便于契约测试；除内置的 `doubao.mjs` 适配器外，提供方不得直接 import 豆包网关/账号池/风控内部模块。

### 管理路由

- `GET /api/admin/checkin` 或 `GET /api/admin/checkin/providers`：返回 `{ providers: hub.list() }`。
- `GET /api/admin/checkin/events`（`?refresh=1`）、`POST /api/admin/checkin/events/refresh`、`POST /api/admin/checkin/events/action`：活动中心统一路由，先于提供方 id 解析，核心路由不写平台分支。
- `GET|POST /api/admin/checkin/<provider>/<suffix...>`：统一交给该提供方的 `admin.handle`，`sub` 为 `/<suffix...>`（无后缀时为 `''`）。
- 旧前缀 `/api/admin/qoder/*` 保留兼容，等价于 `/api/admin/checkin/qoder/*`。
- 内置豆包提供方：`GET /api/admin/checkin/doubao/status`（账号池签到快照摘要与调度信息，无凭据）、`GET /api/admin/checkin/doubao/accounts`、`POST /api/admin/checkin/doubao/run`（`{}` 触发全量一轮或 `{ account_id }` 单账号，复用现有 `quotaOverview.syncCheckin`/`checkinScheduler.runCycle`，不会新建调度）。
- 内置 WorkBuddy 提供方：`GET /api/admin/checkin/workbuddy/status|results|logs|accounts|login/sites`，`GET /api/admin/checkin/workbuddy/login/status?state=`（JSON 状态）、`GET /api/admin/checkin/workbuddy/login/qr?state=`（PNG 二维码），`POST /api/admin/checkin/workbuddy/run|accounts|accounts/delete|accounts/toggle|accounts/rename|login/start|login/cancel`；状态与账号视图只返回脱敏凭证，`login/start` 返回二维码 data URL 与授权链接。详见 [workbuddy-checkin.md](workbuddy-checkin.md)。
- 未知提供方：`404 { ok:false, error:{ message:'未知签到提供方：<id>' }, message }`。
- hub 未启用：`503 { ok:false, error:{ message:'签到模块未启用' }, message }`。
- 所有路由都在 DCD 管理员会话鉴权之后（未登录 401）；写操作统一 `POST`，成功返回 `{ ok:true, ... }`，错误统一 `{ ok:false, error:{message}, message }`。

### CLI

```bash
dcd checkin list                 # 列出已注册签到提供方（含 reset_at / run_at / driver / timezone）
dcd checkin qoder status         # 通用分发：dcd checkin <provider> <action...>
dcd checkin doubao status        # 豆包账号池签到快照（只读；run 需在网关进程内触发）
dcd checkin workbuddy status     # WorkBuddy 账号/调度/今日状态（add/run/logs/login 等见 workbuddy-checkin.md）
dcd qoder status                 # 旧命令保留为 qoder 提供方别名
```

## 前端契约（0.19.0 统一架构）

- **唯一页面骨架**：Qoder / 豆包 / WorkBuddy 三页都由 `components/checkin/generic-checkin-view.js` 的 `renderCheckinProviderPage()` 渲染：4 张统计卡（账号 / 今日已完成 / 调度计划 / 最近执行）、同一套 7 列账号表（账号 / 区域 / 凭证 / 今日状态 / 最近结果 / 积分或奖励单位 / 操作）、可展开详情（按 `ui.detail_sections` 渲染 facts / 活动 / 余额资源包 / 令牌信息）、最近执行结果 4 列表格与运行日志框；平台差异只来自状态视图的 `ui / capabilities / schedule / accounts / results` 数据。
- **唯一控制器**：三页都通过 `pages/checkin-provider-controller.js` 的 `createCheckinProviderController({ providerId, prefix, base, renderPage, openAccountDialog?, openLoginDialog? })` 获取 `/status` `/logs` `/login/sites` 并统一绑定 run-all/run/add/login/toggle/rename/delete/copy-logs；`pages/qoder.js`、`pages/doubao-checkin.js`、`pages/workbuddy.js` 均只是薄配置，不允许再复制取数、事件或表格代码。账号单跑按钮带 `data-run-id`（标准账号 `id`），兼容豆包 `acc_*` 这类 `id` 与 `name` 不同的账号池条目。
- **前端 UI 契约**：`provider-contract.js` 提供与后端同 schema 的 `normalizeCheckinUi()`（`schema_version=1`，字段缺失/非法详情区块/非法 tone 直接抛错），`defineCheckinProvider()` 校验 `capabilities` 且要求 `capabilities.run=true`，`normalizeCheckinStatus()` 将状态视图 `ui` 归一后透传；`pages/checkin.js` 将 `GET /api/admin/checkin` 返回的 `title/short_title/description/icon/capabilities/schedule/ui` 合并进页签提供方元数据。
- **弹窗保留平台专属**：Qoder（PAT / 短期令牌 + 扫码登录）与 WorkBuddy（手动令牌 + 网页授权扫码）只保留各自弹窗组件，提交 payload 统一使用 `region`；豆包无账号/登录弹窗（能力声明 `manual_token=false, oauth_login=false`），账号维护仍走账号池。
- 主导航固定为「自动签到」(`checkin`，哈希 `#/checkin`)，状态字段 `state.checkinProvider`（默认 `'qoder'`）；旧深链 `#/qoder` 自动归一到 `#/checkin`。
- 提供方自己的样式放 `styles/<provider>.css`；通用页面样式在 `styles/checkin-provider.css`，共享页签样式在 `styles/checkin.css`。

### 后端标准状态视图（schema v1）

`contract.mjs` 的 `normalizeCheckinUi()` 要求每个提供方声明 `ui: { schema_version: 1, brand, icon, account_label, account_description, account_empty_text, login_title, login_help, manual_title, logs_description, regions[], form_fields[], detail_sections[], reward_unit, status_meta{}, capabilities }`；`status-view.mjs` 的 `buildCheckinStatusView()` 统一生成并标准化 `accounts / results / stats / last_manual / last_scheduled`，`validateCheckinStatusView()` 在 hub 每次返回前强校验。UI 描述会随 `/api/admin/checkin` 元数据返回给前端。

## 接入新提供方清单（以 WorkBuddy 为例，已落地）

WorkBuddy（0.18.0）按下面顺序接入，**核心文件零改动**（仅需在 `BUILTIN_CHECKIN_PROVIDERS` 注册一行）：

1. **领域模块**：新建 `src/workbuddy/`，自带数据目录 `<DCD configDir>/workbuddy/`（`config.json`、`accounts.json`、`state.json`、`checkin.log` 均 `0600`），不读写 `qoder/` 与豆包账号池。
2. **提供方描述**：`src/checkin/providers/workbuddy.mjs` 声明 `id: 'workbuddy'`、`title: 'WorkBuddy 签到'`、`description`、`icon: 'workbuddy'`、`capabilities`（`accounts/manual_token/oauth_login/run/run_account/dry_run/logs/toggle/rename/delete/copy_logs`）、`env_disable: 'DCD_WORKBUDDY_SCHEDULER'` 与 `schedule: { timezone: 'Asia/Shanghai', reset_at: '00:00', run_at: '00:05', catch_up: true, driver: 'hub', jitter_seconds: 30, account_gap_seconds: 5 }`；`createService` 返回带 `start/stop/close/statusView/logs/runNow` 等标准服务；`admin.handle` 实现自己的 `status/results/logs/accounts/run/login/*`；`cli.run` 实现 `dcd checkin workbuddy <action>`。
3. **注册**：`src/checkin/hub.mjs` 的 `BUILTIN_CHECKIN_PROVIDERS` 追加 `workbuddyCheckinProvider`，`src/checkin/index.mjs` 导出 `workbuddyCheckinProvider` / `WORKBUDDY_SCHEDULE` / `WORKBUDDY_STATUS`。
4. **前端**：`components/workbuddy/`（薄视图适配/弹窗）+ `pages/workbuddy.js`（通用控制器配置）+ `styles/workbuddy.css`，在 `provider-registry.js` 用 `defineCheckinProvider` 追加条目、`core/icons.js` 添加 `workbuddy` 图标、`main.js` 引入样式；新平台页面复用 `components/checkin/generic-checkin-view.js` 与 `pages/checkin-provider-controller.js`，未修改 `pages/checkin.js` 通用壳。
5. **测试**：`test/cloud-workbuddy.test.mjs`（11 项）、`test/cloud-workbuddy-ui.test.mjs`（8 项）、`test/cloud-checkin-hub.test.mjs`（强契约/生命周期/通用路由）、`test/cloud-checkin-conformance.test.mjs`（内置三提供方契约符合性），`scripts/admin-ui-smoke.mjs` 补 WorkBuddy 桌面全流程（含活动/余额详情）与 390px 移动端检查。
6. **文档与发布**：新增 [workbuddy-checkin.md](workbuddy-checkin.md)，更新本节、`checkin-scheduling.md`、`admin-api.md`、`cli.md`、`configuration.md`、README 与 `CHANGELOG.md`，同步升级 `package.json` / `package-lock.json` / `compose.yaml`，开 PR、发 Release 并部署后用真实管理员会话验证 `/api/admin/checkin` 列出三个提供方且各自 `/status` 正常。
7. **真实协议验证**：协议基线已对照官方 WorkBuddy 5.14.2 与真实匿名 auth state 核对；真实账号可在部署后通过 `/status` 与 `POST /run { wait:true }` 做只读核对，确认字段与 `today_checked_in` 语义。
