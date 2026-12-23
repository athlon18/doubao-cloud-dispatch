# iOS Grace 16.2.1 离线请求签名

`doubao-cloud-dispatch` 的 iOS 移动端离线通道（`profile=ios`）可以在不驱动 App UI、不调用 Frida、不依赖在线设备的情况下，为 `/chat/completion` 请求离线生成原生安全头和协议字段。

本文档记录该能力的范围、算法、会话包格式、验证结果与边界。实现位于：

| 文件 | 作用 |
| --- | --- |
| `src/cloud/ios-grace.mjs` | SM3、Grace f13、X-Helios、X-Medusa、PB 重写与请求签名入口 |
| `src/cloud/ios-grace-tables.mjs` | X-Medusa `hash32` 的紧凑查找表（4 组 GF(2^8) 表与常量） |
| `src/cloud/mobile-offline.mjs` | 移动端离线协议分发；`pbTemplateB64` 存在时启用 Grace 离线签名 |
| `scripts/import-mobile-offline.mjs` | 从抓包与签名材料生成 `0600` 会话包，支持 `--pb-template` |
| `test/cloud-ios-grace.test.mjs` | 固定向量、边界条件、PB 重写与本地 HTTP 分发测试 |

> 安全说明：仓库内只包含算法实现、合成测试向量和脱敏说明；不包含真实 Cookie、`x-Tt-Token`、设备 ticket、会话头或 PB 模板。真实会话材料必须保存在 `0600` 权限的 `~/.config/doubao-cloud-dispatch/mobile-ios.json`（多账号池使用各自的 `mobile-ios-<suffix>.json`），不要提交到 Git，也不要打印到日志。
>
> 多账号线路、独立会话包与 `x-Tt-Token` 约束见 [`account-routing-and-checkin.md`](account-routing-and-checkin.md)。
>
> 跨平台总览与版本矩阵见 [`mobile-offline-overview.md`](mobile-offline-overview.md)；版本状态定义、升级与回滚规则见 [`mobile-versioning.md`](mobile-versioning.md)。

## 范围与状态

### 已实现并验证

- **X-Helios**：`MD5(LE32(rand1) || "482431")` 的十六进制字符串前 16 字节作 key、后 16 字节作 IV，使用 AES-128-OFB 加密 `"{X-Khronos}-183875662-482431"`，前置 `LE32(rand1)`，整体 base64。已对 7 组真机抓包样本逐字节匹配。
- **X-Medusa 主链路**：`hash32` 四表变换、`ksTransform`、`b472`、`copy472`、`mask4(dyn4)` 闭式公式、483 字节 `pre` 布局、30 字节摘要抽取与回填、26 字节 header。已通过真实样本及固定向量校验。
- **Grace f13**：恢复 low nibble = 12 分支（`f13V12`），包含 SM3 查询摘要、body MD5、时间戳、`getIV`、112 轮扩展、`sumMd5` 尾字段；通过 `_rticket` 查询后缀搜索选择 variant 12，已与真实离线验收请求一致。
- **PB 动态字段**：每次请求重写 `f12=2*T`、`f17=2*T`、`f13`、`f14=SM3(raw_query)[:6]`；可选随机化 `f3`。若模板含嵌套 `f23.field1`，还会按模板的 `f12` 推导进程级时钟偏移并重算 `f23.field1`（见下文）。
- **配套安全头**：动态生成 `X-Khronos`、`X-Helios`、`X-Medusa`、`X-Argus=base64(LE32(T))`、`X-Ladon=AAAAAA==`；默认移除旧快照中的 `X-Gorgon`（当前端点可省略该头）。

### 验证证据（截至 2026-12-21）

