# 管理后台前端架构

管理后台使用 **Vite 7 + 原生 ES 模块** 构建，运行时无 React / Vue 等框架依赖：产物是单个 `admin.js` 与 `admin.css`，由网关的 `/api/admin/ui.js`、`/api/admin/ui.css` 直接提供，不引入外部 CDN。组件化通过「纯展示组件 + 有状态功能组件 + 页面编排」三层实现，而不是只拆目录。

## 目录分层

| 层 | 路径 | 职责 |
| --- | --- | --- |
| 基础设施 | `src/admin/web/core/` | DOM/API 封装、状态、格式化、图标、主题、元数据缓存、统一弹窗、哈希路由、导航；`main.js` 只做入口装配（壳图标、导航、页面路由与命令清单） |
| UI 基础组件 | `src/admin/web/components/ui/` | 无状态展示组件：`Card` / `Alert` / `Badge` / `Table` / `EmptyState` / `SummaryPill` / `Field` / `TextInput` / `NumberInput` / `TextareaInput` / `SwitchRow` / `SegmentedControl` / `CheckboxGroup` / `FormSection` / `FormActions` |
| 功能组件 | `src/admin/web/components/<domain>/` | 有状态 / 业务组件：应用壳（`shell/auth-panel.js` 登录会话面板、`shell/theme-menu.js` 主题菜单、`shell/nav-router.js` 哈希页签解析/history 同步/侧栏高亮；主题菜单支持方向键/Home/End 导航与关闭焦点归还；`shell/sidebar-drawer.js` 负责移动端侧栏抽屉遮罩、外部点击/Escape 关闭与焦点归还）、配置字段渲染器/表单控制器/备用模型编辑器/摘要卡/CLI 预览卡、风控策略表单/表格/分页事件表、账号池摘要/额度区块/账号卡/批量动作/手动 Cookie 表单/用量展示区、快速测试表单与结果面板、版本中心面板、登录画布/登录弹窗/短信状态机；通用模型选择器、命令面板也在 `components/` 下 |
| 页面编排 | `src/admin/web/pages/` | 只负责取数（`/api/admin/meta`、业务接口）、拼装布局、挂载组件与页面级事件，不重复写字段/卡片/表格结构 |
| 功能面板 | `src/admin/web/panels/` | 版本中心面板导出 `mountDesktopVersionPanels(host)` / `mountVersionMonitorPanel(host)`，由页面显式 `await` 挂载，禁止 IIFE + `MutationObserver` 监听 `#content` |
| 弹窗流程 | `src/admin/web/dialogs/` | 扫码登录、账号编辑、账号用量等独立弹窗流程，统一使用 `core/dialog.js` 的确认/输入弹窗；扫码弹窗的画布与手机号登录状态机已拆为 `components/login/` 组件 |
| 样式 | `src/admin/web/styles/` | 设计 token（`theme.css`：浅色/深色变量）、布局、基础组件、表格、弹窗、主题覆盖 |

## 组件约定

- **展示组件无副作用**：输入 props，返回 HTML 片段；不读全局 DOM、不发请求、不写 `localStorage`。
- **功能组件用 `mount*(container, props)` 挂载**：组件内部 DOM 查询限定在自己的根节点内；对外暴露控制器方法（如 `collectPayload()` / `collectCli()`）或回调（`onChange`），页面不跨组件拿内部选择器。
- **schema 驱动**：`/api/admin/meta` 下发配置/风控字段定义，`gateway-config-form.js` 按 `field.type` 映射到对应 UI 基础组件；新增配置项只补后端元数据与校验，前端自动渲染、收集 payload 并生成等效 CLI。
- **容器限定**：`pages/config.js` 只挂载表单、摘要与 CLI 预览组件；`pages/versions.js` 只负责按固定顺序挂载四个版本面板；`pages/risk.js` 使用 `Card` / `Alert` / `EmptyState` 组件组合页面并把策略表单委托给 `components/risk/risk-policy-form.js`。
- **子页面不互相依赖内部实现**：页面之间只通过 `state`、`loadTab()` 与路由跳转协作。

## 网关配置页组件拆分

```
pages/config.js (编排: 拉取 /config /models /admin/meta + 保存 + 模式切换)
├─ components/ui/index.js                  基础组件
├─ components/config/gateway-config-form.js   schema → 字段组件；collectPayload / collectCli
│  ├─ components/ui/form.js               Field / SwitchRow / SegmentedControl / NumberInput…
│  ├─ components/combobox.js              模型下拉选择器
│  └─ components/config/fallback-models-editor.js  备用模型排序 / 增删
├─ components/config/config-summary-card.js   动态摘要 pills（由表单控制器计算）
└─ components/config/cli-preview-card.js      等效 CLI 文本 / 展开 / 复制
```

