# RN 语音采集 WebSocket 上传技术方案

## 1. 目标

基于当前 `src/network` 基础设施，补充一套面向 React Native 的语音采集 + WebSocket 上传能力，满足以下目标：

- 支持 iOS / Android 优先接入，鸿蒙预留扩展点
- 支持实时流式上传
- 支持短语音录制完成后分片上传
- 复用现有 token、签名、业务错误、日志体系
- 在 token 刷新后重新鉴权并重新签名
- 保持与现有 HTTP / SSE 风格一致

当前代码实现位于：

- [src/voice/types/voice.ts](/Users/xyj/Desktop/RN/src/voice/types/voice.ts:1)
- [src/voice/core/VoiceCaptureClient.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceCaptureClient.ts:1)
- [src/voice/core/VoiceSession.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSession.ts:1)
- [src/voice/core/VoiceSessionManager.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSessionManager.ts:1)
- [src/voice/ws/VoiceWSClient.ts](/Users/xyj/Desktop/RN/src/voice/ws/VoiceWSClient.ts:1)
- [src/voice/encoder/PCMChunker.ts](/Users/xyj/Desktop/RN/src/voice/encoder/PCMChunker.ts:1)
- [src/voice/protocol/DefaultVoiceProtocolAdapter.ts](/Users/xyj/Desktop/RN/src/voice/protocol/DefaultVoiceProtocolAdapter.ts:1)
- [src/voice/recorder/RNRecorderAdapter.ts](/Users/xyj/Desktop/RN/src/voice/recorder/RNRecorderAdapter.ts:1)

## 2. 能力边界

当前实现提供以下能力：

- `streaming` 模式
  - 先建立 WebSocket
  - 录音过程中按 PCM chunk 持续上传
- `clip` 模式
  - 先录音
  - 停止后整体 PCM 数据按 chunk 切片上传
- 文本控制帧
  - `start`
  - `stop`
  - `cancel`
- 二进制音频帧
  - 直接发送 `ArrayBuffer`
- 服务端消息解析
  - `ack`
  - `partial_result`
  - `final_result`
  - `error`
  - `closed`
- 统一业务错误映射
- 统一日志打点
- 多连接管理

当前未直接落地的部分：

- 真实录音采集能力
- 编码转换能力
- 回声消除、降噪、VAD
- 断线自动续传
- WebSocket 鉴权失败后的自动 refresh + 重发

说明：
当前 `RNRecorderAdapter` 仍是占位实现，接入真实 RN 工程时需要由业务方绑定录音库或原生模块。

## 3. 目录结构

```text
src/
  voice/
    core/
      VoiceCaptureClient.ts
      VoiceSession.ts
      VoiceSessionManager.ts
    encoder/
      PCMChunker.ts
    protocol/
      DefaultVoiceProtocolAdapter.ts
    recorder/
      RecorderAdapter.ts
      RNRecorderAdapter.ts
    types/
      voice.ts
    utils/
      sessionId.ts
    ws/
      VoiceWSClient.ts
```

## 4. 核心设计

### 4.1 `VoiceCaptureClient`

职责：

- 持有 `TokenManager`
- 持有 `Signer`
- 持有默认 `RecorderAdapter`
- 持有默认 `VoiceProtocolAdapter`
- 生成 `VoiceSession`

关键代码：

- [src/voice/core/VoiceCaptureClient.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceCaptureClient.ts:16)

### 4.2 `VoiceSession`

职责：

- 管理一次语音上传会话生命周期
- 驱动录音器
- 建立 WebSocket
- 注入 token 和签名头
- 发送 `start/stop/cancel`
- 发送音频二进制 chunk
- 处理服务端结果消息
- 处理业务错误和回调通知

状态：

- `idle`
- `recording`
- `uploading`
- `stopping`
- `closed`
- `error`

关键代码：

- [src/voice/core/VoiceSession.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSession.ts:48)

### 4.3 `PCMChunker`

职责：

