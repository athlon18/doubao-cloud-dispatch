# 豆包云分发网关（Doubao Cloud Dispatch）

> 把本地 `~/.doubao` / `~/.codex` / `~/.claude` 中的多个模型账号（OAuth 或 API Key）统一到一个 OpenAI/Anthropic 兼容的本地网关，按 **会话亲和 + 优先级 + 用量配额** 调度；默认只监听 `127.0.0.1`。
> 同时提供 **移动端离线协议重放**（iOS Grace、Android 16.2.0 原生签名与载荷加密）、用量统计、模型目录、Token 估算与管理控制台。

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-555)](https://github.com/athlon18/doubao-cloud-dispatch)

---

## 目录

- [特性](#特性)
- [架构](#架构)
- [快速开始](#快速开始)
- [配置](#配置)
- [启动与使用](#启动与使用)
- [CLI](#cli)
- [HTTP API](#http-api)
- [移动端离线协议重放](#移动端离线协议重放)
- [本地数据](#本地数据)
- [测试](#测试)
- [安全说明](#安全说明)
- [故障排查](#故障排查)
- [目录结构](#目录结构)
- [已知限制](#已知限制)
- [开发说明](#开发说明)
- [License](#license)

---

## 特性

- **多账号统一调度**：读取本地 OAuth/API Key 账号，按优先级、配额与健康状态轮转；同一会话尽量粘在同一账号，避免上下文断裂。
- **双协议入口**：
  - OpenAI 兼容：`/v1/chat/completions`、`/v1/models`
  - Anthropic 兼容：`/v1/messages`、`/v1/messages/count_tokens`
  - 另含云端任务通道 `/v1/cloud/dispatch`（异步任务、取消、状态查询）。
- **流式优先**：SSE 透传，支持 `stream_options.include_usage`，并统计首字延迟、总耗时、输出 token。
- **会话亲和**：按 `user` / `metadata` / prompt 前缀等生成会话键，绑定账号并在会话结束或过期后释放。
- **配额与限流**：账号级请求数/Token 配额、冷却时间、失败退避；后台服务自动巡检账号健康。
- **模型目录与 Token 估算**：内置模型价格与能力信息，支持离线估算（中英文混排、代码、工具调用）。
- **管理控制台**：内置 Web UI（默认 `http://127.0.0.1:8695`），查看账号、用量、请求日志、任务、模型目录与系统状态。
- **Android 16.2.0 离线协议**：`src/cloud/android-offline.mjs` 实现 `ee.info` KDF、ChaCha20 载荷/SSE 解密、30 对 header blob 拼装与 7 个动态头；`scripts/android-offline-signer-cli.py` 提供公开 stdio 桥调用私有 ARM32 Unicorn 侧车。支持 `profile: 'android'` 的离线重放、续聊与状态回写；`payloadOptions.conversationMode: 'chat'` 可切换普通聊天模式（默认 office 工作台不变）。
- **iOS 离线协议（已有，PR #2）**：`profile: 'ios'` 的 `bd-ticket-guard-*` + PB 模板拼装，详见 `docs/`。

---

## 架构

```text
客户端 / SDK / 脚本
        │  OpenAI / Anthropic 兼容 HTTP + SSE
        ▼
┌──────────────────────────────┐
│  gateway (src/server.mjs)     │
│  ├─ 路由/鉴权/限流            │
│  ├─ 调度器（亲和 + 配额）      │
│  ├─ 用量与日志                 │
│  └─ 管理控制台 /admin          │
└──────────────┬───────────────┘
               │ 账号池 & 上游适配
   ┌───────────┼────────────────┐
   ▼           ▼                ▼
本地账号文件  云端分发通道      移动端离线协议
(Codex/Claude/ (cloud/)        ├─ ios Grace (mobile-protocol)
 Doubao OAuth)                  └─ android 16.2.0 (android-offline)
```

核心模块：

- `src/server.mjs`：HTTP 服务与路由。
- `src/accounts/`：账号读取、刷新、健康检查。
- `src/cloud/`：云端分发客户端、移动端离线协议（`mobile-offline.mjs`、`mobile-protocol.mjs`、`android-offline.mjs`）。
- `src/router/`：会话亲和、配额、轮转。
- `src/admin/`：管理控制台与 API。
- `bin/doubao-cloud-dispatch.mjs`：CLI 入口。

---

## 快速开始

### 环境要求

- Node.js **>= 20**（推荐 22 LTS）
- npm >= 10
- 可选：Python >= 3.11（仅移动端离线协议：iOS PB 模板处理 / Android 侧车桥）

### 安装

```bash
git clone https://github.com/athlon18/doubao-cloud-dispatch.git
doubao-cloud-dispatch
npm install
cp config.example.json config.json
```

Windows PowerShell：

```powershell
git clone https://github.com/athlon18/doubao-cloud-dispatch.git
Set-Location doubao-cloud-dispatch
npm install
Copy-Item config.example.json config.json
```

### 启动

```bash
node src/server.mjs --config config.json
# 或
npm start -- --config config.json
```

默认监听 `127.0.0.1:8695`，管理控制台同端口；旧 `8691` 控制台已下线。

---

## 配置

`config.json` 示例：

```json
{
  "host": "127.0.0.1",
  "port": 8695,
  "adminToken": "change-me",
  "accounts": {
    "source": "local",
    "refreshMinutes": 30
  },
  "routing": {
    "sessionAffinity": true,
    "affinityTtlMinutes": 120,
    "maxRetries": 2
  },
  "quota": {
    "defaultRequestsPerDay": 1000,
    "defaultTokensPerDay": 2000000
  }
}
```

常用环境变量：

| 变量 | 说明 |
|---|---|
| `DCD_CONFIG` | 配置文件路径 |
| `DCD_PORT` | 覆盖监听端口 |
| `DCD_ADMIN_TOKEN` | 覆盖 `adminToken` |
| `DCD_DATA_DIR` | 数据目录（默认 `~/.doubao-cloud-dispatch`） |
| `DCD_LOG_LEVEL` | `debug` / `info` / `warn` / `error` |

---

## 启动与使用

启动后：

- OpenAI 兼容入口：`http://127.0.0.1:8695/v1`
- Anthropic 兼容入口：`http://127.0.0.1:8695`
- 管理控制台：`http://127.0.0.1:8695/`
- 健康检查：`http://127.0.0.1:8695/api/health`

示例（OpenAI SDK）：

```bash
curl http://127.0.0.1:8695/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"doubao-seed-1.6","messages":[{"role":"user","content":"你好"}],"stream":true}'
```

---

## CLI

```bash
node bin/doubao-cloud-dispatch.mjs --help
```

常用子命令：

| 命令 | 说明 |
|---|---|
| `start` | 启动网关（默认） |
| `status` | 查看运行状态与账号健康 |
| `accounts` | 列出本地账号 |
| `models` | 列出模型目录 |
| `usage` | 查看用量统计 |
| `tasks` | 查看云端任务 |
| `doctor` | 自检配置、端口与依赖 |

---

## HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/health` | 健康检查 |
| `GET` | `/api/status` | 网关状态 |
| `GET` | `/api/accounts` | 账号列表（不返回明文凭证） |
| `POST` | `/api/accounts/reload` | 重新加载账号 |
| `GET` | `/api/usage` | 用量汇总 |
| `GET` | `/api/models` | 模型目录 |
| `GET` | `/api/logs` | 最近请求日志（脱敏） |
| `POST` | `/v1/cloud/dispatch` | 云端任务分发 |
| `GET` | `/v1/cloud/tasks/:id` | 任务状态 |
| `POST` | `/v1/cloud/tasks/:id/cancel` | 取消任务 |

除 `/api/health` 外，`/api/*` 需携带 `Authorization: Bearer <adminToken>`。

---

## 移动端离线协议重放

面向已登录的移动端原生会话：导入一次真实请求后，在网关内**离线**拼装请求、刷新动态字段、按需解密 SSE，并回写会话游标，用于协议研究、离线回归和自动化验收。**不驱动 UI、不做 OCR、不依赖真机在线代理。**

> ⚠️ 会话包包含 Cookie、Token、签名材料或 `ee.info`，属于敏感文件：务必使用 `0600` 权限，不提交仓库、不贴聊天/日志/截图。仓库只包含代码和脱敏文档。

### 目录与模块

- `src/cloud/mobile-offline.mjs`：统一离线分发入口（`dispatchMobileOffline`、`loadMobileOfflineBundle`、`saveMobileOfflineBundle`、`validateMobileOfflineBundle`）。
- `src/cloud/mobile-protocol.mjs`：`buildMobileOfflineRequestForUrl` 与平台 payload 构造。
- `src/cloud/android-offline.mjs`：Android 16.2.0 协议实现（见下）。
- `scripts/import-mobile-offline.mjs`：从抓包生成会话包。
- `scripts/android-offline-signer-cli.py`：Android 签名侧车公开桥。
- `scripts/android-chacha20-reference.mjs`：Android ChaCha20 独立参考实现。
- `docs/android-chacha20-16.2.0.md`：Android 协议细节与真实 E2E 结果。
- `docs/android-chat-mode.md`：Android 普通聊天模式（chat）预设与字段对照。

### iOS（Grace 路径）

```bash
node scripts/import-mobile-offline.mjs --profile ios \
  --capture ios_capture.json --body chat-body.json \
  --ticket-guard ios-ticket-material.json --pb-template ios_grace_pb.json \
  --out mobile-ios.json
```

```js
import { dispatchMobileOffline } from './src/cloud/mobile-offline.mjs';
await dispatchMobileOffline('ios', { text: '你好', file: 'mobile-ios.json' });
```

- 需要 `ticketGuard`（`hmacKeyB64` + `tsSignRee`）；可选 `pbTemplateB64`。
- `--pb-template` 接受原始 PB（hex/base64）、`{"pb":"<hex>"}` 或含 `pbTemplateB64` 的 JSON。
- 限制：当前 PB 模板按抓包快照拼接，跨时段或非工作台会话可能需要重新抓模板；见 `docs/`。

### Android 16.2.0

```bash
node scripts/import-mobile-offline.mjs --profile android \
  --capture android_capture.json --android-material android-material.json \
  --out mobile-android.json

node --test test/cloud-android-offline.test.mjs
node scripts/android-chacha20-reference.mjs
```

```js
import { dispatchMobileOffline } from './src/cloud/mobile-offline.mjs';
await dispatchMobileOffline('android', { text: '你好', file: 'mobile-android.json' });
// 普通聊天模式（默认 office 工作台载荷不变）：
await dispatchMobileOffline('android', {
  text: '你好', file: 'mobile-android.json',
  payloadOptions: { conversationMode: 'chat' },
});
```

- `--android-material` 提供 `eeInfo`（聊天条目 `<uid>+chat_complet`）、`kdf`（`hmacKeyB64` / `aesKeyB64`）与 `signer`（`command` / `args` / `timeoutMs`）。
- 每次请求自动刷新 `_rticket`、`x-ss-req-ticket`、`x-tt-trace-id`、`x-tt-e-p`（随机 12B）、`x-tt-e-t`、`content-length`，拼装固定顺序的 30 对 header blob，调用侧车生成 7 个动态头。
- 请求体 ChaCha20 加密（密钥由 `ee.info` + `libsscronet.so` KDF 派生）；响应带 `x-tt-e-p` 时对 SSE 每块按累计字节偏移解密，并回写 `conversationId` / `lastSectionId` / `lastMessageIndex`。
- 载荷模式：默认 `conversation_mode: 'office'`（工作台）；传 `payloadOptions: { conversationMode: 'chat' }` 使用普通聊天预设（`mode_id=1`、`model_item_key='0'`、`agent_mode=2`、`need_deep_think=0`），字段与真机 295 抓包一致，并已通过真实服务端 E2E（301）。
- 版本/ABI 限制：仅针对 `com.larus.nova` 16.2.0（`16020040`，`armeabi-v7a`）；签名依赖私有 ARM32 Unicorn 侧车与快照，仓库不含敏感材料。

### 测试

```bash
node --test test/cloud-mobile-offline.test.mjs
node --test test/cloud-android-offline.test.mjs
```

> Windows 下 `mode & 0o777 === 0o600` 类 POSIX 权限断言可能失败（与移动端协议逻辑无关），Linux CI 正常。

---

## 本地数据

默认数据目录 `~/.doubao-cloud-dispatch/`（可用 `DCD_DATA_DIR` 覆盖）：

| 路径 | 内容 |
|---|---|
| `config.json` | 网关配置 |
| `state.json` | 账号健康、会话亲和、限流计数 |
| `usage.jsonl` | 请求用量流水（不含正文） |
| `logs/` | 运行日志（脱敏） |
| `bundles/` | 移动端离线会话包（如使用，建议 `0600`） |

---

## 测试

```bash
npm test
```

- 单元测试位于 `test/`，Node 内置 `node:test`，无需额外测试框架。
- 移动端相关：`test/cloud-mobile-offline.test.mjs`、`test/cloud-android-offline.test.mjs`。
- 当前基线（2026-12-21，Windows）：216 pass / 6 fail；失败为仓库既有 Windows `mode`/路径断言，与 Android 离线改动无关。

---

## 安全说明

- 默认仅监听 `127.0.0.1`；对外暴露前请配置 `adminToken` 与反向代理鉴权。
- 账号凭证只保存在本机数据目录；管理 API 不返回明文 Cookie/Token/Refresh Token。
- 移动端离线会话包（`mobile-*.json`）、`ee.info`、KDF 密钥、签名快照、真实验收请求/响应属于敏感材料：不进仓库、不进日志、不发聊天；备份目录设置 `0700`/`0600`。
- 本文档与仓库只描述协议结构与算法流程，不包含真实 Cookie、Token、KDF 常量、会话 ID 或签名密钥。

---

## 故障排查

| 现象 | 排查 |
|---|---|
| 启动报端口占用 | 修改 `config.json` 的 `port`，或设置 `DCD_PORT` |
| `/api/health` 401 | 请求 `/api/health` 不需要鉴权；若请求 `/api/*` 需带 `adminToken` |
| 模型列表为空 | 执行 `dcd accounts`/`dcd models` 检查本地账号与模型目录 |
| 移动端导入报缺少 Cookie | 抓包需包含完整最终请求头（含 `Cookie`），不能只有 `headerNames` |
| iOS 导入报缺少 ticketGuard | 用 `--ticket-guard` 提供 `hmacKeyB64` 与 `tsSignRee`，或提供含 `hmacKeysB64` 的材料 |
| Android 报 `MOBILE_OFFLINE_ANDROID_*` | 检查 `bundle.android`：`eeInfo` 是否含未过期 `<uid>+chat_complet`、`kdf` 是否 16B、`signer.command` 是否存在 |
| Android 侧车超时/失败 | 确认私有 Unicorn 侧车目录与快照路径可读；公开桥脚本不含敏感材料 |

---

## 目录结构

```text
.
├─ bin/                      CLI 入口
├─ docs/                     协议与实现文档（android-chacha20-16.2.0.md、android-chat-mode.md 等）
├─ scripts/
│  ├─ import-mobile-offline.mjs
│  ├─ android-offline-signer-cli.py
│  └─ android-chacha20-reference.mjs
├─ src/
│  ├─ accounts/              本地账号发现与刷新
│  ├─ admin/                 管理控制台与 API
│  ├─ cloud/                 云端分发 + 移动端离线协议
│  │  ├─ android-offline.mjs
│  │  ├─ mobile-offline.mjs
│  │  └─ mobile-protocol.mjs
│  ├─ router/                会话亲和与调度
│  └─ server.mjs             HTTP 入口
├─ test/                     node:test 单元测试
├─ config.example.json
└─ README.md
```

---

## 已知限制

- 移动端离线协议面向**协议研究与离线回归**，不是官方 SDK；上游接口/混淆结构变化时需要重新抓包和更新材料。
- iOS 的 PB 模板、ticketGuard 有时效性；Android 的 `ee.info`、侧车快照与 30 对 header 顺序绑定 16.2.0（`16020040`，`armeabi-v7a`）。
- Android 当前未走 iOS 的 Grace 路径；两者通过 `profile` 在 `mobile-offline.mjs` 分流，互不影响。
- Android 默认工作台模式 `conversation_mode: 'office'`；普通聊天需显式传 `payloadOptions: { conversationMode: 'chat' }`（见 `docs/android-chat-mode.md`）。
- 新版本（如 16.x 之后）尚未验证，偏移与快照不可直接复用。

---

## 开发说明

- 语言：ESM（`"type": "module"`），Node >= 20，无 TypeScript 构建步骤。
- 代码风格：2 空格缩进、单引号、分号保留；新增模块请附带 `node:test` 用例。
- 提交前运行：`node --test test/cloud-android-offline.test.mjs`。
- 涉及真实请求/响应的材料一律放本机私有目录，禁止提交到 Git。

---

## License

[MIT](LICENSE)
