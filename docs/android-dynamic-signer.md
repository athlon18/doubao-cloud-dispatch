# Android 16.2.0 全动态原生签名（去内存快照）

本文描述 DCD Android 离线协议的全动态原生签名侧车：**不再加载 Unicorn 内存快照，也不依赖预填时间槽**。每个请求都从零启动目标版本的 `libmetasec_ml.so`，执行原生初始化与 frameSign，再调用该版本的 HTTP 签名 helper，生成完整的七个动态请求头。

> **安全边界**：本文与仓库只记录公开接口、结构、流程和脱敏验收摘要。`libmetasec_ml.so`、APK/dex、`msb_profile.json`、`msb_init_config.json`、真实 manifest、`ee.info`、Cookie、Token、签名输出和真实请求/响应**全部不入库**，只保存在 `0700` 目录、`0600` 文件中；不要发到聊天、日志、工单或公开仓库。

## 1. 状态与范围

| 项目 | 状态 |
| --- | --- |
| 已验证应用 | 豆包 Android `com.larus.nova` `16.2.0`（`versionCode=16020040`，`armeabi-v7a`） |
| 已验证设备 | Xiaomi `2107119DC`，Android 12（SDK 31），root + Frida |
| 验证日期 | 2026-12-21 |
| 真实服务端验收 | `/chat/completion` HTTP 200，响应加密并可解密，SSE 完整，`finishReason=succeed:completion` |
| 动态输出（实测） | `X-Perseus 480 B / X-Medusa 328 B / X-Gorgon 52 B / X-Helios 48 B / X-Ladon 8 B / X-Argus 8 B / X-Khronos 10 B` |
| 旧快照输出（同输入对照） | `X-Perseus 600 B / X-Medusa 368 B / X-Gorgon 52 B / X-Helios 48 B / X-Ladon 8 B / X-Argus 8 B / X-Khronos 10 B` |
| 版本覆盖 | **仅 16.2.0 已完成真实服务端验收**；其他版本需要按 §8 重新定位锚点并验证，不在本文“已验证”范围内 |

动态与快照的 `X-Perseus` / `X-Medusa` 密文长度不同，属于初始化状态与 profile 差异；真实服务端已接受动态路径输出，因此生产路径切到动态 sidecar 后无需回退到快照。

## 2. 与旧快照侧车的区别

| 维度 | 旧路径 `android-offline-signer-cli.py` | 新路径 `android-dynamic-signer-cli.py` |
| --- | --- | --- |
| 执行基础 | `emu_signer_snap.py` + `snap_chat_slots16/` 内存快照页 | 每次 `spawn` 全新 Golem/Unicorn 进程，从零加载 `libmetasec_ml.so` |
| 时间槽 | 预填 16 个 slot（`ft & 15`） | 无 slot；`nowMs` 直接进入原生签名流程 |
| 原生初始化 | 快照已包含初始化后内存 | 重放真实 `w3.a` 启动命令序列：init ctx → report host → 453B init config → get handle → extra init → frameSign |
| 版本依赖 | 快照页与 16.2.0 绑定 | 版本锚点全部在私有 manifest 中（库哈希、dex、native 方法、offset、scene、bootstrap 材料） |
| 磁盘写入 | 读取快照目录 | 请求材料只经 stdin/stdout 管道，不写临时文件 |
| 错误输出 | 可能带异常详情 | 只返回通用错误码，不回显 URL、header 或 golem stderr |

旧路径保留用于回归对照；新路径共享同一个 stdio 契约，Node 侧 `runAndroidSigner()` 无需区分。

## 3. 架构与数据流

