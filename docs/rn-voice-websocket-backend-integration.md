# RN 语音 WebSocket 前后端交互文档

## 1. 文档目的

这份文档用于前端与语音服务端对接时统一协议、字段、错误码和连接语义。

适用范围：

- React Native 客户端语音采集
- WebSocket 握手鉴权
- 音频二进制分片上传
- 识别结果回推
- 业务错误码约定

对应当前客户端实现：

- [src/voice/core/VoiceSession.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSession.ts:1)
- [src/voice/protocol/DefaultVoiceProtocolAdapter.ts](/Users/xyj/Desktop/RN/src/voice/protocol/DefaultVoiceProtocolAdapter.ts:1)
- [src/voice/types/voice.ts](/Users/xyj/Desktop/RN/src/voice/types/voice.ts:1)
- [src/voice/ws/VoiceWSClient.ts](/Users/xyj/Desktop/RN/src/voice/ws/VoiceWSClient.ts:1)

## 2. 对接前必须确认的内容

前后端需要明确以下内容，否则无法稳定联调。

### 2.1 连接地址

服务端需提供：

- WebSocket 完整地址或相对路径
- 生产 / 测试环境地址
- 是否区分实时流式和短语音上传地址

示例：

- `wss://api.example.com/voice/ws`
- 或前端基于 `https://api.example.com` + `/voice/ws` 自动转成 `wss://`

### 2.2 鉴权方式

必须确认：

- token 放在 Header、Query 还是首帧消息
- 当前实现默认放在 Header
- 是否同时要求：
  - `Authorization: Bearer <token>`
  - `X-Access-Token: <token>`
- token 失效时服务端返回方式
  - WebSocket 握手直接拒绝
  - 握手成功后发业务错误帧
  - 直接 close 连接

### 2.3 签名规则

必须确认：

- 签名算法
  - `HMAC-SHA256`
  - 或 `SHA256`
- secret 获取方式
- 服务端验签字段
- 是否参与签名的 headers 白名单
- 是否参与签名的 query 参数白名单
- 时间戳有效窗口
- nonce 防重放校验策略

当前客户端默认会在握手前附加：

- `X-Timestamp`
- `X-Nonce`
- `X-Sign`

并且 token 会参与签名。

### 2.4 音频格式

必须确认：

- 编码格式
- 采样率
- 声道数
- 位深
- 分片建议时长

当前客户端默认值：

- `format = pcm16le`
- `sampleRate = 16000`
- `channels = 1`
- `bitsPerSample = 16`
- `chunkDurationMs = 100`

### 2.5 控制帧协议

必须确认：

- 是否接受 JSON 文本控制帧
- `start`、`stop`、`cancel` 的字段定义
- `sessionId` 是否必填
- `meta` 中是否需要业务字段

### 2.6 二进制音频帧协议

必须确认：

- 音频是否直接发裸二进制
- 服务端如何区分文本控制帧和二进制音频帧
- 是否要求每帧前带长度头
- 是否要求每帧带序号

当前客户端默认：

- 文本帧：JSON string
- 音频帧：裸 `ArrayBuffer`
- 不额外包长度头
- 不额外包 chunk index

### 2.7 结果回包协议

必须确认：

- 服务端返回是否为 JSON 文本帧
- 是否支持：
  - `ack`
  - `partial_result`
  - `final_result`
  - `error`
  - `closed`
- 最终结果和中间结果数据结构

### 2.8 错误码协议

必须确认：

- token 失效错误码
- 参数错误错误码
- 频控错误码
- 服务繁忙错误码
- 音频格式错误码
- 会话不存在错误码
- 幂等或重复 stop/cancel 错误码

### 2.9 关闭语义

必须确认：

- 服务端正常结束时是发 `closed` 消息，还是直接关闭 socket
- close code 是否有明确含义
- 前端 `stop` 后，服务端是在返回 `final_result` 后再 close，还是先 close 再异步回调其他通道

### 2.10 超时与心跳

必须确认：

- 握手超时
- 首包超时
- 静默超时
- 单会话最大时长
- 服务端是否要求 ping/pong 或自定义心跳

当前客户端语音 WS 实现没有内建业务心跳帧，这一点需要和服务端对齐。

## 3. 总体交互流程

### 3.1 实时流式模式

