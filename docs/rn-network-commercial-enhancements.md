# 网络库商用增强说明

## 已补齐能力

当前版本已在骨架基础上补充以下商用能力：

- 请求取消
  - 支持外部 `AbortSignal`
  - 支持 `cancelKey`
  - 支持 `cancelPrevious`
  - 支持 `cancelRequest()` / `cancelAllRequests()`

- 上传下载
  - `upload()` / `download()` API
  - 普通请求走 `fetch`
  - 带进度回调时优先走 `XMLHttpRequest`
  - 支持 `onUploadProgress`
  - 支持 `onDownloadProgress`
  - 支持 `arrayBuffer/blob/text/raw/json`

- 统一业务错误码
  - 支持 `businessErrorMap`
  - 支持 `resolveBusinessError`
  - 所有业务失败统一抛 `HttpError`
  - 错误对象带 `category/userMessage/retryable/logLevel`

- 日志埋点
  - 支持 `HttpLogger`
  - 支持事件：
    - `request:start`
    - `request:success`
    - `request:error`
    - `request:retry`
    - `request:cancel`
    - `auth:refresh:start`
    - `auth:refresh:success`
    - `auth:refresh:error`

- 签名字段策略
  - `signHeaders`
  - `signParams`
  - `signBodyFields`
  - `headerSignPolicy`
  - `paramSignPolicy`
  - `bodySignPolicy`
  - 支持 `all / whitelist / blacklist`

## 主要文件

- 核心实现：[src/network/core/HttpClient.ts](/Users/xyj/Desktop/RN/src/network/core/HttpClient.ts:1)
- Adapter：[src/network/adapter/FetchAdapter.ts](/Users/xyj/Desktop/RN/src/network/adapter/FetchAdapter.ts:1)
- 错误模型：[src/network/errors/HttpError.ts](/Users/xyj/Desktop/RN/src/network/errors/HttpError.ts:1)
- 签名规范化：[src/network/sign/canonicalize.ts](/Users/xyj/Desktop/RN/src/network/sign/canonicalize.ts:1)
- 签名策略工具：[src/network/utils/signPolicy.ts](/Users/xyj/Desktop/RN/src/network/utils/signPolicy.ts:1)
- 测试样例：[tests/network/HttpClient.test.ts](/Users/xyj/Desktop/RN/tests/network/HttpClient.test.ts:1)

## 当前实现边界

- 下载保存到本地文件路径还未内建
  - 目前 `download()` 返回内存中的 `ArrayBuffer`
  - 如果业务需要落地文件，建议后续增加原生文件模块适配器

- `fetch` 本身不提供精细进度
  - 所以当前实现中，带进度的场景优先走 `XMLHttpRequest`

- 上传下载失败只做了统一错误抽象
  - 如果需要断点续传、分片上传、限速和重试，需要继续扩展

- 日志目前是 hook 机制
  - 具体落 SLS、Datadog、神策还是自研埋点平台，由业务侧注入 `HttpLogger`

- SSE 当前已具备第一版实现
  - 支持鉴权、签名、自动重连、业务错误映射、连接池管理
  - 见 [docs/rn-sse-technical-plan.md](/Users/xyj/Desktop/RN/docs/rn-sse-technical-plan.md)

## 推荐接入方式

1. 先用 `businessErrorMap` 统一核心错误码
2. 签名默认走白名单策略，不建议直接全量签 body
3. 上传下载接口优先通过 `upload()` / `download()` 调用
4. 业务搜索类请求用 `cancelKey + cancelPrevious`
5. 注入正式日志实现，替换默认控制台输出
