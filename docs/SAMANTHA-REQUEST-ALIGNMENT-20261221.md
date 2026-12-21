# Samantha 普通聊天请求对齐核对（2026-12-21，第四轮：版本/身份漂移收敛）

## 结论
- 三处版本不一致已收敛到实机可验证来源：**Mac 客户端 2.41.14 + 内置 worklet runtime 3.50.6 + Chromium 147.0.7727.149**；账号身份、请求 query/body/UA、同步清单全部对齐。
- gecko `flow_web` 缓存里的 `2.22.3` 是 12-13 的旧 `www.doubao.com/main` 页面缓存，不承载当前 `chrome://doubao-chat/chat`，降为 legacy 兜底；线上网页版 `3.50.6` 与 Mac 2.41.14 内置 `local_webcontents` 版本一致，但当前通道以实机 worklet 版本为准。
- 4 个账号重启迁移前 24 项 drift，重启后 **0 drift**；`npm test` 全量通过；真实 `/v1/responses` 非流式/流式均 HTTP 200。

## 实机证据（MacBook Pro 只读核对，未重启/未干扰客户端）
1. `/Applications/Doubao 2.app` Info.plist `CFBundleShortVersionString=2.41.14`；运行日志 11:23:46 更新后页面为 `chrome://doubao-chat/chat`，实机 UA：
   `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.41.14`。
   关键：UA 使用 reduced `Chrome/147.0.0.0`，而 query `chromium_version` 仍为完整 `147.0.7727.149`。
2. 官方前端日志 `~/Library/Application Support/Doubao/sdk_storage/log/saman_frontend_2026.1221.0.log`：
   - 更新前 10:34 请求：`pc_version=2.40.20`、`runtime_version=3.49.14`；
   - 更新后 11:24+ 的 `/alice/message/get`、`/alice/skill/list`、`/alice/session/theme/config` 等请求全部切换为：`version_code=20800&language=zh&device_platform=web&doubao_device_platform=desktop&aid=582478&os=macOS&real_aid=582478&pkg_type=release_version&device_id=<id>&pc_version=2.41.14&doubao_pc_version=2.41.14&tea_uuid=<同 device_id>&region=CN&sys_region=CN&samantha_web=1&web_platform=desktop&use-olympus-account=1&runtime=web&runtime_version=3.50.6&client_platform=pc_client&chromium_version=147.0.7727.149&channel=mac_official&fp=verify_<device_id>&web_tab_id=<uuid>`；query 无 `web_id`、无 `iid`、无 `tz_name`。
   - `web_tab_id` 在 app 重启后由旧 UUID 变为新 UUID，确认是进程/标签页级随机值，不是账号级持久身份。
3. 内置资源 `.../Doubao Browser Framework.framework/Versions/147.0.7727.149/Resources/local_webcontents/apps/entry-main/main.js`：
   - `web_package_version:"3.50.6"`、`runtime_version:()=>"3.50.6"`；
   - `_F` 公共参数含 `version_code/language/device_platform/doubao_device_platform/aid/os/real_aid/pkg_type/device_id/pc_version/doubao_pc_version/tea_uuid/region/sys_region/samantha_web/web_platform/use-olympus-account/runtime/runtime_version/client_platform/chromium_version/channel/fp`，实际 URL 末尾追加 `web_tab_id`。
4. 同目录 `doubao_omni_sdk_main.js` 注释明确“PC 客户端 tea_uuid 与 device_id 同源”，并显示 `runtime_version=3.50.6`。
5. gecko `flow_web_entries/515986946_unzip/main`（archive 12-13、payload 6-11）`webVersion:"2.22.3"` 是旧 `www.doubao.com/main` 页面缓存；`desktop2_web_resource/.../entry-main/main.js` 与内置 `local_webcontents` 均为 `3.50.6`。
6. 2.41.14 `ai-views/static/js/async/36417.js` 的 samantha transformer 重新包含 `is_ai_playground`、`is_old_user`、`user_ug_source_info`、`enable_commerce_credit`、`thread_source` 等字段，且 `evaluate_option:{web_ab_params:""}`；`need_create_conversation=!!local_conversation_id`；普通文本 `content_type=2001`、`content=JSON.stringify({text})`；附件/引用由插件转换后 `attachments`/`references` 透传并按 `(type,key,identifier)` 去重（真实附件请求体本轮未抓到）。
7. `sec-ch-ua` 品牌顺序仍按 Chromium `branch-heads/7727` 的 `GenerateBrandVersionList` 计算：`"Doubao";v="147", "Not.A/Brand";v="8", "Chromium";v="147"`；full version list 为 `"Doubao";v="147.0.7727.149", "Not.A/Brand";v="8.0.0.0", "Chromium";v="147.0.7727.149"`。

