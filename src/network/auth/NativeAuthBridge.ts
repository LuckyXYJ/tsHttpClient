import { NativeModules } from 'react-native';

import type { NativeAuthBridge, TokenBundle } from '../types/token';

interface NativeAuthModuleShape {
  refreshToken(): Promise<TokenBundle>;
}

const moduleName = 'RNAuthModule';

export class ReactNativeAuthBridge implements NativeAuthBridge {
  private readonly nativeModule: NativeAuthModuleShape;

  constructor(nativeModule?: NativeAuthModuleShape) {
    const resolvedModule = nativeModule ?? (NativeModules[moduleName] as NativeAuthModuleShape | undefined);

    if (!resolvedModule || typeof resolvedModule.refreshToken !== 'function') {
      throw new Error(
        `${moduleName}.refreshToken is not available. Ensure the native module is correctly registered.`,
      );
    }

    this.nativeModule = resolvedModule;
  }

  refreshToken(): Promise<TokenBundle> {
    return this.nativeModule.refreshToken();
  }
}
