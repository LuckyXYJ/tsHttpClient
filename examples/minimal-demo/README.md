# Minimal Demo

这个目录提供一个最小接入示例，演示：

- `HttpClient` 初始化
- `SSEClient` 初始化
- 共用 `Signer`
- 共用 token 刷新桥接

入口文件：

- [index.ts](/Users/xyj/Desktop/RN/examples/minimal-demo/index.ts:1)

在真实 RN 工程中，需要把这里的：

- `DemoNativeAuthBridge`
- `demo-secret`
- `getAccessToken()`
- `baseURL`

替换成项目真实实现。