## 本轮改动
1. `src/cloud/signer.mjs`：新增 `WINDOWS_PC_VERSION=2.40.20`、`MAC_PC_VERSION=2.41.14`、`*_CHROMIUM_VERSION=147.0.7727.149`、`CLIENT_VERSION_DEFAULTS`；`MAC_UA` 改为实机 reduced Chrome/147.0.0.0 + `SamanthaDoubao/2.41.14`。
2. `src/cloud/identity.mjs`：`CLIENT_SURFACES['mac-client']` 对齐 2.41.14/3.50.6/mac_official/新 UA；导出 legacy 常量；PC `teaUuid` 默认=`deviceId`；`backfillClientIdentity(raw,{env})` 优先跟随同步清单动态画像，无清单时纠正旧 2.40.20/3.49.14/旧 channel/旧 UA、补 `samanthaRuntimeVersion`/`fp=verify_<deviceId>`。
3. `src/cloud/samantha-runtime.mjs`：重写版本解析：显式/env > 热更新清单 > Mac app `local_webcontents` > `desktop2_web_resource` > legacy `flow_web` > 身份/兜底；新增 `readSamanthaVersionProfile()`（30s 缓存，读取 runtime/pc/chromium/channel/UA 完整画像）；`web_tab_id` 按进程/账号稳定生成并在网关重启/清缓存时轮换；版本正则支持四位 Chromium build。
4. `src/cloud/protocol.mjs`：`buildSamanthaQuery` 对齐实机 `_F` 字段并优先采用同步清单画像；不再发 `web_id/iid/tz_name`；`tea_uuid` 默认=`deviceId`、`fp=verify_<deviceId>`；`channel=mac_official`、`runtime_version=3.50.6`（动态）；`buildSamanthaPayload` 补 `is_ai_playground/is_old_user/enable_commerce_credit/evaluate_option` 及可选 `user_ug_source_info/thread_source`，保留 `event_id:"0"`、`need_create_conversation`、attachments/references 透传；headers 对实机官方 UA 跟随清单、保持 `content-type: application/json`、`Agw-Js-Conv: str`、`accept:*/*`、无默认 `x-flow-trace`。
5. `src/cloud/qr-login.mjs`：版本常量从 `CLIENT_SURFACES['mac-client']` 派生；`resolveSessionIdentity` 合并后回填；`clientCommonParams` 对旧 `teaUuid==iid` 归一化为 `deviceId`；QR 仍保留 `web_id/tea_uuid` 持久身份参数。
6. 新增 `src/cloud/version-drift.mjs` + `scripts/check-version-drift.mjs`（`npm run check:version`，支持 `--json`/`--accounts`）：核对 pcVersion、UA 版本、UA Chrome 版本、chromiumVersion、runtime/samanthaRuntime、channel、teaUuid===deviceId、fp===verify_<deviceId>；期望值优先取同步清单画像，不输出 deviceId 原值。
7. 新增 `/root/.config/doubao-cloud-dispatch/samantha-hotupdate.json`（0600）：`runtime_version=3.50.6`、`pc_version=2.41.14`、`chromium_version=147.0.7727.149`、`channel=mac_official`、实机 UA、来源路径、`legacy_flow_web_version=2.22.3`、`captured_at=2026-12-21T11:55:00+08:00`。未来客户端升级只需更新此清单并重启网关。
8. 测试更新：`test/cloud-samantha.test.mjs`、`test/cloud-account-identity.test.mjs`、`test/cloud-qr-login.test.mjs`、`test/cloud-protocol.test.mjs`；新增 `test/cloud-version-drift.test.mjs`（0 drift、旧字段全部标红且不泄漏 deviceId、动态画像只改清单即可同步身份/query/headers/漂移）。