```
src/cloud/android-offline.mjs
  prepareAndroidOfflineRequest()
    ├─ selectAndroidEeEntry() / KDF / ChaCha20 → 加密 body、刷新 nonce/ticket/trace
    ├─ buildAndroidHeaderBlob() → 30 对 header，CRLF 分隔
    └─ runAndroidSigner({ android, url, headerBlob, nowMs })
          │ stdin JSON（不落盘）
          ▼
scripts/android-dynamic-signer-cli.py
    ├─ 读取私有 manifest，校验 schema / 文件存在 / 库 SHA-256 / timeout
    ├─ 组装 golem 命令行（-stdin-request -json-out -extra-init=true ...）
    └─ spawn golem_doubao（stderr 仅本地捕获，不回显）
          │ stdin JSON：url/headerBlob/nowMs（保持原始 \r\n）
          ▼
Golem + 自编译 ARM32 Unicorn
    ├─ 加载 libmetasec_ml.so、dex 元数据、bootstrap profile/initConfig
    ├─ 注册并执行 ms/bd/c/w3.a 原生初始化命令
    ├─ 调用原生 frameSign（0x0200000A）与版本签名 helper（manifest.signer.offset）
    └─ stdout 仅一行 JSON：{ok, headers, meta}
          │
          ▼
Python 只提取七个 X-* 头 + 脱敏 meta → stdout JSON
```

关键约束：

1. `headerBlob` 必须保留 `\r\n`。若用 Python 文本模式读文件并 `strip()`，会把 CRLF 改成 LF，动态与快照侧车都会返回空头；跨进程传输保持二进制等价。
2. 动态侧车每次请求耗时约 0.5–1 s（不含 Node 网络请求），`timeoutMs` 默认 `30000`，允许 `1000–300000`。
3. `X-Khronos` 等于签名时刻的 Unix 秒；同一请求的 `X-Khronos` 与 `_rticket` / `x-ss-req-ticket` 由 Node 侧统一刷新。

## 4. 侧车接口契约

### 4.1 调用

```bash
python scripts/android-dynamic-signer-cli.py \
  --manifest /private/dcd/android_dynamic_profile_16.2.0.json
```

也可以设置环境变量 `DCD_ANDROID_DYNAMIC_MANIFEST` 后省略 `--manifest`。可选 `--timeout-ms` 覆盖 manifest 的 `timeoutMs`（仍限制在 1000–300000）。

在 DCD 会话包（`0600`）里配置：

```json
{
  "command": "python",
  "args": [
    "scripts/android-dynamic-signer-cli.py",
    "--manifest",
    "/private/dcd/android_dynamic_profile_16.2.0.json"
  ],
  "cwd": "/opt/doubao-cloud-dispatch",
  "timeoutMs": 30000
}
```

Windows 将 `python` 与路径替换为本地实际值（例如 `C:\\...\\python.exe` 和私有 manifest 绝对路径）；`cwd` 用于解析 manifest 中相对路径。

### 4.2 stdin

```json
{"url":"https://api0-normal-gl.doubao.com/chat/completion?...","headerBlob":"cookie\r\n...\r\naccept-encoding\r\ngzip, deflate, br","nowMs":1760000000000}
```

- `url`：非空字符串，已带刷新后的 `_rticket`。
- `headerBlob`：非空字符串，30 对 header，键值均以 `\r\n` 分隔。
- `nowMs`：可选，Unix 毫秒；缺省取侧车当前时间。

### 4.3 stdout

成功（退出码 0）：

```json
{
  "ok": true,
  "headers": {
    "X-Perseus": "...",
    "X-Medusa": "...",
    "X-Gorgon": "...",
    "X-Helios": "...",
    "X-Ladon": "...",
    "X-Argus": "...",
    "X-Khronos": "1760000000"
  },
  "meta": {
    "backend": "dynamic-native",
    "appVersion": "16.2.0",
    "appVersionCode": 16020040,
    "librarySha256": "<sha256>",
    "offset": "0x19fd95",
    "golemElapsedMs": 431,
    "frameSign": true
  }
}
```

失败（退出码非 0）：

```json
{"ok":false,"error":"library_hash_mismatch"}
```

错误码：

