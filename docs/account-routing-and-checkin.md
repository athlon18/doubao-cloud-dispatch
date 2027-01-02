# 账号池多线路与自动签到

> **2026-12-23 最新状态（优先于旧版「只读/原生宿主」口径）**：DCD 已跑通**纯 HTTP 脱机签到**，不请求客户端、不启动浏览器、不抓包。`src/cloud/account-quota.mjs` 的 `claimCheckinOffline()` 用现有 `src/cloud/signer.mjs`（bdms SDK）生成 `a_bogus`，按桌面活动页真实请求体 `{"scene":"pc_incentive_task_mvp_v3"}` 提交 `POST /alice/ug/campaign/landing/checkin`。2026-12-23 实测主账号 `acc_1ffe7103d2` 幂等返回 `checked_in=true, idempotent=true`，`acc_f51968445c`（😏😏😏）真实领取 `+200`。原生客户端宿主、无头浏览器与客户端点击等旧路径已全部删除，签到只保留纯 HTTP 脱机签名一条实现。

本文记录 2026-12-23 起 DCD 账号池的真实分流规则、iOS 独立会话包约束，以及每日签到的判断与**脱机自动领取**实现。**不要再按旧文档理解成「服务端不能签到」「必须去电脑版手动点」或「签到要开浏览器/抓包」。**

## 1. 账号池真实分流

### 1.1 一个账号 = 多条独立线路

旧模型把账号池理解成「一个账号 = 一个 profile」。现在是「账号 + 线路」：每个账号可在 `accounts.json` 的 `routes` 中声明多条线路，每条线路有独立的 `profile`、`identity`、可选 `offlineFile`、可选 `cookieHeader`、可选 `clientPack`（固定该线路使用的客户端版本画像，见 [client-profile-packs.md](client-profile-packs.md)）与启用开关。`resolveAccountRoutes()`（`src/cloud/account-routes.mjs`）按声明顺序展开线路；没有配置 `routes` 的老账号保持单线路兼容。

```json
{
  "id": "acc_<redacted>",
  "label": "account-label",
  "enabled": true,
  "primary": false,
  "routes": [
    {
      "profile": "ios",
      "label": "iOS 离线通道",
      "enabled": true,
      "identity": { "profile": "ios", "surface": "ios", "uid": "<uid>", "deviceId": "<deviceId>", "iid": "<iid>" },
      "offlineFile": "<config-dir>/mobile-ios-<suffix>.json"
    },
    {
      "profile": "mac",
      "label": "Mac 官方通道",
      "enabled": true
    }
  ]
}
```

关键约束：