- 按配置把 PCM 数据切分成固定时长 chunk
- 支持缓冲未满一帧的数据
- `flush()` 时输出剩余 chunk

默认参数：

- `sampleRate = 16000`
- `channels = 1`
- `bitsPerSample = 16`
- `chunkDurationMs = 100`

关键代码：

- [src/voice/encoder/PCMChunker.ts](/Users/xyj/Desktop/RN/src/voice/encoder/PCMChunker.ts:1)

### 4.4 `DefaultVoiceProtocolAdapter`

职责：

- 生成 `start` 控制消息
- 生成 `stop` 控制消息
- 生成 `cancel` 控制消息
- 解析服务端 JSON 消息

关键代码：

- [src/voice/protocol/DefaultVoiceProtocolAdapter.ts](/Users/xyj/Desktop/RN/src/voice/protocol/DefaultVoiceProtocolAdapter.ts:17)

### 4.5 `DefaultVoiceWSClient`

职责：

- 封装原生 `WebSocket`
- 处理连接超时
- 派发 `onOpen/onMessage/onError/onClose`
- 支持 RN 风格 WebSocket headers 透传

关键代码：

- [src/voice/ws/VoiceWSClient.ts](/Users/xyj/Desktop/RN/src/voice/ws/VoiceWSClient.ts:18)

### 4.6 `DefaultVoiceSessionManager`

职责：

- 基于 `key` 管理语音连接池
- 支持按频道 / 会话 / 页面维度持有会话
- 提供 `get/create/getOrCreate/stop/cancel/clearAll`

关键代码：

- [src/voice/core/VoiceSessionManager.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSessionManager.ts:9)

## 5. 类型设计

### 5.1 核心模式与状态

```ts
export type VoiceMode = 'streaming' | 'clip';

export type VoiceSessionState =
  | 'idle'
  | 'recording'
  | 'uploading'
  | 'stopping'
  | 'closed'
  | 'error';
```

### 5.2 录音适配器接口

```ts
export interface RecorderAdapter {
  prepare(config: RecorderPrepareConfig): Promise<void>;
  start(onChunk: (chunk: ArrayBuffer) => void): Promise<void>;
  stop(): Promise<ArrayBuffer | null>;
  cancel(): Promise<void>;
  release(): Promise<void>;
}
```

### 5.3 协议适配器接口

```ts
export interface VoiceProtocolAdapter<TControl = unknown, TResult = unknown> {
  buildStartMessage(input: {
    sessionId: string;
    mode: VoiceMode;
    audio: VoiceAudioConfig;
    meta?: Record<string, unknown>;
  }): TControl;
  buildStopMessage(input: { sessionId: string }): TControl;
  buildCancelMessage(input: {
    sessionId: string;
    reason?: string;
  }): TControl;
  parseServerMessage(raw: string): VoiceResultMessage<TResult>;
}
```

### 5.4 会话配置

```ts
export interface VoiceSessionConfig<TResult = unknown> {
  url: string;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  mode?: VoiceMode;
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
  format?: AudioFormat;
  chunkDurationMs?: number;
  maxDurationMs?: number;
  connectTimeoutMs?: number;
  withCredentials?: boolean;
  skipSign?: boolean;
  signHeaders?: string[];
  signParams?: string[];
  signBodyFields?: string[];
  businessErrorMap?: Record<string, BusinessErrorDefinition>;
  resolveBusinessError?: (
    message: VoiceResultMessage<TResult>,
  ) => BusinessErrorDefinition | undefined;
}
```

完整类型见：

- [src/voice/types/voice.ts](/Users/xyj/Desktop/RN/src/voice/types/voice.ts:1)

## 6. 鉴权与签名

### 6.1 处理流程

语音 WebSocket 建连前会执行：

1. 获取 access token
2. 注入 `Authorization`
3. 注入 `X-Access-Token`
4. 对 headers / params 进行签名
5. 注入：
   - `X-Timestamp`
   - `X-Nonce`
   - `X-Sign`

关键代码：