## 本轮实测结果
- 改前备份：`/data/backup/dcd-samantha-align-r4-20261221-115508`（含 src/test/docs/README/accounts.json；`var/.dcd-align-backup-path` 指向该备份）。
- 全量测试：`npm test` **213/213 通过**（新增动态画像 1 项；定向 samantha+drift 14/14；账号隔离/扫码参数/额度单测 30/30）。
- 重启前 `npm run check:version`：`accounts_checked=4 drifts=24`（每账号 pcVersion 2.40.20、UA 版本 2.40.20、UA Chrome 147.0.7727.149、runtime 3.49.14、旧 channel、teaUuid≠deviceId 共 6 项）。
- `systemctl restart doubao-cloud-gateway.service` 后 `systemctl is-active` = `active`；store 启动自动回填迁移并落盘。
- 重启后 `npm run check:version`：`runtime_version=3.50.6 source=hot-update path=/root/.config/doubao-cloud-dispatch/samantha-hotupdate.json`、`accounts_checked=4 drifts=0`；4 账号摘要均为 `surface=mac-client, pcVersion=2.41.14, runtimeVersion=3.50.6, samanthaRuntimeVersion=3.50.6, chromiumVersion=147.0.7727.149, channel=mac_official, uaHas24114=true, uaChrome=true, teaEqDevice=true, fpVerify=true, webTabId=true`。
- 真实 `/v1/responses` 验收（动态画像代码重启后，`session-id: dcd-r4-real-session`，API key 不落日志）：
  - 非流式：HTTP 200，`status=completed`，输出 `正常`，usage `{input_tokens:10, output_tokens:2, total_tokens:12, estimated:true, input_chars:16, output_chars:2}`，耗时约 2233ms。
  - 流式（同 session 续聊）：HTTP 200，`delta_text="好"`，事件 `response.output_text.delta → response.output_text.done → response.content_part.done → response.output_item.done → response.completed`，usage `{input_tokens:9, output_tokens:1, total_tokens:10, estimated:true}`，首 delta 1681ms。
  - `gateway-sessions.json` 对应 `sha256(dcd-r4-real-session)` 前缀 `a17f79ee4ce9`：`accountId=acc_1ffe7103d2, samantha=true, localConversationId=1797825760635609, turns=2, conversationId="", sectionId="0", blockCount=1`（重启后同进程内非流式+流式固定同一账号/本地会话，未伪造云端 conversationId）。注：重启前该 session 曾在 `acc_f51968445c`（local `1797825596979293`）；内存 sticky 表随重启清空，balanced 重新选号到主账号。
  - 额度观测：12:02:39 keepalive 日志 `account=acc_1ffe7103d2 quotaDelta=-15 (9325→9310)`；12:02:41 `acc_f51968445c quotaDelta=0 (3183→3183)`；`quota.json` 保留 `totalRemaining/deltaFromPrevious/fetchedAt`。真实请求在 keepalive 之后发出，本次消耗归因需等下一周期 keepalive 刷新，不能把 -15 直接归到本次请求。

## 剩余差异/未验证项（诚实清单）
1. **无真实 wire 抓包字节**：Mac 客户端未开远程调试端口，本轮未抓线上 TCP/HTTP2 包，也未重启/干扰用户客户端。逐字段来源是官方前端日志 + 内置 worklet/SDK 源码，非线上字节级比对。
2. **Header 残余风险**：`Origin/Referer` 仍按旧网页入口 `https://www.doubao.com` 生成；当前页面是 `chrome://doubao-chat/chat` worklet，实际发出的 Origin/Referer 是否为空/特殊 scheme 未抓包验证（真实请求 HTTP 200 仅证明上游当前接受）。`sec-ch-ua` 品牌名 `Doubao`/顺序按 Chromium 源码推导；`Accept-CH` 下发的高熵头（`Sec-CH-UA-Platform-Version/Arch/Model`）未知；当前只发 low-entropy + full-version-list。
3. **`x-flow-trace`**：聊天 fetch 默认不带（仅 telemetry/OTel 路径），DCD 默认不带；真实请求通过，但非 wire 验证。`tz_name` 当前实机 samantha query 无此字段，DCD 不带。
4. **附件/引用真实 body**：2.41.14 transformer 有 `attachments/references` 转换与 `(type,key,identifier)` 去重，DCD 透传数组；尚未抓到真实 Mac 附件/引用请求体验证字段形状。普通文本与 `evaluate_option` 已按源码补齐并真实验收。
5. **`device_id`/`tea_uuid` 语义**：实机日志显示 PC 客户端 `tea_uuid=device_id`（SDK 注释“同源”），DCD 账号身份/query 已按此归一；官方 `device_id` 在部分旧页面路径会优先 `localStorage.desktop_device_id`，本轮未读取实机 LocalStorage 逐项对照。
6. **扫码登录真实回调未实测**：仅完成参数构造、旧身份归一与账号隔离单测；真实手机扫码回调需人工扫码，本轮未触发。二维码登录 query 仍保留 `web_id/tea_uuid` 持久身份参数。
7. **Windows 基线未实机复核**：`CLIENT_SURFACES['windows-client']` 仍为 `2.40.20 / 3.50.3 / win / Chrome/147.0.7727.149` 旧基线；本轮只拿到 Mac 2.41.14 实机证据，Windows 若有新版本需单独核对并更新清单/基线。
8. **动态画像生效边界**：同步清单读取有 30s 缓存；更新 `samantha-hotupdate.json` 后重启网关触发账号身份回填（新账号身份同步），运行中旧账号字段在新版 `buildSamanthaQuery` 中会读取最新清单画像，但 `accounts.json` 落盘值需重启回填才更新；`check:version` 用于发现是否仍需重启/同步。
9. **额度差值归因**：keepalive 按周期采样，单次请求与下次快照存在时间差；继续以日志 `quotaDelta` 与 `quota.json` 观测趋势，不把单周期差值等同单条请求消耗。
10. **跨网关重启的账号粘性**：`sessionStickyEnabled` 的 warm 表是进程内存态，重启后同一 `session-id` 会按路由策略重新选号（本轮重启前 acc_f519 → 重启后 acc_1ffe）；同进程内已实测非流式+流式命中同账号同本地会话。若要求跨重启账号粘性需另做持久化，本轮未改。