- 线路身份必须自洽：`identity.profile`、`surface` 与 line 的 `profile` 一致；同一账号的 iOS 线路只使用该账号自己的 `device_id / iid / uid / Cookie`。
- **每条 iOS 线路使用独立离线会话包**，不能把主账号的 `mobile-ios.json` 复制给其它账号，也不能只换 Cookie 却复用主账号的 `x-Tt-Token`。每个包的 `headers.Cookie` 与 `headers['x-Tt-Token']` 必须属于同一个账号；本地签名请求里的 `x-Tt-Token` 归属与账号登录态必须逐项核对。
- `expiresAt` 是本地会话包的到期保护，不是上游的硬性失效时间；到期后先隔离该线路，可用副本延长 `expiresAt` 真实发一次请求验证（200 即仍可继续用），只有上游明确拒绝或风控时才需要重新抓包。线路健康摘要也会检查离线包 `expiresAt`，过期时显示 `MOBILE_OFFLINE_PROFILE_EXPIRED` 而不是误报可用。
- `routes` 的声明顺序就是该账号的线路尝试顺序。当前生产四个账号均配置为 **iOS 离线通道优先 → Mac 官方通道兜底**；四条 iOS 线路各自指向自己的离线包，Mac 兜底使用账号自身绑定的 `mac-client` 身份。
- 配置目录和生产账号池是敏感数据，不在仓库中；部署时改动前先备份，写入后保持 `0600`。页面/接口只返回脱敏摘要，不打印 Cookie 或真实 token。
- **管理后台展示与操作**：账号池页面顶部「通道线路说明 · 与网关配置的关系」解释两类通道，并显示已绑定身份/线路账号数量；每张账号卡片按尝试顺序展示全部已配置线路（含停用线路），每条线路支持「停用线路 / 启用线路」直接切换（`PATCH /api/admin/accounts/:id` 的 `routeEnabled: { profile, enabled }`，只改 enabled，不覆盖身份/Cookie/离线包）；允许把全部线路都停用，此时账号仍在池里但被标记为「已挂起 · 不接流量」，网关选号跳过它。卡片「+ 添加线路」可追加线路：iOS 移动端线路直接用账号当前登录 Cookie 的 `sessionid` 作为 `x-Tt-Token`，套用 config 目录共享的 iPad 签名模板（`mobile-ios.json` 的 `pbTemplateB64` / `ticketGuard` / 原生安全头），调用 `POST /api/admin/accounts/:id/routes/ios` 生成该账号独立 `mobile-ios-<后缀>.json`（0600），无需再导入所谓「真机离线包」；Android 移动端线路同样以账号登录 Cookie 的 `sessionid` 作为 `x-Tt-Token`，由 `POST /api/admin/accounts/:id/routes/android` 按线路独立生成设备身份并向 keyhub 实时握手生成该账号 `ee.info`（短票 chat_complet + 长票 type2），签名调用部署机上的原生动态签名侧车（config 目录模板 `mobile-android.json`），生成独立 `mobile-android-<后缀>.json`（0600）；`ee.info` 临近过期时在派发前自动重新握手并原子刷新会话包，无需真机离线包；Mac/桌面官方通道仅允许账号基础身份已绑定该端时追加。
- **停用语义**：账号「停用」、线路「停用」以及全部线路停用形成的「挂起」都只影响网关路由转发：账号继续留在池里，不停止后台自动签到，也不停止小豆活动查询/生成/兑换与额度刷新；签到和活动只依赖账号自身 Cookie/身份/已保存的 Android 离线包，与网关通道启停、线路冷却完全解耦。账号池可用性摘要把零启用线路的账号单独计为 `parked`，不混入冷却或「全部账号不可用」告警。
- **与网关配置的关系**：网关配置「模型与路由」里的默认模型/备用模型只决定模型选择，与账号线路无关；「默认通道 profile」和「故障切换通道（后备通道）」只对未绑定登录端身份、未配置账号线路的旧账号生效。已绑定身份/线路的账号（当前生产 5 个豆包账号均绑定 Mac 身份，其中 4 个显式配置了 iOS→Mac 线路）始终按账号自己的 routes 从上到下尝试，全局默认通道/故障切换通道不会覆盖，也不会跨端串用身份。

### 1.2 选号与线路冷却

- 多账号策略：`round_robin` 轮询；`priority` 按主账号与排序；`balanced` 按额度快照加权抽签。
- `balanced` 下若存在备用账号，**主账号退出日常抽签，只做最后兜底**；备用账号参与加权：余额占比权重 ×4 + 闲置时长每小时 +1（封顶 5）+ 72 小时内临期额度 +2，1.0 基线保证低额度号不被饿死；无有效快照的账号给中性偏探索权重（`1.5 + 闲置小时 × 0.5`，闲置封顶 5h 折算）；已知零额度账号使用 `zeroQuotaWeight`（默认 0.1）。额度快照超过 6 小时视为过期，不参与余额权重。
- 每条账号线路独立冷却，key 为 `accountId:profile`。`710022004` 只跳过当前线路，同账号可继续尝试下一条线路（例如 iOS 被限则走 Mac 兜底），不因为单线路限流把整个账号或整池熔断。
- 只有上游明确返回人机验证挑战时才挂起账号；单次请求连续 2 个账号触发人机验证会提前停止尝试，避免把账号池逐个打出验证码。
- 同账号串行并受 `accountMinIntervalMs`（默认 1200ms）约束；同账号入口队列和线路节流相互独立。

### 1.3 生产排障与验收清单

1. `GET /health` 看 `availableAccounts / usableAccounts / coolingDownAccounts`；`allAccountsUnavailable=false` 才说明账号池整体可用。`selfCheck` 是后台离线包自检结果（默认启动 10 秒后首检、每 10 分钟一轮，临期 3 天 warning、过期 error；也可在 `/api/admin/overview` 查看，环境变量 `DCD_SELFCHECK=0` 可关闭）。
2. 管理后台「账号池」会展示分流策略、主/备角色、日常池权重/占比、线路配置、今日签到状态和自动签到状态；旧页面只显示单个账号状态，不能作为判断「其它号有没有在跑」的唯一依据。
3. 发多条真实 `POST /v1/responses` / `/v1/chat/completions` 请求（非流式或流式均可），核对响应 HTTP 200、返回正常，并观察管理后台各备用账号用量/最近使用时间是否增长；也可以查 `journalctl -u doubao-cloud-gateway.service` 中的账号/线路日志（日志不包含 Cookie/Token）。
4. 若只有主账号有流量：先检查备用账号是否 `enabled`、是否配置了 iOS 独立包且 `offlineFile` 存在并 `0600`、包内 `uid/Cookie/x-Tt-Token` 是否同一账号、`routes` 是否有效、线路是否被风控冷却；不要直接把所有账号临时切回 Mac 或只修主账号。
5. 发现单线路冷却时查看风控中心记录，确认是 `accountId:profile` 线路级冷却还是人工验证挂起；线路级冷却会自动恢复并允许走其它线路。