- 使用 iPad Grace 16.2.1 的真实会话头与 PB 模板，纯离线构造两次 `/chat/completion` 请求（不调用 Frida/oracle、不携带 `X-Gorgon`）：
  - 请求 1：HTTP/2 `200`，SSE 正常返回文本 `37`。
  - 请求 2：随机化 `f3` 后 HTTP/2 `200`，SSE 正常返回文本 `88`。
  - 请求 3：同一 PB 模板已抓取约 6,194 秒（1 小时 43 分钟）后，仅按 `f23.field1` 公式推进时钟，HTTP/2 `200`，SSE 正常返回文本 `246`。
  - 请求 4（对照）：同一年龄约 6,207 秒的模板**不更新** `f23.field1` 等遥测字段，仍 HTTP/2 `200`，SSE 正常返回文本 `247`；说明当前服务端并未把 `f23.field1` 作为严格新鲜度门槛。
  - 请求 5：直接调用合并后的 JS 模块 `buildMobileOfflineRequestPreview`（带真实 `pbTemplateB64`、自动 `_rticket` 搜索与 `f23.field1` 同步），模板年龄约 6,406 秒，HTTP/2 `200`，SSE 正常返回文本 `248`。
  - 五次均未出现限流/风控错误 `710022002`，均不带 `X-Gorgon`。
- **跨时段复用复测（2026-12-21，acc1 模板抓取于 2026-12-21 00:11:12 UTC）**：
  - 请求 6：模板年龄 34,155 秒（9.49 小时）时，经合并模块 `dispatchMobileOffline('ios', ...)` 实发；`f23.field1` 4406 → 72690（2 字节 varint 增长为 3 字节，PB 448 → 449 字节），HTTP `200`，SSE `SSE_ACK` + 正常文本 `261`，`finish_reason=succeed:completion`，无 `710022002`。
  - 请求 7（对照）：模板年龄 34,236 秒（9.51 小时），其余动态字段 `f12/f13/f14/f17` 正常重算，但故意保持 `f23.field1=4406` 不更新（PB 448 字节）；HTTP `200`，SSE 正常返回文本 `262`，无 `710022002`。说明截至 9.5 小时 `f23.field1` 仍非服务端硬门槛。
  - 请求 8（24h+ / 跨进程代际）：使用本地抓包快照中更早的 PB 模板（抓取于 2026-12-20 06:06:04 UTC，模板年龄 99,564 秒 / 27.66 小时，`f16` 属另一 App 进程），只替换签名模板、会话头仍来自当前 `mobile-ios.json`；`f23.field1` 5786 → 204914（PB 449 → 450 字节），HTTP `200`，SSE 正常返回文本 `263`，无 `710022002`。
  - 上述 3 次均为独立 Node 进程重新加载会话包与模板（无进程内缓存），均成功。
  - 历史快照统计（2026-12-20 06:06 至 2026-12-21 00:11 UTC，202 个唯一 PB 样本、26 个 `(f16, f23.field7)` 进程组）：同一进程内 `f16`/`f23.field7` 不变、`f23.field1` 约按 `+2/s` 递增且 `f12 - f23.field1` 近似常量；观察到 10 个进程组 `f23.field1` 从 `<500` 重新起步且 `f16`/`f23.field7` 变化，即 App 进程重启会重置这些进程级字段。服务端在 9.5 小时（当前模板）与 27.7 小时（旧进程模板）仍接受复用模板，但该上限不是永久承诺。
- `test/cloud-ios-grace.test.mjs`：23 项测试全部通过，覆盖 `mask4`、X-Helios、f13 variant 12、PB 重写、`f23.field1` 模板时钟同步、X-Medusa 509 字节固定向量、请求头覆盖、非法输入拒绝、导入归一化与本地 HTTP 端到端分发，以及本轮补充的边界用例：
  - `uint32` 越界（`>= 2^32`）、`kh` 越界与负 `nowMs` 拒绝静默回绕；
  - `ksTransform` 209/463 字节通过、208/464 拒绝，及同步后 PB 增长到 464 时的明确报错；
  - `f23.field1` varint 2→3 字节时的嵌套长度重算、其他字段字节保留；
  - 未知 `varint/bytes/fixed32/fixed64` 字段保留、大时间戳（`2*0xffffffff`）重写；
  - 头部大小写不敏感覆盖、旧 `X-Gorgon` 清除/`keepGorgon` 保留、入参不被修改；
  - `randomizeF3` 在缺 `f3` 模板上的明确报错与改写；
  - 无 query / 已有 `_rticket` / 自定义参数 / `maxAttempts=0` 的查询搜索边界；
  - `patchBody`/`extractPlain30` 在随机 `pre` 与全 `0x00`/全 `0xff` 摘要上的位回填往返；
  - Unicode + 8KB 大文本载荷签名自洽、预览不改写入参、时钟跨 varint 边界；
  - `pbTemplateB64` 209/463 字节边界放行、208/464 拒绝及 base64 空白容忍。
