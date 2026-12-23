# 签到客户端 runner（macOS 部署件）

- `dcd_runner.py`：局域网 HTTP 小服务（默认 `0.0.0.0:18991`），`GET /health`、`POST /checkin {profile}`；
  带 `data/runner-token` 时要求 `X-Runner-Token`。
- `patch_checkin.py`：给 `tututashu/doubao-auto-checkin/checkin.py` 打活动页参数补丁（幂等）。
- `com.dcd.checkin-runner.plist.template`：LaunchAgent 模板（`__RUNNER_DIR__` 替换为
  `~/Doubao/doubao-auto-checkin` 后放到 `~/Library/LaunchAgents/`）。

完整架构、补丁根因、脱敏抓包与验证记录见 [`docs/checkin-client-runner.md`](../../docs/checkin-client-runner.md)。