| 错误码 | 含义 |
| --- | --- |
| `manifest_required` / `manifest_missing` / `manifest_invalid` | 未传 manifest、文件不存在或读取失败 |
| `manifest_schema_mismatch` | `schema` 不是 `dcd.android-dynamic-profile/v1` |
| `library_path_missing` / `library_hash_mismatch` | 原生库不存在或 SHA-256 不匹配 |
| `golem_executable_missing` / `golem_cwd_missing` / `unicorn_library_missing` | Golem 可执行文件、工作目录或 Unicorn DLL/SO 缺失 |
| `dex_path_missing` / `dex_paths_required` | dex 文件缺失或未配置 |
| `native_method_required` | native 类/方法/签名不完整 |
| `bootstrap_profile_missing` / `bootstrap_init_config_missing` | bootstrap profile 或 init config 缺失 |
| `signer_offset_required` / `signer_offset_invalid` | helper offset 缺失或不是合法整数 |
| `timeoutMs_invalid` / `timeoutMs_out_of_range` | 超时参数非法 |
| `invalid_json_input` / `url_required` / `headerBlob_required` / `invalid_nowMs` | stdin 参数非法 |
| `signer_timeout` / `signer_spawn_failed` | golem 超时或无法启动 |
| `signer_failed` / `signer_output_invalid` / `signer_headers_invalid` | golem 返回非 0、非 JSON 或 headers 结构异常 |
| `signer_headers_missing` / `signer_khronos_invalid` | 缺七个动态头或 `X-Khronos` 非 Unix 秒 |

出口错误信息不包含 URL、header 值或 golem stderr；golem stderr 含 profile 回调值，只在本地捕获并丢弃。

## 5. 私有 manifest（`dcd.android-dynamic-profile/v1`）

完整模板见 [`scripts/android-dynamic-manifest.example.json`](../scripts/android-dynamic-manifest.example.json)，机器可读 JSON Schema 见 [`scripts/android-dynamic-manifest.schema.json`](../scripts/android-dynamic-manifest.schema.json)。示例中的所有 `REPLACE_WITH_*`、`private/` 路径与 `0x0` 都是占位符，不能直接用于签名；schema 与侧车运行时校验保持同向演进，兼容规则见 [`mobile-versioning.md`](mobile-versioning.md)。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schema` | 是 | 固定 `dcd.android-dynamic-profile/v1` |
| `app.package` / `versionName` / `versionCode` / `abi` | 建议 | 版本识别与审计元数据，原样回显在侧车 `meta`（不含设备信息） |
| `library.path` | 是 | `libmetasec_ml.so` 相对 manifest 或绝对路径 |
| `library.sha256` | 建议（强烈） | 原生库 SHA-256；不匹配直接拒绝执行，防止版本漂移或误用旧库 |
| `golem.executable` | 是 | 编译后的 Golem 示例可执行文件（Windows `golem_doubao.exe`，Linux/macOS 同名二进制） |
| `golem.unicorn` | 否（Windows 实际上需要） | Unicorn 动态库路径；写入子进程环境变量 `GOLEM_UNICORN` |
| `golem.cwd` | 是 | 子进程工作目录；相对路径基于 manifest 目录 |
| `golem.args` | 否 | 追加给 golem 的参数数组（一般留空） |
| `dex` | 是 | dex 元数据文件数组；16.2.0 使用 `classes37.dex`、`classes15.dex`（用于多级类继承解析，不执行字节码） |
| `native.class` / `method` / `signature` | 是 | `libmetasec_ml.so` 通过 `RegisterNatives` 注册的入口（16.2.0 为 `ms/bd/c/w3.a`；`entry` 为可选审计字段） |
| `signer.offset` | 是 | 版本签名 helper 的 Thumb 偏移（16.2.0 为 `0x19fd95`） |
| `signer.scene` | 否 | 传给 golem 的 `-scene`，默认 `1` |
| `bootstrap.profile` | 是 | 私有 `msb_profile.json` 路径（含设备/profile 回调状态，敏感） |
| `bootstrap.initConfig` | 是 | 私有 `msb_init_config.json` 路径（453 B init config，敏感） |
| `bootstrap.reportHost` | 否 | report host，默认可从 profile 得出；16.2.0 为 `https://mssdk.doubao.com` |
| `bootstrap.deviceId` / `installId` | 否（建议） | 设备作用域标识；来自目标设备/版本抓取，**不要提交** |
| `bootstrap.activity` | 否（建议） | Activity descriptor，例如 `com.larus.home.impl.alias.AliasActivity1;android` |
| `timeoutMs` | 否 | 侧车默认超时，默认 `30000` |

