# RN 网络库关键时序图

## 1. 正常请求时序

```mermaid
sequenceDiagram
  participant Biz as Business
  participant Client as HttpClient
  participant Token as TokenManager
  participant Sign as Signer
  participant Adapter as FetchAdapter
  participant Server as Server

  Biz->>Client: request(config)
  Client->>Token: getAccessToken()
  Token-->>Client: token
  Client->>Sign: sign(method,path,headers,params,data)
  Sign-->>Client: sign/timestamp/nonce/canonical
  Client->>Adapter: request(signedConfig)
  Adapter->>Server: HTTP Request
  Server-->>Adapter: HTTP Response
  Adapter-->>Client: HttpResponse<ApiResponse<T>>
  Client-->>Biz: data
```

## 2. Token 失效并刷新后重放

```mermaid
sequenceDiagram
  participant Biz as Business
  participant Client as HttpClient
  participant Adapter as FetchAdapter
  participant Server as Server
  participant Token as TokenManager
  participant Native as NativeAuthBridge
  participant Sign as Signer

  Biz->>Client: request(configA)
  Client->>Adapter: request(signedConfigA)
  Adapter->>Server: HTTP Request
  Server-->>Adapter: code=TOKEN_EXPIRED
  Adapter-->>Client: HttpResponse<ApiResponse>

  Client->>Token: refreshToken()
  Token->>Native: refreshToken()
  Native-->>Token: newToken
  Token-->>Client: newToken

  Client->>Sign: re-sign(originalConfigA, newToken)
  Sign-->>Client: newSign
  Client->>Adapter: request(resignedConfigA)
  Adapter->>Server: replay request
  Server-->>Adapter: success
  Adapter-->>Client: HttpResponse<ApiResponse<T>>
  Client-->>Biz: data
```

## 3. 并发请求单飞刷新

```mermaid
sequenceDiagram
  participant BizA as Business A
  participant BizB as Business B
  participant Client as HttpClient
  participant Adapter as FetchAdapter
  participant Server as Server
  participant Token as TokenManager
  participant Native as NativeAuthBridge

  BizA->>Client: request(A)
  BizB->>Client: request(B)

  Client->>Adapter: request(A)
  Client->>Adapter: request(B)
  Adapter->>Server: A
  Adapter->>Server: B
  Server-->>Adapter: A -> TOKEN_EXPIRED
  Server-->>Adapter: B -> TOKEN_EXPIRED
  Adapter-->>Client: error A
  Adapter-->>Client: error B

  Client->>Token: refreshToken() by A
  Token->>Native: refreshToken()
  Client->>Token: refreshToken() by B
  Note over Token: B 复用已有 refreshPromise
  Native-->>Token: newToken
  Token-->>Client: resolve A/B with same token

  Client->>Adapter: replay A
  Client->>Adapter: replay B
  Adapter->>Server: replay A/B
  Server-->>Adapter: success A/B
  Adapter-->>Client: success A/B
  Client-->>BizA: data A
  Client-->>BizB: data B
```

## 4. 刷新失败时序

```mermaid
sequenceDiagram
  participant Biz as Business
  participant Client as HttpClient
  participant Token as TokenManager
  participant Native as NativeAuthBridge
  participant App as AppAuthHandler

  Biz->>Client: request(config)
  Client->>Token: refreshToken()
  Token->>Native: refreshToken()
  Native-->>Token: throw refresh error
  Token-->>Client: reject
  Client->>App: onAuthFailed(error)
  Client-->>Biz: throw HttpError(isAuthError=true)
```

## 5. 关键约束

- 重放请求必须走完整请求前处理链，不能直接复用旧 headers
- `TokenManager` 必须做单飞，避免多次原生刷新
- 刷新接口自身请求必须标记 `skipAuthRefresh`
- 自动重试次数建议限制为 1 次，避免死循环
