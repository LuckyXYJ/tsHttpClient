# RN SSE 技术方案与 TypeScript 接口设计

## 1. 目标

基于现有 `src/network` 体系，为 React Native 跨 iOS / Android / 鸿蒙三端补充一套可商用的 SSE 能力，满足以下要求：

- 支持建立 `text/event-stream` 长连接
- 支持标准 SSE 协议字段：`event`、`data`、`id`、`retry`
- 支持自动注入 token、时间戳、nonce、签名
- token 失效时可复用现有原生刷新 token 链路
- 刷新成功后重建 SSE 连接，并重新签名
- 支持自动重连、退避策略、最大重连次数
- 支持 `Last-Event-ID`
- 支持心跳检测、空闲超时、主动关闭
- 支持统一日志埋点和统一错误模型
- 保持与现有 `HttpClient` 风格一致，但不把 SSE 强行塞进 `request()` 模型

## 2. 设计结论

不建议把 SSE 做成 `httpClient.get(url, { stream: true })`。

推荐方案是在现有网络库内新增并列模块：

```text
src/network/
  core/
    HttpClient.ts
  sse/
    SSEClient.ts
    SSEConnection.ts
    SSEParser.ts
    SSETransport.ts
    XHRSSETransport.ts
  auth/
  sign/
  errors/
  types/
```

这样处理的好处：

- 复用现有 `TokenManager`、`Signer`、`HttpError`、`HttpLogger`
- 避免污染普通 `request/response` Promise 模型
- SSE 的连接管理、断线恢复、事件订阅可以独立演进

## 3. 与现有 HttpClient 的边界

### 3.1 复用的能力

- `TokenManager`
- `NativeAuthBridge`
- `Signer`
- `HttpError`
- `HttpLogger`
- 签名字段策略

### 3.2 不复用的部分

- `HttpAdapter`
- `FetchAdapter`
- `request/response` 拦截器链

原因：

- SSE 不是一次性请求，而是持续连接
- SSE 返回的是事件流，不是单次响应体
- SSE 重试不是“重发 Promise”，而是“重建连接”

## 4. 整体架构

建议分为 5 层：

1. `SSEClient`
   - 对外暴露 `connect()`
   - 负责组装配置、接入 token/sign/logger

2. `SSEConnection`
   - 表示一条活跃连接
   - 管理连接状态、重连、关闭、事件派发

3. `SSETransport`
   - 负责真正打开流
   - 向上层输出字节/文本片段、状态变化、错误

4. `SSEParser`
   - 负责按 SSE 协议解析 chunk
   - 将文本流转换为标准 SSE 事件

5. `SSEReconnectPolicy`
   - 负责重连延迟、最大次数、退避与抖动

## 5. 推荐目录结构

```text
src/network/
  sse/
    SSEClient.ts
    SSEConnection.ts
    SSEParser.ts
    SSETransport.ts
    XHRSSETransport.ts
```

类型建议放到现有 `types/`：

```text
src/network/types/
  sse.ts
```

## 6. 核心 TypeScript 接口设计

### 6.1 连接状态

```ts
export type SSEConnectionState =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'closed';
```

### 6.2 事件模型

```ts
export interface SSEMessageEvent<T = unknown> {
  id?: string;
  event: string;
  data: T;
  rawData: string;
  origin?: string;
  lastEventId?: string;
  receivedAt: number;
}

export interface SSERawEvent {
  id?: string;
  event?: string;
  dataLines: string[];
  retry?: number;
}
```

### 6.3 连接配置

```ts
export interface SSEConnectConfig<TParsed = unknown> {
  url: string;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  timeout?: number;
  heartbeatTimeout?: number;
  autoReconnect?: boolean;
  maxReconnectAttempts?: number;
  reconnectInterval?: number;
  reconnectBackoffMultiplier?: number;
  reconnectMaxInterval?: number;
  withCredentials?: boolean;
  skipAuthRefresh?: boolean;
  skipSign?: boolean;
  signHeaders?: string[];
  signParams?: string[];
  signBodyFields?: string[];
  headerSignPolicy?: SignFieldPolicy;
  paramSignPolicy?: SignFieldPolicy;
  parser?: (rawData: string, eventName: string) => TParsed;
  shouldReconnect?: (error: HttpError | null, attempt: number) => boolean;
  onOpen?: () => void;
  onMessage?: (event: SSEMessageEvent<TParsed>) => void;
  onError?: (error: HttpError) => void;
  onReconnect?: (attempt: number, delayMs: number) => void;
  onClosed?: (reason?: string) => void;
  meta?: Record<string, unknown>;
}
```

说明：

- `parser`：负责把 `rawData` 转成业务对象
- `shouldReconnect`：允许业务决定某些错误是否继续重连
- `skipAuthRefresh`：某些匿名 SSE 可关闭 token 刷新

### 6.4 连接实例接口

