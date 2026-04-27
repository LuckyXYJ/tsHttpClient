# RN 跨 iOS / Android / 鸿蒙网络请求库技术方案

## 1. 目标

基于 TypeScript 封装一套适用于 React Native 跨 iOS、Android、鸿蒙三端的网络请求库，满足以下需求：

- 支持 `GET`、`POST`、`PUT`、`DELETE` 等常用请求方式
- 支持统一请求前拦截器
- 支持统一响应后拦截器
- 请求前对指定 `header` 和 `params/body` 字段参与签名
- 生成签名后写入请求头
- 响应后遇到特定错误码时，调用原生提供的刷新 `token` 方法
- 在原生刷新 `token` 回调成功后，重新发起之前失败的请求
- 重发前必须重新签名，因为新 `token` 也参与签名
- 使用 TypeScript 实现，避免使用 JavaScript

## 2. 设计原则

- 平台无关：业务层不感知 iOS / Android / 鸿蒙差异
- 适配器解耦：网络发送与原生能力通过接口抽象
- 可扩展：后续可增加埋点、重试、缓存、文件上传下载
- 单一职责：签名、请求发送、token 管理、错误处理职责分离
- 并发安全：多请求同时遇到 token 失效时，只刷新一次 token
- 可测试：签名逻辑、拦截器链、刷新重放逻辑都可单测

## 3. 整体架构

建议分为 6 层：

1. `HttpClient`
   - 对外暴露 `get/post/put/delete/request`
   - 负责组织拦截器链和最终发请求

2. `InterceptorManager`
   - 管理请求拦截器、响应拦截器
   - 支持注册、移除、顺序执行

3. `RequestAdapter`
   - 真正发送网络请求
   - 默认可先基于 RN `fetch` 实现
   - 后续可替换为 `axios` 或原生网络模块适配器

4. `Signer`
   - 负责参数规范化、拼接签名串、生成签名
   - 将签名结果写入 `header`

5. `TokenManager`
   - 负责获取当前 token
   - 负责在 token 失效时触发原生刷新逻辑
   - 负责单飞控制，避免重复刷新

6. `NativeBridge`
   - 封装 RN 到原生的调用
   - 向 iOS / Android / 鸿蒙统一暴露 `refreshToken`

## 4. 推荐目录结构

```text
src/network/
  types/
    http.ts
    interceptor.ts
    token.ts
  core/
    HttpClient.ts
    InterceptorManager.ts
  adapter/
    FetchAdapter.ts
  auth/
    TokenManager.ts
    NativeAuthBridge.ts
  sign/
    Signer.ts
    canonicalize.ts
  utils/
    mergeHeaders.ts
    isPlainObject.ts
    deferred.ts
  index.ts
```

如果后续鸿蒙侧需要独立桥接，也可增加：

```text
src/network/auth/NativeAuthBridge.harmony.ts
src/network/auth/NativeAuthBridge.native.ts
```

通过平台文件后缀做差异化适配。

## 5. 核心类型设计

