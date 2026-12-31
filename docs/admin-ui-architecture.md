# 管理后台前端架构

管理后台使用 **Vite 7 + 原生 ES 模块** 构建，运行时无 React / Vue 等框架依赖：产物是单个 `admin.js` 与 `admin.css`，由网关的 `/api/admin/ui.js`、`/api/admin/ui.css` 直接提供，不引入外部 CDN。组件化通过「纯展示组件 + 有状态功能组件 + 页面编排」三层实现，而不是只拆目录。

## 目录分层

| 层 | 路径 | 职责 |
| --- | --- | --- |
| 基础设施 | `src/admin/web/core/` | DOM/API 封装、状态、格式化、图标、主题、元数据缓存、统一弹窗、哈希路由、导航 |
| UI 基础组件 | `src/admin/web/components/ui/` | 无状态展示组件：`Card` / `Alert` / `Badge` / `Table` / `EmptyState` / `SummaryPill` / `Field` / `TextInput` / `NumberInput` / `TextareaInput` / `SwitchRow` / `SegmentedControl` / `CheckboxGroup` / `FormSection` / `FormActions` |
| 功能组件 | `src/admin/web/components/<domain>/` | 有状态 / 业务组件：配置表单、备用模型编辑器、配置摘要卡、CLI 预览卡、风控策略表单、账号池面板/批量工具栏/手动 Cookie 表单/用量展示区、快速测试表单与结果面板；通用账号卡、模型选择器、命令面板也在 `components/` 下 |
| 页面编排 | `src/admin/web/pages/` | 只负责取数（`/api/admin/meta`、业务接口）、拼装布局、挂载组件与页面级事件，不重复写字段/卡片/表格结构 |
| 功能面板 | `src/admin/web/panels/` | 版本中心面板导出 `mountDesktopVersionPanels(host)` / `mountVersionMonitorPanel(host)`，由页面显式 `await` 挂载，禁止 IIFE + `MutationObserver` 监听 `#content` |
| 弹窗流程 | `src/admin/web/dialogs/` | 扫码登录、账号编辑、账号用量等独立弹窗流程，统一使用 `core/dialog.js` 的确认/输入弹窗 |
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

- `panels/desktop-adapters-ui.js` 导出 `mountDesktopVersionPanels(host)`，挂载适配器矩阵、当前版本与画像包面板；删除/灰度操作直接调用 `core/dialog.js`，不再依赖 `window.__dcdConfirm/__dcdPrompt`。
- `panels/version-monitor-ui.js` 导出 `mountVersionMonitorPanel(host)`，挂载版本巡检卡片与「立即检查」。
- 不再使用 `MutationObserver` 轮询 `#content`，页面卸载或重复进入时不会重复挂载。

## 迁移状态与后续边界

已完成组件化的部分：

- 配置页：`components/config/` 四个有状态组件 + `/api/admin/meta` schema 驱动；`pages/config.js` 只做取数、保存与模式编排。
- 风控页：`components/risk/risk-policy-form.js` + `Card/Alert/EmptyState`。
- 版本中心：`panels/desktop-adapters-ui.js` 与 `panels/version-monitor-ui.js` 显式 `mount*`，由 `pages/versions.js` 挂载。
- 账号池：`components/account-card.js`（单卡/路由概览/汇总/批量栏）、`components/accounts/accounts-panel.js`（页面骨架/工具栏/空态）、`components/accounts/manual-cookie-form.js`（手动 Cookie 导入有状态表单）、`components/accounts/usage-sections.js`（用量弹窗额度/签到/Token 纯展示区）；`pages/accounts.js` 只保留筛选/选择状态与账号动作编排，`dialogs/account-usage.js` 只保留取数与开关弹窗流程。
- 快速测试：`components/test/test-form.js`（协议/模型/上下文窗口表单与上下文档位同步、忙碌态）、`components/test/test-result.js`（元信息徽标、错误/SSE 增量渲染、原始响应、复制/清空）；`pages/test.js` 只编排请求与 SSE 读取。
- 扫码/手机号登录弹窗仍是单一流程模块 `dialogs/qr.js`（二维码画布绘制、轮询与短信验证码状态机强耦合，后续若继续拆应按「画布/步骤视图 + 会话状态机」边界处理）；它不阻塞现有功能与构建，新增功能时应优先复用 `components/ui/`。

## 验证方式

- 构建：`npm run build:admin`
- 单测：`npm test`（含 `test/cloud-admin-meta.test.mjs`、`test/cloud-admin-console.test.mjs`、`test/cloud-client-profile-packs.test.mjs` 等）
- 真实渲染冒烟：`npm run smoke:admin`（启动临时网关 + 无头 Chromium，逐页检查渲染、主题、弹窗、配置 schema 字段、保存回显与 CLI 预览、移动端溢出、控制台异常，当前 61 项）
- 本地人工验收：启动预览服务后用无头 Chromium 打开 `/admin#config`、`#risk`、`#versions` 逐页截图核对浅/深色主题布局；禁止使用真实 Cookie/账号数据做页面验收。