```ts
export interface ISSEConnection<T = unknown> {
  readonly id: string;
  readonly state: SSEConnectionState;
  readonly lastEventId?: string;

  open(): Promise<void>;
  close(reason?: string): void;
  reconnect(): Promise<void>;
  addEventListener(
    event: string,
    handler: (message: SSEMessageEvent<T>) => void,
  ): () => void;
  removeEventListener(
    event: string,
    handler: (message: SSEMessageEvent<T>) => void,
  ): void;
}
```

### 6.5 SSE Client 接口

```ts
export interface ISSEClient {
  connect<T = unknown>(config: SSEConnectConfig<T>): ISSEConnection<T>;
}
```

### 6.6 传输层接口

```ts
export interface SSETransportHandlers {
  onOpen(headers?: Record<string, string>): void;
  onChunk(chunk: string): void;
  onError(error: HttpError): void;
  onClosed(): void;
}

export interface SSETransport {
  open(
    config: InternalSSEConnectConfig,
    handlers: SSETransportHandlers,
  ): Promise<void>;
  close(reason?: string): void;
}
```

### 6.7 内部配置

```ts
export interface InternalSSEConnectConfig<T = unknown>
  extends SSEConnectConfig<T> {
  _connectionId: string;
  _startedAt?: number;
  _reconnectCount?: number;
  _lastEventId?: string;
}
```

## 7. SSEClient 配置接口

```ts
export interface SSEClientOptions {
  baseURL: string;
  defaultHeaders?: Record<string, string>;
  tokenExpiredCodes: Array<number | string>;
  signer: Signer;
  nativeAuthBridge: NativeAuthBridge;
  getAccessToken?: () => string | null | Promise<string | null>;
  logger?: HttpLogger;
  transportFactory?: () => SSETransport;
  parseErrorResponse?: (raw: string) => {
    code?: number | string;
    message?: string;
  };
}
```

说明：

- 与 `HttpClientOptions` 尽量保持一致
- 只增加 SSE 必需的 transport 配置

## 8. 建议的类职责

### 8.1 `SSEClient`

职责：

- 接收全局配置
- 创建 `SSEConnection`
- 复用 `TokenManager` / `Signer`

### 8.2 `SSEConnection`

职责：

- 管理单条连接生命周期
- 在 `open -> message -> error -> reconnect -> close` 间切换
- 维护 `lastEventId`
- 在鉴权失败后触发刷新 token 并重建连接

### 8.3 `SSEParser`

职责：

- 接收文本 chunk
- 按双换行拆分事件
- 解析 `event:`
- 解析 `data:`
- 解析 `id:`
- 解析 `retry:`

### 8.4 `XHRSSETransport`

职责：

- 基于 `XMLHttpRequest` 建立流连接
- 持续读取 `responseText` 增量
- 在状态变化时通知 `SSEConnection`

## 9. 为什么优先用 XHR Transport

在 RN 场景下，原生 `EventSource` 兼容性通常不稳定，且不方便统一接入签名和 header。

基于 `XMLHttpRequest` 的好处：

- 可以自定义 header
- 可以携带签名
- 可以监听 readyState
- 更方便与现有 token/sign/log 体系统一

如果后续项目已经稳定使用某个 RN EventSource 第三方实现，也可以增加 `EventSourceTransport` 作为可替换 transport。

## 10. 鉴权与签名流程

SSE 建连前建议执行与普通请求一致的前处理：

1. 注入 token
2. 注入 `X-Timestamp`
3. 注入 `X-Nonce`
4. 选取参与签名的 header / params
5. 生成签名
6. 将 `X-Sign` 写入 header
7. 发起 SSE 连接

### 10.1 关键要求

每次重连都必须重新签名。

原因：

- 新 token 可能已刷新
- `timestamp` 应更新
- `nonce` 应更新

这点和普通请求的“重放前重新签名”完全一致。

## 11. token 失效处理

### 11.1 可能出现 token 失效的位置

SSE token 失效通常有两种方式暴露：

1. 建连阶段直接返回 401 / 业务错误码
2. 连接建立后，服务端推送一条特定错误事件后主动断开

### 11.2 推荐处理方式

无论是哪一种，处理思路都统一为：

```text
识别鉴权失效
  -> 关闭当前 SSE transport
  -> 调用 TokenManager.refreshToken()
  -> 刷新成功后重新构建 headers / params / sign
  -> 重新建立 SSE 连接
```

### 11.3 不建议的做法

不要尝试在旧 SSE 连接上“原地续命”。

SSE 是单向流连接，token 失效后应该直接建新连接。

## 12. 自动重连策略

### 12.1 推荐默认值

- `autoReconnect: true`
- `maxReconnectAttempts: Infinity` 或较大上限
- `reconnectInterval: 1000`
- `reconnectBackoffMultiplier: 1.5`
- `reconnectMaxInterval: 15000`

### 12.2 退避公式

```text
delay = min(
  reconnectInterval * reconnectBackoffMultiplier^(attempt - 1),
  reconnectMaxInterval
)
```