路径解析规则：相对路径均相对 manifest 所在目录；建议 manifest 与私有材料放在同一个 `0700` 目录中，manifest 及所有私有材料权限 `0600`。

## 6. Golem 构建与本地补丁说明

`libmetasec_ml.so` 是 ARM32/Thumb 原生库，仅导出 `JNI_OnLoad`，并在启动时通过 `RegisterNatives` 注册一个 `w3.a` 方法。全动态方案依赖 `isesword/golem` + 自编译 ARM32 Unicorn 的本地构建；仓库不打包第三方 golem 源码或 Unicorn 二进制，也不要求部署机从零实现模拟器。

本地构建需要保留以下最小改动（Windows 实测）：

1. `emulator/emulator.go`：`Config.DexPaths []string`，在 Android 初始化后按顺序 `LoadDexFile` 多个 dex（`classes37.dex` + `classes15.dex`）。
2. `emulator/native_call.go`：导出 `NativeMethods()`，可查看 RegisterNatives 注册表；并提供 32 位参数调用 helper。
3. `emulator/jni_dispatch.go`：补齐 JNI 环境/对象/字符串/数组与常见 `java.*` 方法分发，覆盖 `w3.a` 初始化与 `MS.b` 回调。
4. `internal/emu/unicorn_purego.go`：本地 Unicorn 绑定修正。
5. `examples/doubao/`：命令行示例，支持 `-so`、`-profile`、`-init-config`、`-dex`、`-device-id`、`-install-id`、`-activity`、`-report-host`、`-offset`、`-scene`、`-native`、`-test-offset`、`-extra-init`、`-dump-natives`、`-stdin-request`、`-json-out`。

构建命令（3080 Windows，MinGW + Go）：

```powershell
$env:Path = 'C:\mingw64\bin;' + $env:Path
cd <golem>/examples/doubao
go build -tags unicorn -o ..\..\golem_doubao.exe .
```

运行需要 `GOLEM_UNICORN` 指向自编译的 `libunicorn.dll`（Linux 为 `libunicorn.so`）。动态侧车会自动传入 manifest 的 `golem.unicorn`。

**32 位调用陷阱**：Golem 的 `CallArg` 中 `Uint64` 会映射为占两个寄存器的 `ArgU64`。传给签名 helper 的两个指针参数必须用 32 位 `Ptr`/`Uint32`/`Word`，例如：

```go
emulator.CallOffset(m, *offset, emulator.Ptr(urlPtr), emulator.Ptr(hdrPtr))
```

若误用 `emulator.Uint64(urlPtr)` / `Uint64(hdrPtr)`，`r1` 会为空，helper 直接返回 NULL。这是早期“冷 golem 调 offset 返回 0”的根因之一。

`-json-out` 会把 golem 自身诊断输出重定向到 stderr，stdout 只输出一行 JSON（`{"ok":true,"headers":{...},"meta":{...}}`）；`-stdin-request` 从 stdin 读取 `{url,headerBlob,nowMs}`，`nowMs` 覆盖 `-epoch`。

## 7. 复现验证

### 7.1 离线单点验证

```bash
printf '%s' '{"url":"...","headerBlob":"...","nowMs":1760000000000}' \
  | python scripts/android-dynamic-signer-cli.py \
      --manifest /private/dcd/android_dynamic_profile_16.2.0.json
```

检查点：

- 退出码 0，stdout 为单行 JSON；
- `headers` 同时包含七个 `X-*` 头，`X-Khronos` 为 10 位 Unix 秒；
- golem stderr 中出现真实 `w3.a` 初始化命令（`0x01000003` → `0x02000011` → `0x04000001` → `0x04000002` → extra init → `0x0200000A`）与 helper 返回地址；
- 同一请求重复跑，`X-Perseus` / `X-Medusa` 随 nonce/trace 变化，而非固定快照值。

### 7.2 真实服务端验收

准备私有 `ee_info_live.bin`（从已登录设备的 `/data/data/com.larus.nova/files/ee.info` 以应用 uid 读取，例如 Frida `FileInputStream` + Base64），刷新时间戳后调用现有网关验收脚本（示例）：

```bash
node gateway_chat_dynamic_accept.mjs 302
```

