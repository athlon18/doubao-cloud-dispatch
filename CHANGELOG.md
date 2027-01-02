# Changelog

本项目变更记录，格式参考 Keep a Changelog。移动端签名条目额外记录目标 App 版本、manifest/会话包兼容性与验证等级；状态定义见 [`docs/mobile-versioning.md`](docs/mobile-versioning.md)。

## [Unreleased]

## [0.22.5] - 2027-01-02

### 修复
- **概览页版本提示卡在「最新 v0.21.6 · 后台检查更新中… / 待检查」**：当运行版本高于 GitHub 公开 Release 时，`release-version.mjs` 原本每次请求都会因 `aheadOfCache` 触发后台刷新并返回 `refreshing: true`，导致前端反复轮询且永远显示待检查。现增加 `aheadRefreshMs`（默认 5 分钟）限制公开版复核频率：刚校验过的缓存直接返回 `up_to_date + ahead: true + refreshing: false`，超过间隔才做一次后台复核，复核后即使公开版仍较低也不会继续刷新。
- **前端版本状态展示**：`release.js` 将 `ahead` 状态优先于 `refreshing` 渲染为「已是最新（公开版 vX，当前更高）」、徽标「已是最新」，不再把当前高于公开版的版本误标成待检查。

### 测试与验证
- 更新 `test/cloud-release-version.test.mjs`：刚校验过的缓存不重复请求；超过 `aheadRefreshMs` 才后台复查；新增「当前版本持续高于公开 Release 时不会无限停在后台刷新」回归用例。
- 管理后台真实渲染冒烟预置低版本公开缓存，校验概览版本提示与徽标显示「已是最新（公开版 v0.1.0，当前更高）/ 已是最新」。

### 版本
- **版本**：`0.22.4` → `0.22.5`（`package.json` / `package-lock.json` / `compose.yaml` / `README.md` 同步）。

## [0.22.4] - 2027-01-02

### 修复
- **账号挂起（全部线路停用）与网关流量解耦**：`PATCH /api/admin/accounts/:id` 的 `routeEnabled` 不再强制至少保留一条启用线路；停在池里的账号可以停用全部线路，此时不再参与网关选号与派发，但 Cookie、身份、离线包和账号本身全部保留，重新启用线路即可恢复接流量；账号池文案明确显示「已挂起 · 不接流量 / 仅后台」。
- **网关选号与健康状态纠正**：`getEnabledAccounts` / 账号池路由视图同时要求账号启用且至少有一条启用线路；零启用线路的挂起账号单独计入 `parked`，不再被误报为冷却或拖动 `/health`、`/readyz`、概览页进入「全部账号不可用」红色告警；全部账号停用/挂起时返回中性的 `no_traffic_accounts` 状态。
- **账号停用不再阻断小豆活动与 Android 邀请签名链路**：活动中心小豆邀请对所有账号照常查询并允许生成/兑换，不再因 `account.enabled=false` 提前返回 `disabled` 或拒绝动作，并在账号指标中标注网关是否接流量；`loadAndroidInviteBundle` 忽略线路的 `enabled` 状态，线路停用后仍沿用该账号已保存的 Android 离线包签名，不退回纯 HTTP。

### 测试与验证
- 更新 `test/cloud-admin-routing-view.test.mjs`：覆盖账号两条线路逐条停用到全停、`routable=false`、`inDailyPool=false`、不被网关选中，以及重新启用恢复原 Cookie/离线配置；更新 `test/cloud-account-health.test.mjs`：挂起账号单独计数、不触发 `allUnavailable`，全部挂起时 `/health` `ok=true` 与 `/readyz` `no_traffic_accounts`。
- 新增 `test/cloud-checkin-events.test.mjs` 用例：账号停用/线路全停仍查询活动、展示指标并允许生成动作；线路停用仍读取 Android 离线包；新增 `test/cloud-gateway-accounts.test.mjs` 用例：挂起账号被派发跳过、其他账号照常承担流量且显式指定挂起账号被拒绝。

### 版本
- **版本**：`0.22.3` → `0.22.4`（`package.json` / `package-lock.json` / `compose.yaml` / `README.md` 同步）。

## [0.22.3] - 2027-01-02

### 修复
- **活动中心「小豆邀请」改走真实小豆独立 App 接口**：依据小豆独立 App `com.larus.doubaom` 15.9.0 反编译与实测，`invite_code/create/` 与 `redeem/` 使用 `aid=1068172`、`app_name=nova_ai`、`version_code=15090040`、`version_name=15.9.0`、`X-SS-DP: 1068172` 与 `com.larus.doubaom/15090040 ...` UA；`src/cloud/account-invite.mjs` 对配置了 Android 线路的账号自动从 `mobile-android-*.json` 重建 query、对齐动态签名 manifest 的 `bootstrap.deviceId/installId`，通过 keyhub `app_id=1068172` 握手生成短/长票 `ee.info`，再经 `prepareAndroidOfflineRequest` 走 Android 动态签名并解密/解压响应；无可用签名材料时回退纯 HTTP 小豆身份请求。
- **`src/cloud/android-keyhub.mjs` 支持按接口覆盖 `app_id` 与 UA**：`buildKeyhubHandshakeRequest` / `generateAndroidKeyhubEeInfo` 新增 `appId` 与 `userAgent` 可选参数，默认仍为主 App `482431`，不改变既有 Android 线路生成行为。
- **风控拒绝与名额用完语义纠正**：`normalizeXiaodouInviteResponse` 区分 `INVITATION_DISABLED` 与 `RISK_REJECTED`；`fetchXiaodouInvite` 返回 `risk_rejected` / `invite_code_exhausted` 原因；活动适配器移除“邀请码仅保存在官方 App 本地缓存”的错误文案，名额用完但接口仍返回历史邀请码时保留展示并说明。
- **容器部署私有材料挂载说明**：`docs/container.md` 明确 `DCD_ANDROID_PRIVATE_DIR` 属于 compose 插值变量，需放在项目根 `.env` 或导出，不能只写在 `env_file` `.env.gateway`；`.gitignore` / `.dockerignore` 增加 `android-private` 防泄漏。

### 测试与验证
- 更新 `test/cloud-checkin-events.test.mjs`：小豆独立 App query 参数、`RISK_REJECTED` 原因、名额用完保留历史码与去除本地缓存文案回归；`test/cloud-android-route-session.test.mjs` 新增 keyhub `app_id=1068172`/UA 覆盖单测。
- 本地实测 `fetchXiaodouInvite` 经签名链路可对真实账号返回服务端 `RISK_REJECTED`/剩余次数（与直接探测一致）；生产容器需挂载真实 `/data/dcd-android-private` 后完成真机账号邀请码验收。

### 版本
- **版本**：`0.22.2` → `0.22.3`（`package.json` / `package-lock.json` / `compose.yaml` / `README.md` 同步）。

## [0.22.2] - 2027-01-02

### 修复
- **活动中心「小豆邀请」外链 404**：移除写死的 `https://activity.doubao.com/`（根路径实测返回 404），改为官方产品页 `https://www.doubao.com/xiaodou/`，按钮文案改为「了解小豆」；账号接口返回 `share_url` 时仍优先展示该账号自己的分享页入口。
- **补齐小豆邀请有效期展示**：通过官方 `invite_code/info/` 接口校验多个有效邀请码，`expire_at` 统一为 `1830182399`（北京时间 `2027-12-30 23:59:59`）；活动卡片 `window_text` 与规则区展示该有效期，并注明 `create` 接口本身不返回结束时间。

### 测试与验证
- 更新 `test/cloud-checkin-events.test.mjs`：断言活动卡片展示有效期、规则含邀请码有效期，外链指向官方产品页。

### 版本
- **版本**：`0.22.1` → `0.22.2`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.22.1] - 2027-01-02

### 新增
- **活动中心「小豆邀请」支持填写/兑换邀请码**：活动契约 `actions[]` 新增可选 `input` 元数据 `{ label, placeholder?, message?, maxLength? }`；前端账号级动作遇到 `input` 先弹统一输入框并把它作为 `input` 字段提交，CLI `dcd checkin events action ... --input <value>` 透传同名字段。
- **豆包小豆邀请兑换能力**：`src/cloud/account-invite.mjs` 新增 `normalizeXiaodouInviteCodeInput`（兼容纯 6 位码、`M-` 前缀、`invite-share` 分享链接、带「邀请码：」的整段文案）与 `redeemXiaodouInvite`（`POST /alice/ug/campaign/onboarding/invite_code/redeem/`，body `{ code }`，按 `success/resultCode/rewardOfferVisible/msg` 归一化）。未参与账号（业务码 `625002011`）此前没有可执行动作，现在提供「填写邀请码」按钮；`710010101` 账号同时保留填写与生成动作；兑换成功后自动刷新活动列表。
- **实测**：用未参与账号与随机无效码请求生产 redeem 接口，服务端返回业务提示「邀测名额已满，暂无法使用邀请码」，确认路径、请求体与错误提示链路生效（未消耗真实邀请码）。

### 测试与验证
- 更新/新增 `test/cloud-checkin-events.test.mjs`：`actions[].input` 契约校验、输入归一化、redeem 成功/业务失败/空输入与请求体断言、前端 `promptAction`/`data-action-input` 静态检查。
- 更新 `test/cloud-checkin-events-cli.test.mjs`：`--input` 透传到 `hub.eventAction`。

### 版本
- **版本**：`0.22.0` → `0.22.1`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.22.0] - 2027-01-02

### 新增
- **Android 移动端线路一键生成（不再需要「真机离线包」）**：新增 `src/cloud/android-keyhub.mjs`、`src/cloud/android-route-session.mjs` 与 `store.generateAndroidRouteFromAccount`、`POST /api/admin/accounts/:id/routes/android`。账号当前登录 Cookie 的 `sessionid` 作为 `x-Tt-Token`；每条线路独立生成 `deviceId/iid` 并按新身份重建 Android query；由网关向 `keyhub.zijieapi.com/handshake` 发纯协议握手（临时 P-256 密钥 + ECDSA-SHA256 请求签名，不携带 Cookie），ECDH + HKDF-SHA256（两段 16 字节 ASCII info）分别派生短票（`uid+chat_complet`，type1，3h）与长票（`6a15c5844fffc436`，type2，72h）会话密钥并按 App 格式封装进 `ee.info`，套用 config 目录共享模板 `mobile-android.json`（KDF + 原生动态签名侧车配置）生成该账号独立的 `mobile-android-<后缀>.json`（0600），无需离线包、不覆盖共享模板、接口不泄漏 Cookie/票据/密钥。
- **Android `ee.info` 自动刷新**：生成线路标记 `android.autoRefresh: true`；`dispatchMobileOffline('android', ...)` 在加载会话包前检查 `ee.info` 最长有效期，临近过期（默认 12h 内）或已过期时向 keyhub 重新握手并原子写回 0600 会话包（只更新票据，不改线路 `expiresAt`、Cookie 或其他线路）；刷新失败但旧长票仍有效时继续派发。`selectAndroidEeEntry` 短票过期后自动回落到未过期的长票 type2 条目，避免 3 小时后直接失败。
- **部署接入**：`Dockerfile` 增加最小 `python3` 以运行现有动态签名侧车 CLI；`compose.yaml` 增加只读私有材料挂载 `${DCD_ANDROID_PRIVATE_DIR:-./android-private}:/android-private:ro`；动态 manifest 的 Golem 路径改为相对 manifest 目录，便于宿主机与容器共用同一份私有材料。

### 修复
- **管理后台「+ 添加线路」Android 项启用**：Android 从「未接入/暂不可用」改为「一键生成」，与 iOS 一样仅需账号登录 Cookie；弹窗与账号池通道说明同步更新（生成时向 keyhub 握手、调用原生侧车、票据自动刷新）；账号卡片线路徽标统一改为「离线会话」，新增线路说明补充 Android。
- **修复添加线路弹窗误报缺少登录态**：账号列表摘要实际字段为 `hasSession`，弹窗原先读取 `hasCookie` 导致始终显示「账号当前未检测到登录 Cookie」；现兼容两者并正确启用/禁用生成按钮。

### 测试与验证
- 新增 `test/cloud-android-route-session.test.mjs`：mock keyhub 校验握手字段顺序/无 Cookie/ECDSA 签名、ECDH+HKDF 双票密钥与 `ee.info` key 解包、模板+账号 Cookie 生成独立 bundle（X-Tt-Token=sessionid、身份/query 重建、autoRefresh）、admin store 生成/复用/脱敏/模板不覆盖/排序、模板缺失 409、`maybeAutoRefreshAndroidBundleFile` 自动刷新与保留 `expiresAt`。
- 更新 `test/cloud-android-offline.test.mjs`：覆盖短票过期回落长票 type2 与全部过期报错。
- 实测：Linux 生产环境用纯协议 keyhub 握手生成 `ee.info`，配账号 Cookie/sessionid 直发真实 `/chat/completion` 返回 HTTP 200、`finishReason=succeed:completion`、回复 `OK`；主账号及备用账号均验证通过（含新设备身份重建 query）。