可选再加随机抖动，避免同一时间大规模重连。

### 12.3 不应重连的场景

- 业务主动 `close()`
- `shouldReconnect()` 返回 `false`
- 鉴权刷新失败且业务要求退出登录
- 服务端返回明确不可重试错误

## 13. 心跳与空闲超时

建议支持：

- 服务端注释型心跳：`: ping`
- 业务事件型心跳：`event: ping`

客户端策略：

- 每次收到任何 chunk 都刷新活动时间
- 超过 `heartbeatTimeout` 未收到新数据，认为连接失活
- 触发重连

## 14. Last-Event-ID 支持

建议：

- 每收到带 `id` 的事件时更新 `lastEventId`
- 重连时通过 header 或 query 携带

常见方式：

```ts
headers['Last-Event-ID'] = lastEventId;
```

具体以服务端协议为准。

## 15. 日志埋点设计

建议新增 SSE 日志事件：

```ts
type SSELogEventType =
  | 'sse:connect:start'
  | 'sse:connect:open'
  | 'sse:connect:error'
  | 'sse:connect:close'
  | 'sse:message'
  | 'sse:reconnect:scheduled'
  | 'sse:reconnect:start'
  | 'sse:auth:refresh:start'
  | 'sse:auth:refresh:success'
  | 'sse:auth:refresh:error';
```

埋点字段建议包含：

- `connectionId`
- `url`
- `attempt`
- `lastEventId`
- `eventName`
- `durationMs`

## 16. 统一错误模型

仍建议复用 `HttpError`，但增加 SSE 语义：

```ts
export interface SSEErrorContext {
  connectionId: string;
  lastEventId?: string;
  phase: 'connect' | 'stream' | 'reconnect' | 'auth-refresh';
}
```

实现上可以：

- 直接扩展 `HttpError`
- 或在 `HttpError.meta` 里附加 SSE 上下文

## 17. 建议时序

### 17.1 正常建连

```text
业务调用 sseClient.connect()
  -> 读取 token
  -> 生成签名
  -> transport.open()
  -> onOpen
  -> 持续接收 chunk
  -> parser 产出 message event
  -> 分发给业务监听器
```

### 17.2 token 失效后重建

```text
SSE 建连失败 / 服务端推送 auth 失效事件
  -> 识别 token 失效
  -> refreshToken()
  -> 更新 token
  -> 重新签名
  -> reconnect()
```

### 17.3 心跳超时

```text
超过 heartbeatTimeout 未收到数据
  -> 关闭 transport
  -> 进入 reconnect 退避
  -> 重建连接
```

## 18. Mermaid 类图

```mermaid
classDiagram
  class SSEClient {
    -options: SSEClientOptions
    -tokenManager: TokenManager
    +connect(config) ISSEConnection
  }

  class SSEConnection~T~ {
    -state: SSEConnectionState
    -lastEventId?: string
    -transport: SSETransport
    -parser: SSEParser
    +open() Promise~void~
    +close(reason?) void
    +reconnect() Promise~void~
    +addEventListener(event, handler) void
    +removeEventListener(event, handler) void
  }

  class SSETransport {
    <<interface>>
    +open(config, handlers) Promise~void~
    +close(reason?) void
  }

  class XHRSSETransport {
    +open(config, handlers) Promise~void~
    +close(reason?) void
  }

  class SSEParser {
    -buffer: string
    +push(chunk) SSERawEvent[]
    +reset() void
  }

  class TokenManager
  class Signer
  class HttpLogger

  SSEClient --> SSEConnection
  SSEClient --> TokenManager
  SSEClient --> Signer
  SSEConnection --> SSETransport
  SSEConnection --> SSEParser
  SSEConnection --> HttpLogger
  XHRSSETransport ..|> SSETransport
```

## 19. 推荐的第一版实现边界

第一版建议先做：

- `connect/open/close/reconnect`
- `onOpen/onMessage/onError/onClosed`
- token 注入与签名
- token 失效刷新后重建
- 自动重连
- `Last-Event-ID`
- 心跳超时
- `XMLHttpRequest` transport

先不要在第一版同时做：

- 多频道订阅管理
- 本地事件持久化
- 二进制流
- 压缩流
- 复杂 QoS / ack 机制

## 20. 下一步

如果方案确认，建议第二阶段直接落地以下文件：

1. `src/network/types/sse.ts`
2. `src/network/sse/SSEParser.ts`
3. `src/network/sse/SSETransport.ts`
4. `src/network/sse/XHRSSETransport.ts`
5. `src/network/sse/SSEConnection.ts`
6. `src/network/sse/SSEClient.ts`
7. `tests/network/SSEParser.test.ts`
8. `tests/network/SSEConnection.test.ts`

当前这些文件已经完成第一版落地。

此外，当前还补充了：

- `src/network/sse/SSEConnectionManager.ts`
- `examples/minimal-demo/index.ts`
- `package.json`
- `tsconfig.json`
- `jest.config.cjs`