```mermaid
sequenceDiagram
  participant App as RN App
  participant Voice as VoiceSession
  participant WS as Voice WebSocket
  participant Server as Voice Server

  App->>Voice: start()
  Voice->>WS: 握手(带 token + sign)
  WS->>Server: Connect
  Server-->>WS: 101 Switching Protocols
  Voice->>Server: start(JSON)
  Voice->>Server: binary audio chunk
  Server-->>Voice: partial_result(JSON)
  Voice->>Server: binary audio chunk
  App->>Voice: stop()
  Voice->>Server: stop(JSON)
  Server-->>Voice: final_result(JSON)
  Server-->>Voice: closed(JSON) / close socket
```

### 3.2 短语音模式

```mermaid
sequenceDiagram
  participant App as RN App
  participant Voice as VoiceSession
  participant Server as Voice Server

  App->>Voice: start()
  Note over Voice: 本地录音
  App->>Voice: stop()
  Voice->>Server: WebSocket 握手
  Voice->>Server: start(JSON)
  Voice->>Server: binary chunk 1..n
  Voice->>Server: stop(JSON)
  Server-->>Voice: final_result(JSON)
  Server-->>Voice: closed(JSON) / close socket
```

## 4. 握手协议

## 4.1 请求方法

WebSocket 握手底层为 HTTP Upgrade。

客户端当前实现签名入参固定使用：

- `method = GET`
- `path = WebSocket URL pathname`
- `params = URL query`
- `headers = 握手 header`

关键代码：

- [src/voice/core/VoiceSession.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSession.ts:247)

## 4.2 握手 Header

当前客户端默认会携带以下 header：

| Header | 必填 | 说明 |
| --- | --- | --- |
| `Authorization` | 否 | 格式为 `Bearer <token>` |
| `X-Access-Token` | 否 | access token 原文 |
| `X-Timestamp` | 否 | 秒级时间戳 |
| `X-Nonce` | 否 | 随机串 |
| `X-Sign` | 否 | 签名结果 |
| 业务自定义 Header | 否 | 来自 `VoiceSessionConfig.headers` |

说明：

- 是否必填由服务端鉴权方案决定
- 如果启用签名，则服务端必须支持上述签名头

## 4.3 握手 Query

客户端会把 `VoiceSessionConfig.params` 拼到 URL query 中。

示例：

```text
wss://api.example.com/voice/ws?appId=xxx&scene=asr
```

如果 query 参与签名，服务端验签时必须保持与前端完全一致的 canonical 规则。

## 4.4 握手成功

服务端应返回：

- HTTP `101 Switching Protocols`

如果鉴权失败，建议：

- 直接拒绝握手并返回明确错误信息
- 或在握手成功后第一帧返回标准 `error` 消息

## 5. 控制帧协议

客户端默认使用 JSON 文本帧。

## 5.1 `start`

```json
{
  "type": "start",
  "sessionId": "voice-1714310200-abcd",
  "mode": "streaming",
  "audio": {
    "format": "pcm16le",
    "sampleRate": 16000,
    "channels": 1,
    "bitsPerSample": 16
  },
  "meta": {
    "traceId": "xxx",
    "bizType": "asr"
  }
}
```

字段说明：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `string` | 是 | 固定 `start` |
| `sessionId` | `string` | 是 | 客户端会话标识 |
| `mode` | `string` | 是 | `streaming` 或 `clip` |
| `audio.format` | `string` | 是 | 当前固定 `pcm16le` |
| `audio.sampleRate` | `number` | 是 | 当前默认 `16000` |
| `audio.channels` | `number` | 是 | 当前默认 `1` |
| `audio.bitsPerSample` | `number` | 是 | 当前默认 `16` |
| `meta` | `object` | 否 | 业务扩展字段 |

服务端需要确认：

- `start` 是否必须先于二进制音频帧
- `start` 收到前发来的二进制是否丢弃
- 是否返回 `ack`

## 5.2 `stop`

```json
{
  "type": "stop",
  "sessionId": "voice-1714310200-abcd"
}
```

语义：

- 当前会话音频数据已发送完成
- 服务端可以开始汇总最终结果

## 5.3 `cancel`

```json
{
  "type": "cancel",
  "sessionId": "voice-1714310200-abcd",
  "reason": "user_cancel"
}
```

语义：

- 客户端主动取消本次识别
- 服务端应尽快停止处理并释放资源

## 6. 音频二进制帧协议

## 6.1 默认协议

