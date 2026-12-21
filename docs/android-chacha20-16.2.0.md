# Android 豆包 16.2.0 载荷加密与 `ee.info` 逆向记录（ChaCha20）

> 状态：**逆向结论已闭环（载荷加密 / KDF / nonce / `ee.info` 映射）；动态 HTTP 签名头仍在分析中；尚未接入网关离线签名路径。**  
> 适用版本：Android `com.larus.nova` 16.2.0（versionCode `16020040`）。  
> 范围：仅用于操作你自己拥有并已获授权的账号与设备。本文不含任何真实 Cookie、Token、会话密钥、`ee.info` 材料、请求头原文或用户标识。

## 1. 结论摘要

| 项目 | 状态 | 结论 |
|---|---|---|
| 载荷加密算法 | ✅ 已复现 | `libsscronet.so` 内联 **ChaCha20（RFC 8439）**；长度保持 XOR；32B key + 12B nonce，初始 `counter=0` |
| 会话密钥派生（KDF） | ✅ 已复现 | `ee.info` 每条 128 字符 Base64 解出 96B：`IV(16) + AES-128-CBC密文(48) + HMAC-SHA256(32)`；校验 HMAC 后 AES-CBC 解出 32B key |
| `ee.info` 业务映射 | ✅ 已实测 | 默认条目（`type=2`）用于普通 IM 请求；`type=1` 按 `<uid>+chat_complet` / `<uid>+single_chain` / `<uid>+multi_chain` 与请求路径匹配 |
| 请求 nonce | ✅ 已复现 | 请求头 `x-tt-e-p` 的 Base64 解码值 = 12B 请求 nonce；每次请求独立随机 |
| 响应 nonce 与流式解密 | ✅ 已复现 | 响应头 `x-tt-e-p` 的 Base64 解码值 = 12B 响应 nonce；响应头 `x-tt-e-b: 1`；流式分块按字节偏移连续生成密钥流 |
| 动态 HTTP 签名头（`X-Gorgon` / `X-Medusa` 等） | 🟡 未复现 | 已确认请求头全部存在并开始定位 `libmetasec_ml.so`；详见第 6 节 |
| 网关离线签名集成 | ⬜ 未完成 | 当前仓库的 `mobile-android` 离线路径尚未接入本文算法，不应宣称 Android 已可离线直连 |

## 2. 数据路径

Android 聊天请求实际链路：

```text
FlowMessageImpl
  → MessageRequestV2
  → libomnisdk.so（sse_request.cpp）
  → Java 桥接 com.larus.im.internal.jni.dependency.OmniHttpCallByNative.stream/streamV2
      （此层可读明文 URL / headers / JSON body / SSE）
  → TTNet / libsscronet.so（动态签名头 + ChaCha20 载荷变换）
  → libttboringssl.so（TLS）
```

`/chat/completion` 请求体与响应体在进入 TLS 之前已经由 `libsscronet.so` 做 ChaCha20 变换；HTTP 头仍包含完整动态签名头（见第 6 节）。

## 3. `ee.info` 材料模型

设备文件路径：

```text
/data/data/com.larus.nova/files/ee.info
```

文件为 JSON 数组，每条记录字段：

| 字段 | 说明 |
|---|---|
| `id` | 材料标识。默认条目为 16 位 hex；业务条目形如 `<uid>+chat_complet`、`<uid>+single_chain`、`<uid>+multi_chain`（`chat_complet` 为实际截断拼写） |
| `type` | `2` 为全局/默认材料；`1` 为按业务路径绑定的材料 |
| `key` | 128 字符 Base64，解码为 96B 的 KDF 输入（见第 4 节） |
| `ticket` | 192 字符 Base64，对应请求头 `x-tt-e-t` 的整段 token |
| `expire` / `r_exp` | 过期时间与有效期（秒）；实测 `type=2` 的 `r_exp=259200`，`type=1` 业务条目为 `10800` |

### 3.1 与业务路径的对应关系（实测）

| 条目类型 | `type` | 请求头 `x-tt-e-t` 实测匹配路径 |
|---|---:|---|
| 默认条目 | 2 | `/im/chain/recent_conv` 等普通 IM 请求 |
| `<uid>+chat_complet` | 1 | `/chat/completion` |
| `<uid>+single_chain` | 1 | `/im/chain/single` |
| `<uid>+multi_chain` | 1 | `/im/chain/multi`（按命名对应；测试窗口未触发该请求） |

