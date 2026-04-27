# SSE 接入示例

## 1. 初始化

```ts
import {
  ConsoleHttpLogger,
  DefaultSigner,
  ReactNativeAuthBridge,
  SSEClient,
  SSEConnectionManager,
  WebCryptoDigestProvider,
} from '@/network';

export const sseClient = new SSEClient({
  baseURL: 'https://api.example.com',
  defaultHeaders: {
    'X-Platform': 'rn',
    'X-App-Version': '1.0.0',
  },
  tokenExpiredCodes: [401, 40101, 'TOKEN_EXPIRED'],
  getAccessToken: async () => globalTokenStore.getAccessToken(),
  signer: new DefaultSigner({
    algorithm: 'HMAC-SHA256',
    secret: 'replace-with-real-secret',
    digestProvider: new WebCryptoDigestProvider(),
    defaultSignHeaders: ['X-Access-Token', 'X-Timestamp', 'X-Nonce'],
    defaultParamPolicy: {
      mode: 'whitelist',
      fields: ['roomId', 'topic'],
    },
  }),
  nativeAuthBridge: new ReactNativeAuthBridge(),
  logger: new ConsoleHttpLogger(),
  resolveAuthEvent: (eventName, rawData) => {
    if (eventName !== 'auth_error') {
      return null;
    }

    const parsed = JSON.parse(rawData) as {
      code: number | string;
      message?: string;
    };

    return parsed;
  },
});

export const sseConnectionManager = new SSEConnectionManager(sseClient);
```

## 2. 建立连接

```ts
const connection = sseClient.connect<{
  messageId: string;
  content: string;
}>({
  url: '/chat/stream',
  params: {
    roomId: 'room-1',
    topic: 'message',
  },
  heartbeatTimeout: 45000,
  reconnectInterval: 1000,
  reconnectBackoffMultiplier: 1.5,
  onOpen: () => {
    console.log('sse open');
  },
  onMessage: (event) => {
    console.log('default message', event.data);
  },
  onError: (error) => {
    console.warn('sse error', error.message);
  },
  onReconnect: (attempt, delay) => {
    console.log('reconnect', attempt, delay);
  },
  onClosed: (reason) => {
    console.log('closed', reason);
  },
});

await connection.open();

const pooledConnection = sseConnectionManager.getOrCreate('chat:room-1', {
  url: '/chat/stream',
  params: {
    roomId: 'room-1',
    topic: 'message',
  },
});
```

## 3. 监听特定事件

```ts
const offMessage = connection.addEventListener('message', (event) => {
  console.log('message event', event.data);
});

const offTyping = connection.addEventListener('typing', (event) => {
  console.log('typing event', event.data);
});
```

## 4. 主动关闭

```ts
offMessage();
offTyping();
connection.close('page_leave');
sseConnectionManager.closeAll('module_unmount');
```

## 5. 建议

- SSE 参数默认也走签名，不要绕过 `Signer`
- token 失效场景统一通过 `resolveAuthEvent` 和 HTTP 401 双通道识别
- 聊天、通知、AI 流式输出都建议单独一条连接，不要多个业务硬复用同一条流
