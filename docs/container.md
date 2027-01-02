# 容器部署

DCD 可以以单个自包含容器运行：扫码登录、设备身份注册、管理后台、自动签到、账号池和风控台账全部在容器内完成，不依赖宿主机的官方客户端、GUI 或浏览器。

## 设计

- **数据面**：`/data`（`DCD_CONFIG_DIR`）保存 `config.json`、`accounts.json`、`keys.json`、账号身份与设备注册信息、离线会话包、`risk-ledger.sqlite3`、签到/额度快照、版本画像和会话状态。
- **缓存面**：`/cache`（`DCD_CACHE_DIR`）保存 `bdms-sdk.js` 等可重建缓存；镜像构建时已预拉取并校验 SDK，首次启动会复制到缓存卷，运行期不依赖 CDN。
- **进程**：默认以 UID/GID `10001` 的 `dcd` 用户运行非 root 网关；入口脚本仅在启动时将卷权限收敛给该用户，然后 `setpriv` 降权。
- **扫码登录**：二维码生成、约 50 秒自动换码、轮询与确认落盘全部走内置 HTTP 状态机（`src/cloud/qr-login.mjs`），管理页/API 展示二维码；设备身份使用合成 Mac/Windows 硬件画像走官方桌面设备注册并持久化在 `accounts.json`，重启不会重新随机。
- **健康检查**：`GET /healthz` 为无鉴权存活探针；`GET /readyz` 仅在账号池存在可派发线路时返回 200，否则 503；`GET /health` 继续提供详细状态与版本号。
- **按需能力**：网关镜像不包含 `doubao` CLI。云派单 worker（`dcd`/`doubao-ext`）需要 CLI 时单独部署；Android 离线通道需要 `android.signer.command` 对应的 sidecar 或挂载，缺省会明确报 `MOBILE_OFFLINE_ANDROID_SIGNER_MISSING`，不会回退到其它通道。

## 快速开始

```bash
# 1. 迁移现有配置（停掉旧网关后执行，或先对副本执行）
node scripts/migrate-config.mjs \
  --from ~/.config/doubao-cloud-dispatch \
  --to ./data --apply

# 2. 可选：把旧网关 API 密钥文件复制进数据卷
install -m 600 ~/.codex/doubao-work.key ./data/doubao-work.key

# 3. 放入容器环境变量（敏感文件不入库）
cp deploy/docker/gateway.env.example .env.gateway
# 编辑 .env.gateway：至少按需设置 DOUBAO_GATEWAY_API_KEY_FILE=/data/doubao-work.key

# 4. 构建并启动
docker compose up -d --build
curl -sS http://127.0.0.1:18787/healthz
curl -sS http://127.0.0.1:18787/readyz
```

默认映射 `0.0.0.0:18787 -> 容器 18787`，数据目录为 `./data`，缓存为命名卷 `dcd-cache`。可通过 `.env` 调整 `DCD_DATA_DIR`、`DCD_HOST_PORT`、`DCD_BIND_IP`、`DCD_ENV_FILE`、`DCD_IMAGE` 和 `DCD_ANDROID_PRIVATE_DIR`（Android 动态签名私有材料目录；`.env.gateway` 只作为容器环境变量文件，不参与 compose 卷路径插值）。

`migrate-config.mjs` 会把 `accounts.json` 中指向旧配置目录的 `offlineFile` 改写为相对 `DCD_CONFIG_DIR` 的文件名（例如 `mobile-ios-2ec16ff390.json`），并把副本文件权限统一为 `0600`。默认 dry-run，确认后再加 `--apply`；目标非空时需要 `--force`。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DCD_CONFIG_DIR` | `/data` | 所有运行状态的唯一数据目录 |
| `DCD_CACHE_DIR` | `/cache` | SDK 等缓存目录 |
| `HOST` / `PORT` | `0.0.0.0` / `18787` | 容器内监听配置（`compose.yaml` 设置；`config.json` 中配置优先） |
| `DOUBAO_GATEWAY_API_KEY_FILE` | 空 | 旧版网关密钥文件路径，容器内放在 `/data` 下 |
| `DCD_DEVICE_ID` 等 | 空 | 仅云派单需要的设备上下文；网关聊天不依赖 |
| `DCD_ANDROID_PRIVATE_DIR` | `./android-private` | Android 动态签名 manifest/二进制等私有材料目录（**compose 变量，写入项目根 `.env` 或执行时导出**，不要只写在 `env_file` `.env.gateway` 里）；默认只读挂载到容器 `/android-private` |

`/data` 与 `/cache` 均为持久化卷；容器根文件系统在 `compose.yaml` 中设为只读，`/tmp` 使用 tmpfs。

## 从 systemd 切换与回滚

1. `systemctl stop doubao-cloud-gateway.service`，确认 18787 已释放。
2. 执行迁移脚本到正式数据目录（例如 `/data/opt/doubao-cloud-dispatch-runtime/data`），并写入对应的 `.env.gateway`/`.env`。
3. `docker compose up -d`，验证 `/healthz`、`/readyz`、`/health`、`/admin`，再发一条真实网关请求。
4. 旧 systemd unit 与旧配置目录保持不动，作为回滚路径。

回滚：`docker compose down` → `systemctl start doubao-cloud-gateway.service`。容器只读取迁移副本，不会改写旧配置目录。

## 验收清单

- 镜像构建完成，容器内进程为 UID `10001`，非 root。
- `/healthz` 返回 200；空数据卷 `/readyz` 返回 503 `no_accounts`；迁移生产数据后 `/readyz` 返回 200。
- 容器内管理端登录后 `POST /api/admin/accounts/qr` 返回 `waiting_scan` 与 data URL 二维码，轮询与取消正常。
- 容器内发起真实 `/v1/chat/completions` 请求返回 200；离线包自检无告警。
- 重启容器后登录态、设备身份、账号池与风控台账仍在。
