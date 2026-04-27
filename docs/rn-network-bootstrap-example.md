# 网络库接入示例

## 1. 初始化示例

```ts
import {
  ConsoleHttpLogger,
  DefaultSigner,
  FetchAdapter,
  HttpClient,
  ReactNativeAuthBridge,
  WebCryptoDigestProvider,
} from '@/network';

export const httpClient = new HttpClient({
  baseURL: 'https://api.example.com',
  timeout: 15000,
  defaultHeaders: {
    'X-Platform': 'rn',
    'X-App-Version': '1.0.0',
  },
  tokenExpiredCodes: [401, 40101, 'TOKEN_EXPIRED'],
  successCode: 0,
  businessErrorMap: {
    '20017': {
      code: 20017,
      message: 'Inventory not enough',
      userMessage: '库存不足',
      category: 'business',
      retryable: false,
      logLevel: 'warn',
    },
  },
  getAccessToken: async () => {
    return globalTokenStore.getAccessToken();
  },
  onAuthFailed: () => {
    globalAuthStore.logout();
  },
  signer: new DefaultSigner({
    algorithm: 'HMAC-SHA256',
    secret: 'replace-with-real-secret',
    digestProvider: new WebCryptoDigestProvider(),
    defaultSignHeaders: ['X-Access-Token', 'X-Timestamp', 'X-Nonce'],
    defaultSignParams: ['userId', 'tenantId'],
    defaultBodyPolicy: {
      mode: 'blacklist',
      fields: ['password', 'payPassword', 'secretNote'],
    },
  }),
  nativeAuthBridge: new ReactNativeAuthBridge(),
  adapter: new FetchAdapter(),
  logger: new ConsoleHttpLogger(),
});
```

## 2. 增加业务请求前拦截器

```ts
httpClient.requestInterceptors.use(async (config) => {
  return {
    ...config,
    headers: {
      ...config.headers,
      'X-Locale': 'zh-CN',
    },
  };
});
```

## 3. 增加业务响应后拦截器

```ts
httpClient.responseInterceptors.use(
  async (response) => response,
  async (error) => {
    if (error instanceof Error) {
      console.warn('[http error]', error.message);
    }

    return error;
  },
);
```

## 4. 业务调用方式

```ts
const detail = await httpClient.get<OrderDetail>('/order/detail', {
  params: {
    orderId: '123456',
  },
});

const result = await httpClient.post<CreateOrderResult, CreateOrderPayload>(
  '/order/create',
  {
    skuId: 'sku-1',
    count: 2,
  },
);

const uploadResult = await httpClient.upload<UploadResult, FormData>(
  '/file/upload',
  formData,
  {
    onUploadProgress: (progress) => {
      console.log('upload progress', progress.progress);
    },
  },
);

const binary = await httpClient.download<ArrayBuffer>('/file/export', {
  params: {
    id: '123',
  },
  onDownloadProgress: (progress) => {
    console.log('download progress', progress.progress);
  },
});
```

## 5. 落地时要替换的部分

- `globalTokenStore.getAccessToken()`
- `globalAuthStore.logout()`
- `secret`
- `defaultSignHeaders`
- `defaultSignParams`
- `defaultBodyPolicy`
- `ConsoleHttpLogger`
- 原生 `RNAuthModule.refreshToken()` 实现