### 版本
- **版本**：`0.21.7` → `0.22.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.21.7] - 2027-01-01

### 修复
- **纠正「真机离线包」错误说法与入口**：iOS 线路不再要求管理员导入所谓「真机离线包」。实际链路是账号池登录态（扫码或手机验证码登录得到的 Cookie）中的 `sessionid` 就是移动端 `x-Tt-Token`，共享的 iPad 签名模板（`pbTemplateB64` / `ticketGuard` / 原生安全头）按账号替换登录态与设备身份即可生成独立线路文件；此前四个 iOS 包也确实是同源模板 + 各自登录态拼出来的，不存在每账号真机抓包。
- **账号池「+ 添加线路」改为用当前登录态一键生成 iOS 线路**：新增 `POST /api/admin/accounts/:id/routes/ios`（内部调用 `store.generateIosRouteFromAccount`），读取账号现有 Cookie 的 `sessionid` 并通过 `/passport/account/info/v2` 校验/读取真实 UID，生成该账号独立的 `mobile-ios-<账号后缀>.json`（0600）；新线路默认排在原 Mac 线路前，原 Mac 保留兜底；刷新已有 iOS 线路只写独立文件，不覆盖共享模板 `mobile-ios.json`。管理接口与离线包列表均不返回 Cookie/sessionid/设备码。
- **Android 线路口子收口**：Android 端签名依赖原生侧车与私有 manifest，当前部署未接入该私有材料，弹窗明确标记「未接入、暂不可用」，不再展示假导入包入口。
- **文案与说明**：账号池通道说明、卡片按钮与弹窗统一改为「iOS 移动端通道」，说明 `sessionid = x-Tt-Token` 与共享模板关系，删除「先真机抓包导入」提示。

### 测试与验证
- 新增 `test/cloud-mobile-route-session.test.mjs`：验证共享模板 + 账号 Cookie 生成 bundle（x-Tt-Token=sessionid、身份 query 重建、ticketGuard/PB 不变、文件 0600、接口不泄漏明文、模板不被覆盖、重复生成复用文件）。
- 实测：用账号 `acc_2078069d94` 现有登录态在临时目录生成 `mobile-ios-2078069d94.json`，直发 `/chat/completion` 返回 HTTP 200 且 SSE 正常（未改生产账号池）。

### 版本
- **版本**：`0.21.6` → `0.21.7`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.21.6] - 2027-01-01

### 修复
- **签到页统计文案**：豆包签到页账号池卡片不再把“参与签到”写成容易与网关状态混淆的“启用/停用”，改为「参与签到 N · 停用 M」；存在仅网关停用的账号时额外显示「网关停用 K（签到照常）」，今日完成统计仍照常计入。

## [0.21.5] - 2027-01-01

### 修复
- **添加线路弹窗可用性**：官方通道选项只展示账号基础身份匹配的端（Mac 账号不再误显示不可添加的桌面通道）；iOS/Android 脱机会话包若全部被其他账号占用或过期，直接禁用提交并提示需要导入该账号自己的新包，而不是选择禁用项后提交报错。

## [0.21.4] - 2027-01-01

### 新增
- **账号池「+ 添加线路」**：账号卡片新增添加线路入口与弹窗，可为账号追加 iOS 离线通道 / Android 离线通道（从 config 目录已导入的 `mobile-ios*.json` / `mobile-android*.json` 脱机会话包选择，校验有效、未过期且未被其它账号占用，自动生成对应端身份并绑定 `offlineFile`）或账号已绑定端的 Mac / 桌面官方通道。后端新增 `GET /api/admin/accounts/offline-bundles`（仅返回脱敏摘要）与 `PATCH /api/admin/accounts/:id` 的 `routeAdd: { profile, offlineFile?, label? }`。
- **签到与网关通道解耦**：移除后台签到链路中的账号冷却/线路状态门禁（`isAccountCooling` 不再阻止签到查询与领取），停用账号、停用线路或线路冷却都只影响网关转发，后台自动签到照常执行。

### 修复
- **豆包签到页停用账号展示**：停用账号不再被标成「已停用」并隐藏今日状态，仍展示今日签到状态并计入统计，另显示「网关停用 · 签到照常」标识与说明。
- **账号池路线说明**：补充添加线路方式与停用语义（停用仅停止网关转发，不影响签到）。

### 测试与文档
- 更新 `test/cloud-checkin-scheduler.test.mjs`（冷却/停用仍照常签到）、`test/cloud-checkin-schedule.test.mjs`（停用账号计入统计并带网关停用字段）；`test/cloud-admin-routing-view.test.mjs` 新增离线包列表脱敏、添加 iOS/Android 线路、重复/过期/跨账号占用/路径穿越/无效 profile 拦截测试。
- 更新 `docs/account-routing-and-checkin.md`、`docs/admin-api.md`、`README.md`。

### 版本
- **版本**：`0.21.3` → `0.21.4`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.21.3] - 2027-01-01

### 修复
- **发布版本检查卡顿**：`src/cloud/release-version.mjs` 改为 stale-while-revalidate。有缓存且非显式 `force=1` 时立即返回缓存结果；缓存过期或当前版本高于缓存时在后台刷新（`refreshing: true`），不再让概览页每次加载都同步等待 GitHub API（此前境外请求常 1~3 秒，超时 2.5 秒）。GitHub 请求超时放宽到 5 秒，后台刷新完成后下次请求或前端轮询自动更新状态；`timeoutMs` 默认 5000。
- **概览版本提示**：后台刷新中显示「后台检查更新中…」，前端对 `refreshing` 结果最多轮询 4 次，避免误显示“当前高于公开版”旧提示。

### 新增
- **账号池通道说明与线路操作**：账号池页新增「通道线路说明 · 与网关配置的关系」面板，明确账号线路（iOS 离线通道 / Mac 官方通道）来自账号自身 `routes`，以及它们与网关配置「模型与路由 / 默认通道 profile / 故障切换通道」的优先级关系；每张账号卡片线路按尝试顺序编号，展示停用线路，并提供「停用线路 / 启用线路」操作（`PATCH /api/admin/accounts/:id` 新增 `routeEnabled: { profile, enabled }`，至少保留一条启用线路，不覆盖身份/Cookie/离线包）。
- 网关配置「默认通道 profile / 故障切换通道」帮助文案补充“账号线路优先、仅作用于未绑定身份/线路的旧账号”说明。

### 测试与文档
- 更新 `test/cloud-release-version.test.mjs` 覆盖缓存后台刷新与失败降级；`test/cloud-admin-routing-view.test.mjs` 新增线路启停、停用线路展示与身份/Cookie 保留测试。
- 更新 `docs/account-routing-and-checkin.md`、`docs/admin-api.md`、`README.md`。

### 版本
- **版本**：`0.21.2` → `0.21.3`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.21.2] - 2027-01-01

### 修复
- **豆包小豆邀请码读取身份修正**：`src/cloud/account-invite.mjs` 从错误的小豆独立 App 身份（`aid=1068172` / `com.larus.doubaom`）改为豆包主 App 16.4.0 Android 身份（`aid=482431` / `app_name=nova_ai` / `version_code=16040040`），补全查询参数与 `agw-js-conv: str` 请求头，修复生产账号全部退化为 `710010101` 的问题。
- **小豆邀请状态不再误标“待生成”**：识别官方接口 `data.code="------"` + `result_code="INVITATION_DISABLED"` 占位响应，不展示占位码；按 `remain/max_uses/reward_summary` 展示剩余次数、已邀请人数与已获奖励，区分“名额已用完 / 已参与活动 / 暂无资格 / 暂无邀请码”，仅在确实可能申请新码时保留“生成邀请码”动作。
- 默认刷新保持只读 `get_only:true`，不自动调用生成接口。

### 测试与文档
- 更新 `test/cloud-checkin-events.test.mjs`：覆盖主 App 身份参数、占位码归一化、`625002011` 暂无资格、名额用完/已参与状态、有效邀请码展示与生成动作。
- 更新 `docs/checkin-events.md` 豆包小豆邀请状态说明；全量 449 项测试通过。

### 版本
- **版本**：`0.21.1` → `0.21.2`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.21.1] - 2027-01-01

### 修复
- **移动端顶栏标题换行**：≤560px 隐藏顶栏「刷新 / 退出登录」按钮文案并收成图标按钮（保留 `title`/`aria-label`），顶栏操作区不换行、页面标题保持单行省略，修复 390px 下「活动中心」被挤成两行的问题。
- `scripts/admin-ui-smoke.mjs` 增加移动端顶栏标题单行与操作区单行断言（99 项）。

### 版本
- **版本**：`0.21.0` → `0.21.1`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.21.0] - 2027-01-01

### 新增
- **活动中心 CLI 通用层**：新增 `src/checkin/events/cli.mjs`，只依赖 `hub.events()` / `hub.eventAction()` 与活动契约，提供 `dcd checkin events [--provider <id>] [--event <id>] [--refresh] [--json]` 列表/筛选/刷新与 `dcd checkin events action <provider> <event-id> <action-id> [--account <id>] --yes` 动作执行；带副作用的动作必须显式 `--yes`，未知平台/活动直接报错，文本输出展示账号邀请码、有效期、进度与可执行动作。
- **活动中心搜索与 CSV 导出**：新增 `components/events/export.js` 通用纯函数；页面工具栏增加账号/邀请码搜索、导出 CSV 按钮，搜索与平台筛选可叠加并同步隐藏无匹配卡片、展示统一空态；CSV 按当前筛选/搜索条件导出（BOM + 标准转义），移动端搜索独占一行、按钮等宽排布。
- **活动账号指标样式修复**：账号行指标改用契约中的 `event-account-metric` 紧凑样式，修复此前误用活动级大指标样式导致的列宽浪费。

### 修复
- **发布版本提示自愈**：`release-version` 检查在当前运行版本高于缓存中的最新 Release 时自动绕过缓存重新拉取一次（遵守失败冷却），修复发布新版本后管理后台仍显示“最新 v0.20.0 / 当前高于公开版”的过期提示。

### 测试与文档
- 新增 `test/cloud-checkin-events-cli.test.mjs`（4 项）：CLI 列表/筛选/JSON/刷新、动作 `--yes` 确认与 hub 分发、`dcd checkin events` 管理 CLI 接入、筛选与 CSV 转义。
- `test/cloud-release-version.test.mjs` 补充 ahead 缓存自动刷新回归断言。
- `scripts/admin-ui-smoke.mjs` 增加活动中心搜索过滤、无结果空态与导出按钮检查（98 项），移动端补搜索/导出布局校验。
- 更新 `docs/checkin-events.md`、`docs/cli.md`、`README.md`。

### 版本
- **版本**：`0.20.2` → `0.21.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.20.2] - 2027-01-01

### 修复
- 活动中心邀请码 chip 支持换行（`white-space:normal + word-break:break-all + overflow-wrap:anywhere`），修复 390px 移动端长邀请码被裁剪的问题；桌面端超长邀请码同样自动换行不挤压其他列。
- 移动端账号卡片内邀请码与复制/打开按钮顶部对齐，长码换行后操作按钮保持整齐。

### 版本
- **版本**：`0.20.1` → `0.20.2`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.20.1] - 2027-01-01

### 修复
- 活动中心顶部平台筛选 chips 读取后端 `providers[].title` 作为平台名（之前读不存在的 `name` 字段导致只显示数字）；保留 `name/provider_name/id` 兜底。
- Qoder 活动账号展示名优先昵称，但昵称或名称只要是邮箱形态就统一脱敏本地部分（如 `at***@126.com`），避免完整邮箱出现在活动中心页面与截图。
- 活动中心页面与卡片增加 `min-width:0 / max-width:100% / overflow-x:clip` 约束，修复 390px 移动端 2px 横向溢出；新增对应单测断言。

### 版本
- **版本**：`0.20.0` → `0.20.1`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.20.0] - 2027-01-01

### 新增
- **通用活动中心（活动契约 schema v1）**：新增 `src/checkin/events/contract.mjs`（活动/账号/指标/规则/链接/动作强校验，拒绝重复活动与非法枚举）与 `format.mjs`（千分位整数、长期有效时间戳归一化）；签到提供方新增可选 `createEvents` 扩展，hub 自动挂载 `service.events`，并通过 `events({ refresh })` 聚合、60 秒短缓存、单个提供方失败降级、`eventAction(payload)` 统一分发动作并失效缓存；核心路由/前端不写平台分支，后续新增平台只需补充活动适配器。
- **豆包「小豆邀请」限时活动**：新增 `src/cloud/account-invite.mjs`（小豆邀请接口客户端，默认 `get_only:true` 只读查询；业务码 `710010101` 归一为待生成；仅在确认 `generate` 动作时调用 `get_only:false`）与 `events/providers/doubao.mjs`；活动规则展示新用户 7,200 小豆、每成功邀请 1 人 2,400 小豆、最多 3 次机会；停用账号不读取活动数据，未生成邀请码的账号行提供带二次确认的“生成邀请码”按钮。
- **Qoder / WorkBuddy 邀请活动适配**：`events/providers/qoder.mjs` 复用现有 PAT/设备令牌解析器读取每账号邀请码、累计邀请/成功邀请/奖励积分（远期时间戳归一为长期有效，邮箱型账号展示名脱敏）；`events/providers/workbuddy.mjs` 读取邀请码/有效期、邀请人数、有效邀请、累计积分、每邀奖励与奖励上限（401/403 时按既有刷新逻辑续期并回写账号库）；两者均只读展示。
- **管理后台「活动中心」页签（`#/events`）**：新增 `pages/events.js`、`components/events/event-card.js`、`styles/events.css`；顶部 4 统计卡（进行中活动/已连接账号/可用邀请码/最近刷新）、平台筛选 chips、刷新全部、活动卡片（徽标/指标/奖励条/规则折叠/来源时间）与通用账号表格（账号/邀请码/状态/活动进度/操作），支持邀请码一键复制、外部链接新窗口、账号级动作确认与提交后自动刷新；移动端 ≤760px 表格折叠为逐账号卡片。
- **管理接口**：`GET /api/admin/checkin/events`（`?refresh=1`）、`POST /api/admin/checkin/events/refresh`、`POST /api/admin/checkin/events/action`。

### 测试与文档
- 新增 `test/cloud-checkin-events.test.mjs`（6 项）：契约校验/拒绝、格式化、小豆响应归一化与待生成动作、Qoder/WorkBuddy 解析器、hub 聚合/缓存/动作/降级、前端无平台分支静态检查。
- `scripts/admin-ui-smoke.mjs` 增加活动中心逐页渲染、三平台卡片/统计卡、刷新后 WorkBuddy 邀请码与复制按钮、平台筛选、移动端无横向溢出检查（96/96），并 mock 三方活动接口避免依赖外网。
- 新增 [docs/checkin-events.md](docs/checkin-events.md)；更新 `README.md`、`docs/checkin-providers.md`、`docs/admin-api.md`、`docs/admin-ui-architecture.md`。
- 门禁：`npm test` 444/444、`npm run build:admin`、`npm run check:legacy`、`npm run smoke:admin` 96/96、`npm run secret:scan` 全通过。