- 全量测试：本分支（已合并最新 main）`npm test` 共 246 项通过；iOS 专项 23 项通过。
- **2026-12-23 多账号池复测**：四个账号各配独立 `mobile-ios*.json`（独立 `uid/device_id/iid/Cookie/x-Tt-Token`）并设置 `ios > mac` 路由后，网关多轮真实请求均 HTTP 200，流量实际分到备用账号，`/health` 4 账号可用、冷却 0；iOS 离线响应解析补齐 `content.content_block` 与空 `text` 回退 `brief`。

## 快速开始

### 1. 准备 iOS 会话包

会话包默认位置：`~/.config/doubao-cloud-dispatch/mobile-ios.json`（单账号或通过 `DCD_IOS_OFFLINE_PROFILE` 指定）；多账号池在 `accounts.json` 的 `routes[].offlineFile` 指定每个账号独立的 `mobile-ios-<suffix>.json`。文件权限必须为 `0600`。

启用 Grace 离线签名的关键字段：

```json
{
  "version": 1,
  "profile": "ios",
  "url": "https://api-normal.doubao.com/chat/completion?...",
  "identity": { "uid": "...", "deviceId": "...", "iid": "..." },
  "headers": { "Cookie": "<redacted>", "x-Tt-Token": "<redacted>" },
  "ticketGuard": { "hmacKeyB64": "<32-byte base64 key>", "tsSignRee": "<redacted>" },
  "pbTemplateB64": "<base64 of 209..463 byte PB template containing fields 12/13/14/17>"
}
```

- `ticketGuard` 继续使用原有的 REE `bd-ticket-guard-client-data` 动态重算逻辑。
- `pbTemplateB64` 是启用 Grace 离线签名的开关；不提供时保持旧快照兼容路径（只动态重算 ticket guard）。
- PB 模板必须包含字段 `12`、`13`、`14`、`17`，解码后长度为 `209–463` 字节（填充到 464 字节 PKCS#7 块）。缺失字段或非法长度会分别报错，而不是静默生成错误请求。

### 2. 通过导入脚本写入 PB 模板

```bash
node scripts/import-mobile-offline.mjs \
  --profile ios \
  --capture /path/to/ios_capture.json \
  --ticket-guard /path/to/ios-ticket-material.json \
  --pb-template /path/to/ios_grace_pb.json \
  --ttl-days 7
```

`--pb-template` 支持三种输入形态：

- 原始 PB 的 hex 字符串；
- `{"pb": "<hex>"}` JSON；
- `{"pbTemplateB64": "<base64>"}` JSON。

导入后脚本会回读会话包并确认 `hasPbTemplate: true`，写盘权限保持 `0600`。

### 3. 预览与派发

```js
import { buildMobileOfflineRequestPreview, dispatchMobileOffline } from './src/cloud/mobile-offline.mjs';

// 仅本地预览，不发网络请求；返回值含敏感 header，禁止直接打印
const preview = buildMobileOfflineRequestPreview('ios', bundle, {
  text: '只回复 OK',
  nowMs: Date.now(),
});

// 正常派发；当 bundle.pbTemplateB64 存在时自动使用 Grace 离线签名
const result = await dispatchMobileOffline('ios', { text: '只回复 OK' });
```

`buildMobileOfflineRequestPreview` 在启用 Grace 签名时额外返回 `iosGrace` 元数据（`kh`、`suffix`、`f13Hex`、`f14Hex`、`pbLength`），便于本地 diff；该对象不包含 Cookie 或完整请求头。

### 4. 多账号池的独立会话包与线路

当同一个网关同时挂多个豆包账号时，每个账号的 iOS 线路是一个独立的「账号 × 线路」组合：

