import {
  ConsoleHttpLogger,
  DefaultSigner,
  FetchAdapter,
  HttpClient,
  SSEClient,
  SSEConnectionManager,
  WebCryptoDigestProvider,
} from '../../src/network';
import type { NativeAuthBridge, TokenBundle } from '../../src/network';

class DemoNativeAuthBridge implements NativeAuthBridge {
  async refreshToken(): Promise<TokenBundle> {
    return {
      token: 'demo-refreshed-token',
    };
  }
}

const digestProvider = new WebCryptoDigestProvider();
const signer = new DefaultSigner({
  algorithm: 'HMAC-SHA256',
  secret: 'demo-secret',
  digestProvider,
  defaultSignHeaders: ['X-Access-Token', 'X-Timestamp', 'X-Nonce'],
});

export const httpClient = new HttpClient({
  baseURL: 'https://api.example.com',
  tokenExpiredCodes: [401, 40101, 'TOKEN_EXPIRED'],
  successCode: 0,
  getAccessToken: async () => 'demo-token',
  signer,
  nativeAuthBridge: new DemoNativeAuthBridge(),
  adapter: new FetchAdapter(),
  logger: new ConsoleHttpLogger(),
});

export const sseClient = new SSEClient({
  baseURL: 'https://api.example.com',
  tokenExpiredCodes: [401, 40101, 'TOKEN_EXPIRED'],
  getAccessToken: async () => 'demo-token',
  signer,
  nativeAuthBridge: new DemoNativeAuthBridge(),
  logger: new ConsoleHttpLogger(),
  resolveAuthEvent: (eventName, rawData) => {
    if (eventName !== 'auth_error') {
      return null;
    }

    const parsed = JSON.parse(rawData) as {
      code: number | string;
      message?: string;
    };

    return parsed;
  },
});

export const sseConnectionManager = new SSEConnectionManager(sseClient);

export async function startDemo(): Promise<void> {
  const connection = sseConnectionManager.getOrCreate('demo-room', {
    url: '/stream/demo',
    params: {
      roomId: 'demo-room',
    },
    onMessage: (event) => {
      console.log('sse message', event.event, event.data);
    },
  });

  await connection.open();
}