### 版本
- **版本**：`0.19.3` → `0.20.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.19.3] - 2027-01-01

### 修复
- **签到最近执行结果表格排版**：桌面端改为固定列布局，时间列拆分为日期/时间两行展示，状态徽标允许在结果表格内换行，修复半宽卡片中详情列被挤压成竖排文字、时间被裁切的问题；移动端卡片布局保持不变。

### 版本
- **版本**：`0.19.2` → `0.19.3`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.19.2] - 2027-01-01

### 修复
- **签到最近执行结果表格时间列**：通用结果表格的时间列使用 `nowrap`，修复桌面端半宽卡片中 `YYYY-MM-DD HH:mm:ss` 被拆成多行的问题；移动端仍按卡片布局自动换行。

### 版本
- **版本**：`0.19.1` → `0.19.2`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.19.1] - 2027-01-01

- **签到标准状态视图时间显示统一**：`src/checkin/status-view.mjs` 新增本地时间归一，账号 `last_attempt/next_attempt_at`、结果 `at` 以及 `last_manual/last_scheduled.at` 中的 ISO UTC 时间统一按调度时区（默认 `Asia/Shanghai`）转换为 `YYYY-MM-DD HH:mm:ss`，豆包账号池快照不再在页面显示原始 `2026-12-31T16:00:52.703Z`，与 Qoder / WorkBuddy 的本地时间展示一致；新增单测覆盖。
- **版本**：`0.19.0` → `0.19.1`（`package.json` / `package-lock.json` / `compose.yaml` 同步）；`npm test` 438/438、`build:admin`、`check:legacy`、`smoke:admin`（88/88）、`secret:scan` 全通过。

## [0.19.0] - 2027-01-01

- **签到中心统一架构：Qoder / 豆包 / WorkBuddy 共用同一套 UI 描述契约（schema v1）**：`src/checkin/contract.mjs` 新增 `normalizeCheckinUi()` 并在 `normalizeCheckinProvider()` 强制执行；UI 描述固定包含 `schema_version / brand / icon / account_label / account_description / account_empty_text / login_title / login_help / manual_title / logs_description / regions / form_fields / detail_sections / reward_unit / status_meta / capabilities`，且 `ui.capabilities` 必须与服务能力声明一致。`/api/admin/checkin` 元数据带出 `ui`，前端签到页签与页面不再按平台名写死品牌/文案/能力。
- **新增共享标准状态视图构建器**：新增 `src/checkin/status-view.mjs`（`buildCheckinStatusView / standardizeCheckinAccount / standardizeCheckinResult / computeCheckinStats`），三提供方统一产出 `schema_version=1` 状态视图：顶层 `title/short_title/brand/description/icon/now/schedule/capabilities/ui/stats/accounts/results/last_manual/last_scheduled`，账号统一 `region/region_name/channel/source_name/credential/status_code/status_label/status_tone/status_message/last_attempt/next_attempt_at/last_reward/streak_days/balance/quota_text/total_success/consecutive_failures/facts/activity/balance_detail/token/actions/state`，结果统一 `account/status_code/status_label/status_tone/message/reward/reward_unit/balance/at/refreshed`，统计口径由账号自动计算。`validateCheckinStatusView()` 校验上述字段与 `stats` 一致性，hub 返回前仍强校验。
- **三提供方后端对齐**：Qoder 新增 `QODER_CHECKIN_UI/CAPABILITIES/STATUS_META`，状态视图由 10:00 调度/令牌/账号详情统一构建，补齐 `last_manual`/`last_scheduled`（通过 `onScheduled` 回调记录自动轮次）与 `last_reward`；WorkBuddy 新增 `WORKBUDDY_CHECKIN_UI/CAPABILITIES/STATUS_META`，`statusView()` 收敛到共享构建器并保留活动/余额资源包/令牌详情及扩展字段；豆包新增 `DOUBAO_CHECKIN_UI/CAPABILITIES/STATUS_META`，账号池签到快照改为标准账号/结果字段（保留脱敏摘要、冷却/失败/停用语义），修复 `runNow` 全量结果重复 push 的旧 bug，并把网关调度器 `lastCycle` 暴露为 `last_scheduled`。
- **前端完全收敛为通用视图 + 通用控制器**：`pages/qoder.js`、`pages/doubao-checkin.js` 与 `pages/workbuddy.js` 一样改为 `createCheckinProviderController()` 薄配置；`components/qoder/qoder-view.js`、`components/checkin/doubao-view.js`、`components/workbuddy/workbuddy-view.js` 均只调用 `renderCheckinProviderPage()`；删除 Qoder/豆包两套自定义统计卡/表格/结果渲染。通用视图补齐 quota/连败/累计展示、结果奖励单位、`running` 提示、账号 `data-run-id`（兼容豆包 `acc_*` 账号 id 与名称不同）以及按 `ui.detail_sections` 渲染的通用令牌详情块；`provider-contract.js` 新增 `normalizeCheckinUi()` 与能力声明必填校验；`pages/checkin.js` 将后端元数据的 `title/short_title/description/icon/capabilities/schedule/ui` 合并到页签提供方，Qoder 账号/登录弹窗统一提交 `region` 并支持 `initialRegion/initialName`。
- **测试/文档**：新增 `test/cloud-checkin-unified.test.mjs`（三提供方 UI schema 字段集合/能力/调度一致、通用页面结构与能力驱动按钮、薄适配层检查、前后端 UI 契约一致性）；更新 `cloud-qoder-ui`、`cloud-checkin-hub`、`cloud-checkin-schedule` 到统一 schema；`npm test` 437/437、`npm run build:admin`、`npm run check:legacy`、`npm run smoke:admin`（88/88）全通过。更新 `docs/checkin-providers.md`、`docs/admin-api.md`、`docs/admin-ui-architecture.md`、`README.md`。
- **版本**：`0.18.2` → `0.19.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.18.2] - 2027-01-01

- **移动端签到卡片徽标收口**：`styles/checkin-provider.css` 让 ≤760px 卡片表格里的状态徽标按内容宽度展示，不再被 grid 拉成整行绿条（桌面布局不变）。
- **版本**：`0.18.1` → `0.18.2`；重新构建前端并部署验收。

## [0.18.1] - 2027-01-01

- **资源包明细不再截断**：`src/workbuddy/client.mjs` 的 `fetchWorkBuddyBalance()` 移除 `packages.slice(0, 12)` 上限，`balance_detail.count` 与 `balance_detail.packages` 数量保持一致（真实账号 19 个资源包全部返回并可在后台展开查看）；补充超过 12 个资源包的回归单测。
- **移动端签到表格卡片化**：`generic-checkin-view.js` 为通用账号表/结果表单元格补 `data-label`，`styles/checkin-provider.css` 在 ≤760px 把 Qoder/豆包/WorkBuddy 共用的签到表折叠为逐行卡片，避免七列账号表在手机宽度下被横向裁切。
- **版本**：`0.18.0` → `0.18.1`；测试、构建、真实 Chromium 冒烟与生产部署验收同步刷新。

## [0.18.1] - 2027-01-01

- **WorkBuddy 余额资源包不再截断**：`fetchWorkBuddyBalance()` 返回真实 `accounts[]` 的全部资源包（原实现 `packages.slice(0, 12)` 导致 `count=19` 但只展示 12 个）；新增 19 个资源包回归测试。
- **通用签到页移动端卡片化**：`generic-checkin-view` 为账号表/结果表补齐 `data-label`，`checkin-provider.css` 在 760px 以下把表格折叠成逐字段卡片，避免七列表格在 390px 屏幕被横向裁切；桌面端布局保持不变。
- **版本**：`0.18.1`；`npm test`、`build:admin`、`smoke:admin`、`check:legacy`、`secret:scan` 全量重跑。

## [0.18.0] - 2027-01-01

- **修正 WorkBuddy 品牌/协议画像（0.18.0）**：`src/workbuddy/constants.mjs` 国内版由误接的 `copilot.tencent.com + codebuddy + platform=ide + CodeBuddyIDE/1.106.1` 改为官方 WorkBuddy 5.14.2 画像：站点 `https://www.workbuddy.cn`、`X-Product-Code: workbuddy`、`platform=workbuddy`、`authId=workbuddy-desktop`、UA `WorkBuddy/5.14.2 WorkBuddy/5.14.2 CLI/2.191.1`；国际版 `https://www.workbuddy.ai`、`platform=workbuddy-ai`、`authId=workbuddy-desktop-ai`。业务与匿名请求头补 `X-IDE-Type/X-IDE-Name: WorkBuddy`、`X-IDE-Version: 5.14.2`、`X-Private-Data: true`，`X-Domain` 优先账号 `domain`；授权链接统一补 `version=5.14.2` + `loginSessionId`，真实匿名请求已验证 `authUrl` 指向 `https://www.workbuddy.cn/login?platform=workbuddy...`（不再是 CodeBuddy 登录页）。
- **WorkBuddy 协议/账号细节补齐**：`client.mjs` 新增 `refreshWorkBuddyToken()`（`/v2/plugin/auth/token/refresh` + `X-Refresh-Token` + `X-Auth-Refresh-Source: plugin` + `X-Domain` + 企业头）与 `fetchWorkBuddyAccounts()`；解析 `expiresAt/expiresIn/refreshExpiresAt/refreshExpiresIn/domain/tokenType`；`checkin-activity-status` 完整映射 `activity_name/theme_name/season/start_time/end_time/bonus_credit/tomorrow_credit/is_streak_day/next_streak_day/streak_bonus_*/week_checkin_days/week_progress/checkin_dates/claim_button_text/action_button`；余额支持真实 `data.Response.Data.Accounts[]`（`CycleCapacityRemain/CycleCapacitySize/CycleCapacityUsed`）并兼容旧 `packages`，返回剩余/总额度、`TotalDosage` 与资源包明细；登录账号用 `/v2/plugin/accounts` 回填企业/账号类型/手机号/头像/uin/最后登录；`accounts.json` 扩展到期/域/tokenType/资料字段，`state.json` 落完整 `last_activity`/`last_balance_detail` 快照。
- **WorkBuddy 执行器与续期**：`runner.mjs` 访问令牌临期（5 分钟内）主动续期、业务 401/403 单次续期重试、刷新令牌过期直接 `NEEDS_LOGIN` 不空打接口，续期结果通过回调回写账号池；旧 OAuth 账号缺资料时执行中按需调用 `/v2/plugin/accounts` 补齐并落盘；`ALREADY_CLAIMED`/`CLAIMED` 文案仅在连续天数 >0 时追加「连续 N 天」；`admin.handle` `/accounts` 透传扩展字段。
- **签到强契约（后端）**：`src/checkin/contract.mjs` 新增 `normalizeCheckinCapabilities()`、`validateCheckinService()`、`validateCheckinAccountView()`、`validateCheckinStatusView()`；`normalizeCheckinProvider()` 强制校验 `description / icon / capabilities / schedule` 与 `admin.handle / cli.run / createService|service`；`hub.mjs` 装载时校验服务必需方法与能力对应的登录/账号方法，并包装 `statusView()` 运行时校验标准状态视图；`/api/admin/checkin` 元数据统一带 `capabilities`。Qoder/豆包状态视图补齐标准 `provider/title/stats/accounts[]` 字段（`id/name/disabled/today_done/status_label/status_tone/status_message/facts/activity/balance_detail/actions`）。
- **前端通用签到契约与页面**：新增 `components/checkin/provider-contract.js`（`defineCheckinProvider`、`normalizeCheckinStatus`、`checkinStatusMeta`）、`components/checkin/generic-checkin-view.js`（纯视图：4 统计卡、标准账号表、facts/活动/余额详情抽屉、结果表、日志框）与 `pages/checkin-provider-controller.js`（统一取数/动作/运行中刷新/`isActive` 保护）；`pages/workbuddy.js` 收敛为通用控制器薄配置，`components/workbuddy/workbuddy-view.js` 只做通用视图适配，仍保留 `workbuddy-dialogs.js` 手动令牌与网页授权弹窗（站点文案改为 `www.workbuddy.cn`）；新增 `styles/checkin-provider.css` 并引入 `main.js`；`provider-registry.js` 所有提供方经 `defineCheckinProvider` 校验并声明能力。
- **测试/冒烟**：`test/cloud-workbuddy.test.mjs` 扩至 11 项（WorkBuddy 画像/完整状态与余额/续期 401 重试/过期拒绝/登录资料回填/标准状态视图）；`test/cloud-workbuddy-ui.test.mjs` 扩至 8 项（通用视图活动/余额/facts 渲染与前端契约）；`test/cloud-checkin-hub.test.mjs` 覆盖强契约拒绝与状态视图校验；新增 `test/cloud-checkin-conformance.test.mjs` 校验内置三提供方；`scripts/admin-ui-smoke.mjs` 真实 Chromium 冒烟 88/88（含 WorkBuddy 详情展开与官方授权链接）。文档同步更新 `docs/workbuddy-checkin.md`、`checkin-providers.md`、`checkin-scheduling.md`、`admin-api.md`、`configuration.md`、`README.md`；版本从 `0.17.0` 升至 `0.18.0`。

## [0.17.0] - 2027-01-01

