# 豆包 Android 16.2.0 离线协议（ChaCha20 载荷加密 / 30 对 header blob / ARM32 Unicorn 侧车签名）

> 跨平台总览与版本矩阵见 [`mobile-offline-overview.md`](mobile-offline-overview.md)；动态签名 manifest 契约、版本升级与回滚见 [`mobile-versioning.md`](mobile-versioning.md)。本文中的旧快照侧车只作回归对照，生产路径使用 [`android-dynamic-signer.md`](android-dynamic-signer.md) 描述的全动态侧车。

> 适用范围：`com.larus.nova` **16.2.0**（versionCode `16020040`，`armeabi-v7a`，32 位 ARM）  
> 状态（2026-12-21）：**已闭环并接入** `src/cloud/android-offline.mjs` 与 `src/cloud/mobile-offline.mjs`；离线签名、加密请求与加密 SSE 响应均已在真实服务端完成 E2E 验收（新会话 + 续聊，HTTP 200 + `SSE_ACK` + `CHUNK_DELTA` 解密文本）。  
> 安全边界：本文只记录公开结构、偏移量和算法流程，**不包含**真实 Cookie / Token / `ee.info` / KDF 密钥 / 签名字节（那些只存在本机私有材料与会话包中）。

本文件记录在 **不依赖真机在线签名服务** 的前提下，用 Node.js 网关重建 Android 原生 `/chat/completion` 请求并解密其 SSE 响应所需的协议细节。

---

## 1. 与 iOS 路径的核心差异

| 项目 | iOS（已有） | Android 16.2.0（本文） |
|---|---|---|
| 请求签名 | `bd-ticket-guard-*` + PB 模板走 Grace/原生路径 | 7 个动态头由 `libmetasec_ml.so` 内部统一生成，离线侧车提供 |
| 动态头 | 固定集合，客户端可直接刷新 | `x-ss-req-ticket` / `x-tt-e-t` / `x-tt-e-p` / `x-tt-trace-id` 等需要与 30 对 header blob 对齐 |
| 请求体 | 明文 PB（由 `pbTemplateB64` 拼装） | **ChaCha20 加密**（密钥来自 `ee.info` + `libsscronet.so` KDF） |
| 响应体 | 明文 SSE | 响应头带 `x-tt-e-p` nonce 时，响应体同样 **ChaCha20 加密**（按字节偏移解密） |
| 动态密钥材料 | `ticketGuard` | `bundle.android`：`eeInfo` + `kdf` + `signer` |
| 是否依赖设备 | 仅需 `ticketGuard` | 签名需要 ARM32 原生侧车（私有 Unicorn 快照或真机兼容进程），其余可完全离线 |

Android 与 iOS 共用 `buildMobileOfflineRequestForUrl` / `dispatchMobileOffline` 入口，通过 `profile: 'android'` 分流。

---

## 2. 请求/响应加密：`ee.info` + KDF + ChaCha20

### 2.1 密钥材料 `ee.info`

真机路径：`/data/data/com.larus.nova/files/ee.info`。该文件包含多个带作用域的密钥条目，聊天请求使用标签为：

```
<uid>+chat_complet
```

条目关键字段：

- `id`：`<uid>+chat_complet`
- `type`：`1`（聊天主请求，`chat_complet` / `chat_completion`）
- `key`：Base64 编码的 **96 字节** 信封：`IV(16) || AES-CBC 密文(48) || HMAC-SHA256(32)`
- `ticket`：写入 `x-tt-e-t` 的值
- `expire`：Unix 秒（浮点），过期后需要重新从真机拉取

注意：`ee.info` 里还有 `type=2` 等其它作用域条目，**不能直接用第一条**；选择顺序见 §4。

### 2.2 KDF：从 `ee.info` 解出 32 字节会话密钥

KDF 偏移位于 `libsscronet.so`（函数起始 `0x2bfdf8`），算法为：

```
iv        = envelope[0:16]
ciphertext= envelope[16:64]
tag       = envelope[64:96]
expected  = HMAC-SHA256(M1_HMAC_KEY, iv || ciphertext)
assert(tag == expected)
plain48   = AES-128-CBC-Decrypt(M2_AES_KEY, iv, ciphertext)   # 关闭自动 padding
sessionKey = plain48[0:32]        # 后 16 字节是 PKCS#7 padding（0x10 * 16）
```

实现细节（**容易踩坑**）：Node.js `crypto.createDecipheriv('aes-128-cbc', ...)` 默认自动去 PKCS#7 padding，因此必须显式 `decipher.setAutoPadding(false)`，否则 48 字节输出会被截成 32 字节，后续手工校验会报长度错误。`scripts/android-chacha20-reference.mjs` 和 `src/cloud/android-offline.mjs` 都按该方式实现。

