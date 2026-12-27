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
               [--stream-enabled <bool>] [--non-stream-enabled <bool>] [--stream-keepalive-ms <ms>] [--chat-stream-include-usage <bool>]
               [--routing-strategy <round_robin|priority|balanced>] [--failover-enabled <bool>] [--session-sticky-enabled <bool>] [--context-reuse-enabled <bool>] [--max-account-attempts <n>] [--cooldown-sec <sec>]
               [--enable-responses <bool>] [--enable-chat-completions <bool>] [--enable-anthropic <bool>] [--max-body-mb <mb>]

# 限流冷却
dcd cooldown list
dcd cooldown clear <key|all>
```

`dcd keys list --show` 会显示密钥明文，适合脚本读取；日常查看建议保持默认脱敏输出。

## 版本巡检脚本

```bash
npm run version:monitor:status   # 查看版本巡检状态（加 -- --json 输出 JSON）
npm run version:monitor:check    # 立即执行一次版本巡检并落盘
npm run versions:status          # 跨端客户端版本态势
npm run versions:upgrade         # 客户端升级验证闭环
```
