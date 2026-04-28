# RN Network Kit

当前仓库包含一套面向 React Native iOS / Android / 鸿蒙三端的网络基础库方案与代码骨架，包含：

- 普通 HTTP 请求
- token 刷新与自动重签
- 上传下载
- 统一业务错误码
- 日志埋点
- SSE 长连接
- SSE 连接池管理
- WebSocket 语音采集上传

## 目录

- 网络实现入口：[src/network/index.ts](/Users/xyj/Desktop/RN/src/network/index.ts:1)
- HTTP 方案：[docs/rn-network-library-plan.md](/Users/xyj/Desktop/RN/docs/rn-network-library-plan.md)
- SSE 方案：[docs/rn-sse-technical-plan.md](/Users/xyj/Desktop/RN/docs/rn-sse-technical-plan.md)
- 语音 WebSocket 方案：[docs/rn-voice-websocket-technical-plan.md](/Users/xyj/Desktop/RN/docs/rn-voice-websocket-technical-plan.md)
- 语音前后端交互文档：[docs/rn-voice-websocket-backend-integration.md](/Users/xyj/Desktop/RN/docs/rn-voice-websocket-backend-integration.md)
- 语音 demo：[examples/voice-demo/index.ts](/Users/xyj/Desktop/RN/examples/voice-demo/index.ts:1)
- 最小 demo：[examples/minimal-demo/index.ts](/Users/xyj/Desktop/RN/examples/minimal-demo/index.ts:1)

## 命令

```bash
npm install
npm run typecheck
npm test
```

## 说明

当前仓库主要用于方案落地与核心实现示例。要接入真实 RN 项目，还需要补真实的：

- 原生 `RNAuthModule`
- token 存储
- 签名 secret 和 digest provider
- 业务错误码映射
- 生产日志上报实现