验收应满足：

- HTTP 200，`text/event-stream`；
- `responseEncrypted=true`，SSE 能解密出 `SSE_ACK` / `FULL_MSG_NOTIFY` / `STREAM_CHUNK` / `SSE_REPLY_END`；
- `finishReason=succeed:completion`；
- `android.eeEntryId` 使用 `chat_complet` 条目；
- `android.signedHeaderLengths` 为动态输出（16.2.0 实测 `480/328/52/48/8/8/10`）。

`ee_info` 的 `chat_complet` 条目通常有 `r_exp=10800`（3 小时）有效期，过期报 `MOBILE_OFFLINE_ANDROID_EE_EXPIRED`，需要从真机重新读取最新 `ee.info` 并更新私有会话包。

> 2026-12-21 实测记录：在补齐真机最新 `ee.info` 后，动态侧车生成七头，网关对 `/chat/completion` 真实发送文本 `302`，返回 HTTP 200、`conversationId=38461428208137474`、`questionId=64816220885078274`、`lastMessageIndex=2`、`finishReason=succeed:completion`、`responseEncrypted=true`、`wireBodyLength=5456`。原始 meta/SSE 与会话包只存私有备份目录。

## 8. 新版本适配流程（版本迭代）

设计目标是“版本差异进 manifest，不重写 sidecar/Node”。应用升级后按以下顺序重新产出该版本 manifest，并在版本矩阵登记结果：

1. **提取材料**：从目标 APK 取 `libmetasec_ml.so`（armeabi-v7a）与相关 dex；记录 `versionName` / `versionCode`；计算库 SHA-256 写入 `library.sha256`。
2. **确认 native 注册**：用 golem `-dump-natives` 确认 `RegisterNatives` 表（16.2.0 仅注册 `ms/bd/c/w3.a(IIJLjava/lang/String;Ljava/lang/Object;)Ljava/lang/Object;`，入口 `+0x16b009`）；更新 `native`。
3. **刷新 bootstrap profile / init config**：抓取该版本启动阶段真实的 `w3.a` 初始化命令与 profile 回调；更新私有 `msb_profile.json`、`msb_init_config.json`、`reportHost`、`deviceId`、`installId`、`activity`。这些值含设备/账号作用域信息，只放本地 `0600`。
4. **定位签名 helper offset**：在该版本 `libmetasec_ml.so` 中定位签名 helper（可结合真机 Frida 对签名调用栈或交叉引用分析），用 golem `-test-offset` / `-stdin-request` 验证返回非空七头；更新 `signer.offset` 与 `scene`。
5. **离线固定向量**：保留该版本一组 URL/headerBlob/nowMs 输入与输出到私有备份，确认动态输出可重复且头长度为合理范围。
6. **真实服务端验收**：用真机最新 `ee.info` 更新私有会话包，跑 §7.2；至少验证一次新会话 + 一次续聊，记录状态码、`finishReason`、头长度与 `responseEncrypted`。
7. **登记版本矩阵**：只把真实验收通过的版本标为“已验证”；未验证版本必须保持待验证，不得仅凭 offset 能跑就宣称可用。

### 8.1 升级预检与候选 manifest

[`scripts/android-dynamic-upgrade.py`](../scripts/android-dynamic-upgrade.py) 把可自动化的部分固化下来：读取新 APK 元数据、计算 `libmetasec_ml.so` SHA-256、解析 dex 类定义并定位 native 类的继承闭包、与上一版私有 manifest 做差异报告；`prepare` 还会提取所需 dex/库并生成候选 manifest。它只产出 **`candidate_unverified`**，不会自动写成 `verified-live`，也不会自动定位 offset 或抓取 bootstrap。

```bash
# 1) 只做差异报告（不写库/dex）
python scripts/android-dynamic-upgrade.py inspect \
  --apk /private/doubao_16.2.1.apk \
  --base-manifest /private/dcd/android_dynamic_profile_16.2.0.json \
  --report /private/dcd/16.2.1/upgrade_report.json

# 2) 完成 offset / bootstrap 抓取后，在空目录生成候选 manifest
python scripts/android-dynamic-upgrade.py prepare \
  --apk /private/doubao_16.2.1.apk \
  --base-manifest /private/dcd/android_dynamic_profile_16.2.0.json \
  --out-dir /private/dcd/profiles/16.2.1 \
  --signer-offset <重新定位后的 offset> \
  --bootstrap-profile /private/dcd/profiles/16.2.1/msb_profile.json \
  --bootstrap-init-config /private/dcd/profiles/16.2.1/msb_init_config.json
```