`M1_HMAC_KEY` 与 `M2_AES_KEY` 各为 16 字节，已确认为固定常量；**属于敏感配置**，只允许通过运行时 `bundle.android.kdf`（Base64）注入，不能写入仓库/文档/日志。

### 2.3 ChaCha20 载荷

- 算法：标准 **ChaCha20**（IETF，12 字节 nonce，32 位 block counter，初始 counter=0）。
- 密钥：`sessionKey`（上一步得到）。
- nonce：请求使用 `x-tt-e-p` header 的 12 字节原值；响应使用响应头 `x-tt-e-p`。
- 初始计数器：从 **0** 开始；对长载荷按 `blockIndex = floor(byteOffset / 64)` 推进，块内偏移 `byteOffset % 64`。
- 响应是按流顺序加密的：SSE 每个 chunk 必须使用 **累计字节偏移** `chacha20XorAtByteOffset(sessionKey, nonce, offset, chunk)`，不能每个 chunk 重置 counter。

Node 实现参考 `scripts/android-chacha20-reference.mjs`（可独立自检，不依赖侧车和网络）：

```bash
node scripts/android-chacha20-reference.mjs
```

---

## 3. 动态七个请求头

`libmetasec_ml.so` 在聊天 URL 下生成以下 7 个签名头（由离线侧车输出）：

| Header | 真实样本长度（`fresh295`） | 说明 |
|---|---:|---|
| `X-Perseus` | 600 | 主签名体（真机 536/540 也可被服务端接受） |
| `X-Medusa` | 368 | 多段签名；首字节与 `X-Argus` 首字节固定 XOR `0x07` |
| `X-Gorgon` | 52 | 经典风控签名 |
| `X-Helios` | 48 | 会话票据相关签名 |
| `X-Ladon` | 8 | 短票据 |
| `X-Argus` | 8 | 短签名；`X-Argus[0] = X-Medusa[0] ^ 0x07` |
| `X-Khronos` | 10 | `fixed_time - 1` 的十进制 ASCII（不是当前真实时间；侧车用固定的 `fixed_time`） |

### 3.1 原生入口

- 库：`libmetasec_ml.so`（2,640,896 字节，SHA-256 `b09e9c087c9aa9e2ca93e411de110ccfb9ec038be768dbe6ea900e6406089458`）
- 签名函数：偏移 `+0x19fd94`（Thumb 入口 `+1 = 0x19fd95`）
- 错误/禁用入口：`+0x19ed94`（不要用）
- 该 `.so` 不含 `Java_ms_bd_c_*` JNI 导出；聊天请求也不走 `Java/SsCronet/Cronet API` 可见路径。

当前工程化方式：Windows/Linux 侧运行私有 ARM32 Unicorn 侧车（`emu_signer_snap.py` + 私有快照 `snap_chat_slots16`），由公开桥 `scripts/android-offline-signer-cli.py` 通过 stdio 调用；**桥脚本本身不含敏感材料**，侧车目录与快照不出现在仓库。

---

## 4. 30 对 Header Blob 与字段刷新

`libmetasec_ml.so` 的签名输入是一个按固定顺序拼接的 header blob：**30 对 `name\r\nvalue\r\n`**，最后一项 value 后**没有**尾随 CRLF（即 `split('\r\n')` 恰好 60 段）。顺序必须与真机完全一致（见 `ANDROID_SIGN_BLOB_HEADERS`）：

```
Host
Connection
x-tt-trace-id
x-tt-e-b
x-tt-e-t
x-tt-e-p
x-ss-req-ticket
X-Argus
X-Ladon
X-Gorgon
X-Medusa
X-Perseus
X-Khronos
X-Helios
x-tt-dt
x-tt-app-init-region
x-tt-app-init-region-id
x-tt-store-region
x-tt-store-region-id
sdk-version
passport-sdk-version
cookie
x-tt-token
x-vc-bdturing-sdk-version
bd-turing-verify-status
bd-turing-bypass
x-tt-req-id
x-tt-cp-yield
content-type
content-length
```

### 4.1 每次请求前必须刷新的字段

1. `_rticket`（query）：写入 `nowMs`
2. `x-ss-req-ticket`：`String(nowMs + 1)`（真机为 13 位毫秒时间戳）
3. `x-tt-trace-id`：`00-<32 hex>-<16 hex>-01`
4. `x-tt-e-p`：随机 12 字节 Base64；**同一个值**既作为请求 ChaCha20 nonce，也写进 blob
5. `x-tt-e-t`：选中 `ee.info` 条目的 `ticket`
6. `content-length`：请求体密文的字节长度