- `accounts.json` 的 `routes[]` 按声明顺序展开；当前生产配置每个账号均为 `ios`（`offlineFile` 指向该账号自己的 `mobile-ios-<suffix>.json`）→ `mac` 兜底。
- 每个 iOS 会话包内的 `identity.uid`、`device_id`、`iid`、`headers.Cookie` 与 `headers["x-Tt-Token"]` 必须同属该账号；`x-Tt-Token` 取自该账号自己的 Cookie 登录态，不能沿用主账号的 `x-Tt-Token`。网关派发时使用线路自己的身份与离线包，不允许同 Cookie 在账号间串用。
- `710022004` 等限流按 `accountId:profile` 线路冷却；被限的 iOS 线路跳过，该账号可继续走 Mac 兜底，其它账号不受影响。
- 修改账号线路或新增备用号时，先备份配置与离线包，写入后核对权限 `0600`，用真实 `/v1` 请求确认响应 200 且备用账号用量增长；不能只检查 `/health` 就宣布完成。

运维细节、状态机与排障步骤见 [`account-routing-and-checkin.md`](account-routing-and-checkin.md)。

## 签名流程

设当前 Unix 秒为 `T`（`X-Khronos`），请求 query 的 SM3 摘要为 `Q`，请求 body 的 MD5 为 `B`。

```text
URL/body/PB template/T/random(dyn4, seq3, seq0)
        │
        ├─ 搜索 _rticket=i 使 Grace f13 variant == 12
        ├─ f13 = GraceV12(Q, B, T)
        ├─ f14 = Q[:6]
        ├─ PB' = rewrite(PB, f12=2T, f13, f14, f17=2T [, f3=random])
        ├─ seed8 = LE32(seq3) || 01 || bitpack(f13[0], f14[0])
        ├─ X-Medusa = base64(26B header || 483B patched body)
        ├─ X-Helios = base64(LE32(seq0) || AES-128-OFB(...))
        └─ X-Khronos/X-Argus/X-Ladon + 清理旧 X-Gorgon
```

### X-Khronos / X-Argus / X-Ladon

```text
X-Khronos = decimal(T)
X-Argus   = base64(LE32(T))
X-Ladon   = "AAAAAA=="
```

`T` 必须与发送时刻一致；生产调用应在构造并发送请求时使用同一 `nowMs`，避免跨越整秒边界。

### X-Helios

```text
r1     = LE32(rand1)
digest = hex(MD5(r1 || "482431"))           // 32 个 ASCII 十六进制字符
key    = ASCII(digest[0:16])
iv     = ASCII(digest[16:32])
plain  = "{T}-183875662-482431"
pad    = 32 - len(plain)                    // 1..31
plain  = plain || repeat(pad, 0xpad)       // PKCS#7 式填充，每字节值为 pad
X-Helios = base64(r1 || AES-128-OFB(key, iv, plain))
```

### Grace f13（variant 12）

核心入口为 `f13V12(querySm3, bodyMd5, ts)`：

1. `count = (119 + ts) & 31`；
2. 输入数据为固定 64 字节：`Q (32B) || B (16B) || LE32(ts) (4B) || pad4 (4B) || 0x00000000000001a0 (8B)`；其中 `pad4[i] = ((PAD_SEED[i] | (PAD_SEED[i] << 8)) >>> ((count + 2) & 7)) & 0xff`，`PAD_SEED = fa 45 61 d7`；
3. 以 16 个 big-endian 32-bit 字为初值，扩展 112 轮得到 128 个字；
4. `BRANCH0_INIT` / `BRANCH0_TT` 分别按 `count` 与 `(count+1)&31` 循环右移，执行 `GRACE_V12_SELECTION[0]=98` 轮 `mixRounds`；
5. 输出前 16 字节为上下半区异或结果，尾部追加 `LE32(sumMd5(head16))`，共 20 字节。

variant 选择使用 `f13Variant(Q, B, ts) = getIV(getIV(getIV(0x20230928, Q), B), LE32(ts)) & 0x0f`；当结果不等于 12 时，在 query 后追加 `_rticket=i` 重新计算，直到命中或达到 `maxAttempts`（默认 50000）。真实客户端接受重复 `_rticket`，本实现沿用该行为。