- 请求头 `x-tt-e-t` 与对应条目 `ticket` 逐字节相等；切换业务路径时选用哪个条目由客户端按 URL/场景选择。
- `/chat/completion` 的请求体使用 `<uid>+chat_complet` 条目派生出的 32B 会话密钥。
- 每个请求头 `x-tt-e-p` 为临时随机 12B nonce 的 Base64 编码，与条目 `ticket`/`key` 无关，不能复用其他请求的 nonce。

## 4. 会话密钥派生（KDF）

入口位于 `libsscronet.so` 的 `0x2bfdf8`（16.2.0 版本偏移，随版本可能变化）。输入为 `ee.info` 的 `key` Base64 解码后的 96B：

```text
raw = Base64Decode(entry.key)        # 96 bytes
A   = raw[0:16]                      # 16B IV
B   = raw[16:64]                     # 48B AES-128-CBC ciphertext
C   = raw[64:96]                     # 32B HMAC-SHA256 tag

# 1) 完整性校验
C == HMAC-SHA256(key = hmacKey, msg = A || B)

# 2) AES-128-CBC 解密
P = AES-128-CBC-Decrypt(key = aesKey, IV = A, ciphertext = B)
session_key = PKCS7_Unpad(P)         # 32 bytes
```

`hmacKey` 与 `aesKey` 各为 16 字节字符串，来自 native manager 对象的两个字段（分别位于 `mgr+8` 与 `mgr+4` 所指向字符串结构的数据区 `+4`）。它们属于敏感配置，不随本文发布，也不能从公开仓库推导；实际使用时请从自己的已授权设备/会话材料中获取并仅存于本地 `0600` 文件。

校验失败的条目不会参与解密；实测 4 条 `ee.info` 材料均通过 HMAC 校验并各自派生出不同的 32B 会话密钥。

## 5. ChaCha20 载荷加密

### 5.1 算法

- 标准 ChaCha20（RFC 8439，20 轮，常量 `expand 32-byte k`）。
- 32B key（第 4 节派生）+ 12B nonce + 32-bit block counter。
- 加解密均为明文与密钥流逐字节 XOR，密文长度等于明文长度；不存在 padding 或压缩。

### 5.2 请求

- 请求体为明文字节，使用条目会话 key 与请求 nonce `Base64Decode(request.headers["x-tt-e-p"])`。
- 单次流式调用，初始 `counter=0`、`offset=0`，明文 → 线上密文；解密同理。

### 5.3 响应

- 响应 HTTP 头包含 `x-tt-e-b: 1` 与 `x-tt-e-p: <Base64>`；`Base64Decode(x-tt-e-p)` 为 12B 响应 nonce（与请求 nonce 不同）。
- 响应密钥与对应请求相同（来自同一 `ee.info` 条目）。
- 响应 SSE 流式数据被拆成多个 ChaCha 调用；每个调用携带字节偏移 `offset`，密钥流按以下方式从任意字节偏移生成：

```text
counter = offset // 64
skip    = offset % 64
# 取 block(key, nonce, counter)[skip:]
# 后续块 counter+1、counter+2... 连续；密文 XOR 密钥流 = 明文
```

- 响应头 `x-tt-e-p` 只下发 nonce；每个响应的流偏移从 0 开始、按已处理的明文字节数递增。

### 5.4 头字段行为对比

| 头字段 | 来源 | 是否随请求变化 | 用途 |
|---|---|---|---|
| `x-tt-e-t` | `ee.info` 条目 `ticket`（Base64 编码后原样） | 同一业务条目/有效期内不变 | 选择密钥材料 / 会话绑定 |
| `x-tt-e-p`（请求） | 每次请求随机 12B 的 Base64 | 每个请求变化 | 请求体 ChaCha20 nonce |
| `x-tt-e-b` | 固定为 `1`（实测样本） | 不变 | 指示加密版本/开关 |
| `x-tt-e-p`（响应） | 服务端下发 12B 的 Base64 | 每个响应变化 | 响应流 ChaCha20 nonce |

## 6. 动态 HTTP 签名头（尚未复现）

`/chat/completion` 请求头同时包含：

```text
X-Gorgon, X-Medusa, X-Perseus, X-Helios, X-Ladon, X-Argus, X-Khronos,
bd-ticket-guard-client-data, bd-ticket-guard-key-sign, X-Tt-Token, ...
```