### 1.4 iOS 离线响应解析注意事项

iOS 离线 `/chat/completion` 响应可能把正文放在顶层 `content.content_block`，部分事件 `text` 为空而正文在 `brief`。解析链路（`src/cloud/sse.mjs`、`src/cloud/mobile-offline.mjs`、`src/cloud/cloud.mjs`、`src/gateway/account-pool.mjs`）已兼容这两种形态；修改移动端回包解析时保留该回退，避免出现「上游 200 但前端空回复」。

## 2. 签到判断与纯 HTTP 脱机自动领取

### 2.1 结论：DCD 服务端可以直接脱机签到

2026-12-23 对照豆包桌面活动页真实前端代码并线上实测确认：

- 活动页 UI 调用 `DailyCheckIn({ scene: campaignGroupCode || undefined })`，并不是构造 `biz_params` 再提交；API 包装层里的 `biz_params` / `AgwCommonParam` 未传时为 `undefined`，JSON 序列化后请求体只有：
  ```json
  {"scene":"pc_incentive_task_mvp_v3"}
  ```
- 写请求的 query 走账号自己的桌面身份（`aid=582478`、`real_aid=582478`、`device_id` / `web_id` / `tea_uuid` / `fp` / `pc_version` / `runtime_version` / `channel`、`doubao_device_platform=desktop`、`web_platform=desktop`），并带 `web_tab_id` 和 `Agw-Js-Conv: str` 头。
- `a_bogus` 用 DCD 已有的 `createSigner()`（jsdom 加载固定 `bdms-sdk.js`）生成，不需要 `msToken`、不需要浏览器或客户端 CDP。
- 2026-12-23 线上验收：
  - 主账号 `acc_1ffe7103d2`（用户104706）再次提交返回 `code=0, checked_in=true, idempotent=true, reward_amount=200`，证明签名与参数被上游接受。
  - `acc_f51968445c`（😏😏😏）首次脱机提交返回 `state=signed, reward_amount=200, checkin_date=2026-12-23, continuous_days=1`。
- 旧实现用 `aid=1044603` / 缺 `web_tab_id` / 把 `biz_params` 塞成空值或直接无签名请求，才会返回 `710010702`；不要把这个错误码当成「服务端永远不能签到」。

实现：

- `src/cloud/account-quota.mjs`：`claimCheckinOffline()` 生成签名请求并解析结果；`claimDailyCheckin()` 只走脱机驱动（`offlineClaimImpl` 仅供测试注入替身）。
- `src/cloud/signer.mjs`：纯 Node bdms 签名器，产出带 `a_bogus` 的 URL，无浏览器、无 CDP。
- `src/gateway/checkin-scheduler.mjs`：每 60s tick；发现今日可签时自动调用 `claimDailyCheckin()`，成功后落盘 `signed` / `already`。

### 2.2 只读状态接口

1. `POST /alice/ug/campaign/v3/detail/`，body `{"campaign_group_code":"pc_incentive_task_mvp_v3"}`，读取 `daily_signin.checked_in_today`、连续天数、奖励、累计。
2. 未签到且 detail 有任务时，再 `POST /alice/ug/campaign/landing/get`，body `{"scene":"pc_incentive_task_mvp_v3","target_card_group_id":""}`，找 `landing_cards[card_code=daily_signin].buttons[button_id=checkin]`。
3. 读接口沿用活动线参数 `aid=1044603`（`real_aid=1044603`、`doubao_device_platform=desktop`、`web_platform=desktop`、`device_id`、`web_tab_id`）；写接口改为账号桌面身份默认 query（`aid=582478`）加脱机签名。

判断表：

| 读取结果 | 页面状态 | 含义 |
| --- | --- | --- |
| `detail` 成功且 `checked_in_today=true` | 今日已签到 | 当天已完成，不再查询 landing，也不发写请求 |
| 未签到 + landing 有 `daily_signin` 卡片且有签到按钮 | 今日可签 · 待自动领取 | 调度器会自动脱机提交签到；成功后变更为今日已签到 |
| 未签到 + landing 无卡片或无按钮 | 今日暂不可领 | 活动未开放或该账号今天不可领（如 `acc_41df…`） |
| `detail` 返回 `code=2 campaign not found` 或没有 `daily_signin` 任务 | 无签到活动 | 该账号没有签到活动（如 `acc_2ec1…`） |
| `710012001` 等登录态错误 | 登录态失效 | 需要重新扫码续期 |
| 网络/解析失败，或写请求失败 | 异常 / 待重试 | 按退避重试，不伪造成功 |

