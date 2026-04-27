# RN 网络库 TypeScript 接口与类图

## 1. 目标

本文档补充网络库的 TypeScript 接口设计、核心类职责和类图，用于指导后续代码实现与评审。

## 2. 核心 TypeScript 接口

### 2.1 请求与响应类型

```ts
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

export interface HttpRequestConfig<TData = unknown> {
  url: string;
  method?: HttpMethod;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  data?: TData;
  timeout?: number;
  retryOnAuthError?: boolean;
  skipAuthRefresh?: boolean;
  skipSign?: boolean;
  signHeaders?: string[];
  signParams?: string[];
  extra?: Record<string, unknown>;
}

export interface InternalRequestConfig<TData = unknown>
  extends HttpRequestConfig<TData> {
  _retryCount?: number;
  _requestId?: string;
}

export interface HttpResponse<T = unknown> {
  config: InternalRequestConfig;
  status: number;
  headers: Record<string, string>;
  data: T;
}

export interface ApiResponse<T = unknown> {
  code: number | string;
  message: string;
  data: T;
}
```

### 2.2 拦截器类型

```ts
export type InterceptorFulfilled<T> = (value: T) => T | Promise<T>;
export type InterceptorRejected = (error: unknown) => unknown;

export interface InterceptorHandler<T> {
  onFulfilled?: InterceptorFulfilled<T>;
  onRejected?: InterceptorRejected;
}
```

### 2.3 Adapter 接口

```ts
export interface HttpAdapter {
  request<T = unknown>(
    config: InternalRequestConfig,
  ): Promise<HttpResponse<T>>;
}
```

### 2.4 签名接口

```ts
export interface SignInput {
  method: string;
  path: string;
  headers: Record<string, string>;
  params?: Record<string, unknown>;
  data?: unknown;
  signHeaders?: string[];
  signParams?: string[];
  secret?: string;
}

export interface SignResult {
  sign: string;
  timestamp: string;
  nonce: string;
  canonical: string;
}

export interface SignerOptions {
  algorithm: 'HMAC-SHA256' | 'SHA256';
  defaultSignHeaders?: string[];
  defaultSignParams?: string[];
  secret?: string;
  nonceFactory?: () => string;
  timestampFactory?: () => string;
}

export interface Signer {
  sign(input: SignInput): Promise<SignResult>;
}
```

### 2.5 Token 与原生桥接接口

```ts
export interface TokenBundle {
  token: string;
  refreshToken?: string;
  expireAt?: number;
}

export interface NativeAuthBridge {
  refreshToken(): Promise<TokenBundle>;
}

export interface TokenProvider {
  getAccessToken(): string | null | Promise<string | null>;
}
```

### 2.6 客户端配置接口

```ts
export interface HttpClientOptions {
  baseURL: string;
  timeout?: number;
  defaultHeaders?: Record<string, string>;
  tokenExpiredCodes: Array<number | string>;
  getAccessToken?: () => string | null | Promise<string | null>;
  onAuthFailed?: (error: unknown) => void;
  signer: Signer;
  nativeAuthBridge: NativeAuthBridge;
  adapter: HttpAdapter;
  successCode?: number | string;
  unwrapResponseData?: boolean;
}
```

## 3. 核心类职责

### 3.1 `HttpClient`

职责：

- 提供 `request/get/post/put/delete`
- 维护请求与响应拦截器
- 组织调用链
- 在 token 失效时协调刷新与重放

### 3.2 `InterceptorManager<T>`

职责：

- 注册拦截器
- 卸载拦截器
- 按注册顺序执行

### 3.3 `FetchAdapter`

职责：

- 将标准请求配置转换为 `fetch` 请求
- 处理 query 拼接、body 序列化、超时控制
- 返回统一 `HttpResponse`

### 3.4 `DefaultSigner`

职责：

- 生成时间戳与随机串
- 规范化 headers / params / data
- 生成 canonical string
- 根据算法生成签名

### 3.5 `TokenManager`

职责：

- 管理当前 token
- 调用原生刷新 token
- 提供单飞刷新能力

### 3.6 `NativeAuthBridge`

职责：

- 封装 RN 到 iOS / Android / 鸿蒙原生模块调用

## 4. Mermaid 类图

```mermaid
classDiagram
  class HttpClientOptions {
    +baseURL: string
    +timeout?: number
    +defaultHeaders?: Record<string, string>
    +tokenExpiredCodes: (number|string)[]
    +getAccessToken?(): Promise<string|null> | string | null
    +onAuthFailed?(error): void
    +signer: Signer
    +nativeAuthBridge: NativeAuthBridge
    +adapter: HttpAdapter
    +successCode?: number|string
    +unwrapResponseData?: boolean
  }

  class HttpClient {
    -adapter: HttpAdapter
    -tokenManager: TokenManager
    -signer: Signer
    -options: HttpClientOptions
    +request(config)
    +get(url, config)
    +post(url, data, config)
    +put(url, data, config)
    +delete(url, config)
    -handleAuthError(error)
    -prepareRequest(config)
  }

  class InterceptorManager~T~ {
    -handlers: InterceptorHandler~T~[]
    +use(onFulfilled, onRejected) number
    +eject(id) void
    +runFulfilled(value) Promise~T~
  }

  class HttpAdapter {
    <<interface>>
    +request(config) Promise~HttpResponse~
  }

  class FetchAdapter {
    +request(config) Promise~HttpResponse~
  }

  class Signer {
    <<interface>>
    +sign(input) Promise~SignResult~
  }

  class DefaultSigner {
    -options: SignerOptions
    +sign(input) Promise~SignResult~
  }

  class TokenManager {
    -accessToken: string|null
    -refreshPromise: Promise~string~|null
    -nativeAuthBridge: NativeAuthBridge
    +getAccessToken() Promise~string|null~
    +setToken(token) void
    +refreshToken() Promise~string~
  }

  class NativeAuthBridge {
    <<interface>>
    +refreshToken() Promise~TokenBundle~
  }

  class HttpError {
    +code?: number|string
    +status?: number
    +response?: HttpResponse
    +config?: InternalRequestConfig
    +isNetworkError?: boolean
    +isTimeoutError?: boolean
    +isAuthError?: boolean
  }

  HttpClient --> HttpAdapter
  HttpClient --> TokenManager
  HttpClient --> Signer
  HttpClient --> InterceptorManager
  HttpClient --> HttpClientOptions
  TokenManager --> NativeAuthBridge
  FetchAdapter ..|> HttpAdapter
  DefaultSigner ..|> Signer
  HttpClient ..> HttpError
```

## 5. 依赖关系说明

- `HttpClient` 是核心协调者，但不直接依赖平台实现细节
- `FetchAdapter` 负责底层网络，不处理 token 刷新
- `TokenManager` 不关心请求重放，只负责 token 生命周期
- `Signer` 不关心业务码，仅负责生成签名
- `NativeAuthBridge` 是唯一需要感知原生模块的层

## 6. 实现边界建议

第一版代码实现建议遵守以下边界：

- `HttpClient` 只负责一层自动刷新重试
- `TokenManager` 只管理 access token，不掺入业务登录逻辑
- `Signer` 不直接访问全局存储，只接收显式输入
- `Adapter` 不做业务 code 判断，只处理 HTTP 传输
