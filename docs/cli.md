# CLI 参考

`dcd` 命令行完整用法。安装为全局命令后可直接使用 `dcd`，开发环境使用 `node bin/dcd.mjs`。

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

# 自动签到（多提供方分发）
dcd checkin list                 # 列出提供方及 reset_at / run_at / driver / timezone
dcd checkin qoder status         # Qoder 签到状态（扫码/PAT/立即签到/日志等见 qoder-checkin.md）
dcd checkin doubao status        # 豆包账号池签到快照（run 需在网关进程内触发）
dcd checkin workbuddy status [--json]
dcd checkin workbuddy add <name> --token <access_token> [--region cn|intl] [--refresh-token <t>] [--user-id <id>]
dcd checkin workbuddy remove|delete|enable|disable <name>
dcd checkin workbuddy rename <name> <new-name>
dcd checkin workbuddy run [--account <name>] [--force] [--dry-run] [--json]
dcd checkin workbuddy logs
dcd checkin workbuddy login [--region cn|intl] [--name <name>] [--no-wait]   # 打印授权链接并默认等待最多 5 分钟
dcd checkin events [--provider <id>] [--event <id>] [--refresh] [--json]   # 活动中心：邀请码/奖励进度/活动状态
dcd checkin events action <provider> <event-id> <action-id> [--account <id>] --yes   # 执行活动动作（如生成邀请码）
```

`dcd keys list --show` 会显示密钥明文，适合脚本读取；日常查看建议保持默认脱敏输出。

## 模型目录同步脚本

```bash
# 从网关 /v1/models 同步 Codex 目录（含上下文档位虚拟模型）
node bin/sync-model-catalog.mjs --target codex --models ~/.codex/doubao-cloud-models.json
# 同时同步 Qoder CN provider 模型列表
node bin/sync-model-catalog.mjs --target all --gateway http://127.0.0.1:18787 --key-file ~/.config/doubao-cloud-dispatch/api-key
```

`--dry-run` 只打印结果不写文件；写回前会自动创建备份。脚本不会硬编码模型或上下文档位，完全以网关 `/v1/models` 输出为准。

## 版本巡检脚本

```bash
npm run version:monitor:status   # 查看版本巡检状态（加 -- --json 输出 JSON）
npm run version:monitor:check    # 立即执行一次版本巡检并落盘
npm run versions:status          # 跨端客户端版本态势
npm run versions:upgrade         # 客户端升级验证闭环

# 客户端画像包（Client Profile Pack）
npm run packs -- list                                  # 四端目录：active / 指纹 / 全部版本 / 能力
npm run packs -- list --json --surface mac-client      # 机器可读目录
npm run packs -- show --surface mac-client             # 当前生效 pack + 指纹 + selection
npm run packs -- show --surface mac-client --require-capability context_length --capability-value 1m
npm run packs -- activate mac-client@2.42.13           # 切 active（热生效）
npm run packs -- canary mac-client@2.42.14 --percent 20  # 灰度 20%；--percent 0 清除
npm run packs -- rollback --surface mac-client         # 回滚历史栈上一个可用版本
```

画像包目录、schema、能力/指纹与灰度语义见 [client-profile-packs.md](client-profile-packs.md)。
