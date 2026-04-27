import type { NativeAuthBridge } from '../types/token';

export interface TokenManagerOptions {
  nativeAuthBridge: NativeAuthBridge;
  getAccessToken?: () => string | null | Promise<string | null>;
}

export class TokenManager {
  private accessToken: string | null = null;
  private refreshPromise: Promise<string> | null = null;
  private readonly nativeAuthBridge: NativeAuthBridge;
  private readonly getAccessTokenFn?: TokenManagerOptions['getAccessToken'];

  constructor(options: TokenManagerOptions) {
    this.nativeAuthBridge = options.nativeAuthBridge;
    this.getAccessTokenFn = options.getAccessToken;
  }

  async getAccessToken(): Promise<string | null> {
    if (this.accessToken) {
      return this.accessToken;
    }

    if (!this.getAccessTokenFn) {
      return null;
    }

    const token = await this.getAccessTokenFn();
    this.accessToken = token;
    return token;
  }

  setToken(token: string | null): void {
    this.accessToken = token;
  }

  clearToken(): void {
    this.accessToken = null;
  }

  async refreshToken(): Promise<string> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.nativeAuthBridge
      .refreshToken()
      .then((bundle) => {
        this.accessToken = bundle.token;
        return bundle.token;
      })
      .finally(() => {
        this.refreshPromise = null;
      });

    return this.refreshPromise;
  }
}