当前客户端发送的音频帧是裸二进制 `ArrayBuffer`。

也就是：

- 不包 JSON
- 不包 Base64
- 不包 chunk index
- 不包 frame type

因此服务端必须按 WebSocket frame 类型区分：

- 文本帧：控制消息 / 结果消息
- 二进制帧：音频数据

## 6.2 编码参数

当前默认编码：

| 参数 | 值 |
| --- | --- |
| format | `pcm16le` |
| sampleRate | `16000` |
| channels | `1` |
| bitsPerSample | `16` |

## 6.3 分片策略

默认每片时长：

- `100ms`

对应单帧大致大小：

- `16000 * 1 * 16 / 8 * 0.1 = 3200 bytes`

说明：

- 实际最后一片可能小于 `3200`
- `clip` 模式下 stop 前会先 flush 缓冲区再发 stop

## 6.4 服务端需确认

服务端需要明确：

1. 是否允许最后一帧不足一个完整 chunk
2. 是否要求严格按时间顺序到达
3. 是否允许粘包合并处理
4. 是否要求上限帧大小
5. 是否支持更高采样率，例如 `24000`

## 7. 服务端结果回包协议

当前客户端默认把服务端文本帧按 JSON 解析为：

```ts
interface VoiceResultMessage<T = unknown> {
  type: 'ack' | 'partial_result' | 'final_result' | 'error' | 'closed';
  sessionId?: string;
  code?: number | string;
  message?: string;
  retryable?: boolean;
  data?: T;
  detail?: unknown;
}
```

## 7.1 `ack`

建议服务端在收到 `start` 后返回：

```json
{
  "type": "ack",
  "sessionId": "voice-1714310200-abcd",
  "message": "accepted"
}
```

作用：

- 明确服务端已接受本次会话
- 便于首包链路观测

## 7.2 `partial_result`

```json
{
  "type": "partial_result",
  "sessionId": "voice-1714310200-abcd",
  "data": {
    "text": "你好",
    "seq": 1,
    "isFinal": false
  }
}
```

语义：

- 中间识别结果
- 可返回多次

## 7.3 `final_result`

```json
{
  "type": "final_result",
  "sessionId": "voice-1714310200-abcd",
  "data": {
    "text": "你好，今天上海天气怎么样",
    "confidence": 0.98,
    "isFinal": true
  }
}
```

语义：

- 最终识别结果
- 通常一次会话只返回一次

## 7.4 `error`

```json
{
  "type": "error",
  "sessionId": "voice-1714310200-abcd",
  "code": 40101,
  "message": "token expired",
  "retryable": false,
  "detail": {
    "reason": "access token invalid"
  }
}
```

语义：

- 业务错误
- 鉴权错误
- 参数错误
- 流控错误
- 服务异常

## 7.5 `closed`

```json
{
  "type": "closed",
  "sessionId": "voice-1714310200-abcd",
  "message": "completed"
}
```

语义：

- 服务端主动声明当前会话结束
- 建议在 `final_result` 后发送

## 8. 业务错误码约定

建议服务端输出统一错误结构：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `type` | `string` | 是 | 固定 `error` |
| `code` | `number/string` | 是 | 业务错误码 |
| `message` | `string` | 是 | 服务端原始错误信息 |
| `retryable` | `boolean` | 否 | 是否可重试 |
| `detail` | `object` | 否 | 附加上下文 |

建议至少约定以下类别：

| 类别 | 建议内容 |
| --- | --- |
| auth | token 失效、签名失败、权限不足 |
| business | 业务校验失败 |
| rate_limit | 频控、并发超限 |
| risk | 风控拦截 |
| maintenance | 服务维护中 |

前端内部会把这些错误统一封装为 `HttpError`：

- [src/network/errors/HttpError.ts](/Users/xyj/Desktop/RN/src/network/errors/HttpError.ts:1)

## 9. 签名对接说明

## 9.1 客户端签名输入

当前签名输入为：

```ts
{
  method: 'GET',
  path,
  headers,
  params,
  data: undefined
}
```

语音 WebSocket 握手没有 body，因此 body 不参与当前默认签名。

## 9.2 客户端签名产物

客户端会产生：

- `X-Timestamp`
- `X-Nonce`
- `X-Sign`

## 9.3 服务端需要明确的事项

服务端必须明确以下内容并给前端：

