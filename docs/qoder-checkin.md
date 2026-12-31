# Qoder 每日签到（Qoder Check-in）

DCD 内置的 **Qoder 每日 Credits / QBot 活动自动领取** 模块，移植自 [`athlon18/qoder-checkin`](https://github.com/athlon18/qoder-checkin) 的核心签到域，用纯 Node ESM 重写并与豆包网关、账号池和风控台账完全解耦。

## 设计边界

- **合并范围**：账号注册表、配置、每日调度与补跑、重试链、活动过滤、领取分类、OAuth 设备登录（PKCE S256）、额度查询、通知、运行日志、管理接口、管理后台「Qoder 签到」页与 `dcd qoder` CLI。
- **不合并**：
  - `profile`（切换本机 Qoder 客户端档案）——绑定桌面客户端与系统 keychain/路径，不适合容器化 DCD 服务端；旧版 `data/profiles/` 登录态档案可由迁移脚本只读归档到 `<configDir>/qoder/profiles/`，不提供切换。
  - `capture`（本机 Chrome 抓包导入）——依赖本机浏览器调试端口与人工操作，属于桌面工具能力。
- **数据隔离**：Qoder 数据全部落在 `<DCD configDir>/qoder/`，不读写豆包账号、密钥、风控库：
  - `config.json` 配置（默认值、notify、retry、device overrides 等）
  - `accounts.json` 账号（JSON 文件，字段保持与原项目一致的 snake_case；支持用 `scripts/import-qoder-legacy.mjs` 从旧版 `accounts.yaml` 迁移，导入时以 `state.json` 里更新鲜的轮换令牌覆盖 `accounts.yaml` 旧令牌）
  - `state.json` 运行状态与统计（`last_success_date`、`last_claim_at`、`last_attempt`、`last_status`、`last_quota`、`consecutive_failures`、`total_success` 与 `token.{access,refresh,expires_at}`）
  - `checkin.log` 最近 240 行运行日志（读取时向后兼容 150 行接口）
  - `profiles/<档案名>/` 旧版桌面客户端登录态档案的只读归档（`0700` 目录 / `0600` 文件，容器内不提供本机客户端切换，仅归档保留）
  - `backups/pre-import-<时间戳>/` 旧版数据导入前的目标文件备份（`0700`）
  - `machine_id_<realm>` 设备登录机器标识（优先复用本机 `~/.qoder-cn/.auth/machine_id` / `~/.qoder/.auth/machine_id`，否则生成并持久化）
  - 含凭据的 `config.json` / `accounts.json` / `state.json` 以 `0600` 写入。
- **鉴权**：管理接口挂在 DCD 既有管理员会话鉴权之后，不新增独立口令；凭证只保存在服务端，状态接口用掩码（如 `pt-smo***7890`）返回，日志与错误摘要自动脱敏 `pt-/jt-/jrt-/dt-/drt-/bearer` 片段。

## 契约与行为

### 站点

| 站点 | website | openapi | clientId | nonce | SendRedirectURI |
| --- | --- | --- | --- | --- | --- |
| CN | `https://qoder.com.cn` | `https://openapi.qoder.com.cn` | `1c5e33e1-364d-4ce6-b02c-acaa81274a5c` | 带短横 | `true` |
| INTL | `https://qoder.com` | `https://openapi.qoder.sh` | `e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb` | 去短横 | `false` |

- 默认区域 CN、时区 `Asia/Shanghai`、cron `0 10 * * *`、随机抖动 45s、账号间隔 6s、启动补跑 `run_on_start` / `catch_up` 开启、重试间隔 `2m/5m/10m/20m/30m`、活动窗口 60 分钟、HTTP 超时 20s。
- 活动列表：`GET /sash/api/v1/me/campaigns?forceRefresh=true&clientType=10`；仅领取过滤后的每日 Credits / QBot 活动（排除 Flova、首购、翻倍、订阅等）。
- 领取：CN 空 body；INTL 发 `{}` 并带 `Cosy-MachineToken/Code/Type/Id/OS` 五头（DesktopHeaders 对 intl 且 UA=`Qoder` 时替换为 `Qoder/1.1.75`）。
- 401/403 触发 token refresh 后重试一次；同设备多账号返回 `BLOCKED`（`SAME_PERSON_ALREADY_CLAIMED`）不重试、不计失败；`NO_CAMPAIGN` 中性不计失败，仅 10:00 开窗后 60 分钟内参与重试；仅 `CLAIMED` 写 `last_success_date` / `last_claim_at` / `campaign_key` 并累计 `total_success`；`ALREADY_CLAIMED` / `BLOCKED` 清连续失败；`DRY_RUN` / `SKIPPED` 不计失败；活动列表以服务端为唯一权威，不做本地“今日已领”跳过。
- 状态枚举：`CLAIMED | ALREADY_CLAIMED | NO_CAMPAIGN | BLOCKED | FAILED | DRY_RUN | SKIPPED`。
- 令牌轮换立即回写 `accounts.json` 与 `state.json`；额度接口 `GET /api/v2/quota/usage` 解析 `userQuota`（套餐剩余 x/y）与 `addOnQuota`（资源包剩余 x/y）。
- OAuth 设备登录：PKCE S256、10 分钟有效、1.5s 轮询、连续 5 次网络错误终止、最多 40 个会话；轮询 `GET {openapi}/api/v1/deviceToken/poll`，成功校验回显 nonce/challenge 后 `GET /api/v1/userinfo` 取账号信息并立即试签一次。

### 管理接口

统一走签到提供方框架（见 [checkin-providers.md](checkin-providers.md)）：前缀 `/api/admin/checkin/qoder`，旧前缀 `/api/admin/qoder` 作为兼容别名保留；`GET /api/admin/checkin` 列出全部签到提供方。要求管理员会话（未登录返回 401）。写操作只接受 `POST` 并返回 `{ok:true,...}`；错误统一 `{ok:false,error:{message},message}`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/status` | 概览（调度、今日结果、脱敏账号视图、最近结果） |
| GET | `/results` | 当前进程最近一轮逐账号结果 |
| GET | `/logs` | `{logs:"<string>"}` 最近 150 行脱敏日志 |
| POST | `/run` | 触发签到，body `{wait?:boolean}`；`wait:true` 同步返回 `{ok:true,results}` |
| GET | `/accounts` | 账号列表（脱敏） |
| POST | `/accounts` | 添加 PAT / 令牌账号 |
| POST | `/accounts/delete` | 删除账号 `{name}` |
| POST | `/accounts/toggle` | 启停 `{name,disabled}` |
| POST | `/accounts/rename` | 重命名 `{name,new_name}`（状态与统计随账号迁移） |
| GET | `/login/sites` | 可选区域 |
| POST | `/login/start` | 生成登录会话 `{realm,name?}`，返回 `state/auth_url/qrcode/expires_at` |
| GET | `/login/status?state=` | 会话状态快照，未知会话返回 `{status:"unknown"}` |
| POST | `/login/cancel` | 取消会话（幂等） |
| GET | `/login/qr?state=` | `image/png` 二维码，`Cache-Control: no-store` |

### CLI

```bash
dcd checkin list
dcd checkin qoder status     # 通用形式：dcd checkin <provider> <action...>
dcd qoder status             # 兼容别名
dcd qoder add --name main --pat pt-xxx [--realm cn|intl]
dcd qoder status --json
dcd qoder run [--dry-run] [--account main]
dcd qoder logs
dcd qoder enable|disable|remove <name>
```

### 环境变量

- `DCD_QODER_SCHEDULER=0`：关闭 Qoder 提供方启动后的自动调度（管理接口与手动触发仍可用），默认开启。

### 旧版 qoder-checkin 数据迁移

`scripts/import-qoder-legacy.mjs` 把旧版 Go 项目的 `accounts.yaml`、`config.yaml`、`data/state.json`、`data/checkin.log`、`data/profiles/` 转换导入到 DCD 数据目录（`<configDir>/qoder/`）：

```bash
node scripts/import-qoder-legacy.mjs --source /root/qoder-mac-import --config-dir /data/opt/doubao-cloud-dispatch/data --dry-run
node scripts/import-qoder-legacy.mjs --source /root/qoder-mac-import --config-dir /data/opt/doubao-cloud-dispatch/data --chown 10001:10001
node scripts/import-qoder-legacy.mjs --config-dir /data/opt/doubao-cloud-dispatch/data --verify-only
```

迁移规则：解析旧版 YAML 子集；`accounts.yaml` 中每个账号的 `token`/`refresh_token` 以 `state.json` 里更新鲜的轮换令牌覆盖；`state.json` 中不在账号表里的孤儿条目默认丢弃并在摘要列出；旧 `config.yaml` 的 `schedule`/`http`/`notify`/`device`/`intl` 映射进 DCD 配置，旧项目自带的 `panel` 配置直接丢弃（通知 webhook 为空时自动禁用）；日志只保留最近 240 行并做凭证脱敏；`data/profiles/` 完整复制为 `0700/0600` 只读归档；导入前对目标旧文件与旧档案自动备份到 `backups/pre-import-<时间戳>/`；摘要与日志不包含任何令牌明文。`--chown uid:gid` 用于容器部署时对齐运行用户。

## 管理后台

侧栏「自动签到」页（哈希 `#/checkin`，旧 `#/qoder` 自动归一）由签到中心通用页与提供方页签组成，全部前端组件位于 `src/admin/web/`：

- `components/checkin/provider-registry.js`：`CHECKIN_PROVIDER_VIEWS` 前端提供方注册表（当前注册 Qoder）
- `components/checkin/checkin-tabs.js`：提供方页签纯渲染（`data-checkin-provider` / `role="tab"`）
- `pages/checkin.js`：签到中心通用编排（保存 `state.checkinProvider`，把内容区交给当前提供方 `render(host, { reload, isActive })`）
- `components/qoder/qoder-model.js`：纯视图模型（状态元信息、汇总、有效期文案）
- `components/qoder/qoder-view.js`：账号表、最近结果、日志与统计卡纯渲染（全部转义）
- `components/qoder/qoder-dialogs.js`：添加账号弹窗、扫码登录弹窗（二维码、授权链接、状态轮询、取消/关闭清理）
- `pages/qoder.js`：Qoder 提供方渲染控制器与动作编排（调用 `/api/admin/checkin/qoder/*`；立即签到、批量签到、添加、扫码登录、启停、重命名、删除、复制日志；运行中 1.5s 自动刷新）
- `styles/qoder.css` / `styles/checkin.css`：Qoder 视图与签到中心页签的浅色/深色与 390px 移动端适配

## 验证

```bash
node --test test/cloud-qoder-*.test.mjs test/cloud-checkin-hub.test.mjs   # Qoder 契约/状态机/API/UI + 提供方框架
npm test                                                               # 全量门禁
npm run smoke:admin                                                    # 真实 Chromium 渲染冒烟（含签到中心页签与 Qoder 交互）
```