- [src/voice/core/VoiceSession.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSession.ts:247)

### 6.2 为什么签名放在建连前

WebSocket 握手本质上仍然是 HTTP Upgrade 请求，所以签名应在握手前完成，而不是等连接建立后再发鉴权包。

如果服务端要求把签名放 query，也可以通过：

- 自定义 `webSocketFactory`
- 自定义 `VoiceProtocolAdapter`
- 或扩展 `VoiceSession.buildSocketURL()`

来调整实现。

## 7. 消息协议

### 7.1 客户端控制帧

默认发送 JSON：

```json
{
  "type": "start",
  "sessionId": "voice-123",
  "mode": "streaming",
  "audio": {
    "format": "pcm16le",
    "sampleRate": 16000,
    "channels": 1,
    "bitsPerSample": 16
  }
}
```

停止：

```json
{
  "type": "stop",
  "sessionId": "voice-123"
}
```

取消：

```json
{
  "type": "cancel",
  "sessionId": "voice-123",
  "reason": "user_cancel"
}
```

### 7.2 音频帧

- 二进制 `ArrayBuffer`
- 默认按 `100ms` 粒度发送
- 格式默认为 `pcm16le`

### 7.3 服务端回包

默认按 JSON 解析：

```ts
export interface VoiceResultMessage<T = unknown> {
  type: 'ack' | 'partial_result' | 'final_result' | 'error' | 'closed';
  sessionId?: string;
  code?: number | string;
  message?: string;
  retryable?: boolean;
  data?: T;
  detail?: unknown;
}
```

## 8. 两种上传模式

### 8.1 `streaming`

流程：

1. `prepare`
2. 打开 WebSocket
3. 发送 `start`
4. 录音 chunk 到达
5. 逐块发二进制帧
6. `stop`
7. flush 剩余 chunk
8. 发送 `stop`
9. 关闭会话

适用场景：

- 实时识别
- 边说边回显
- 低延迟对话

### 8.2 `clip`

流程：

1. `prepare`
2. 开始录音
3. 停止录音
4. 拿到完整 PCM
5. 打开 WebSocket
6. 发送 `start`
7. 分片上传
8. 发送 `stop`
9. 关闭会话

适用场景：

- 短句识别
- 按住说话
- 录完再上传

## 9. 业务错误处理

语音服务端返回：

```json
{
  "type": "error",
  "code": 20017,
  "message": "backend raw"
}
```

客户端处理顺序：

1. 先查 `session.businessErrorMap`
2. 再调 `session.resolveBusinessError`
3. 统一封装成 `HttpError`

关键代码：

- [src/voice/core/VoiceSession.ts](/Users/xyj/Desktop/RN/src/voice/core/VoiceSession.ts:318)

## 10. 日志埋点

当前已纳入统一 `HttpLogger` 事件体系，事件包括：

- `voice:session:start`
- `voice:session:stop`
- `voice:session:cancel`
- `voice:ws:open`
- `voice:ws:error`
- `voice:ws:close`
- `voice:chunk:send`
- `voice:result:partial`
- `voice:result:final`
- `voice:recorder:error`

类型定义见：

- [src/network/types/logger.ts](/Users/xyj/Desktop/RN/src/network/types/logger.ts:1)

## 11. 多连接管理

如果业务存在多个频道或多个会话并行上传，可以使用 `DefaultVoiceSessionManager`：

```ts
const manager = new DefaultVoiceSessionManager({
  baseURL,
  signer,
  nativeAuthBridge,
  getAccessToken,
  recorderFactory: () => new RNRecorderAdapter(),
});

const session = manager.getOrCreate('room:1001', {
  url: '/voice/ws',
  mode: 'streaming',
});
```

适合用来维护：

- 频道维度连接
- 聊天会话维度连接
- 页面实例维度连接

## 12. RN 接入示例

示例代码见：

- [examples/voice-demo/index.ts](/Users/xyj/Desktop/RN/examples/voice-demo/index.ts:1)

最小初始化：