其余头和 Cookie 来自会话包 `headers`（由导入脚本清洗 hop-by-hop 头后保存）。

### 4.2 `ee.info` 条目选择顺序

`selectAndroidEeEntry(eeInfo, uid, nowSec)` 按以下优先级查找并校验未过期：

1. `id === `${uid}+chat_complet``
2. `id` 含 `chat_complet`（兼容变体）
3. 第一条 `type === 1`
4. 第一条 `type === 2`

所有候选都要求 `expire` 存在且大于 `nowSec`；找不到则抛 `MOBILE_OFFLINE_ANDROID_EE_MISSING`。

### 4.3 侧车 stdio 协议

公开桥：`scripts/android-offline-signer-cli.py`

```bash
python scripts/android-offline-signer-cli.py --emulator-dir <私有emu目录> --snapshot <私有快照名>
```

- stdin：`{"url":"https://api0-normal-gl.doubao.com/chat/completion?...","headerBlob":"Host\r\n...\r\ncontent-length\r\n123","nowMs":1797840885271}`
- stdout：`{"ok":true,"headers":{"X-Perseus":"...","X-Medusa":"...","X-Gorgon":"...","X-Helios":"...","X-Ladon":"...","X-Argus":"...","X-Khronos":"..."},"meta":{"reason":"returned","slot":9,...}}`
- 失败时输出 `{"ok":false,"error":"..."}` 并非零退出。

本地实测（`snap_chat_slots16`，输入为真机 `fresh295` 的 header 集合）：`reason=returned, slot=9, dt=1.53s, out_len=1176`，七头长度 `600/368/52/48/8/8/10`。

---

## 5. 网关接入

### 5.1 关键模块职责

| 模块 | 职责 |
|---|---|
| `src/cloud/android-offline.mjs` | Android 协议纯函数：会话密钥派生、ChaCha20、`selectAndroidEeEntry`、`prepareAndroidOfflineRequest`、`validateAndroidMaterial` |
| `src/cloud/mobile-offline.mjs` | 统一移动端离线分发：`profile==='android' && bundle.android` 时进入 Android 路径；请求/响应加解密；状态回写；脱敏元数据 |
| `src/cloud/mobile-protocol.mjs` | 请求 payload 构造（`buildAndroidPayload`，默认工作台模式；`conversation_mode` 目前仍为 office 默认） |
| `scripts/import-mobile-offline.mjs` | 生成脱机会话包；Android 用 `--android-material` 附带 `eeInfo/kdf/signer` |
| `scripts/android-offline-signer-cli.py` | 公开 stdio 桥，加载私有侧车并输出七头 |
| `scripts/android-chacha20-reference.mjs` | 独立 ChaCha20 参考实现与自检 |

### 5.2 会话包字段（`bundle.android`）

```json
{
  "android": {
    "eeInfo": [
      { "id": "<uid>+chat_complet", "type": 1, "key": "<96B base64>", "ticket": "<x-tt-e-t>", "expire": 1797849902.124496 }
    ],
    "kdf": { "hmacKeyB64": "<16B base64>", "aesKeyB64": "<16B base64>" },
    "signer": { "command": "python", "args": ["scripts/android-offline-signer-cli.py", "--emulator-dir", "<private>", "--snapshot", "<private>"], "timeoutMs": 15000 }
  }
}
```

`validateMobileOfflineBundle('android', ...)` 会检查：`eeInfo` 非空、`kdf` 合法（16B）、`signer.command` 存在、`headers` 非空；错误码 `MOBILE_OFFLINE_ANDROID_*`。

### 5.3 导入与调用

```bash
# 导入（材料文件不入库）
node scripts/import-mobile-offline.mjs --profile android \
  --capture android_capture.json --android-material android-material.json --out mobile-android.json

# 网关调用
import { dispatchMobileOffline } from './src/cloud/mobile-offline.mjs';
await dispatchMobileOffline('android', { text: '你好', file: 'mobile-android.json' });
```

- `prepareAndroidOfflineRequest` 内部把 `sessionKey` 用 `Object.defineProperty` 设为**不可枚举**，因此 `JSON.stringify(prepared.android)` 不会泄漏密钥。
- `dispatchMobileOffline` 返回的 `android` 元数据只包含脱敏字段：`eeEntryId`、`requestTicket`、`traceId`、`signedHeaders`（长度信息）、`wireBodyLength`、`responseEncrypted` 等。

---

## 6. 真实服务端 E2E 验收结果（2026-12-21）

在 Windows 3080 上由 Node 网关直接向真实 `api0-normal-gl.doubao.com` 发起请求；侧车使用私有 ARM32 Unicorn 快照。全程未使用真机在线代理，**离线签名 + 离线加密 + 服务端解密/响应加密** 全链路已通。