1. canonical string 拼装规则
2. header key 是否统一小写
3. query 参数排序规则
4. 多值参数处理方式
5. 空值字段是否参与签名
6. secret 管理方式
7. 时间戳误差允许范围
8. nonce 防重策略

当前签名基础实现：

- [src/network/sign/Signer.ts](/Users/xyj/Desktop/RN/src/network/sign/Signer.ts:1)

## 10. 关闭与重试语义

当前语音 WebSocket 实现行为：

- 前端 `stop()` 后会立即发送 `stop`
- 发送 `stop` 后前端会进入关闭流程
- 如果服务端先 close，前端会收到 `ws_close`
- 如果服务端发 `closed` 消息，前端会走正常关闭

因此服务端最好明确：

1. `final_result` 和 `closed` 的顺序
2. 是否允许 `final_result` 后立即 close
3. 如果服务端异常中断，是否会返回 `error`

推荐顺序：

1. `partial_result` 可多次
2. `final_result` 一次
3. `closed` 一次
4. close socket

## 11. 建议的标准错误码清单

下面是一份建议给前后端共同维护的错误码表。

| code | 含义 | retryable | 说明 |
| --- | --- | --- | --- |
| `40001` | invalid_request | false | 请求结构不合法 |
| `40002` | invalid_audio_format | false | 音频格式不支持 |
| `40003` | invalid_audio_param | false | 采样率/声道/位深非法 |
| `40004` | session_not_found | false | stop/cancel 对应会话不存在 |
| `40009` | duplicate_start | false | 重复 start |
| `40101` | token_expired | false | token 失效 |
| `40102` | token_invalid | false | token 非法 |
| `40103` | sign_invalid | false | 签名失败 |
| `40301` | permission_denied | false | 无权限 |
| `42901` | rate_limited | true | 请求过快 |
| `42902` | concurrency_limited | true | 并发会话超限 |
| `50001` | internal_error | true | 服务端内部异常 |
| `50002` | engine_busy | true | 引擎繁忙 |
| `50003` | upstream_timeout | true | 下游推理超时 |

说明：

- 这只是建议稿
- 最终以服务端统一错误码规范为准
- 前端会把 `code` 映射成统一业务错误模型

## 12. 联调检查清单

联调时建议逐项确认：

### 12.1 连接层

- 地址正确
- `wss` 证书正确
- Header 能透传
- Query 能透传
- 握手失败时可拿到明确错误

### 12.2 鉴权层

- token 生效
- 签名生效
- 签名字段顺序一致
- token 失效错误码稳定

### 12.3 协议层

- `start` 能被正确解析
- 二进制音频能被正确识别
- `stop` 后能返回最终结果
- `cancel` 后会释放服务端资源

### 12.4 结果层

- `partial_result` 可多次返回
- `final_result` 结构稳定
- `error` 结构稳定
- `closed` 语义稳定

### 12.5 边界场景

- 空音频
- 超长音频
- 网络抖动
- stop 后仍收到 partial
- 服务端主动断链
- 重复 stop / cancel

## 13. 当前实现限制

当前客户端实现中，以下点需要服务端配合或后续扩展：

1. 录音采集仍需业务方接入真实 `RecorderAdapter`
2. 当前未实现 WS 层自动 refresh token 后重连续发
3. 当前默认把 token 和签名放在握手 Header，不放首帧
4. 当前默认音频帧是裸二进制，不带 frame envelope
5. 当前默认服务端结果必须是 JSON 文本帧

如果服务端协议与以上假设不一致，需要扩展：

- `VoiceProtocolAdapter`
- `webSocketFactory`
- `RecorderAdapter`

## 14. 建议输出给服务端的最终接口约定

建议最终产出一份双方确认版协议表，至少包含：

1. WebSocket URL
2. 握手 header 列表
3. 签名算法与 canonical 规则
4. Query 参数定义
5. `start/stop/cancel` JSON schema
6. 二进制音频帧定义
7. `ack/partial_result/final_result/error/closed` schema
8. 错误码表
9. close code 与 close reason 说明
10. 超时和资源释放策略

## 15. 相关文档

- 语音方案文档：[docs/rn-voice-websocket-technical-plan.md](/Users/xyj/Desktop/RN/docs/rn-voice-websocket-technical-plan.md:1)
- 仓库入口：[README.md](/Users/xyj/Desktop/RN/README.md:1)