```ts
const voiceClient = new VoiceCaptureClient({
  baseURL: 'https://api.example.com',
  signer,
  nativeAuthBridge,
  getAccessToken: async () => 'demo-token',
  logger: new ConsoleHttpLogger(),
  recorderFactory: () => new RNRecorderAdapter(),
  protocolAdapter: new DefaultVoiceProtocolAdapter(),
});
```

发起流式会话：

```ts
const session = voiceClient.createSession({
  url: '/voice/ws',
  mode: 'streaming',
  onPartialResult: (message) => {
    console.log('partial', message.data);
  },
  onFinalResult: (message) => {
    console.log('final', message.data);
  },
});

await session.start();
```

## 13. 时序

### 13.1 实时流式上传

```mermaid
sequenceDiagram
  participant UI
  participant Session as VoiceSession
  participant TM as TokenManager
  participant Signer
  participant WS as VoiceWSClient
  participant Recorder
  participant Server

  UI->>Session: start()
  Session->>Recorder: prepare()
  Session->>TM: getAccessToken()
  Session->>Signer: sign(headers, params)
  Session->>WS: connect()
  WS->>Server: WebSocket handshake
  WS-->>Session: onOpen
  Session->>WS: sendText(start)
  Session->>Recorder: start(onChunk)
  Recorder-->>Session: pcm bytes
  Session->>WS: sendBinary(chunk)
  Server-->>WS: partial_result
  WS-->>Session: onMessage
  Session-->>UI: onPartialResult
  UI->>Session: stop()
  Session->>Recorder: stop()
  Session->>WS: sendText(stop)
  Session->>WS: close()
```

### 13.2 短语音上传

```mermaid
sequenceDiagram
  participant UI
  participant Session as VoiceSession
  participant Recorder
  participant WS as VoiceWSClient
  participant Server

  UI->>Session: start()
  Session->>Recorder: prepare()
  Session->>Recorder: start()
  UI->>Session: stop()
  Session->>Recorder: stop()
  Recorder-->>Session: full PCM
  Session->>WS: connect()
  WS-->>Session: onOpen
  Session->>WS: sendText(start)
  Session->>WS: sendBinary(chunk1..n)
  Session->>WS: sendText(stop)
  Server-->>WS: final_result
  WS-->>Session: onMessage
  Session-->>UI: onFinalResult
```

## 14. 已有测试

当前已有测试覆盖：

- `PCMChunker` 切片行为
- `VoiceSession` 流式发送
- `VoiceSession` clip 上传
- 结果事件分发
- 业务错误映射
- 取消与资源释放
- `VoiceSessionManager` 管理逻辑

对应文件：

- [tests/voice/PCMChunker.test.ts](/Users/xyj/Desktop/RN/tests/voice/PCMChunker.test.ts:1)
- [tests/voice/VoiceSession.test.ts](/Users/xyj/Desktop/RN/tests/voice/VoiceSession.test.ts:1)

## 15. 当前限制与后续建议

### 15.1 当前限制

- `RNRecorderAdapter` 还是占位实现
- 未内建断线重连
- 未内建 WS 401 后自动 refresh + 重连 + 续发
- 默认仅实现 `pcm16le`
- 默认协议假设服务端文本回包为 JSON

### 15.2 下一步建议

1. 落真实录音采集适配器
2. 增加 WebSocket 认证失败自动 refresh
3. 增加 `shouldReconnect` 与重连策略
4. 增加 `resume/replay` 机制
5. 为上传耗时、首包时延、最终结果时延增加指标埋点
6. 如果服务端协议复杂，落业务自定义 `VoiceProtocolAdapter`

## 16. 相关文件

- 文档入口：[README.md](/Users/xyj/Desktop/RN/README.md:1)
- 网络出口：[src/network/index.ts](/Users/xyj/Desktop/RN/src/network/index.ts:1)
- 语音示例：[examples/voice-demo/README.md](/Users/xyj/Desktop/RN/examples/voice-demo/README.md:1)