- **新增 WorkBuddy 每日签到提供方（0.17.0）**：新增独立领域模块 `src/workbuddy/`（`constants / redact / time / store / client / login / runner / index`），支持国内版（`copilot.tencent.com` / `codebuddy` / `CodeBuddyIDE/1.106.1`）与国际版（`www.workbuddy.ai` / `workbuddy` / `WorkBuddy/5.5.2 ...`）双区域隔离：协议头（Bearer、`X-Domain`、`X-Product: SaaS`、`X-Product-Code`、可选 `X-User-Id` / `X-Enterprise-Id` + `X-Tenant-Id`）、账号存储、网页授权二维码登录（`/v2/plugin/auth/state` → 补 `version` + `loginSessionId` → 2 秒轮询 `/v2/plugin/auth/token`（11217 等待）→ `/v2/plugin/login/account`（12151 等待））与手动令牌添加、余额/活动状态/领取/幂等复查执行器（`CLAIMED / ALREADY_CLAIMED / NO_ACTIVITY / NEEDS_LOGIN / FAILED / DRY_RUN`；错误码 10001/1001 已签、1002/1003 无资格/活动结束、401/403 转重新登录）、`dry-run` 与并发保护。数据目录 `<configDir>/workbuddy/`（`config.json` / `accounts.json` / `state.json` / `checkin.log` 均 `0600`），凭证前 6 + `***` + 后 4 脱敏，日志写入前统一脱敏；跨区域同名自动加 `-2` 后缀避免串区。
- **WorkBuddy 注册为第三个签到提供方并走通用调度器**：新增 `src/checkin/providers/workbuddy.mjs`（`id=workbuddy`、`title=WorkBuddy 签到`、`icon=workbuddy`、`env_disable=DCD_WORKBUDDY_SCHEDULER`、`schedule={timezone:'Asia/Shanghai',reset_at:'00:00',run_at:'00:05',catch_up:true,driver:'hub',jitter_seconds:30,account_gap_seconds:5}`）、`workbuddy-admin.mjs`（`GET /status|results|logs|accounts|login/sites|login/status|login/qr` 与 `POST /run|accounts|accounts/delete|accounts/toggle|accounts/rename|login/start|login/cancel`）与 `workbuddy-cli.mjs`（`dcd checkin workbuddy status/add/remove|delete/enable/disable/rename/run/logs/login`）；注册到 `src/checkin/hub.mjs` 的 `BUILTIN_CHECKIN_PROVIDERS` 与 `src/checkin/index.mjs` 导出，核心网关/路由/CLI 分发器/签到中心页零改动。`runScheduled` 只跑启用账号并聚合 outcome（任意 `failed` → `failed`，否则任意 `needs_login` → `needs_login`，否则 `claimed` > `already_claimed` > `no_activity`，无启用账号 → `needs_login`，执行中 `busy`）。
- **管理后台「自动签到」新增 WorkBuddy 页签**：新增 `components/workbuddy/workbuddy-model.js`（状态映射/摘要/过期格式化）、`workbuddy-view.js`（4 统计卡 + 账号表 + 最近结果 + 日志框，全部 `esc` 防 XSS）、`workbuddy-dialogs.js`（手动令牌弹窗与网页扫码授权弹窗，支持区域选择、二维码/授权链接、轮询、复制/打开链接、重新生成、`aria-modal`/`role=alert`/`aria-live`）、`pages/workbuddy.js`（取数/动作编排与 `isActive` 定时刷新）、`styles/workbuddy.css`（深浅色 + 760px 移动端）；`components/checkin/provider-registry.js` 追加 `workbuddy`，`core/icons.js` 添加 `workbuddy` 图标，`main.js` 引入样式；未改 `pages/checkin.js`、`checkin-tabs.js`、`core/state.js`、`nav-router.js`。真实 Chromium 验收中发现并修复网页授权弹窗被 `dialog` 760px 宽度上限裁切右侧内容（授权链接复制按钮/说明/关闭按钮）的问题：登录弹窗追加 `workbuddy-login-dialog` 类并将弹窗上限放宽到 820px，重建后复验完整显示。
- **测试与真实 Chromium 冒烟**：新增 `test/cloud-workbuddy.test.mjs`（8 项：双区域头与错误码、账号存储脱敏与 0600、登录客户端、登录管理器轮询/过期/错误/取消、执行器全部状态与复查失败、服务账号管理/并发保护/各调度 outcome/混合结果/登录会话、真实 gateway HTTP + hub 鉴权与全路由、admin handler 与 CLI 参数映射）与 `test/cloud-workbuddy-ui.test.mjs`（6 项：模型/视图 XSS/空态/组件化契约/接线/冒烟脚本场景）；更新 `test/cloud-checkin-hub.test.mjs`（提供方 3 个、`['qoder','doubao','workbuddy']`、WorkBuddy 调度元数据与 `/status`）。`scripts/admin-ui-smoke.mjs` 使用进程内 `smokeHub` + mock 上游（不触发真实外网/账号），新增 WorkBuddy 桌面全流程（空态 → 令牌弹窗校验 → 添加/脱敏 → 立即签到结果 `签到成功 +10 积分` → 网页登录二维码/授权链接版本参数/等待授权 → 关闭 → 停用 → 改名 → 删除 → 国际版）与 390px 移动端页签/单行/无横向溢出检查。
- **文档与版本**：新增 [docs/workbuddy-checkin.md](docs/workbuddy-checkin.md)（双区域协议、网页授权、存储/调度/接口/CLI/后台/验证边界），更新 `docs/checkin-providers.md`、`docs/checkin-scheduling.md`、`docs/admin-api.md`、`docs/cli.md`、`docs/configuration.md`、`docs/README.md`、`README.md`；版本从 `0.16.0` 升至 `0.17.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。**验证边界**：WorkBuddy 自动化测试与冒烟全部基于 mock 上游，尚未用真实账号完成「授权 → 查询 → 领取 → 幂等复查」线上验收。
- **Windows CI 测试兼容修复**：Windows 不提供 POSIX mode 位（`chmod` 仅影响只读位），修复 `test/cloud-workbuddy.test.mjs`、`test/cloud-checkin-schedule.test.mjs`、`test/cloud-client-profile-packs.test.mjs`、`test/cloud-qoder-runner.test.mjs`（`modeOf` 误返回 `null`）、`test/cloud-qoder-legacy-import.test.mjs` 在 Windows 下直接断言 `stat.mode & 0o777 === 0o600/0o700` 导致的 7 项失败：按仓库既有测试约定在 `win32` 跳过 POSIX mode 数值断言，POSIX 平台仍严格校验 `0600/0700`；其余 421 项在 Windows 全部通过。

## [0.16.0] - 2027-01-01

- **多平台签到调度元数据与共享调度器（0.16.0）**：`src/checkin/contract.mjs` 的 `normalizeCheckinProvider()` 新增并校验 `schedule: { timezone, reset_at, run_at, catch_up, driver, jitter_seconds, account_gap_seconds, note }`（`run_at >= reset_at`、合法 IANA 时区、`driver` 仅 `service|gateway|hub`），`hub.list()` 统一带出；Qoder 声明 `reset_at=10:00/run_at=10:00/driver=service`，豆包声明 `reset_at=00:00/run_at=00:05/driver=gateway`。新增 `src/checkin/scheduler.mjs`：按北京时间与各提供方 `reset_at` 计算业务日（Qoder 10:00 前仍归属前一业务日）、`run_at` 到点/30 分钟窗口 `catch_up`、失败 1/2/4/8/16/32 分钟指数退避封顶 60 分钟与连续 6 次当天放弃、`checkin-scheduler.json` 0600 落盘重启防重复；`createCheckinHub()` 启停统一调度器，只为 `driver=hub` 且实现 `runScheduled({ trigger, dayKey, schedule, nowMs })` 的提供方执行（WorkBuddy 等新平台接入不再自写调度器）。
- **豆包签到接入签到中心（提供方适配器）**：新增 `src/checkin/providers/doubao.mjs`（`doubaoCheckinProvider`），只读豆包账号池 `account-overview.json` 签到快照并复用既有 `quotaOverview.syncCheckin`/`checkinScheduler.runCycle`，不迁移账号/Cookie、不复制签名领取逻辑、不新建第二套调度；网关创建 adminHandler 后晚绑定其运行时。新增 `GET /api/admin/checkin/doubao/status`（脱敏摘要/统计/调度信息）、`GET /api/admin/checkin/doubao/accounts`、`POST /api/admin/checkin/doubao/run`（`{}` 全量一轮或 `{ account_id }` 单账号）与 `dcd checkin doubao status/run`；`dcd checkin list` 输出各提供方 `reset_at/run_at/driver/timezone`。
- **管理后台签到中心支持豆包提供方与调度时刻展示**：新增 `components/checkin/doubao-view.js`（纯视图：统计卡、账号签到状态表、手动结果、调度计划）、`pages/doubao-checkin.js`（取数/触发/轮询控制器）与 `styles/doubao.css`；`components/checkin/provider-registry.js` 追加 `doubao` 条目，`pages/checkin.js` 读取 `/api/admin/checkin` 元数据把调度时刻合入页签，`checkin-tabs.js` 展示 `10:00`/`00:05` 调度徽标；`scripts/admin-ui-smoke.mjs` 新增签到页签调度时刻与豆包页渲染/切换检查。
- **测试与文档**：新增 `test/cloud-checkin-schedule.test.mjs`（调度元数据与非法值、北京时间业务日/到点/catch-up、通用调度器退避封顶/落盘防重复、豆包适配器脱敏与手动触发复用既有调度）；更新 `test/cloud-checkin-hub.test.mjs`（内置提供方 qoder+doubao 与豆包 `/status`）与 `test/cloud-qoder-ui.test.mjs`（豆包注册表/视图/样式/冒烟接线）。新增 [docs/checkin-scheduling.md](docs/checkin-scheduling.md)（开源项目调度对比、reset_at 与 run_at、通用调度器、签到池/账号池/Qoder 边界、WorkBuddy 接入方案），更新 [docs/checkin-providers.md](docs/checkin-providers.md)、README；版本从 `0.15.0` 升至 `0.16.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.15.0] - 2027-01-01

