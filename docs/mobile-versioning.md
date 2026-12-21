# 移动端签名版本化与升级 Runbook

移动端离线签名是**动态协议**：应用版本、原生库、保护表、bootstrap 材料、载荷加密与登录态都会迭代。本文件规定 DCD 如何描述版本、如何兼容升级、如何验收和回滚，避免把某个版本的偏移量、模板或快照写死进公共代码。

- 当前支持的版本与验证状态：[`mobile-offline-overview.md`](mobile-offline-overview.md#1-当前版本矩阵)
- Android 平台细节：[`android-dynamic-signer.md`](android-dynamic-signer.md)
- iOS 平台细节：[`ios-grace-16.2.1.md`](ios-grace-16.2.1.md)

## 1. 版本对象

一个可验证的移动端签名配置至少包含以下维度：

| 维度 | Android | iOS | 存放位置 |
| --- | --- | --- | --- |
| 应用标识 / 版本 | `com.larus.nova`、`versionName`、`versionCode` | App 版本（当前 `16.2.1`） | 私有 manifest / 文档、会话包元数据 |
| ABI / 运行形态 | `armeabi-v7a`（Golem ARM32） | arm64 iPad 抓包会话，Node 纯算法 | manifest / 文档 |
| 协议 profile | `profile: 'android'`，工作台/普通聊天模式 | `profile: 'ios'` | 会话包 |
| 签名入口版本 | `dcd.android-dynamic-profile/v1` | `IOS_GRACE_VERSION`、`IOS_GRACE_AID`、`IOS_GRACE_F13_VARIANT` | manifest / 源码常量 |
| 动态材料 | `libmetasec_ml.so` SHA-256、dex、native 方法、signer offset、scene、bootstrap profile/initConfig、`ee.info` | `pbTemplateB64`（209–463 B）、`ticketGuard`、中间表与算法 | 仅私有目录 / 会话包 |
| 会话包格式 | `version: 1` | `version: 1` | `0600` 会话包 |
| 验收证据 | HTTP 状态、SSE/解密、`finishReason`、头长度、测试结果 | 同左 + 模板年龄/复用代际 | 私有备份 + 脱敏文档摘要 |

**原则**：代码只描述算法与契约；会随目标 App 版本变化的锚点放入私有 manifest 或私有会话包。不得把真实 SHA-256、设备 ID、offset 对应的原生材料或登录态写进仓库。

## 2. 状态定义

版本矩阵只允许四档状态；没有 L3 真实服务端证据时不得升级为 `verified-live`（证据等级见 [`mobile-offline-overview.md`](mobile-offline-overview.md#4-验证等级与证据)）：

| 状态 | 含义 | 允许在文档中怎么写 |
| --- | --- | --- |
| `verified-live` | 真实 `/chat/completion` HTTP 200、SSE 可解析/解密、`finishReason=succeed:completion`，且记录目标版本与日期 | “已验证” |
| `verified-offline` | L0–L2 通过（单测、固定向量、隔离动态运行），尚无真实服务端验收 | “仅离线验证，待真实验收” |
| `experimental` | 探索性代码或材料，可能可运行但未形成固定向量/验收 | “实验性，不可用于生产” |
| `unadapted` | 无对应版本 manifest/模板/记录 | “待适配” |

状态变更必须同时更新 [`mobile-offline-overview.md`](mobile-offline-overview.md#1-当前版本矩阵) 的矩阵、对应平台文档与 [`CHANGELOG.md`](../CHANGELOG.md)。

## 3. Android manifest 规范（`dcd.android-dynamic-profile/v1`）

### 3.1 契约文件

- 机器可读 schema：[`scripts/android-dynamic-manifest.schema.json`](../scripts/android-dynamic-manifest.schema.json)
- 占位符示例：[`scripts/android-dynamic-manifest.example.json`](../scripts/android-dynamic-manifest.example.json)
- 运行时校验器：[`scripts/android-dynamic-signer-cli.py`](../scripts/android-dynamic-signer-cli.py) 的 `load_manifest()`

Schema 与侧车校验保持同向演进：schema 用于编辑器校验、审计与 CI 文档检查；侧车在运行前继续校验文件存在性、库 SHA-256、dex、native 字段、offset、timeout 等硬条件。未知字段不会让签名通过；若未来需要破坏性变更，升级 `schema` 版本字符串（例如 `/v2`），不得悄悄改变 v1 语义。

### 3.2 字段要点

| 字段 | 运行要求 | 说明 |
| --- | --- | --- |
| `schema` | 必填，固定 `dcd.android-dynamic-profile/v1` | 不匹配直接 `manifest_schema_mismatch` |
| `app.package` / `versionName` / `versionCode` / `abi` | 建议必填 | 版本审计元数据；示例中为公开包名与版本号，不包含设备信息 |
| `library.path` / `library.sha256` | 必填 | 相对 manifest 或绝对路径；SHA-256 不匹配拒绝执行；模板用 `REPLACE_WITH_*` 占位 |
| `golem.executable` / `cwd` / `unicorn` / `args` | `executable`/`cwd` 必填，`unicorn` 按平台 | `unicorn` 存在时写入 `GOLEM_UNICORN`；`args` 一般留空 |
| `dex[]` | 至少一项 | 用于类继承/方法解析的元数据，不执行字节码 |
| `native.class` / `method` / `signature` | 必填 | `RegisterNatives` 注册入口；`entry` 可选审计字段，占位示例为 `0x0` |
| `signer.offset` / `scene` | `offset` 必填 | helper 偏移支持 `0x` 十六进制或十进制；`scene` 默认 1 |
| `bootstrap.profile` / `initConfig` | 必填 | 私有 bootstrap 材料路径；`reportHost`/`deviceId`/`installId`/`activity` 为可选设备作用域字段，禁止入公共库 |
| `timeoutMs` | 可选 | 默认 30000；允许 1000–300000 |

### 3.3 新 Android 版本适配流程

按顺序执行，全部通过后才把矩阵状态改为 `verified-live`：

1. **冻结输入**：记录目标 APK 的包名、`versionName`、`versionCode`、ABI 与构建号；从目标 APK 提取 `libmetasec_ml.so`、dex 元数据；计算库 SHA-256 写入私有 manifest（不要写进仓库）。可先用 `python scripts/android-dynamic-upgrade.py inspect --apk <new.apk> --base-manifest <old-private.json> --report <private-report.json>` 自动比对库哈希与 dex 类闭包。
2. **验证 native 注册**：用 `golem_doubao -dump-natives` 核对 `RegisterNatives` 表，更新 `native.class/method/signature/entry`；确认初始化序列仍可执行。若预检报告包含 `native_class_not_found_in_dex`，需先通过 DEX/`-dump-natives` 确认真实入口，不能盲用旧类名。
3. **刷新 bootstrap**：抓取该版本启动阶段真实 `w3.a` 初始化回调/命令，更新私有 `msb_profile.json`、`msb_init_config.json` 及可选设备字段；文件权限 `0600`，目录 `0700`。
4. **定位 signer helper**：结合真机 Frida 调用栈或交叉引用分析确定签名 helper offset；用 `-test-offset` / `-stdin-request` 验证返回七个 `X-*` 头；更新 `signer.offset` 与 `scene`。随后可用 `python scripts/android-dynamic-upgrade.py prepare --apk <new.apk> --base-manifest <old-private.json> --out-dir <empty-private-dir> --signer-offset <verified-offset> --bootstrap-profile <fresh> --bootstrap-init-config <fresh>` 生成候选 manifest（工具只标记 `candidate_unverified`，不替代真实服务端验收）。
5. **本地离线验证**：使用合成/脱敏请求验证侧车退出码、七头非空、`X-Khronos` 为 Unix 秒，并对同输入重复调用确认动态输出会随请求变化（不是固定快照）。保存固定向量与运行日志到私有备份。
6. **真实验收**：从已登录真机读取最新 `ee.info` 更新私有会话包，先跑新会话，再跑续聊；检查 HTTP 200、响应加密可解密、SSE 事件完整、`finishReason=succeed:completion`，并记录动态头长度与测试日期。
7. **登记与提交**：更新总览矩阵、平台文档、`CHANGELOG.md`；公共仓库只提交脱敏代码/文档（如 schema 或 manifest 字段变化），真实 manifest、库、dex、bootstrap、会话包、请求/响应原始文件只进私有备份。

### 3.4 快速校验命令

```powershell
# 语法与契约单测
node --test test/cloud-android-dynamic-signer.test.mjs test/cloud-android-dynamic-upgrade.test.mjs test/cloud-android-offline.test.mjs test/cloud-mobile-docs.test.mjs

# 新版本预检（输出私有报告；不修改仓库）
python scripts/android-dynamic-upgrade.py inspect --apk <private>/doubao_<new>.apk --base-manifest <private>/profile_<old>.json --report <private>/upgrade_report.json

# 私有 manifest 语法检查（不打印密钥）
python -c "import json,sys; m=json.load(open(sys.argv[1],encoding='utf-8')); print(m.get('schema'), (m.get('app') or {}).get('versionName'))" <private>/profile.json

# 侧车冒烟（stdin 传合成/测试请求；真实请求请用私有会话包在本地跑）
python scripts/android-dynamic-signer-cli.py --manifest <private>/profile.json < sample-request.json
```

`ee.info` 的 `chat_complet` 条目常见有效期 `r_exp=10800`（3 小时）；过期报 `MOBILE_OFFLINE_ANDROID_EE_EXPIRED` 时，应从真机重新抓取并更新私有会话包，而不是修改代码绕过校验。

### 3.5 回滚策略

- 保留上一版可用的私有 manifest、库和 bootstrap 材料在版本目录中（例如 `profiles/16.2.0/` 与 `profiles/16.2.1/`），不建议原地覆盖。
- 新版本 `verified-live` 前，生产会话包继续指向旧 manifest；切换失败时把会话包 `android.signer.args` 指回旧 manifest 并验证单测，不需要回滚公共代码。
- 侧车对 manifest/schema/hash 错误始终失败关闭；旧快照侧车只用于回归对照，不能把失败静默回退到快照。

## 4. iOS 版本化与适配

### 4.1 当前版本锚点

| 锚点 | 当前值 | 说明 |
| --- | --- | --- |
| 代码签名版本常量 | `IOS_GRACE_VERSION = '16.2.1'` | `src/cloud/ios-grace.mjs` 导出，用于标识当前 Grace 算法代际 |
| AID | `IOS_GRACE_AID = '482431'` | 参与 X-Helios / f13 的固定应用标识（如需变化随版本更新常量与测试向量） |
| Grace f13 variant | `IOS_GRACE_F13_VARIANT = 12` | 通过 `_rticket` 查询后缀搜索命中 variant 12 分支 |
| PB 模板 | `pbTemplateB64`（解码后 209–463 字节，含字段 12/13/14/17） | 私有会话包字段；每次请求动态重写 f12/f13/f14/f17，并同步 f23.field1 |
| 会话包格式 | `version: 1` | 0600 私有文件 |

### 4.2 新 iOS 版本适配流程

1. **重新抓取材料**：在目标版本/iPad 抓取新的会话包、`ticketGuard` 材料与 `pbTemplateB64`；记录抓取时间、App 版本、设备代际（仅私有备份），不要打印原始模板。
2. **验证模板形状**：解码 PB 模板确认长度 209–463 字节、字段 12/13/14/17 存在；确认 `_rticket` 搜索仍能命中 variant 12。模板字段/长度不符合预期时必须报错，不得静默截断。
3. **核对算法代际**：若 `X-Helios`、`X-Medusa` 的表、SM3 输入、`ksTransform` 长度或 PB 字段布局发生变化，更新 `src/cloud/ios-grace.mjs` / `ios-grace-tables.mjs` 与 `IOS_GRACE_VERSION`，同步新增固定向量测试；只换模板、不改算法的版本只更新文档与矩阵记录。
4. **边界与单测**：运行 `node --test test/cloud-ios-grace.test.mjs test/cloud-mobile-docs.test.mjs`；至少覆盖 209/463 边界、PB varint 增长、header 覆盖、`randomizeF3`、未知字段保留与非法输入拒绝。
5. **真实验收**：用新会话包独立进程发起新会话和续聊（可先做模板年龄对照）；必须看到 HTTP 200、SSE 正常文本/`finishReason=succeed:completion`，记录模板年龄与是否无 `710022002`。
6. **登记与清理**：更新总览矩阵、[`ios-grace-16.2.1.md`](ios-grace-16.2.1.md) 验证记录与 `CHANGELOG.md`；真实 PB 模板、Cookie、Token 和原始 SSE 只保留在私有备份。

### 4.3 模板新鲜度与回滚

- 当前实测 9.49h 与 27.66h 的模板复用仍被服务端接受，但这不是永久承诺；24h 整点复测待补，App 进程重启后建议重新抓取模板（`f16` / `f23.field7` 为进程级字段）。
- 回滚只需把私有会话包 `pbTemplateB64` 切换到上一份已验证模板并重跑离线单测；公共代码只在算法代际变化时回滚到对应 tag/commit。
- 模板缺失、字段不全、长度越界或算法边界不满足时保持结构化错误，不能退回旧快照并假装签名有效。

## 5. 版本矩阵维护

- **唯一权威矩阵**：[`mobile-offline-overview.md`](mobile-offline-overview.md#1-当前版本矩阵)。平台专题文档只保留自己的验证摘要，并链接回矩阵。
- 每次新增/变更版本，矩阵至少更新：平台、应用版本号、ABI、签名路径、版本驱动字段、状态、验收日期与一句话证据。
- 验证证据保存到私有备份时，建议采用 `YYYYMMDD-<platform>-<appVersion>-<appVersionCode>/` 目录，内部分 `public_summary.md`（脱敏）与 `evidence_sensitive/`（原始材料）；不要放到公共仓库。

## 6. 私有材料与公共仓库边界

| 可入公共仓库 | 禁止入公共仓库（仅私有备份） |
| --- | --- |
| 算法/契约实现、公开 schema、占位符示例 | 真实 Cookie / Token / `x-Tt-Token` / `ticketGuard` 密钥 / `ee.info` |
| 脱敏固定向量、合成测试数据 | 真实 `pbTemplateB64`、真实签名头、签名输出、解密后的 SSE 正文 |
| 版本矩阵、Runbook、测试与 CHANGELOG | 真实 `libmetasec_ml.so`、APK/dex、bootstrap profile/initConfig、真实 manifest |
| 不含设备的错误码与字段说明 | 真实设备 ID / install ID / uid / activity 等设备或账号作用域值 |

提交前运行：

```bash
node --test test/cloud-android-dynamic-signer.test.mjs test/cloud-android-dynamic-upgrade.test.mjs test/cloud-ios-grace.test.mjs test/cloud-mobile-docs.test.mjs
npm test
npm run check:legacy
```

## 7. 发布与 PR 检查清单

- [ ] 目标版本已按本 Runbook 重新提取/校验材料，未把真实材料加入 diff。
- [ ] 对应平台专项测试与 `test/cloud-mobile-docs.test.mjs` 通过；`npm test` 通过。
- [ ] Android manifest 通过 schema/侧车校验（若 manifest 字段或 schema 变化）。
- [ ] iOS PB 模板边界与固定向量测试通过（若算法/表/模板形状变化）。
- [ ] 总览矩阵状态、平台文档验证记录与 `CHANGELOG.md` 已同步。
- [ ] 验收结论有真实服务端证据（L3）或明确标为 `verified-offline` / `experimental` / `unadapted`。
- [ ] 回滚路径（上一版 manifest / 模板 / commit）已在私有备份保留。
- [ ] PR 描述写明范围、测试命令、验证证据摘要与已知限制。