已知事实：

- `X-Khronos` 与请求时间戳相关；`X-Ladon`、`X-Argus` 为较短 Base64；`X-Medusa`、`X-Perseus`、`X-Helios`、`X-Gorgon` 随请求变化。
- APK 内置 `libmetasec_ml.so`（ARM32/Thumb，仅导出 `JNI_OnLoad`）；Java 包装位于 `com.bytedance.mobsec.metasec.ml.*`（`MSManager`、`MSManagerUtils`、`MSConfig`），实现类为 `ms.bd.c.r3`。
- 测试中观察到 `MSManager.frameSign(String, int)` 被 `SecurityServiceImpl.C()` 调用，返回 `Map`：`signversion="1.0"`、`signinfo`、`lid`、`signvalue`、`frametype="1"`。该接口是 **帧签名**，不是 HTTP 头 `X-Medusa` 等的直接输出。
- `libsscronet.so` 内含 `process_mssdk_task.cc`、`security_signing_task.cc` 以及 `x-gorgon`、`x-ladon`、`x-argus`、`x-khronos` 等字符串，并存在 `mssdk_native` / `mssdk_config_v2` 配置键；HTTP 动态头的具体生成入口与参数仍在定位中。

> 因此，当前仅凭本文的 ChaCha20 + KDF 结论**不能**完成脱离设备的 Android 离线请求；还缺动态签名头生成。请勿将“载荷加密已闭环”表述为“Android 离线签名已完成”。

## 7. 验证方法与复核摘要

在一次 16.2.0 实测探针（应用启动后发送测试消息，截获 3 个 `/chat/completion` 请求与对应 SSE 响应）中：

- 3/3 请求：`x-tt-e-t` 与 `ee.info` 的 `<uid>+chat_complet` 条目逐字节匹配；`x-tt-e-p` Base64 解码的 12B nonce 与该请求 ChaCha 调用 nonce 一致；条目派生 key 与调用 key 一致。
- 3/3 请求：纯 Python ChaCha20 参考实现可从明文得到线上密文，也可从密文还原明文（JSON 请求体）。
- 对 65 个响应流分块（覆盖多个响应、不同 stream offset）逐一验证：以响应头 `x-tt-e-p` 解码 nonce 与同一 key，按 `counter = offset // 64`、块内 `offset % 64` 生成密钥流，XOR 结果与 Hook 解密明文逐字节相等。
- 敏感原始抓包、`ee.info` 原文、真实 Cookie/请求头和派生密钥未包含在仓库中；仅在本地受限目录私有备份。

## 8. 复现建议与安全边界

- 参考实现（纯算法、不含真实密钥，尚未接入网关）：`scripts/android-chacha20-reference.mjs`（`deriveAndroidSessionKey` / `chacha20Xor` / `chacha20XorAtByteOffset`，可用 `node scripts/android-chacha20-reference.mjs` 运行自检）。
- 仅在你自己的已授权设备/账号上抓包；不要使用他人 Cookie 或会话材料。
- 先通过本地抓包拿到某次 `/chat/completion` 的明文请求（或明文 JSON 模板）、请求头 `x-tt-e-t` / `x-tt-e-p`、响应头 `x-tt-e-p` 与线上密文，再核对 ChaCha20 参考实现。
- `ee.info` 的 `key`/`ticket`、派生 `session_key`、Cookie、`X-Tt-Token` 以及动态头原文均按凭据管理：只放 `0600` 本地文件，不写日志、不进聊天、不进 Git。
- 公开文档/代码只保留字段结构、算法描述与不含真实密钥的测试向量。

## 9. 下一步

- 定位 `libsscronet.so` / `libmetasec_ml.so` 中 `X-Gorgon`、`X-Medusa`、`X-Perseus`、`X-Helios`、`X-Ladon`、`X-Argus`、`X-Khronos` 的生成入口与输入参数，补齐动态签名头。
- 在动态头可复现后，产出 Android 离线会话包格式（与 iOS 的 `mobile-ios.json` 隔离）和 `/chat/completion` 端到端验收用例。
- 若后续 `libsscronet.so` 版本变化，需重新核对 KDF 与 ChaCha20 函数偏移；算法结构（RFC 8439 + 96B 材料）可作为排查起点。