## 2026-12-21 晚些时候补记（桌面适配器迭代轮，不改写以上历史证据）

- **Mac 热更新版本前进到 3.50.7**：再次只读核对 `/Applications/Doubao 2.app` 仍为 2.41.14、内置 entry-main 仍为 3.50.6；但 `~/Library/Application Support/Doubao/hot_fix/2.41.14/desktop2_web_resource/1.0.12.9127/apps/entry-main/main.js` 与 `gecko_cache/.../desktop2_web_resource/..._unzip/cn/apps/entry-main/main.js` 均为 `web_package_version:"3.50.7"` / `runtime_version:()=>"3.50.7"`，`apps/env.json` 的 `ScmProductionVersion=1.0.10.5503`。本轮未重新发真实聊天请求验证 3.50.7；静态兜底与代码默认基线已更新为 `3.50.7`，线上同步清单仍需按 Runbook 更新后重启回填。
- **Windows 2.40.20 资源静态核对**：安装目录 `manifest.json` 为 2.40.20；内置 `local_webcontents/apps/entry-main/main.js` 为 3.49.14；`gecko_cache/.../desktop2_web_resource/..._unzip/cn/apps/entry-main/main.js` 为 3.50.3（manifest 更新包 1.0.12.5243）；Chromium 147.0.7727.149。资源内含 `/samantha/chat/completion` 路由及 `samantha_web/use-olympus-account/client_platform/pc_version/runtime_version/chromium_version/channel/fp` 公共参数构造。**未完成真实 Windows 官方客户端抓包或线上聊天验收**，因此 Windows 适配器保持 `resource-inspected`，不写入 `verified-live`。
- **实现变化**：新增 [`desktop-client-adapters.md`](desktop-client-adapters.md) 与 `src/cloud/desktop-adapters.mjs`；版本画像按 `surface` 隔离为 `samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json`（旧 `samantha-hotupdate.json` 只兼容 Mac）；`windows-client` 账号走 `win:samantha` → `/samantha/chat/completion`（不签 `a_bogus`），未绑定身份的传统 `desktop` profile 仍走 `desktop:work` legacy；`detectVersionDrift` 按端计算；管理后台概览新增桌面适配器矩阵。详细版本证据、升级步骤与残余未验证项见 [`desktop-client-adapters.md`](desktop-client-adapters.md)。

## 2026-12-21 真机验收回填（不改写以上历史证据）

- **Mac 2.41.14 / runtime 3.50.7 已真实线上验收**：在 MacBook Pro 用 `Default` Profile 的真实豆包 Cookie 与 `sdk_storage` 的真实 `device_id/install_id` 构造 `freshClientIdentity('mac-client')`，经 `dispatch({ useSamanthaChat: true, clientProfile: 'mac' })` 直连 `/samantha/chat/completion`；runtime 由实际 `hot_fix/2.41.14/desktop2_web_resource/1.0.12.9127/apps/entry-main/main.js` 自动解析为 `3.50.7`（来源 `hot-update`），响应 `ok=true`、文本 `正常`、`finishReason=stop`，约 1.95s。
- **Windows 2.40.20 / runtime 3.50.3 已真实线上验收**：在 Windows 3080 用 `Profile 2` 的真实 Cookie 与 `sdk_storage/common.db` 的真实 `device_id/install_id` 构造 `freshClientIdentity('windows-client')`，走 `win:samantha` 直连 `/samantha/chat/completion`；runtime 由 gecko/hot_fix 资源解析为 `3.50.3`（来源 `hot-update`），响应 `ok=true`、文本 `正常`、`finishReason=stop`，约 1.4s。
- 两端验收均为真实客户端登录态与设备标识的线上请求，但**不是官方客户端流量抓包**；第 5 节残留的 wire 级 Header/字段差异仍保持诚实标注。Windows 适配器验证等级由 `resource-inspected` 升为 `live-verified`，Mac 由 `live-verified-baseline` 升为 `live-verified`；详细记录见 [`desktop-client-adapters.md`](desktop-client-adapters.md)。生产网关已部署桌面适配器并将 Mac 账号回填到 3.50.7（`0 drift`）；共享出口的 Mac 账号池曾遇上游 `710022004` 限流，Windows 账号尚未导入生产账号池。
