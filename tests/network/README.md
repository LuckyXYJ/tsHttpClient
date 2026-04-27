# 单元测试样例说明

当前目录提供的是 Jest 风格样例，重点覆盖：

- 请求发起前签名
- token 失效后刷新并自动重放
- 并发请求单飞刷新
- 统一业务错误码映射
- 请求生命周期日志
- `cancelKey` 取消前一个请求
- 刷新失败回调
- canonical string 稳定性
- body 黑白名单签名策略
- SSE 协议解析
- SSE auth 失效后刷新并重连
- SSE 传输错误后的自动重连

如果要在真实项目中运行，建议补充：

```json
{
  "devDependencies": {
    "@types/jest": "^29.5.0",
    "jest": "^29.7.0",
    "ts-jest": "^29.1.0",
    "typescript": "^5.0.0"
  }
}
```

并增加 `jest.config.js` 与 `tsconfig.json`。
