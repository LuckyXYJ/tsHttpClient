# Voice Demo

这个目录演示 RN 语音采集模块的最小接入方式：

- 初始化 `VoiceCaptureClient`
- 注入签名器和 token 刷新桥接
- 创建实时语音上传会话

入口文件：

- [index.ts](/Users/xyj/Desktop/RN/examples/voice-demo/index.ts:1)

在真实项目中需要替换：

- `RNRecorderAdapter`
- `DemoNativeAuthBridge`
- `baseURL`
- `secret`
- 业务错误码映射