### 5.1 请求配置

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
```

说明：

- `params`：通常用于 query 参数
- `data`：通常用于 body
- `retryOnAuthError`：是否允许在 token 刷新后自动重试
- `skipAuthRefresh`：登录、刷新 token 接口自身通常需要跳过刷新逻辑
- `skipSign`：某些接口无需签名时可跳过
- `signHeaders` / `signParams`：允许接口级覆盖签名字段

### 5.2 响应结构

```ts
export interface HttpResponse<T = unknown> {
  config: HttpRequestConfig;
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

### 5.3 拦截器定义

```ts
export interface InterceptorFulfilled<T> {
  (value: T): T | Promise<T>;
}

export interface InterceptorRejected {
  (error: unknown): unknown;
}
```

请求拦截器输入输出都是 `HttpRequestConfig`，响应拦截器输入输出通常是 `HttpResponse` 或业务 `ApiResponse`。

## 6. 对外 API 设计

```ts
interface IHttpClient {
  request<T = unknown, D = unknown>(config: HttpRequestConfig<D>): Promise<T>;
  get<T = unknown>(url: string, config?: Omit<HttpRequestConfig, 'url' | 'method'>): Promise<T>;
  post<T = unknown, D = unknown>(url: string, data?: D, config?: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data'>): Promise<T>;
  put<T = unknown, D = unknown>(url: string, data?: D, config?: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data'>): Promise<T>;
  delete<T = unknown>(url: string, config?: Omit<HttpRequestConfig, 'url' | 'method'>): Promise<T>;
}
```

建议默认返回业务解包后的 `data`，但底层保留开关，必要时允许返回完整 `HttpResponse`。

## 7. 请求前拦截器设计

请求前拦截器建议负责以下工作：

1. 拼接完整 URL
2. 注入公共头
3. 获取当前 token 并写入 `Authorization` 或自定义头
4. 提取参与签名的 header 和参数
5. 生成签名
6. 将签名写入 header

### 7.1 公共头建议

可统一注入：

- `Authorization`
- `X-Timestamp`
- `X-Nonce`
- `X-App-Version`
- `X-Platform`
- `X-Sign`
- `X-Sign-Version`

### 7.2 签名输入建议

建议参与签名的数据包括：

- 固定头字段：如 `token`、`timestamp`、`nonce`
- 指定业务头字段
- `params`
- `data` 中约定字段
- 请求路径 `path`
- 请求方法 `method`

### 7.3 签名规范化规则

签名必须可重复、可预测，避免跨端不一致。建议规则：

1. 忽略值为 `undefined` 的字段
2. `null` 保留为字符串 `"null"` 或空字符串，需统一约定
3. 对对象 key 按字典序排序
4. 数组按原顺序序列化
5. 布尔值转字符串 `"true"` / `"false"`
6. 数字按原值转字符串
7. 将 header、params、body 字段合并为标准字符串
8. 再拼接 `secret` 或按约定做 HMAC

示例：

```text
method=POST&path=/api/order/create&timestamp=1710000000&nonce=abc123&token=xxx&userId=1001&amount=88.5
```

然后生成：

- `SHA256(signString + secret)`，或
- `HMAC-SHA256(signString, secret)`

推荐优先使用 `HMAC-SHA256`，安全性更好，且规则明确。

### 7.4 签名模块职责

`Signer` 建议暴露：

```ts
interface SignInput {
  method: string;
  path: string;
  headers: Record<string, string>;
  params?: Record<string, unknown>;
  data?: unknown;
  signHeaders?: string[];
  signParams?: string[];
  secret?: string;
}

interface SignResult {
  sign: string;
  timestamp: string;
  nonce: string;
  canonical: string;
}
```

这样便于调试和日志排查。

## 8. 响应后拦截器设计

响应后拦截器分两层：

1. HTTP 层
   - 处理网络错误、超时、状态码异常

2. 业务层
   - 读取后端返回的 `code`
   - 如果是 token 失效码，进入刷新流程
   - 如果是普通业务错误，统一抛出

### 8.1 token 失效判断

建议通过配置定义：

```ts
interface AuthConfig {
  tokenExpiredCodes: Array<number | string>;
}
```

例如：

```ts
tokenExpiredCodes: [401, 10001, 'TOKEN_EXPIRED']
```

避免把错误码硬编码在多个文件中。

## 9. 刷新 token 设计

这是整个方案的核心。

### 9.1 原生桥能力定义

RN 侧需要一个统一接口：

```ts
export interface NativeAuthBridge {
  refreshToken(): Promise<RefreshTokenResult>;
}

export interface RefreshTokenResult {
  token: string;
  refreshToken?: string;
  expireAt?: number;
}
```

底层由原生实现：

- iOS：`NativeModules`
- Android：`NativeModules`
- 鸿蒙：按 RN Harmony 适配层暴露等价方法

### 9.2 TokenManager 职责

`TokenManager` 建议负责：

- 获取当前 token
- 更新 token
- 刷新 token
- 控制并发刷新

推荐内部状态：

```ts
class TokenManager {
  private accessToken: string | null = null;
  private refreshPromise: Promise<string> | null = null;
}
```

### 9.3 单飞刷新机制

多个请求同时返回 token 失效时，不能每个请求都调用一次原生刷新。

应采用单飞策略：

1. 第一个失败请求进入刷新流程，创建 `refreshPromise`
2. 后续失败请求发现已有 `refreshPromise`
3. 这些请求等待同一个 `refreshPromise`
4. 刷新成功后，所有等待中的请求重新发起
5. 刷新失败后，所有等待中的请求一起失败

这样可以避免：

- 重复刷新 token
- token 被后一次刷新覆盖
- 原生桥被并发调用导致状态错乱

## 10. 失败请求重发设计

### 10.1 重发原则

请求满足以下条件时才自动重发：

- 命中 token 失效错误码
- `retryOnAuthError !== false`
- `skipAuthRefresh !== true`
- 当前请求不是刷新 token 接口本身
- 当前请求未超过最大重试次数

### 10.2 防止无限重试

建议给请求配置增加内部字段：

```ts
interface InternalRequestConfig extends HttpRequestConfig {
  _retryCount?: number;
  _requestId?: string;
}
```

规则：

- token 失效后最多自动重试一次
- `_retryCount >= 1` 后仍失败，则直接抛出

### 10.3 重新签名要求

重发前必须重新执行完整请求前拦截器，而不是复用旧 header。

原因：

- 新 token 已变化
- token 参与签名
- `timestamp`、`nonce` 通常也应重新生成

因此重发不能简单复用第一次请求的 headers，必须基于原始配置重新构建。

### 10.4 推荐重发流程

```text
请求失败
  -> 响应拦截器识别 token 失效
  -> await tokenManager.refreshToken()
  -> tokenManager 更新最新 token
  -> 克隆原始 request config
  -> 清理旧签名相关 header
  -> _retryCount + 1
  -> 重新走 request(config)
  -> 请求前拦截器重新注入 token 和签名
```

## 11. 请求流程时序

### 11.1 正常流程

```text
业务调用 httpClient.post()
  -> 请求前拦截器
  -> 注入 token / timestamp / nonce
  -> 生成签名并写入 header
  -> adapter 发请求
  -> 收到响应
  -> 响应拦截器
  -> 返回业务 data
```

### 11.2 token 失效流程

```text
业务请求 A 发出
业务请求 B 发出
  -> A/B 都返回 token 失效
  -> A 触发 refreshToken，生成 refreshPromise
  -> B 发现 refreshPromise 已存在，直接等待
  -> 原生刷新 token 成功
  -> TokenManager 保存新 token
  -> A 克隆配置并重发
  -> B 克隆配置并重发
  -> 两次重发前都重新签名
  -> 返回最新结果
```

## 12. 适配器选型建议

## 12.1 优先建议：自定义 `fetch` 适配器

优点：

- 依赖少
- 三端更容易统一
- 可控性更高

缺点：

- 超时、中断、上传下载进度等能力要自己补

适合第一版。

## 12.2 备选方案：基于 `axios`

优点：

- 拦截器机制成熟
- 序列化、超时等能力较全

缺点：

- 在鸿蒙侧兼容性和适配方式要额外确认
- 对底层行为控制不如自定义适配器直接

如果项目当前三端已验证 `axios` 可稳定运行，也可基于 axios 二次封装。但从跨平台一致性和后续可控性看，仍建议把“业务层 API”定义在自己这一层，不直接把 axios 实例暴露给业务。

## 13. 错误模型设计

建议统一错误对象：

```ts
export class HttpError<T = unknown> extends Error {
  code?: number | string;
  status?: number;
  response?: HttpResponse<T>;
  config?: HttpRequestConfig;
  isNetworkError?: boolean;
  isTimeoutError?: boolean;
  isAuthError?: boolean;
}
```

收益：

- 业务层更容易统一处理
- 埋点和日志信息更完整

## 14. 配置设计

建议支持全局初始化配置：

```ts
export interface HttpClientOptions {
  baseURL: string;
  timeout?: number;
  defaultHeaders?: Record<string, string>;
  tokenExpiredCodes: Array<number | string>;
  getAccessToken?: () => string | null | Promise<string | null>;
  onAuthFailed?: (error: unknown) => void;
  signer: {
    secret?: string;
    signHeaders?: string[];
    signParams?: string[];
    algorithm: 'HMAC-SHA256' | 'SHA256';
  };
  nativeAuthBridge: NativeAuthBridge;
}
```

## 15. 日志与调试建议

建议预留调试开关，在开发环境打印：

- 请求 URL
- 请求 method
- 参与签名的 canonical string
- 响应 code / status
- 是否进入 token 刷新
- 是否执行重放

注意：

- 日志中不要直接打印完整 token、secret
- 可做脱敏处理，只保留前后几位

## 16. 单元测试建议

至少覆盖以下场景：

1. `GET` 请求 query 参数正确拼接
2. `POST` 请求 body 正确发送
3. 请求前拦截器正确注入 token / timestamp / nonce
4. 签名字段顺序一致，签名结果稳定
5. 普通业务错误正确抛出
6. token 失效时触发原生刷新
7. 多请求同时 token 失效时只刷新一次
8. 刷新成功后原请求自动重发
9. 重发时重新签名，而不是沿用旧签名
10. 刷新失败时所有等待请求正确失败
11. 已重试一次后再次 401 不无限循环

## 17. 风险点

### 17.1 三端签名一致性

如果签名规则需要与原生或服务端完全一致，必须明确：

- 字段排序规则
- 空值处理规则
- 数组序列化规则
- URL 编码规则
- 大小写规则

否则极易出现“部分设备签名失败”问题。

### 17.2 原生刷新 token 的回调时机

原生桥建议统一为 `Promise` 风格，不建议继续使用多层 callback。

原因：

- JS 侧更容易做并发控制
- 更便于异常传递
- 更适合 `await refreshToken()` 串联

如果原生当前只能提供 callback，需要在 JS/TS 层先封装成 Promise。

### 17.3 刷新接口本身失败

需要提前定义失败策略：

- 清空本地 token
- 通知业务跳转登录页
- 弹出登录失效提示

避免刷新失败后进入死循环。

### 17.4 非幂等请求重放风险

`POST` / `PUT` 自动重发有潜在重复提交风险。

但当前场景中，请求第一次通常因 token 失效被服务端拒绝，理论上未真正执行业务操作。即便如此，仍建议与后端确认：

- token 失效时接口是否一定不会落库
- 是否需要配合幂等号 `requestId`

## 18. 落地实现建议

建议按以下顺序实现：

1. 先定义 `types`
2. 实现 `FetchAdapter`
3. 实现 `InterceptorManager`
4. 实现 `Signer`
5. 实现 `TokenManager`
6. 实现 `HttpClient`
7. 接入 `NativeAuthBridge`
8. 增加单测
9. 再补充上传、下载、取消请求等增强能力

## 19. 推荐的第一版边界

第一版建议只做这些能力：

- `GET/POST/PUT/DELETE`
- 请求/响应拦截器
- 自动签名
- token 失效自动刷新
- 自动重发且重新签名
- 基础错误封装

先不要在第一版同时做：

- 请求缓存
- 离线队列
- 自动重试通用机制
- 文件上传下载
- 请求去重

这样可以先把认证链路和签名链路做稳。

## 20. 结论

推荐采用“`HttpClient + Interceptor + Signer + TokenManager + NativeAuthBridge + FetchAdapter`”的分层方案。

关键设计点有三个：

1. 请求前统一注入 token、时间戳、nonce，并完成签名
2. 响应后统一识别 token 失效，并通过单飞机制调用原生刷新 token
3. 刷新成功后基于原始请求配置重新发起请求，重新注入新 token 并重新签名

这个方案可以同时覆盖 iOS、Android、鸿蒙三端，并且后续扩展成本较低。

## 21. 下一步

如果方案确认，可以继续输出第二阶段内容：

1. TypeScript 接口与类图
2. 关键时序图
3. 代码骨架实现
4. RN 与原生桥接接口定义示例
5. 单元测试样例