| 用例 | 输入 | HTTP | 会话/消息状态 | 服务端响应（解密后） |
|---|---|---:|---|---|
| 首次新会话 `gateway_real_accept.mjs` | `297` | 200 / 4014ms | `conversationId=38461310473732610`，`lastMessageIndex=2`，`finishReason=succeed:completion` | “，你只发了 **297**，请问是想：…”；`SSE_ACK=1, FULL_MSG_NOTIFY=1, STREAM_MSG_NOTIFY=1, CHUNK_DELTA=11, SSE_REPLY_END=4` |
| 续聊 `gateway_followup.mjs` | `298` | 200 / 1905ms | 同一会话，`lastMessageIndex=7` | “，298 ✅ 继续吗？下一个是299？” |
| 续聊（切到公开桥 `scripts/android-offline-signer-cli.py`） | `299` | 200 / 1935ms | 同一会话，`lastMessageIndex=12` | “✅ 299 下一个是300，要继续吗？” |
| 续聊（最终代码，带 `mobile-protocol.mjs`） | `300` | 200 / 1989ms | 同一会话，`lastMessageIndex=17` | “300！到整百啦 继续吗？下一个301？” |

首次新会话的验收细节：`wireBodyLength=6400`，`responseEncrypted=true`，七头长度 `600/368/52/48/8/8/10`，`eeEntryId=4493082515222874+chat_complet`，`requestTicket=1797841429038`，`traceId=00-891e64202adbf456c65d4980a20b265b-891e64202adbf456-01`。

> 注：以上真实验收用到的 `real_mobile_android.json`（含 live Cookie/token/eeInfo/KDF）只保存在本机私有目录和敏感备份中，**不进入仓库、日志或聊天**。

### 6.1 失败对照（不是签名拒绝）

- `offline294` 复用旧工作会话时返回 `HTTP 200` 但只有 `SSE_REPLY_END end_type=3`、无 `SSE_ACK`；同会话随后出现 `DOWNLINK_CMD 50080 pull_msg_notify`，属于旧会话后台工作流/游标过期，不是签名校验失败。
- 复用 `option.unique_key` / `x-tt-trace-id` / `x-tt-e-p` 会命中服务端旧缓存 SSE；刷新这些字段后即恢复。
- 之前 Android 方向尝试过的失败路径（保留作踩坑记录）：错误入口 `0x19ed94`；把 `x-tt-e-t` 的 48B/32B 值当 key/nonce；hook `CRYPTO_chacha_20` 命中 0；`libmetasec_ml.so` 无 `Java_ms_bd_c_*`；`0x2d11c4` 不能 `Interceptor.attach`；Stalker/MemoryAccessMonitor 卡死；批量 hook 导致崩溃。

---

## 7. 测试命令

```bash
node scripts/android-chacha20-reference.mjs
node --test test/cloud-android-offline.test.mjs
```

`test/cloud-android-offline.test.mjs` 4 个用例覆盖：

1. `ee.info` KDF（关闭自动 padding）+ ChaCha20 任意字节偏移加解密；
2. `prepareAndroidOfflineRequest`：`_rticket`/`x-ss-req-ticket`/trace/nonce/ticket/content-length 刷新、30 对 blob 顺序、不可枚举 `sessionKey`；
3. 本地 HTTP 端到端：密文请求 + 分块密文 SSE（验证累计字节偏移）+ 会话状态回写；
4. 缺材料/非法 KDF/缺 signer 的结构化错误码。

全量 `npm test` 在 Windows 下为 216 pass / 6 fail；失败均为仓库既有 Windows `mode & 0o777 === 0o600` / 路径相关断言（POSIX 权限语义差异），与 Android 离线实现无关；Linux CI 下应为全绿。

---

## 8. 已知限制与后续可做项

- **版本限定**：偏移、快照和 30 对 header 顺序只针对 Android 16.2.0（`16020040`，`armeabi-v7a`）；升级版本需要重新抓 `libmetasec_ml.so` / `libsscronet.so` 与 `ee.info`。
- **签名依赖**：七头仍依赖私有 ARM32 Unicorn 侧车和快照；公开仓库只含 stdio 桥，不包含快照/密钥。
- **`ee.info` 有效期**：真实验收材料中条目 `expire=1797849902`；过期后需要从真机重新拉取。
- **工作台模式**：`buildAndroidPayload` 默认工作台模式，`conversation_mode` 目前为 office 默认；普通聊天模式可后续按抓包调整。
- **后续可做**：把侧车输入输出固化为更多回归夹具（脱敏）；补充真实服务端对 `X-Medusa` / `X-Perseus` 的更细字段级验证；评估无快照时的纯算法签名复现（目前未找到公开实现）。