### 2.3 调度器自动领取

`src/gateway/checkin-scheduler.mjs` 默认开启，每 60s tick：

- 判断为 `今日已签到` / `无签到活动` / `今日暂不可领` 后，当天不再反复请求上游，下一次检查排到次日 00:05（北京时间）之后。
- 判断为 `今日可签` 时调用 `claimDailyCheckin()`，默认走 `claimCheckinOffline()`；返回 `signed` 或 `already` 后落盘，同一自然日不再重复提交。
- 签到与网关通道解耦：账号停用、线路停用或线路冷却都不影响签到查询/领取，不再因 `account_cooling` 暂停签到。
- 启用与停用账号都参与自动签到并计入签到页统计；停用账号只额外显示「网关停用 · 签到照常」标识，今日签到状态照常展示。
- 写请求失败按退避重试；登录失效/无活动按 6 小时退避；不设无意义的「手动点击」状态。
- 状态持久化到 `account-overview.json`；`checkinAuto.state` 可能为 `signed` / `already` / `unavailable` / `no_activity` / `auth_invalid` / `claim_rejected` / `paused` / `failed`。

### 2.4 后台页面与手动入口

- 账号卡片展示 `已签到 / 今日可签 · 待自动领取 / 今日暂不可领 / 无签到活动 / 登录态失效 / 签到提交被拒 / 签到失败 · 待重试 / 今日提交已达上限 / 脱机签到未启用`，并显示本次奖励、连续/累计、最近检查或完成时间、失败原因与下次重试时间；今日可签或失败态卡片上直接提供「立即签到 / 重试签到」按钮；停用账号在签到状态未决时也提供「检查签到 / 立即签到 / 重试签到」按钮。
- 「积分 · Token」弹窗展示签到判断、本次奖励、连续/累计、最近检查/完成时间、下次自动检查或下次重试时间与上次签到日期；可签时提供「立即签到」（主按钮），暂不可领/延迟时提供「立即检查」，失败态提供「重试签到」；已签到或登录失效时禁用/引导扫码续期。
- `POST /api/admin/accounts/:id/checkin` 与调度器共用同一状态机：强制读取一次，可签时用纯 HTTP 脱机签名提交；结果（signed / already / unavailable / no_activity / paused / claim_rejected / claim_capped / failed）全部落盘 `account-overview.json` 并立即返回给页面刷新展示。手动与自动提交共享每账号每自然日 2 次上限，超限返回 `claim_capped`，不重复打上游。
- 账号卡片右上角刷新（`POST /accounts/:id/refresh`）与弹窗「刷新」（`GET /accounts/:id/usage?refresh=1`）仍会显式重读额度、名称与签到状态，并在可签时触发一次脱机领取。
- 所有真实凭据仍只保存在部署机 `0600` 文件里；页面、API 与日志不输出 Cookie / Token / 签名原文。

排障命令：

```bash
systemctl status doubao-cloud-gateway.service --no-pager
journalctl -u doubao-cloud-gateway.service -n 200 --no-pager | grep -E '\[checkin\]|auto-checkin'
node --test test/cloud-checkin-scheduler.test.mjs test/cloud-account-usage.test.mjs
```

日志只输出去敏后的状态与时间，不输出 Cookie、`x-Tt-Token` 或签名原文。

## 3. 维护规则

- 改 `accounts.json` 线路、`account-routes.mjs`、账号池选号或路由权重时，同步更新本文与 README，并真实发请求确认流量确实分到备用账号；不要只改主账号或只看 `/health`。
- 改签到接口、判断字段、脱机签名、调度退避或后台展示时，同步更新本文、README 和测试；签到写请求保持纯 HTTP 脱机签名，不回退到客户端 CDP 点击、无头浏览器或代理抓包。
- 写签到必须保持 `aid=582478`、桌面身份 query、`web_tab_id`、`Agw-Js-Conv: str`、`a_bogus` 签名和 body 仅 `{"scene":"pc_incentive_task_mvp_v3"}`；改动前先用已签账号做幂等验证，再对未签账号执行。
- 本文涉及的所有真实凭据和账号标识都不入库；示例只使用占位符。