### X-Medusa

1. **PB 重写**：逐字段解析 protobuf，保留未知字段与顺序，仅替换 `12/13/14/17`（及可选 `f3`）。`f12`/`f17` 是 varint，`f13`/`f14` 是 length-delimited。
   此外，真实 Grace 16.2.1 样本显示嵌套字段 `f23.field1 = 2*T - C`（`C` 为该进程的常量，每分钟恰好 +120、所有同进程样本逐值吻合）。对原始抓包模板有 `f12 = 2*T_capture`，故 `C = f12 - f23.field1`；`signIosGraceRequest` 在重写根字段前调用 `syncIosGracePbClock(template, T)`，把 `f23.field1` 更新为 `2*T - C`，并原样保留 `f23` 的其他子字段。该项只修正遥测一致性，不改变 `f13`/`f14`/`f12`/`f17` 的签名输入。
2. **ksTransform**：对 `PB'` 做 PKCS#7 填充到 464 字节；`seed = SM3(KS_C || LE32(dyn4) || KS_C)`；拆成 4 个 little-endian 64-bit key 并逆序；对每个 16 字节块做 4 轮 Feistel：
   `(r3, r6) = (r6 ^ rol64(r3,3) ^ (rol64(r3,4) & rol64(r3,5)) ^ ks[i], r3)`。
3. **b472**：`0801000000000000 || ksTransform 输出`。
4. **copy472**：字节反转后与循环 `mask4` 异或：
   ```text
   L = (dyn4 >> 16) & 0xff
   U = (dyn4 >> 24) & 0xff
   C = L ^ U ^ (L << 11) ^ (L >> 5)
   mask4 = 0xff || (~C & 0xffffff).to_bytes(3, 'big')
   ```
5. **pre 483 字节**：`0xce || seed8 (8B) || copy472 (472B) || LE16((dyn4 >> 16) & 0xffff)`；
   其中 `seed8 = LE32(seq3) || 01 || ((f13[0]&0x3f)|((f14[0]&0x03)<<6)) || (0x10|((f14[0]>>2)&0x0f)) || 0x18`。
6. **摘要与回填**：从 `pre` 按固定位布局抽取 30 字节 `plain30`；使用 4 组 `IOS_GRACE_HASH32_TABLES` 与 `dyn4` 低 2 位选择表，计算 32 字节 `hash32`；将前 30 字节按位回填到 483 字节 body。
7. **26 字节 header**：`(HEAD_C20 XOR repeat(LE32(T), 5)) || LE16(dyn4) || 01 02 || hash32[30:32]`（`LE16` 取低 16 位）。
8. **X-Medusa**：`base64(header || patched_body)`，固定 509 字节。

## 验证命令

```bash
# 新增 iOS Grace 专项测试
node --test test/cloud-ios-grace.test.mjs

# 全量离线单测
npm test
```

专项测试使用合成 PB 模板与合成 body，覆盖：

- SM3 标准向量、`mask4` 边界值（`0`、`0xffffffff`、`0x4482c969`）；
- X-Helios 固定输出；
- Grace f13 variant 12 的查询后缀搜索与输出；
- PB 字段重写前后的长度/摘要；
- `f23.field1` 模板时钟偏移推导、仅推进该字段及非 protobuf 模板原样透传；
- X-Medusa 509 字节固定向量；
- 缺少必需字段、非法 PB 长度、非法 `pbTemplateB64` 的结构化报错；
- 带 `pbTemplateB64` 的本地 HTTP `dispatchMobileOffline` 全链路（确认 fetch 使用追加 `_rticket` 后的 URL）。

## 版本化与升级

当前实现以 `IOS_GRACE_VERSION = '16.2.1'`、`IOS_GRACE_AID = '482431'`、`IOS_GRACE_F13_VARIANT = 12` 标识算法代际；随目标版本变化的是私有会话包中的 `pbTemplateB64` 与 `ticketGuard` 材料（会话包 `version: 1`，`0600`）。模板解码后必须为 209–463 字节并包含字段 `12/13/14/17`；`_rticket` 搜索需命中 variant 12，否则签名入口返回结构化错误，不会静默降级。