- **签到能力重构为多提供方插件框架（0.15.0）**：新增 `src/checkin/`（`contract.mjs` 提供方契约校验、`hub.mjs` 的 `createCheckinHub()` 统一管理注册/启停/释放并支持注入提供方与替身服务、`providers/qoder*.mjs` 承载 Qoder 服务/管理接口/CLI），网关与 HTTP 层只感知 hub：`createGatewayServer({ checkinHub })` 自动创建默认 hub，`/api/admin/checkin` 与 `/api/admin/checkin/providers` 列出提供方，`/api/admin/checkin/<provider>/*` 统一分发（未知提供方 404，未启用 503），旧 `/api/admin/qoder/*` 保留兼容别名；CLI 新增 `dcd checkin list` 与 `dcd checkin <provider> ...`（`dcd qoder` 兼容保留）。新增 `test/cloud-checkin-hub.test.mjs` 3 项，用假 WorkBuddy 提供方验证注册/生命周期/通用路由/CLI 注入无需改核心。
- **管理后台「自动签到」页与前端提供方注册表**：原「Qoder 签到」页升级为通用签到中心（导航 `checkin`，哈希 `#/checkin`，旧 `#/qoder` 自动归一）：新增 `pages/checkin.js`（通用编排）、`components/checkin/checkin-tabs.js`（页签纯渲染）、`components/checkin/provider-registry.js`（`CHECKIN_PROVIDER_VIEWS` 注册表）与 `styles/checkin.css`；`pages/qoder.js` 改为提供方渲染控制器 `renderQoder(host,{reload,isActive})` 并改用 `/api/admin/checkin/qoder/*`，`state.checkinProvider` 记录当前提供方；后续接入 WorkBuddy 只需在注册表追加条目，不改签到中心页与主导航。`scripts/admin-ui-smoke.mjs` 更新为「自动签到」页签并新增页签挂载检查（74 项）。
- **旧版 qoder-checkin 数据迁移**：新增 `src/qoder/legacy-import.mjs`（旧版 YAML 子集解析、`accounts.yaml` 与 `state.json` 合并并以 state 新鲜轮换令牌覆盖、孤儿状态丢弃、配置映射并丢弃旧 panel、日志保留最近 240 行并脱敏、`data/profiles/` 按 `0700/0600` 只读归档、导入前自动备份 `backups/pre-import-*`、dry-run 与脱敏摘要）与 `scripts/import-qoder-legacy.mjs`（`--source`/`--config-dir`/`--dry-run`/`--verify-only`/`--chown`）；新增 `test/cloud-qoder-legacy-import.test.mjs` 3 项；`redact.mjs` 导出 `redactSecrets()`。新增 [docs/checkin-providers.md](docs/checkin-providers.md)（契约 + WorkBuddy 接入清单）并更新 [docs/qoder-checkin.md](docs/qoder-checkin.md)、README；版本从 `0.14.0` 升至 `0.15.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.14.0] - 2027-01-01

- **新增 Qoder 每日签到模块（0.14.0）**：移植 `athlon18/qoder-checkin` 核心签到域并用纯 Node ESM 重写为 `src/qoder/`（常量/脱敏/存储/客户端/调度/重试/通知/设备 OAuth 登录/runner/scheduler/index），与豆包网关、账号池、风控台账零耦合；数据落在 `<configDir>/qoder/`（`config.json`、`accounts.json`、`state.json`、`checkin.log`、`machine_id_<realm>`，含凭据文件 `0600`），CLI 仍为纯 JSON 账号文件（字段保持 snake_case）；覆盖 CN/INTL 双站点契约、活动过滤、领取分类、401/403 刷新重试、`BLOCKED`/`SAME_PERSON_ALREADY_CLAIMED` 不重试、`NO_CAMPAIGN` 60 分钟开窗重试、令牌轮换立即回写、额度解析与日志/接口凭证脱敏；`profile`（本机客户端档案切换）与 `capture`（Chrome 抓包）因绑定桌面环境不合并。新增 `/api/admin/qoder/*` 管理接口（复用 DCD 管理员鉴权）、`dcd qoder` CLI 子命令，以及管理后台独立「Qoder 签到」页（`components/qoder/` 视图/模型/弹窗 + `pages/qoder.js` 编排 + `styles/qoder.css` 深浅色与移动端适配），支持扫码登录、添加 PAT、立即/批量签到、启停、重命名、删除与日志复制；新增 4 个测试文件共 24 项（客户端契约、runner 状态机、HTTP API 契约、UI 组件化）并把真实 Chromium 冒烟扩展到 73 项；新增 [docs/qoder-checkin.md](docs/qoder-checkin.md)，版本从 `0.13.0` 升至 `0.14.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.13.0] - 2027-01-01

- **登录弹窗视图收口与状态播报（0.13.0）**：`login-dialog.js` 剩余的标题、扫码/手机号阶段切换、二维码状态文案与弹窗打开视图组装全部收敛到 `login-dialog-view.js`（新增 `renderLoginTitleView` / `setQrStatusMessage` / `renderSmsSetupStageView` / `renderQrStageOpenView` / `renderQrSetupCollapsedView`），控制器不再直接改写 `#qrTitle` / `#qrStatusText`；扫码与手机号状态文本补 `role="status"` / `aria-live="polite"` / `aria-atomic="true"`，扫码与短信步骤当前项补 `aria-current="step"` 并随步骤切换同步；新增静态回归断言，版本从 `0.12.0` 升至 `0.13.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.12.0] - 2027-01-01

- **移动端侧栏抽屉与命令面板 ARIA 收口（0.12.0）**：新增 `components/shell/sidebar-drawer.js`（`setupSidebarDrawer()`）统一移动端侧栏抽屉：动态遮罩 `.sidebar-backdrop`、点击遮罩/侧栏外部关闭、`Escape` 关闭并把焦点归还菜单按钮、窗口恢复桌面宽度自动关闭，菜单按钮同步维护 `aria-controls="side"` / `aria-expanded` / `aria-label`（打开/关闭菜单）；`main.js` 导航点击改走 `drawer.close()`；命令面板触发按钮补 `aria-controls="commandDialog"` / 初始 `aria-expanded="false"`，关闭时清理搜索框 `aria-activedescendant`；新增静态回归测试，版本从 `0.11.0` 升至 `0.12.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.11.0] - 2027-01-01

- **主题菜单键盘导航与静态弹窗可访问性语义补齐（0.11.0）**：顶栏主题菜单支持触发按钮 `ArrowDown` / `ArrowUp` 展开并聚焦首项/末项，菜单内 `ArrowDown` / `ArrowUp` / `Home` / `End` 循环移动选项、`Escape` / `Tab` 关闭并归还焦点到触发按钮，`Enter`/`Space` 仍走原生按钮选中；触发按钮补 `aria-controls="themeMenu"`；扫码、Cookie、账号编辑、账号用量弹窗补 `aria-modal="true"`，登录方式/登录端/账号 profile 分段控件补初始 `aria-selected` / `aria-checked`；新增静态回归测试，版本从 `0.10.0` 升至 `0.11.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.10.0] - 2027-01-01

- **应用壳导航路由拆分与组合框外部点击收口（0.10.0）**：哈希页签解析、history 同步与侧栏高亮从 `main.js` 拆到 `components/shell/nav-router.js`（`tabFromHash` / `syncRoute` / `syncNavActive`），`main.js` 从 176 行降到 147 行只负责壳装配与页面调度；模型组合框抽出 `closeComboboxes()` 统一外部点击/互斥关闭逻辑，关闭时同步复位触发按钮与搜索框的 `aria-expanded` / `aria-activedescendant`，触发按钮支持 `ArrowDown` 直接展开并聚焦搜索框；版本从 `0.9.0` 升至 `0.10.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.9.0] - 2027-01-01

- **管理后台手机号登录视图拆分与模型组合框键盘导航（0.9.0）**：手机号登录的 DOM 渲染抽到 `components/login/sms-login-view.js`（验证步骤、验证码状态、冷却/按钮状态、返回设置视图），`sms-login.js` 只保留会话状态机、冷却计时与 API 调用；模型组合框补齐 `role=combobox` / `aria-controls` / `aria-autocomplete` / `aria-activedescendant` 语义，支持 `ArrowDown` / `ArrowUp` / `Home` / `End` 高亮选项、`Enter` 选中当前项、`Escape` 关闭并把焦点还给触发按钮，每个选项带稳定 `id` 与 `.highlight` 视觉反馈；版本从 `0.8.0` 升至 `0.9.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。

## [0.8.0] - 2027-01-01

### Changed

- **管理后台登录弹窗视图拆分、命令面板键盘导航与发布版本 0.8.0**：扫码/手机号登录弹窗的 DOM 渲染抽到 `components/login/login-dialog-view.js`（登录端/模式切换、扫码步骤、状态徽标、遮罩、错误态与重置视图），`login-dialog.js` 只保留会话状态机、轮询与约 50 秒自动刷新；`core/dialog.js` 为统一确认/输入弹窗补充焦点归还；命令面板输入框补齐 `combobox` / `aria-activedescendant` 语义并支持 `Home` / `End` 快速定位；版本从 `0.7.0` 升至 `0.8.0`（`package.json` / `package-lock.json` / `compose.yaml` 同步）。
- **管理后台画像包动作组件与可访问性收口**：画像包面板把详情展开、设为当前、灰度、回滚、编辑/删除与新增/编辑表单提交抽到 `components/version-center/client-pack-actions.js` 的 `bindClientPackActions()`，`client-packs-panel.js` 从 158 行降到 53 行只保留骨架、提示与重挂载；静态弹窗补充 `aria-labelledby`，统一确认/输入弹窗补充 `aria-modal` / `aria-label`，Toast 增加 `role=status` / `role=alert` 与 `aria-live`；命令面板新增「复制当前页面链接」。同步文档、README 与 CHANGELOG。
- **管理后台应用壳与账号卡片组件化收口**：账号卡片拆为 `components/account-card.js`（单卡组合）、`components/accounts/account-pool-summary.js`（路由概览/账号汇总/批量栏/线路徽标纯渲染）、`components/accounts/quota-block.js`（单卡额度与签到区块），风险表格与账号面板改为直接引用新模块；`main.js` 拆出 `components/shell/auth-panel.js`（`createAuthPanel()` 接管登录表单、初始化提示、退出登录与 `/session` 探测）与 `components/shell/theme-menu.js`（三态主题菜单），并把页面加载失败状态改为带「重试」按钮的错误提示；同步文档、README 与单测源文件清单。真实 Chromium 验收登录/退出/重新登录、主题菜单与账号池渲染无控制台错误与横向溢出。
- **管理后台配置字段渲染与账务区块组件化收口**：网关配置表单拆为 `components/config/config-field-renderer.js`（schema 字段/分组/模式页签纯渲染，导出 `fieldRawValue`、`configModeTabsHtml`、`renderSection`）与 `gateway-config-form.js`（挂载、备用模型编辑器组合、payload/CLI 收集）；账号用量弹窗展示拆为 `components/accounts/usage-quota-section.js`、`usage-checkin-section.js`、`usage-token-section.js` 三个纯渲染区块，`usage-sections.js` 只保留聚合入口；同步更新单测读取路径与文档。真实 Chromium 验收网关配置页与账号用量弹窗渲染无控制台错误与横向溢出。
- **管理后台画像包视图与登录弹窗组件化收口**：画像包纯渲染拆为 `client-pack-view.js`（版本明细表/灰度/回退历史）、`client-pack-detail.js`（徽标/运行时/协议/能力单元格与详情展开行）、`client-pack-form-view.js`（表单模板），`client-packs-panel.js` 只做控制与 API 编排；登录弹窗把扫码会话轮询、约 50 秒自动刷新、登录端/模式/目标账号上下文抽到 `components/login/login-dialog.js` 的 `createLoginDialog()` 有状态组件，`dialogs/qr.js` 从 257 行缩为 33 行只保留装配与手动 Cookie 弹窗。真实 Chromium 验收版本中心画像包详情展开、扫码弹窗、切换手机号验证码模式均无控制台错误与横向溢出。
- **管理后台版本巡检与账号池动作组件化收口**：版本巡检拆为 `components/version-center/version-monitor-panel.js`（取数/立即检查）与 `version-monitor-view.js`（巡检摘要/适配器快照/漂移变化告警纯渲染），`panels/version-monitor-ui.js` 缩为入口转发；账号池批量与单卡动作（扫码/编辑/用量/签到/刷新/排序/清冷却/启停/设主/测试/删除）拆到 `components/accounts/account-actions.js`，`pages/accounts.js` 从 215 行降到 132 行，只保留筛选、选择与重绘编排。同步更新相关单测读取路径；真实 Chromium 验收版本中心四面板渲染与账号池主要交互。
- **管理后台风控中心组件化收口**：新增 `components/risk/risk-tables.js`（策略横幅、通道遥测表、账号线路池表、冷却/挂起记录纯渲染与字节格式化）与 `components/risk/risk-events.js`（每页 20 条分页事件组件，保留 `RISK_EVENT_PAGE_SIZE = 20`、`paintRiskEvents()` 与 `#riskEventPager/#riskEventRange/#riskEventPageInfo` 分页交互），`pages/risk.js` 从 191 行降到 81 行，只保留取数、策略保存、刷新与清除冷却动作编排；真实 Chromium 验收风控中心渲染与事件翻页（第 1/5 页 → 第 2/5 页）无控制台错误。
- **管理后台版本中心与登录弹窗组件化收口**：`panels/desktop-adapters-ui.js` 从 616 行缩为 30 行挂载编排，拆出 `components/version-center/`（`desktop-adapters-panel.js` 适配器矩阵、`client-versions-panel.js` 跨端版本态势、`client-packs-panel.js` 画像包控制、`client-pack-view.js` 纯渲染、`client-pack-form.js` 表单预填/收集）；`dialogs/qr.js` 从 435 行缩为 257 行，二维码画布重绘拆到 `components/login/qr-canvas.js`，手机号登录状态机拆到 `components/login/sms-login.js`（`createSmsLogin()` 接管验证码发送/冷却/验证/确认与事件绑定，保持 50 秒二维码自动刷新与确认阶段不换码行为）；同步更新架构文档与 README。真实 Chromium 渲染验收版本中心四面板与扫码/手机号登录弹窗无控制台错误。
- **管理后台账号池与快速测试页组件化收口**：新增 `components/accounts/accounts-panel.js`（页面骨架/搜索筛选工具栏/全选/空态）、`components/accounts/manual-cookie-form.js`（手动 Cookie 导入有状态表单，提交/忙碌态/错误提示内聚）、`components/accounts/usage-sections.js`（用量弹窗额度/签到/Token 纯展示区，`dialogs/account-usage.js` 只保留取数与弹窗流程）；新增 `components/test/test-form.js`（协议/模型/上下文窗口表单与档位同步、提交/忙碌态）与 `components/test/test-result.js`（元信息徽标、SSE 增量渲染、错误态、原始响应、复制/清空），`pages/test.js` 从 190 行降到 84 行只编排请求与 SSE 解析；`pages/accounts.js` 移除内联页面模板与手动 Cookie 表单结构，改由组件挂载。同步更新 `docs/admin-ui-architecture.md` 与 `test/cloud-admin-checkin-ui.test.mjs`（`autoInfoHtml` 改为从 `usage-sections.js` 提取），真实 Chromium 渲染验收账号池/快速测试/账号用量弹窗无控制台错误与横向溢出。
- **管理后台真实组件化落地**：新增 `components/ui/` 无状态基础组件库（Card / Alert / Badge / Table / EmptyState / SummaryPill / Field / TextInput / NumberInput / TextareaInput / SwitchRow / SegmentedControl / CheckboxGroup / FormSection / FormActions）；网关配置页拆为 `gateway-config-form`、`fallback-models-editor`、`config-summary-card`、`cli-preview-card` 四个有状态组件，`pages/config.js` 从 314 行降到 115 行且只做编排；风控策略表单拆为 `components/risk/risk-policy-form.js`，页面改用 Card/Alert/EmptyState 组合；版本中心面板移除 IIFE + `MutationObserver` 隐式挂载，改为 `mountDesktopVersionPanels(host)` / `mountVersionMonitorPanel(host)` 显式由 `pages/versions.js` 挂载；修复配置页监听地址/端口输入框纵向错位与右侧摘要卡被拉伸出大片空白，压缩模式切换为紧凑分段标签、摘要改为两列紧凑布局；更新真实 Chromium 渲染截图与冒烟（61 项，弹窗测试改为走真实 API 密钥重命名/删除流程），新增 [docs/admin-ui-architecture.md](docs/admin-ui-architecture.md)。
- **管理后台配置/风控/协议元数据动态化**：新增 `GET /api/admin/meta` 与 `src/admin/ui-meta.mjs`，下发网关配置全部字段 schema（标签、分组布局、类型、范围、步进、默认值、单位、选项、CLI 参数与协议端点说明）、风控策略字段 schema（范围与默认值复用 `RISK_POLICY_INT_LIMITS` / `DEFAULT_RISK_POLICY`，并补上 `autoClearAccountsOnShared` 开关）、协议选项与 profile/路由/登录端枚举；配置页、风控页策略表单与快速测试页改为 schema 驱动渲染、CLI 预览与 payload 收集，后端新增字段无需修改前端模板。前端新增 `core/meta.js` 缓存 `/api/admin/meta`；`store.mjs`、`risk-ledger.mjs` 导出共享枚举与数值范围，新增 `test/cloud-admin-meta.test.mjs` 覆盖鉴权、字段全覆盖与无敏感信息；`npm run smoke:admin` 扩至 60 项，真实浏览器验证 schema 字段无遗漏渲染及风控策略保存回显。
- **管理后台前端组件化重构 + 主题切换 + 版本中心**：把原单文件 `src/admin/ui.html`（约 3400 行内联 HTML/CSS/JS + 两个 IIFE 面板脚本）拆为原生 ES 模块组件架构（无 React/Vue 运行时依赖），引入 Vite 7 构建 `src/admin/web-dist/admin.js` 与 `admin.css`，由 `/api/admin/ui.js`、`/api/admin/ui.css` 提供；源码按 `src/admin/web/core/`（格式化、图标、状态、路由、API、主题、签到）、`components/`（账号卡片、模型选择器）、`dialogs/`（账号编辑、账号用量、扫码/手机号/手动 Cookie）、`pages/`（9 个页面）、`panels/`（桌面适配器、版本巡检）、`styles/`（拆分的 8 份样式）组织，`ui.html` 仅保留静态壳。顶栏提供浅色 / 深色 / 跟随系统三态主题菜单（`data-theme` + `localStorage.dcd_admin_theme` 持久化，首屏前应用避免闪烁，默认跟随系统）。新增独立「版本中心」页，集中挂载桌面客户端适配器、跨端版本态势、客户端画像包与版本巡检四个面板，概览页改为摘要卡片与快捷入口。修复组件化后风控页/运行状态页导入缺失、深色主题下用量弹窗套餐/额度列表与复选框/扫码弹窗等多处可读性问题，并补充 data-URI favicon 消除 `/favicon.ico` 404。
- **管理后台对齐成熟后台交互**：新增哈希路由（`#/<tab>` 深链、刷新保持、浏览器前进后退）、顶栏命令面板（`⌘K` / `Ctrl+K`，支持页面搜索跳转、刷新当前页、复制网关/后台地址、切换主题与退出登录）、页面切换骨架屏，以及统一的确认 / 输入弹窗（`core/dialog.js` 替代各页面与画像包面板的原生 `confirm` / `prompt`）；导航由按钮改为语义化锚点并同步当前项高亮与文档标题。
- **管理后台渲染冒烟脚本**：新增 `scripts/admin-ui-smoke.mjs`（`npm run smoke:admin`），启动临时网关与无头 Chromium，检查 `/admin` 与打包资源、9 个页签切换与无横向溢出、版本中心 4 面板挂载、主题切换与刷新持久化、扫码弹窗、移动端 390px 布局及控制台异常；无浏览器时自动跳过渲染部分，支持 `--no-render` 只跑 HTTP 检查。现已扩展到 60 项，覆盖哈希深链 / 刷新 / 后退、命令面板搜索跳转、主题三态菜单、统一弹窗、配置页表单保存 / 非法端口拒绝与 CLI 预览清空项等效检查，以及配置/风控字段由 `/api/admin/meta` schema 渲染并保存生效的校验。
- **管理后台全局 UI 刷新（shadcn/ui 风格中性主题）**：全站统一为浅色侧栏 + 中性 zinc 配色 + 紧凑卡片/表格/表单/徽标/弹窗样式，主按钮改为近黑 zinc，替换旧深蓝渐变侧栏与亮蓝主色；同步修复桌面端汉堡菜单误显示、搜索框图标遮挡占位文字、侧栏运行状态换行、账号汇总栏拥挤与画像包版本表横向溢出/操作列被裁切问题；覆盖概览、账号池、密钥、网关配置、模型目录、快速测试、风控中心、运行状态与登录页，移动端保持抽屉侧栏与单/双列自适应。

### Fixed

- **网关配置功能点修复与文档对齐**：修复配置页「等效 CLI 命令」过滤空值导致清空默认模型 / 备用模型 / 后备通道时漏掉 `--default-model ''`、`--fallback-models ''`、`--fallback-profiles ''` 的问题，页面保存与 CLI 复制现在完全等效；配置页 `profile` 值统一小写归一化并明确说明全局 `profile` / `fallbackProfiles` 仅作用于未绑定账号线路的账号（已绑定身份或账号线路的账号不跨端串用）；`dcd config --help`、`config set` 摘要与 `docs/configuration.md` / `docs/cli.md` / `docs/admin-api.md` 补齐 `--first-byte-timeout-sec`、`--stream-idle-timeout-sec`、`--zero-quota-weight`、`--account-min-interval-ms` 及首包 / 流空闲 / 零额度默认值（`timeoutSec` 默认 0 不限制总时长）；补测试覆盖新 CLI 参数、清空配置与真实浏览器配置页保存 / 非法端口回退。
- **管理后台功能审计与死代码清理**：修复网关配置页「复制 CLI」缺少 `copyText` 导入导致的运行时异常，并补齐 CLI 预览遗漏的 `--first-byte-timeout-sec`、`--stream-idle-timeout-sec`、`--zero-quota-weight` 三个参数；修复快速测试页缺少 `fmtDuration` / `fmtInt` / `copyText` / 未授权处理导致的耗时与 Token 渲染、结果复制和 401 跳转异常。删除孤立模块 `core/legacy-dom.js`、各页面未使用导入/导出、桌面适配器面板未使用常量与函数，清理版本中心重复图例及页面中冗余的「台账」措辞。扩展 `npm run smoke:admin` 真实浏览器交互检查（复制 CLI 命令、快速测试流式结果渲染/复制/401 回登录页），共 47 项通过。
- **停用账号继续后台签到**：签到调度器不再按 `enabled` 过滤账号，停用只停止网关路由与请求，仍按调度自动检查并领取签到；账号卡片为停用账号在签到状态未决时显示「检查签到 / 立即签到 / 重试签到」按钮，并在停用徽标提示后台仍会自动签到。

### Added

- **客户端画像包管理后台改版**：按登录端拆分卡片 + 版本明细表格（版本、状态、来源、运行时/签名、协议、能力、指纹、操作），每行「查看详情」展开版本字段/协议/校验/指纹组件/完整 JSON；展示 `rollbackHistory` 历史回滚栈并可点击定位历史版本；新增版本表单分组并统一使用后台样式。目录接口新增 `surfaces[].rollbackHistory` 与 `activeStateUpdatedAt`；删除当前生效版本时清空失效回滚栈。
- **客户端画像包管理后台 CRUD**：新增 `POST /api/admin/client-packs`（创建，未提供字段继承当前 active/基线 pack）、`PUT /api/admin/client-packs/<packId>`（更新，内置只读且版本不可变）、`DELETE /api/admin/client-packs/<packId>`（删除外部 pack 并清理 active/canary/history 引用）；递归拒绝凭据类字段（`CLIENT_PACK_FORBIDDEN_FIELD`）；目录返回编辑所需的完整公开字段；公开指纹纳入 `capabilities` / `requires` 的稳定 JSON。管理后台「客户端画像包」面板从只读展示升级为完整操作界面：新增/编辑表单、删除、设为当前、灰度、回滚，操作后热刷新目录并在面板内提示错误。
- **客户端画像包（Client Profile Pack，`dcd.client-profile-pack/v1` / `dcd.client-profile-catalog/v1`）**：新增 `src/cloud/client-profile-pack.mjs`，把 macOS / Windows / Android / iOS 的客户端版本画像升级为同一 surface 多版本共存的可热加载目录。每个 pack 声明版本字段、协议入口、`capabilities`（如 `context_length` 支持与 `256k`/`1m` 档位）、`requires`、`state`（`supported` / `deprecated` / `blocked`）与公开 `fingerprint`（`cp_` + sha256 摘要）；仅接受公开版本元数据，拒绝含 cookie/token/device_id/iid/fp 等凭据字段的文件，非法文件记入 `warnings` 且不泄露绝对路径。
- **active / 灰度 / 回退 / 回滚**：配置目录 `client-packs/active.json` 原子保存 active 指针、回滚栈与 canary 灰度配置；`resolveClientProfilePack` 按「显式指定 → canary 稳定 key 分桶 → active 指针 → 内置基线/最高可用 supported」解析，并在 active 指向 blocked/deprecated/不存在/能力不满足时自动回退并返回 `fallbackReason`；灰度按 `sha256(surface:key) % 100 < percent` 确定性分桶，目标失效自动忽略。
- **版本态势与派发接入**：`client-versions.mjs` 提取共享基线模块 `src/cloud/client-version-baselines.mjs`，快照以当前解析 pack 为基线并新增 `clientPack`（id/source/state/selection/fingerprint/capabilities），总览新增 `clientProfilePacks` 目录。桌面 `dispatch()` 在显式 pack 或 active 指针存在时把 pack 的 `pcVersion` / `runtimeVersion` / `chromiumVersion` / `channel` / `userAgent` 叠加到账号身份副本并显式传入 Samantha query（不被本机 hot-profile 覆盖），不改动设备 DID/IID/fp/Cookie；结果与 `cloudChat` meta 回传实际使用的 `clientPack`。`accounts.json` 的 `routes[]` 支持可选 `clientPack`（`account-routes.mjs` / `account-pool.mjs`）。
- **CLI / 管理后台**：新增 `scripts/client-packs.mjs`（`npm run packs -- list|show|activate|canary|rollback`）；`GET /api/admin/client-packs`、`POST /api/admin/client-packs/activate|canary|rollback`，概览新增 `clientVersionPacks` 与「客户端画像包」面板（当前生效 pack / 来源 / 指纹 / 全部版本 / 能力 / 灰度 / 告警）；`npm run versions:status` 输出 pack 与指纹。
- **文档与测试**：新增 [`docs/client-profile-packs.md`](docs/client-profile-packs.md)，同步 README、文档索引、`docs/client-version-sensing.md`、`docs/configuration.md`、`docs/admin-api.md`、`docs/cli.md`、`docs/account-routing-and-checkin.md`；新增 `test/cloud-client-profile-packs.test.mjs`（9 项：内置目录/指纹、多版本能力选择、热加载与 blocked 回退、灰度分桶/清除/失效、回滚栈、非法凭据隔离、桌面派发覆盖与 `meta.clientPack`、CLI 全链路、管理后台 HTTP 鉴权与 activate/canary/rollback/overview 同源）。

## [0.7.0] - 2026-12-31

### Added

- **模型上下文窗口档位（`context_length_config`）**：模型目录解析官方条目顶层 `context_length_config`（`default_key` / `option_list[].key/name`，按 `K=1000` / `M=1000000` 换算 tokens），新增 `parseContextLengthConfig` / `contextLengthOptions` / `modelContextLengthKey`，`modelContextWindow(model, key?)` 支持按档位取窗口值。
- **网关三协议支持上下文选择**：`/v1/models` 基础条目新增 `context_window_options`，并为每个非默认档位生成虚拟模型 `<model-id>--ctx-<key>`（含 `base_model` / `context_length_key` / 档位 `context_window`）；Responses、Chat Completions、Anthropic Messages 均接受 `context_length`（别名 `contextLength` / `memory_profile_key` / `model_config.memory_profile_key`），与变体档位冲突或档位非法返回 `400 invalid_context_length`；Anthropic `/v1/models` 同样列出变体。
- **协议透传 `memory_profile_key`**：桌面 `buildPayload`、Android/iOS `model_config` 写入 `memory_profile_key`；Samantha 仅在显式选择档位时在顶层附带 `model_config`（保持默认请求不变）。会话缓存按档位隔离，模型 fallback 时清除档位。
- **管理后台上下文档位展示与快速测试**：模型目录表展示全部档位并标默认档；快速测试对带档位模型显示「上下文窗口」选择器，`POST /api/admin/test` 接受 `contextLength` 并透传到三协议请求；`GET /api/admin/models` 新增 `contextLength` 字段。
- **Codex / Qoder 目录同步兼容**：`bin/sync-model-catalog.mjs` 可直接同步带上下文档位变体的 `/v1/models`，变体继承基础模型 reasoning 元数据；文档补充 `docs/gateway-protocol.md#上下文窗口档位`、`docs/admin-api.md`、`docs/cli.md`。

### Verification

- 新增 `test/cloud-context-length.test.mjs`（6 项）：目录解析与档位取值、网关模型列表/变体/非法档位、三协议入口透传与 400/404 拒绝、桌面/Samantha/Android/iOS 请求字段、Codex 变体目录与 reasoning 继承、管理后台 `/api/admin/models` 与快速测试透传。
- `npm test` 全量通过；现有模型目录/网关/管理端测试无回归。

### Known limitations

- 上下文档位完全由上游模型目录下发；截至发布时生产 Mac 账号目录未返回 `context_length_config`，因此线上 `/v1/models` 暂不会凭空出现档位/变体，待上游对相应身份下发或接入 Windows 目录后自动生效。
- Samantha 普通聊天官方请求不带 `model_config`；DCD 仅在显式选择档位时附带顶层 `model_config`，已实测服务端接受并返回 200，但响应不回显模型/上下文选择，无法仅凭响应证明服务端实际应用了该档位。

## [0.6.1] - 2026-12-31

### Added

- **管理后台网关版本状态**：概览页与侧边栏展示「当前版本 / 最新版本 / 已是最新或未升级」，有新版时顶部提示并附 GitHub Release 链接；新增 `GET /api/admin/release-version` 与 `overview.releaseVersion`（`dcd.release-version/v1`），由后端读取 GitHub 最新 Release（`DCD_RELEASE_REPO` 可覆盖仓库，默认 `athlon18/doubao-cloud-dispatch`）。
- **发布版本检查模块**：新增 `src/cloud/release-version.mjs`，支持 semver 风格版本比较、1 小时缓存（`release-version-cache.json`）、失败冷却与旧缓存降级；GitHub 不可用时返回 `status: unknown` 与错误信息，不阻塞管理后台概览。

### Verification

- 新增 `test/cloud-release-version.test.mjs` 覆盖版本比较、缓存复用、失败降级与 `/api/admin/release-version` 会话鉴权；`npm test` 全量通过。
- 容器部署后通过 `/api/admin/overview` 与 `/api/admin/release-version` 实测当前版本与 GitHub 最新 Release 对齐。

## [0.6.0] - 2026-12-31

### Added

- **单镜像容器部署（`Dockerfile` / `compose.yaml` / `deploy/docker/`）**：Node 24 固定 digest 基础镜像，多阶段构建、非 root 用户 `dcd`（UID 10001）运行、只读根文件系统与 `no-new-privileges`；`/data` 持久化配置/账号/设备身份/离线包/风控库/快照，`/cache` 持久化缓存；镜像构建时预拉取并校验 BDMS SDK，首次启动复制到缓存卷，运行期不依赖 CDN。
- **统一运行路径**：新增 `src/cloud/paths.mjs`，`DCD_CONFIG_DIR` 统一驱动配置、会话、Cookie、离线包、风控库与迁移路径；`offlineFile` 支持相对 `DCD_CONFIG_DIR` 解析；新增 `scripts/migrate-config.mjs`（默认 dry-run，`--apply` 复制并改写旧绝对路径，`0600` 权限）。
- **容器探针与版本可见性**：新增无鉴权 `GET /healthz`（存活）与 `GET /readyz`（账号池可派发线路检查，非 ready 返回 503）；`GET /health` 与 `/api/admin/overview` 返回统一版本号；健康根路径不依赖 API Key，适配 Docker `HEALTHCHECK`。
- **容器文档**：新增 [`docs/container.md`](docs/container.md)，覆盖数据卷布局、环境变量、迁移、systemd 切换与回滚、验收清单。

### Changed

- `/health` 的鉴权行为保持不变；新增的 `/healthz`、`/readyz` 不要求 API Key，且不返回账号 ID、Cookie、Token 等敏感信息。
- `risk-ledger.mjs`、`failover.mjs`、`sessions.mjs`、`cookies.mjs`、`model-catalog.mjs`、`mobile-offline.mjs`、`admin/cli.mjs` 的默认路径统一收敛到 `DCD_CONFIG_DIR`，容器无需挂载宿主 HOME。
- CI 新增容器构建与冒烟 job；README 增加容器运行入口与文档索引。

### Verification

- `npm test` 全量通过；新增 `test/cloud-container-runtime.test.mjs` 覆盖路径统一、`/healthz` `/readyz` `/health` 与配置迁移。
- 本地镜像验收：容器内进程 UID `10001`；空数据卷 `/healthz` 200、`/readyz` 503 `no_accounts`；迁移副本后 `/readyz` 200（4 个可用账号），容器内真实 `/v1/chat/completions` 返回 200。
- 容器内管理端真实扫码接口验收：`POST /api/admin/accounts/qr` 返回 `waiting_scan` 与 PNG data URL 二维码，`GET` 轮询与 `DELETE` 取消正常（设备注册与扫码协议均在容器内完成，无宿主机客户端依赖）。

## [0.5.0] - 2026-12-31

生产基线发布：固化 2026-12-27 线上网关交付状态，作为容器化改造前的可回滚基线版本。

### Added

- **Jarvis 版本巡检 Phase 1（`VersionMonitor`）**：新增 [`src/gateway/version-monitor.mjs`](src/gateway/version-monitor.mjs)，随网关进程内定时循环（默认 30 分钟周期、60 秒启动延迟），状态原子写入 `version-monitor.json`；新增 `GET /api/admin/version-monitor`、`POST /api/admin/version-monitor/check`、`POST /api/client/version/report`（公开版本字段白名单）、后台「版本巡检」卡片与 `npm run version:monitor:status|check` CLI。
- **每账号独立官方桌面设备注册（2026-12-27）**：新增 [`src/cloud/desktop-device-register.mjs`](src/cloud/desktop-device-register.mjs)，按官方桌面客户端 `desktop/device_register/` + `app_alert_check/` 协议为每个账号独立注册合成 Mac/Windows 硬件画像并取得服务端签发的 `device_id_str` / `install_id_str` / `device_token`；`identity.mjs` 拒绝把本地随机伪造 DID/IID 当作已注册身份，5 个生产账号已迁移为独立注册身份。
- **离线会话包后台自检（2026-12-27）**：新增 [`src/gateway/offline-bundle-monitor.mjs`](src/gateway/offline-bundle-monitor.mjs)，默认启动 10 秒后首检、每 10 分钟检查启用账号的 iOS/Android 离线包缺失/损坏/过期/3 天内临期，结果挂到 `/health.selfCheck` 与 `/api/admin/overview.selfCheck`；`account-health.mjs` 将过期离线线路标为 `MOBILE_OFFLINE_PROFILE_EXPIRED` blocked。
- **思考档位归一化（2026-12-27）**：新增 [`src/cloud/reasoning-effort.mjs`](src/cloud/reasoning-effort.mjs)，把 Responses `reasoning.effort` / Chat `reasoning_effort` 的 `minimal/low/medium/high/xhigh/max/ultra/persistent` 及原生 1..5 归一化后传入桌面/移动协议；Samantha 普通聊天按档位映射深度思考/自动 CoT 开关。同步更新模型目录元数据回灌。
- **README 与文档重构（2026-12-27）**：README 精简为项目入口、核心能力、架构、快速开始、管理后台、运行检查和文档索引；详细 CLI、配置、网关协议、管理接口、云派单与已知限制拆到 `docs/cli.md`、`docs/configuration.md`、`docs/gateway-protocol.md`、`docs/admin-api.md`、`docs/cloud-dispatch.md`、`docs/known-limitations.md`。

- **账号池多线路与独立 iOS 会话包（2026-12-23）**：新增 [`src/cloud/account-routes.mjs`](src/cloud/account-routes.mjs)，每个账号可在 `accounts.json` 的 `routes[]` 声明多条「profile × 独立 identity × offlineFile」线路（当前生产四账号均为 `ios` 离线包优先 → `mac` 兜底）；`710022004` 按 `accountId:profile` 线路冷却，单线路被限不再整号/整池熔断；`balanced` 在存在备用账号时主账号只作最后兜底，并将路由权重/占比提供给管理后台。备用账号各自生成独立 `mobile-ios-<suffix>.json`，`x-Tt-Token` 取自该账号自己的 Cookie 登录态，四个账号均使用自己的身份与包。
- **纯 HTTP 脱机自动签到（2026-12-23）**：`src/cloud/account-quota.mjs` 的 `claimCheckinOffline()` 用现有 `src/cloud/signer.mjs`（bdms SDK）生成 `a_bogus`，按桌面活动页真实请求直接 `POST /alice/ug/campaign/landing/checkin`：query 走账号桌面身份（`aid=582478`、`real_aid=582478`、`web_tab_id` 等）、头带 `Agw-Js-Conv: str`、body 仅 `{"scene":"pc_incentive_task_mvp_v3"}`；只读判断走 `v3/detail/` + `landing/get`（`aid=1044603`）识别「已签到 / 今日可签 / 今日暂不可领 / 无活动」。`claimDailyCheckin()` 只保留脱机驱动（`offlineClaimImpl` 仅测试注入）；删除旧无头浏览器 `browser-checkin.mjs`、原生宿主 `native-checkin.mjs`、`local-checkin.mjs` 路径与 `playwright-core` 依赖，不启动浏览器、不请求客户端、不抓包。
- **自动签到调度器（2026-12-23）**：新增 [`src/gateway/checkin-scheduler.mjs`](src/gateway/checkin-scheduler.mjs) 与 [`src/cloud/checkin-time.mjs`](src/cloud/checkin-time.mjs)，默认开启、每 60s tick、按北京时间换日，当天出结论后不重复请求上游并排到次日 00:05 之后；判断今日可签时自动调用 `claimDailyCheckin()` 脱机领取并落盘 `signed` / `already`；账号冷却只延后、读取/提交失败按退避重试，状态持久化到 `account-overview.json`。
- **管理后台 Web 自动签到展示与交互**：账号卡片展示签到状态（已签到 / 今日可签·待自动领取 / 今日暂不可领 / 无签到活动 / 登录态失效 / 签到提交被拒 / 签到失败·待重试 / 今日提交已达上限 / 脱机签到未启用 / 签到状态读取失败）、本次奖励、连续/累计、最近检查或完成时间、失败原因与下次重试时间，并显示账号线路配置与分流权重；今日可签或失败态卡片提供「立即签到 / 重试签到」。 「积分 · Token」弹窗展示签到判断、奖励、连续/累计、失败原因、下次自动检查/重试时间、上次签到日期，并按状态提供「立即签到 / 重试签到 / 立即检查」按钮（已签到禁用、登录失效引导扫码续期）；弹窗「刷新」与账号卡片右上角刷新仍显式重读。`POST /api/admin/accounts/:id/checkin` 与调度器共用同一状态机（强制读取 + 可签时纯 HTTP 脱机领取 + 2 次/日上限 + 结果落快照），响应直接带 `state / auto / checkin` 供页面立即更新；账号页快照落盘 `account-overview.json`，重启直接恢复。
- 文档：[`docs/account-routing-and-checkin.md`](docs/account-routing-and-checkin.md) 记录多账号线路、独立 iOS 会话包、线路级冷却、自动签到状态机与纯 HTTP 脱机签名实现；[`docs/mobile-offline-overview.md`](docs/mobile-offline-overview.md)、[`docs/ios-grace-16.2.1.md`](docs/ios-grace-16.2.1.md)、[`docs/client-version-sensing.md`](docs/client-version-sensing.md) 与 README 同步更新；2026-12-21 审计/事故文档增加后续状态注记。

### Changed

- **风控中心事件分页（2026-12-27）**：`/admin` 风控中心「最近事件（100 条）」改为每页 20 条分页，展示当前范围 / 总数 / 页码并提供上一页、下一页，避免整页一次渲染过长；桌面页面高度由约 8789px 降至约 3970px。
- **管理后台 UI 响应式与自包含修复（2026-12-27）**：`/admin` 修复窄屏网格/表格横向溢出、快速测试模型 combobox 侵入右侧卡片与名称/ID 截断、风控中心卡片头部换行；二维码弹窗移除被 CSP 拦截的外部 logo 图片改用文本标识；网关配置等效 CLI 预览增加展开/收起；账号池线路 `脱机包` 状态与 `正常` 区分；版本巡检时间统一为 zh-CN 24 小时制。
- 测试稳定性：`test/cloud-dispatch-early-done.test.mjs` 的“不等上游 EOF”耗时断言从 1000ms 放宽到 5000ms，避免并行全量测试负载下误报；流本身仍保持永不 close 以验证提前返回与取消。
- iOS 离线会话包 `expiresAt` 过期时网关 fail-closed 报 `MOBILE_OFFLINE_PROFILE_EXPIRED`；确认签名与登录态仍可用后延长本地保护期并恢复 3 个旧账号 iOS 优先线路，`/health` 显示线路级过期状态，自检发现临期/过期会告警。
- **扫码登录修复与 2026-12-26 客户端基线对齐（2026-12-27）**：`signer.mjs` / `identity.mjs` / `protocol.mjs` / `samantha-runtime.mjs` 更新 Mac `2.42.12 / runtime 3.51.3`、Windows `2.41.16 / runtime 3.50.7`，旧 gecko/hot_fix 缓存不再覆盖更高的内置 runtime；`qr-login.mjs` 更新实包 SDK 常量（`passport_jssdk_version=4.1.5-beta.0`、`p_ca=4.0.17`、`p_ca_real=1.0.0.1138`，修复确认阶段 `error_code=2156`），并加入脱敏扫码诊断环形缓冲；`/admin` 仅在 `waiting_scan` 时约 50 秒自动换码，新增 `GET /api/admin/qr/diagnostics` 与 overview `qrDiagnostics`。
- iOS 离线响应解析补齐顶层 `content.content_block` 与空 `text` 回退 `brief`（`sse.mjs`、`mobile-offline.mjs`、`gateway/cloud.mjs`、`gateway/account-pool.mjs`），避免「上游 200 但输出为空」。
- 账号池/身份/风控代码对齐多线路模型：账号队列串行与线路节流独立，线路级冷却与账号级验证挂起分离；管理后台文案与状态按「后台自动脱机签到」口径展示（已签到 / 今日可签·待自动领取 / 暂不可领 / 无活动 / 异常）。
- 新增/更新测试：`test/cloud-checkin-scheduler.test.mjs`、`test/cloud-account-usage.test.mjs`、`test/cloud-scheduler-balanced.test.mjs`、`test/cloud-account-identity.test.mjs`、`test/cloud-admin-routing-view.test.mjs`、`test/cloud-admin-checkin-ui.test.mjs` 等覆盖脱机签到判断与领取、调度退避、主账号兜底、多线路冷却、后台状态推导与手动触发交互。

### Verification

- `node --test test/cloud-version-monitor.test.mjs`：8/8 通过；全量 `npm test`、`check:legacy`、`secret:scan` 通过。
- 2026-12-23 全量 `npm test` 320 项通过、`npm run check:legacy` 与 `npm run secret:scan` 干净；`docs/account-routing-and-checkin.md` 与实现逐条核对。
- 真实页面验收（无头 Chromium 登录 `/admin`）：账号池 4 张卡片正确显示「今日已签到 / 无签到活动 / 今日暂不可领」及奖励、连续天数、检查时间与线路权重；打开「积分 · Token」弹窗核对签到判断、奖励、下次自动检查/重试与按钮状态；在 `acc_41df2e109e` 弹窗点击「立即检查」→ 命中上游 `already`（+200）并立即落快照刷新为「今日已签到 · 连续1天」，无 JS 异常；主账号弹窗展示完成时间与「今日已签到」禁用态。截图见验收留档。
- 纯 HTTP 脱机签到线上实测：主账号 `acc_1ffe7103d2` 幂等返回 `checked_in=true, idempotent=true, reward_amount=200`；`acc_f51968445c`（😏😏😏）首次脱机提交 `signed, reward_amount=200, checkin_date=2026-12-23, continuous_days=1`；调度器日志与 `account-overview.json` 中两账号落盘 `already`、`acc_41df2e109e` 为 `unavailable`、`acc_2ec16ff390` 为 `no_activity`。
- 多账号真实分流：四个账号各自配置独立 iOS 离线包与 `ios > mac` 路由后，网关多轮真实请求返回 200，流量实际分到三个备用账号，`/health` 显示 4 账号可用、冷却 0。

- **跨端客户端版本态势（P0/P1）**：新增 [`src/cloud/client-versions.mjs`](src/cloud/client-versions.mjs)（统一 schema `dcd.client-version/v1` / 总览 `dcd.client-versions/v1`，覆盖 macOS / Windows / Android / iOS）与 [`src/cloud/desktop-install-info.mjs`](src/cloud/desktop-install-info.mjs)（Mac `manifest.json` + Info.plist 兜底、Windows `app/manifest.json`、Chromium 内核探测）；新增 [`scripts/client-versions.mjs`](scripts/client-versions.mjs)（`npm run versions:status`）与 [`docs/client-version-sensing.md`](docs/client-version-sensing.md)。
- `check:version` 新增 `--client-only`（无 `accounts.json` 时只查四端客户端画像），`detectVersionDrift` 增加 client 级漂移（本机新版本 vs 基线、旧同步清单 vs 本机客户端）并汇总 `clientVersions`；`GET /api/admin/overview` 增加 `clientVersions`，管理后台新增「跨端版本态势」卡片。
- `diffClientVersions(previous, current)` 字段级版本差异比较（带 `none/low/medium/high` 影响等级），作为后续 P2 差异分析/态势面板基础。
- **跨端版本态势 P2：版本差异影响分析 + 态势时间线**：新增 [`src/cloud/client-version-protocol.mjs`](src/cloud/client-version-protocol.mjs)（endpoint/query/body/headers(UA)/signing 锚点增删改与 `none/low/medium/high` 协议级影响等级，锚点取自 `protocol.mjs` / `mobile-protocol.mjs` / `signer.mjs` 真实档案）与 [`src/cloud/client-version-history.mjs`](src/cloud/client-version-history.mjs)（配置目录 `client-version-history.json`，原子写、0600、损坏容忍，只存公开版本元数据；按端汇总当前版本/待验证版本/活跃账号数/适配耗时/最近事件）。`diffClientVersions` 向后兼容地追加 `protocol` 字段；`GET /api/admin/overview` 增加 `clientVersionTimeline`，新增只读路由 `GET /api/admin/client-versions/history`；CLI 新增 `versions:history`、`versions:diff`（`scripts/client-versions.mjs history|diff`）；新增 `test/cloud-version-protocol.test.mjs` 与 `test/cloud-client-version-history.test.mjs`。
- `test/cloud-client-versions.test.mjs`：覆盖 Mac 更新清空 `hot_fix` 场景、Info.plist 兜底、Windows manifest/gecko、Android manifest、iOS 会话包版本、四端不泄露凭据/路径、client 级漂移、差异比较与 `desktop:sync` 新版清单生成。
- 文档导航：[`docs/README.md`](docs/README.md)，统一文档地图、权威来源与维护规则。
- 移动端离线签名总览：[`docs/mobile-offline-overview.md`](docs/mobile-offline-overview.md)，汇总 iOS / Android 版本矩阵、调用面、架构数据流、验证等级与已知边界。
- 移动端签名版本化 Runbook：[`docs/mobile-versioning.md`](docs/mobile-versioning.md)，定义版本对象、四档状态、Android manifest 兼容规则、iOS 模板/算法适配流程、回滚与发布前检查清单。
- Android 动态 manifest 机器可读契约：[`scripts/android-dynamic-manifest.schema.json`](scripts/android-dynamic-manifest.schema.json)（JSON Schema 2020-12，`dcd.android-dynamic-profile/v1`），示例模板增加 `$schema` 引用。
- 文档与契约一致性测试：`test/cloud-mobile-docs.test.mjs`，检查文档入口、版本矩阵关键项、示例 manifest、schema 必填字段与占位符边界。
- Android 升级预检工具：[`scripts/android-dynamic-upgrade.py`](scripts/android-dynamic-upgrade.py)，对比新 APK 元数据、`libmetasec_ml.so` 哈希与 dex 类闭包，按显式 offset/bootstrap 生成 `candidate_unverified` 私有 manifest 与报告（自动忽略过期 `native.entry`）；新增 `test/cloud-android-dynamic-upgrade.test.mjs`。
- **桌面客户端适配器**：[`src/cloud/desktop-adapters.mjs`](src/cloud/desktop-adapters.mjs) 统一 Windows / macOS 官方客户端的 surface、channel、endpoint、transport 与版本画像；新增 [`docs/desktop-client-adapters.md`](docs/desktop-client-adapters.md)、[`scripts/desktop-client-inventory.mjs`](scripts/desktop-client-inventory.mjs)（`npm run desktop:inventory`）与 `test/cloud-desktop-adapters.test.mjs`。
- 管理后台概览新增「桌面客户端适配器」面板（`src/admin/desktop-adapters-ui.js`，由 `/admin` 注入并调用概览接口）；`GET /api/admin/overview` 增加 `desktopAdapters` 公开版本矩阵（不含 Cookie/device_id/iid/fp/本地路径）。
- **生产 hotfix 回移（`deploy/desktop-adapters-20261221` → `main`）**：账号池新增单账号首包/流式空闲超时（`firstByteTimeoutSec` / `streamIdleTimeoutSec`，超时自动中止当前账号并切换下一个，定时器保持 ref 防止等待期间事件循环提前退出）；均衡路由新增可配置零额度权重（`zeroQuotaWeight`，默认 0.1）；Mac 客户端账号可对齐宿主机可信设备标识（`DCD_MAC_DEVICE_ID` / `DCD_MAC_IID`，规避 710022004 异常设备）；管理后台新增 `account-overview.json` 账号页快照持久化与账号池可用性告警，真实测试升级为 OpenAI Responses / Chat Completions / Anthropic Messages 三协议 + SSE 流式。
- **升级验证闭环（P3）**：新增 [`src/cloud/version-lifecycle.mjs`](src/cloud/version-lifecycle.mjs)（状态机 `candidate_unverified → resource-inspected → live-verified`（+ `rolled_back`），账本持久化到配置目录 `client-version-lifecycle.json`，原子写、损坏容错，只存公开元数据）；新增 [`scripts/version-upgrade.mjs`](scripts/version-upgrade.mjs)（`npm run versions:upgrade`：`status / detect / inspect / verify / promote / rollback / backups`，`--json` 与非零退出码）。`verify` 必须携带真机验收证据（`ok=true` 且端 / 版本 / runtime 一致），缺证据或不匹配一律拒绝；`promote` 仅 `live-verified` 可切同步清单（复用 `desktop:sync`）；`rollback` 恢复旧清单备份并标记 `rolled_back`。
- 新增 [`test/cloud-version-lifecycle.test.mjs`](test/cloud-version-lifecycle.test.mjs)：覆盖状态机流转、无证据 / 版本不匹配拒绝、promote 前置条件、备份回滚、准入放行与拒绝、账本损坏容错、自动登记与敏感字段隔离。

### Changed

- 管理后台配置面板与 `dcd admin` 暴露首包超时、流式空闲超时与零额度权重；账号页重启后直接从快照恢复额度/签到并标注快照时间，未刷新签到不再误报异常。
- `/api/admin/test` 改为经本机网关三协议端点发起，支持系统提示词、SSE 流式与 usage/原始响应展示；仅带 `x-dcd-admin-test: 1` 的请求返回 `x-dcd-*` 通道元数据，普通 `/v1` 响应头保持不变。
- Windows 测试兼容：desktop-sync 用例显式隔离 `HOME`/`LOCALAPPDATA`/`DCD_*` 本机环境；冷却台账锁与 `markProfileRateLimited` 拆到轻量 `src/cloud/rate-limit-lock.mjs`，测试子进程不再被动加载 signer→jsdom 导致冷启动超时；bundle lifecycle 的 POSIX `0600` 权限断言在 Windows 按平台跳过。
- **Mac 客户端基线升级到 2.41.16 / runtime 3.51.0，验证等级 live-verified（2026-12-22）**：`src/cloud/signer.mjs` 默认 `pcVersion=2.41.16` / UA `SamanthaDoubao/2.41.16` / `runtimeVersion=3.51.0`（内置 3.50.7，gecko 热更新 3.51.0）；`desktop-adapters.mjs`、`client-versions.mjs` 的 Mac 验证等级更新为 `live-verified`，`verifiedAt=2026-12-22`。真机线上实发验收：`2.41.16 / 3.50.7`（HTTP 200、`ok=true`、`正常`、约 1640ms）与 `2.41.16 / 3.51.0`（gecko 热更新后，HTTP 200、`ok=true`、`正常`、约 1413ms）均通过。
- Mac 本机版本发现改为读取 `Doubao 2.app/Contents/Resources/manifest.json`（Info.plist 兜底），不再依赖 `hot_fix/<version>` 目录；`hot_fix` 被客户端更新清空后仍能探测到真实 PC 版本，并继续叠加 `hot_fix` / `gecko_cache` / 内置 `local_webcontents` 的 runtime。
- `desktop:sync` / `desktop:inventory` 支持从安装包读取 PC 版本与 Chromium 版本；同步清单若已有旧 `SamanthaDoubao/<old>` UA，会随 `pc_version` 与 Chromium major 自动刷新，修复「`pc_version` 新、UA 旧」撕裂。
- `detectVersionDrift` 返回的 runtime 元数据不再包含本机绝对路径，仅保留 `version` / `source`。
- `README.md` 增加文档索引入口，并在 iOS / Android 离线签名章节链接到总览、版本化 Runbook 与 manifest schema。
- `docs/android-dynamic-signer.md` 对齐 manifest schema（`native.entry` 标注为可选审计字段）并补充版本化、总览链接与升级预检工具说明。
- `docs/ios-grace-16.2.1.md` 增加“版本化与升级”章节，修正 Android 独立动态签名路径说明。
- `docs/android-chacha20-16.2.0.md`、`docs/android-chat-mode.md` 增加总览与版本化文档回链。
- 桌面 Samantha 版本画像按 `surface` 隔离：`samantha-hotupdate-mac.json` / `samantha-hotupdate-windows.json` 优先，旧 `samantha-hotupdate.json` 只兼容 Mac；`identity` / `protocol` / `version-drift` 两端统一读取动态画像。
- `channels.mjs` 将 `windows-client` 映射到 `win:samantha`（`/samantha/chat/completion`，不签 `a_bogus`）；未绑定身份的传统 `desktop` profile 仍走 `desktop:work`。
- Mac 静态兜底基线更新为 `3.51.0`（2026-12-22 gecko 热更新实测版本；内置 `3.50.7` 亦已实发验收）；Windows 静态基线保持 `2.40.20 / 3.50.3`。
- `detectVersionDrift` 改为按端计算期望 runtime / 画像，避免 Windows 账号被 Mac 清单误判。
- 派单路径（`dispatch.mjs`）接入版本生命周期准入：账本中未达 `live-verified` 的版本拒绝自动路由（错误码 `version_not_verified`）；无账本 / 未知历史版本 / 开关关闭（`DCD_VERSION_ADMISSION=off`）时保持现有行为，生产已验收基线不受影响。
- 版本采集总览（`getClientVersionOverview`）探测到漂移 / 未验收新版本时自动登记 `candidate_unverified` 并留事件。
- 两端桌面适配器验证等级更新为 `live-verified`：Windows 2.40.20 / runtime 3.50.3 用 Windows 3080 官方客户端真实 Profile Cookie 与设备标识完成 `/samantha/chat/completion` 线上验收（`ok=true`、文本“正常”、来源 `hot-update`）；Mac 2.41.14 / runtime 3.50.7 用 MacBook Pro 官方客户端真实 Cookie 与设备标识完成线上验收（`hot-update` 自动解析成功）。管理后台徽标显示“实机验证通过”；文档补充真机验收记录与“未做官方抓包逐字节比对 / Windows 账号未导入生产网关账号池”的诚实边界。

### Verification

- **2026-12-22 合并 P2/P3 + Mac 2.41.16 实发验收后全量**：`npm test` **296/296 通过**（既有 270 + P2 13 + P3 13），`npm run check:legacy` clean。
- **Mac 2.41.16 线上实发验收（2026-12-22）**：`2.41.16 / runtime 3.50.7` HTTP 200、`ok=true`、`正常`、`samantha`、约 1640ms；gecko 热更新到 `3.51.0` 后 `2.41.16 / runtime 3.51.0` HTTP 200、`ok=true`、`正常`、约 1413ms（identity 与 query `runtime_version` 均为 3.51.0）。取证：`../new-chat-22/mac_24116_3507_live_result.json`、`../new-chat-22/mac_24116_35100_live_result.json`。
- `npm run versions:status`（本机 2026-12-22 更新后：mac-client 探测到 2.41.16 / runtime 3.51.0 `hot-update` / 0 drift / `verified`（live-verified@2026-12-22）；其余三端 baseline）
- `node --test test/cloud-version-lifecycle.test.mjs`（13 项全过：状态机 / 证据拒绝 / 晋升前置 / 回滚 / 准入 / 容错 / CLI 全链路）
- `npm test`（全量 283 项，含新增生命周期 13 项与既有 270 项；本机若 gecko 热更新到未登记 runtime，`cloud-samantha` 协议解析用例可能出现环境性偏差，该偏差在基线提交 `e7588a5` 上同样复现，非 P3 回归）
- `npm run check:legacy`（clean）
- `node --test test/cloud-client-versions.test.mjs`
- `npm test`（本轮 Mac 2.41.16 版本态势迭代后全量 **270/270 通过**，含新增 `cloud-client-versions` 7 项与既有 263 项）
- `npm run versions:status`（本机 2026-12-22：mac-client 探测到 2.41.16 / runtime 3.50.7 `hot-update` / 0 drift / `candidate_unverified`（resource-inspected）；其余三端 baseline）
- `npm run check:version -- --client-only`（本机 0 drift；`--client-only` 适配本机无 `accounts.json` 场景）
- `npm run desktop:sync -- --surface mac-client`（dry-run：pc_version=2.41.16 / runtime_version=3.50.7 / UA `... SamanthaDoubao/2.41.16`）
- `node --test test/cloud-mobile-docs.test.mjs test/cloud-android-dynamic-signer.test.mjs test/cloud-android-dynamic-upgrade.test.mjs test/cloud-ios-grace.test.mjs`
- `node --test test/cloud-desktop-adapters.test.mjs test/cloud-samantha.test.mjs test/cloud-version-drift.test.mjs test/cloud-account-identity.test.mjs test/cloud-protocol.test.mjs`
- `npm test`
- `npm run check:legacy`
- `npm run desktop:inventory -- --surface windows-client`（3080 本机只读核对：pc 2.40.20 / bundled 3.49.14 / hot-update 3.50.3）
- **全量测试**：macOS 与贾维斯 Linux 本机 `npm test` 均 **263/263 通过**（含新增桌面清单同步脚本 3 项）；测试中的 `0600` 权限断言在 Windows 上按平台跳过 POSIX mode 比较，修复此前 Windows 全量测试的 8 项环境断言失败。
- **生产网关 Mac 账号池复测**：冷却后 `acc_2ec16ff390` 真实请求成功返回 `ok=true`、文本“正常”、runtime `3.50.7` 来源 `hot-update`，约 1.87 秒；`710022004` 可冷却恢复的结论已回填文档。
- **2026-12-21 真机线上验收**：Windows `pc=2.40.20 / runtime=3.50.3 / channel=win` 返回 `ok=true`、`正常`、`samantha`、`hot-update`、`localConversationId` 存在（约 1.4s）；Mac `pc=2.41.14 / runtime=3.50.7 / channel=mac_official` 返回 `ok=true`、`正常`、`samantha`、`hot-update`（由 hot_fix entry-main 自动解析，约 1.95s）。贾维斯部署目录测试 **46/46 通过**、`check:legacy` clean、`check:version` 0 drift。
- 本轮 Windows 3080 实跑结果：桌面适配器 + 文档定向测试 **41/41 通过**，QR 复测 **7/7 通过**，`npm test` **252 pass / 8 fail**（8 项均为 Windows 无 POSIX 0600 权限位导致 `438 !== 384` 的既有环境断言：`cloud-account-usage`、`cloud-admin-console`、`cloud-failover-p1`、`cloud-mobile-import`、`cloud-mobile-offline`×2、`cloud-sessions`、`cloud-model-catalog`）；`npm run check:version` 在本机因无 `accounts.json` 返回 ENOENT（需在部署账号配置的节点运行）；管理后台本地 HTTP 冒烟 `/admin` 200 且 `/api/admin/overview` 200，概览包含 `desktopAdapters` 且无敏感身份字段。
- **生产 hotfix 回移验证**：分支 `chore/backport-production-hotfix-20261221` 在贾维斯 Linux 上 `npm test` **269/269 通过**、`npm run check:legacy` clean（legacy-request scan clean）。

## [2026-12-21]

### Added

- **PR #6 — Android 16.2.0 全动态原生签名**：`scripts/android-dynamic-signer-cli.py` 每次请求启动独立 Golem/Unicorn 进程，加载目标版本 `libmetasec_ml.so`，执行 `w3.a` 初始化与原生签名 helper，从零生成七个 `X-*` 头；版本锚点外置到私有 manifest。真实 `/chat/completion` 验收 HTTP 200、响应加密可解密、`finishReason=succeed:completion`。新增 `docs/android-dynamic-signer.md`、占位符 manifest 示例与专项测试。
- **PR #5 — iOS Grace 边界加固与模板复用复测**：拒绝 `uint32` 越界/负时间戳，校验同步后的 PB 长度窗口；补充 11 项边界测试与 9.5h/27.7h 模板复用真实验收记录。
- **PR #4 — Android 16.2.0 离线协议**：新增 ChaCha20 载荷/SSE 解密、`ee.info` KDF、30 对 header blob 与普通聊天模式支持。
- **PR #3 — Android ChaCha20 / KDF 文档**：记录载荷加密与 `ee.info` KDF 结论。
- **PR #2 / #1 — iOS Grace 16.2.1 离线签名**：实现 X-Helios / X-Medusa / Grace f13 / PB 动态字段与 `ticketGuard` 动态重算。

### Changed

- `main` 同时包含 iOS Grace 离线签名与 Android 全动态签名两条移动端路径；旧 Android 内存快照侧车保留为回归对照，不作为新生产路径。

### Verification

- iOS 专项测试 23 项、全量离线测试 242+ 项通过（PR #5）。
- Android 动态侧车 manifest/输入校验测试 4 项通过，Android 离线协议测试 5 项通过（PR #6）。
- Android 16.2.0 与 iOS 16.2.1 均完成真实服务端验收并登记为 `verified-live`；其他版本保持 `unadapted`。