页面在用户输入、切换分段、增删备用模型时统一触发 `onChange`，同步刷新摘要与 CLI 预览；保存与 CLI 参数共用同一个表单控制器，保证「页面保存 = CLI 配置」一致。

## 版本中心面板

`pages/versions.js` 渲染宿主 `<div data-version-center>` 后依次 `await mountDesktopVersionPanels(host)`、`await mountVersionMonitorPanel(host)`：

- `panels/desktop-adapters-ui.js` 只导出 `mountDesktopVersionPanels(host)` 做拉取与挂载编排；三个面板组件在 `components/version-center/`：`desktop-adapters-panel.js`（适配器矩阵）、`client-versions-panel.js`（跨端版本态势）、`client-packs-panel.js`（面板骨架/提示/重挂载）、`client-pack-actions.js`（详情展开/设为当前/灰度/回滚/增删改动作与 API 编排）、`client-pack-view.js`（版本明细表/灰度/回退历史列表纯渲染）、`client-pack-detail.js`（徽标/运行时/协议/能力单元格与详情展开行）、`client-pack-form-view.js`（新增/编辑表单模板）、`client-pack-form.js`（表单预填与 payload 收集）。删除/灰度操作直接调用 `core/dialog.js`，不再依赖 `window.__dcdConfirm/__dcdPrompt`。
- `panels/version-monitor-ui.js` 只做入口转发；版本巡检面板实现在 `components/version-center/version-monitor-panel.js`（拉取 `/api/admin/version-monitor`、绑定「立即检查」）与 `version-monitor-view.js`（巡检摘要、适配器快照、漂移/变化/告警纯渲染）。
- 不再使用 `MutationObserver` 轮询 `#content`，页面卸载或重复进入时不会重复挂载。

## 迁移状态与后续边界

已完成组件化的部分：