升级到新的 iOS 版本时按 [`mobile-versioning.md`](mobile-versioning.md#4-ios-版本化与适配) 执行：重新抓取模板/会话头并记录抓取时间与版本 → 校验模板形状与 variant 12 → 若 X-Helios / X-Medusa / SM3 / PB 字段布局或 `ksTransform` 发生变化，则更新 `src/cloud/ios-grace.mjs` / `ios-grace-tables.mjs` 与 `IOS_GRACE_VERSION` 并补固定向量测试 → 运行专项与全量测试 → 做独立进程真实服务端验收 → 更新 [`mobile-offline-overview.md`](mobile-offline-overview.md) 矩阵与 `CHANGELOG.md`。仅替换模板且算法未变的版本，也必须完成真实验收后才能标记 `verified-live`。

## 已知限制与非目标

- **仅闭合 Grace 16.2.1 的 f13 variant 12 分支**：其余 15 个 variant 的生成逻辑未恢复；如果目标端点或版本不再接受 variant 12，需要补充证据再扩展。
- **PB 模板复用范围**：`f23.field1` 已按上述公式随请求推进；`f3` 可逐请求随机化；`f15`、`f16`、`f23` 其他子字段、`f24` 仍是进程/会话级遥测，当前实现复用抓包模板。累计实测：当前 acc1 模板抓取后 9.5 小时（34,236 秒）仍被接受（含不更新 `f23.field1` 的对照），更早抓取的跨进程模板在 27.66 小时（99,564 秒）仍被接受；尚未观测到拒绝上限。历史快照显示 `f16`/`f23.field7` 在 App 进程重启后变化、`f23.field1` 重新起算，因此不能假设模板永久有效；当前 acc1 模板的 24 小时整点复测也仍待 2026-12-22 08:11 CST 后补做。生产使用应保留重新抓取/导入路径，并在服务端策略变化时更新模板与会话头。
- **会话依赖**：Cookie、`x-Tt-Token`、`ticketGuard`、设备身份等仍来自有效导出会话包；本模块不生成或刷新登录态。
- **Android 不在本模块范围内**：Android 脱机通道使用独立的动态原生签名路径（见 [`android-dynamic-signer.md`](android-dynamic-signer.md)），不混入 iOS Grace 签名逻辑。
- **不承诺绕过风控**：动态签名可减少因静态头/时间字段导致的协议拒绝，但服务端仍可基于账号、频率、设备与会话状态返回 `710022002` 等风控结果；不能替代合规使用与频率控制。
- **实际网络验收范围**：纯离线验收使用了真机会话头和 PB 模板；仓库测试不发真实网络请求。
- **载荷边界**：签名侧已对 `uint32` 溢出、负时间戳、`ksTransform` 209–463 字节窗口、同步后 PB 超过 463 字节、缺 `f3` 等做显式拒绝；服务端对超大请求体/非 UTF-8 等边界的行为未做压测，仍受服务端限流与参数校验约束。

## 故障排查

| 错误码/现象 | 原因与处理 |
| --- | --- |
| `MOBILE_OFFLINE_PB_TEMPLATE_INVALID` | `pbTemplateB64` 非合法 base64，或解码长度不在 `209–463` 字节；用 `--pb-template` 重新导入真实 PB 模板 |
| `MOBILE_OFFLINE_TICKET_GUARD_MISSING` / `MOBILE_OFFLINE_TICKET_GUARD_INVALID` | 会话包缺少 `ticketGuard.hmacKeyB64` / `tsSignRee`，或 HMAC key 不是 32 字节 base64 |
| `protobuf: template is missing required field(s)` | PB 模板缺少 `12/13/14/17` 字段；重新从真机抓包提取完整 PB |
| `unable to find Grace f13 variant 12` | 当前 URL/body/时间在尝试次数内未命中 variant 12；检查 query 构造、时间戳与 body 是否一致，必要时提高 `maxSuffixAttempts` |
| `/chat/completion` 返回 `710022002` | 服务端限流/风控，不是签名格式错误；遵循原有冷却与重试策略，并确认会话包仍在有效期内 |

## License

MIT（与项目根许可证一致）。