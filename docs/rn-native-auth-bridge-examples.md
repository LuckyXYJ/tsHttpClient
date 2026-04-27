# RN 与原生桥接接口定义示例

## 1. 目标

为网络库提供统一的原生 token 刷新接口：

```ts
refreshToken(): Promise<{
  token: string;
  refreshToken?: string;
  expireAt?: number;
}>
```

JS/TS 层只依赖这个 Promise 接口，不关心 iOS / Android / 鸿蒙的具体实现细节。

## 2. JS/TS 侧接口

文件参考：[src/network/auth/NativeAuthBridge.ts](/Users/xyj/Desktop/RN/src/network/auth/NativeAuthBridge.ts:1)

约定模块名：

```ts
NativeModules.RNAuthModule.refreshToken()
```

返回值示例：

```json
{
  "token": "new_access_token",
  "refreshToken": "new_refresh_token",
  "expireAt": 1777777777777
}
```

## 3. iOS 示例

### 3.1 Objective-C 桥接头

```objc
// RNAuthModule.m
#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(RNAuthModule, NSObject)

RCT_EXTERN_METHOD(refreshToken:
  (RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject)

@end
```

### 3.2 Swift 实现示例

```swift
@objc(RNAuthModule)
final class RNAuthModule: NSObject {
  @objc
  func refreshToken(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    NativeAuthService.shared.refreshToken { result in
      switch result {
      case .success(let bundle):
        resolve([
          "token": bundle.accessToken,
          "refreshToken": bundle.refreshToken ?? NSNull(),
          "expireAt": bundle.expireAt ?? NSNull()
        ])
      case .failure(let error):
        reject("TOKEN_REFRESH_FAILED", error.localizedDescription, error)
      }
    }
  }

  @objc
  static func requiresMainQueueSetup() -> Bool {
    false
  }
}
```

## 4. Android 示例

```kotlin
class RNAuthModule(
  reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "RNAuthModule"

  @ReactMethod
  fun refreshToken(promise: Promise) {
    NativeAuthService.refreshToken(
      onSuccess = { bundle ->
        val map = Arguments.createMap().apply {
          putString("token", bundle.accessToken)
          if (bundle.refreshToken != null) {
            putString("refreshToken", bundle.refreshToken)
          }
          if (bundle.expireAt != null) {
            putDouble("expireAt", bundle.expireAt.toDouble())
          }
        }
        promise.resolve(map)
      },
      onFailure = { error ->
        promise.reject("TOKEN_REFRESH_FAILED", error.message, error)
      }
    )
  }
}
```

## 5. 鸿蒙示例

鸿蒙侧关键点不是语法，而是能力契约保持一致：同样暴露 `RNAuthModule.refreshToken(): Promise<TokenBundle>`。

示意：

```ts
export class RNAuthModule {
  refreshToken(): Promise<TokenBundle> {
    return NativeAuthService.refreshToken();
  }
}
```

如果当前项目采用 RN Harmony 对应桥接框架，只要最终能在 JS 侧通过 `NativeModules.RNAuthModule.refreshToken()` 取到 Promise 结果即可。

## 6. 接口约束

- 必须返回 Promise，不建议继续暴露 callback 风格
- 成功时至少返回 `token`
- 失败时必须 reject，不能 resolve 错误码对象
- 刷新成功后原生如果还需要更新本地持久化 token，应在原生层自行完成
- JS 层会基于返回的新 token 重新签名并重放请求

## 7. 推荐错误码

建议原生失败统一 reject：

- `TOKEN_REFRESH_FAILED`
- `TOKEN_REFRESH_CANCELLED`
- `TOKEN_REFRESH_NO_CREDENTIAL`

这样 JS 层可以按错误类别做额外处理。