- 配置页：`components/config/config-field-renderer.js` 按 `/api/admin/meta` schema 纯渲染字段、分组与模式页签，`gateway-config-form.js` 只做挂载、备用模型编辑器组合与 payload/CLI 收集，`config-summary-card.js` / `cli-preview-card.js` / `fallback-models-editor.js` 各自独立；`pages/config.js` 只做取数、保存与模式编排。
- 应用壳：`components/shell/auth-panel.js` 的 `createAuthPanel()` 负责登录表单、首次初始化提示、退出登录与 `/session` 探测；`components/shell/theme-menu.js` 负责三态主题菜单；`main.js` 保留入口装配、导航高亮、哈希路由与页面加载错误重试按钮（`data-goto-tab`）。
- 模型组合框可访问性：`components/combobox.js` 的搜索输入框声明 `role=combobox` / `aria-controls` / `aria-autocomplete=list` / `aria-activedescendant`，选项带稳定 `id=cbOpt*` 并用 `.highlight` 标记当前高亮；支持 `ArrowDown` / `ArrowUp` / `Home` / `End` 移动、`Enter` 选中当前高亮项、`Escape` 关闭并归还触发按钮焦点，打开时同步维护触发按钮与搜索框的 `aria-expanded`；`closeComboboxes()` 统一互斥关闭与外部点击关闭并复位 ARIA 状态，触发按钮支持 `ArrowDown` 展开并聚焦搜索框。
- 弹窗与可访问性：静态弹窗通过 `aria-labelledby` 关联标题并声明 `aria-modal="true"`，分段控件带初始 `aria-selected` / `aria-checked`，扫码与短信状态文本使用 `role="status"` / `aria-live="polite"`，步骤当前项使用 `aria-current="step"`，`core/dialog.js` 动态确认/输入框带 `aria-modal` 与 `aria-label`，关闭后恢复触发元素焦点，Toast 容器与消息带 `role=status` / `role=alert` 与 `aria-live`；命令面板新增「复制当前页面链接」，输入框采用 `role=combobox` / `aria-controls` / `aria-activedescendant` 关联当前高亮项（每项带 `id=commandItem*`），支持 `Home` / `End` 跳转首尾项。
- 风控页：`components/risk/risk-policy-form.js`（schema 策略表单）、`components/risk/risk-tables.js`（横幅/通道/线路池/冷却记录纯渲染）、`components/risk/risk-events.js`（每页 20 条分页事件组件，页码状态内聚）；`pages/risk.js` 只做取数与清除动作编排。
- 版本中心：`panels/desktop-adapters-ui.js` 与 `panels/version-monitor-ui.js` 作为显式 `mount*` 入口，由 `pages/versions.js` 挂载；巡检视图与面板组件在 `components/version-center/`。
- 账号池：`components/account-card.js`（单卡组合）、`components/accounts/account-pool-summary.js`（路由概览/账号汇总/批量栏/线路徽标纯渲染）、`components/accounts/quota-block.js`（单卡额度与签到区块）、`components/accounts/accounts-panel.js`（页面骨架/工具栏/空态）、`components/accounts/account-actions.js`（批量与单卡动作事件委托）、`components/accounts/manual-cookie-form.js`（手动 Cookie 导入有状态表单）、`components/accounts/usage-quota-section.js` / `usage-checkin-section.js` / `usage-token-section.js`（用量弹窗额度、签到、Token 三个纯展示区块，`usage-sections.js` 只做聚合）；`pages/accounts.js` 只保留筛选/选择状态与数据重绘编排，`dialogs/account-usage.js` 只保留取数与开关弹窗流程。
- 自动签到中心（0.19.0 统一架构）：Qoder / 豆包 / WorkBuddy 共用 `pages/checkin-provider-controller.js` 与 `components/checkin/generic-checkin-view.js`（统计卡、统一 7 列账号表、按 `ui.detail_sections` 展示 facts/活动/余额/令牌详情、结果表与日志），`pages/qoder.js` / `pages/doubao-checkin.js` / `pages/workbuddy.js` 只做控制器配置并注入各自弹窗；`components/checkin/provider-contract.js` 用与后端同 schema 的 `normalizeCheckinUi()` 校验界面描述，`pages/checkin.js` 合并 `/api/admin/checkin` 的 `ui / capabilities / schedule` 元数据驱动页签与页面，平台差异不再写在前端分支里。
- 活动中心（0.20.0）：`pages/events.js` 只做取数、平台筛选、刷新、复制与动作提交；`components/events/event-card.js` 按活动契约 schema v1 纯渲染活动卡片、指标、奖励条、邀请码/进度表格与规则折叠区，`styles/events.css` 负责桌面与 ≤760px 卡片化样式；前端不包含任何平台名分支，新增平台活动无需改页面。
- 快速测试：`components/test/test-form.js`（协议/模型/上下文窗口表单与上下文档位同步、忙碌态）、`components/test/test-result.js`（元信息徽标、错误/SSE 增量渲染、原始响应、复制/清空）；`pages/test.js` 只编排请求与 SSE 读取。
- 版本中心面板：`panels/desktop-adapters-ui.js` 只保留 `mountDesktopVersionPanels(host)` 拉取与挂载编排；`components/version-center/desktop-adapters-panel.js`、`client-versions-panel.js`、`client-packs-panel.js`（骨架/重挂载）、`client-pack-actions.js`（动作/API 编排）、`client-pack-view.js`（列表纯渲染）、`client-pack-detail.js`（详情/单元格纯渲染）、`client-pack-form-view.js`（表单模板）、`client-pack-form.js`（表单预填/收集）分别承担展示与交互。
- 扫码/手机号登录弹窗：`dialogs/qr.js` 缩为装配入口（组合登录弹窗组件 + 手动 Cookie 更新弹窗，33 行）；`components/login/login-dialog.js` 的 `createLoginDialog()` 负责登录会话状态机：登录端选择、扫码/手机号模式切换、目标账号上下文、扫码会话轮询与约 50 秒自动刷新；纯 DOM 渲染拆到 `components/login/login-dialog-view.js`（`renderLoginSurfaceView` / `renderLoginModeView` / `renderQrStepsView` / `renderQrStartingView` / `renderQrErrorView` / `renderQrStatusView` / `resetQrStageView` / `renderLoginTitleView` / `setQrStatusMessage` / `renderSmsSetupStageView` / `renderQrStageOpenView` / `renderQrSetupCollapsedView`）；二维码画布重绘在 `components/login/qr-canvas.js`，手机号验证码发送/冷却/验证/确认状态机在 `components/login/sms-login.js` 的 `createSmsLogin()`，纯 DOM 渲染拆到 `components/login/sms-login-view.js`（`renderSmsOpeningView` / `renderSmsCodeSentView` / `renderSmsConfirmedView` / `renderSmsFailedView` / `renderSmsBackToSetupView` / `resetSmsStageView` 与发送/验证/重发按钮状态辅助函数）。

## 验证方式

- 构建：`npm run build:admin`
- 单测：`npm test`（含 `test/cloud-admin-meta.test.mjs`、`test/cloud-admin-console.test.mjs`、`test/cloud-client-profile-packs.test.mjs` 等）
- 真实渲染冒烟：`npm run smoke:admin`（启动临时网关 + 无头 Chromium，逐页检查渲染、主题、弹窗、配置 schema 字段、保存回显与 CLI 预览、移动端溢出、控制台异常，当前 61 项）
- 本地人工验收：启动预览服务后用无头 Chromium 打开 `/admin#config`、`#risk`、`#versions` 逐页截图核对浅/深色主题布局；禁止使用真实 Cookie/账号数据做页面验收。
