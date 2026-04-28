import type { NativeAuthBridge, TokenBundle } from '../types/token';

interface NativeAuthModuleShape {
  refreshToken(): Promise<TokenBundle>;
}

const moduleName = 'RNAuthModule';

function getReactNativeNativeModules():
  | Record<string, unknown>
  | undefined {
  const runtime = globalThis as {
    require?: (moduleName: string) => { NativeModules?: Record<string, unknown> };
  };

  if (typeof runtime.require !== 'function') {
    return undefined;
  }

  try {
    return runtime.require('react-native')?.NativeModules;
  } catch {
    return undefined;
  }
}

export class ReactNativeAuthBridge implements NativeAuthBridge {
  private readonly nativeModule: NativeAuthModuleShape;

  constructor(nativeModule?: NativeAuthModuleShape) {
    const nativeModules = getReactNativeNativeModules();
    const resolvedModule =
      nativeModule ?? (nativeModules?.[moduleName] as NativeAuthModuleShape | undefined);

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