- `inspect` 默认使用 `androguard` 读取 APK 包名与版本；若环境没有该依赖，可传入 `--package`、`--version-name`、`--version-code` 明确覆盖。
- 若库哈希变化，候选 manifest 不会沿用旧 `native.entry`（可选审计字段）；旧的 `signer.offset` 也不会被自动沿用，必须由 `--signer-offset` 显式提供。
- 输出目录、报告、提取出的库/dex 与候选 manifest 都是私有材料，保持 `0700`/`0600`，禁止提交到仓库或粘贴到聊天/日志。

当前版本矩阵：

| Android 版本 | versionCode | ABI | 动态签名 | 真实服务端验收 | 备注 |
| --- | ---: | --- | --- | --- | --- |
| 16.2.0 | 16020040 | armeabi-v7a | 已验证 | HTTP 200 / `succeed:completion` | 当前基线；manifest 锚点见私有文件 |
| 其他版本 | — | — | 待适配 | 未验证 | 按 §8 重新提取材料并登记 |

## 9. 已知限制

- **版本锚点仍需人工确认**：`scripts/android-dynamic-upgrade.py` 已自动化 APK 元数据、库哈希、dex 类闭包与候选 manifest 生成，但仍不能自动定位 signer helper offset，也不能代替真机抓取 bootstrap profile/initConfig 与 `ee.info`；应用升级后必须人工验证这些锚点并完成真实服务端验收。
- **平台验证范围**：Golem + Unicorn 构建与真实验收在 Windows x64（3080）完成；Linux/macOS 未做端到端实测，路径、动态库后缀和 `GOLEM_UNICORN` 需按本机调整。
- **依赖私有设备材料**：全动态签名只负责七个 `X-*` 头；请求仍需有效 Cookie、`x-Tt-Token`、`ee.info`、ticket guard 会话头和 `chat_complet` 会话密钥。缺少有效登录态或 `ee.info` 过期仍会失败。
- **性能**：每次请求启动独立 Golem 进程，冷启动约 0.5–1 s；不要在同一进程内并发复用；需要高并发时由上层串行或池化调度。
- **调试输出**：不要打开把 golem stderr 回显到日志的开关；该输出包含 profile 回调值等敏感信息。

## 10. 相关文件

| 路径 | 说明 |
| --- | --- |
| `scripts/android-dynamic-signer-cli.py` | 全动态侧车 stdio 入口 |
| `scripts/android-dynamic-upgrade.py` | 新版本 APK 升级预检与候选 manifest 生成（本地私有输出，不标 verified-live） |
| `scripts/android-dynamic-manifest.example.json` | 私有 manifest 模板（占位符） |
| `scripts/android-dynamic-manifest.schema.json` | `dcd.android-dynamic-profile/v1` 机器可读 JSON Schema |
| `docs/mobile-offline-overview.md` | iOS / Android 离线签名总览与版本矩阵 |
| `docs/mobile-versioning.md` | 版本化、状态定义、升级与回滚 Runbook |
| `scripts/android-offline-signer-cli.py` | 旧快照侧车（回归对照） |
| `src/cloud/android-offline.mjs` | Node 侧 KDF/ChaCha20/headerBlob/`runAndroidSigner` 契约 |
| `docs/android-chacha20-16.2.0.md` | 16.2.0 协议、KDF、ChaCha20 与旧侧车说明 |
| `test/cloud-android-offline.test.mjs` | Android 离线协议与 Node 侧车契约单测 |
| `test/cloud-android-dynamic-signer.test.mjs` | 动态侧车 manifest 校验与错误路径单测 |
| `test/cloud-android-dynamic-upgrade.test.mjs` | 升级预检 dex 类闭包解析、候选 manifest 生成与拒绝路径单测 |