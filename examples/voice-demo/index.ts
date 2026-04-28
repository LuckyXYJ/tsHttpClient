import {
  ConsoleHttpLogger,
  DefaultVoiceProtocolAdapter,
  RNRecorderAdapter,
  VoiceCaptureClient,
  WebCryptoDigestProvider,
  DefaultSigner,
} from '../../src/network';
import type { NativeAuthBridge, TokenBundle } from '../../src/network';

class DemoNativeAuthBridge implements NativeAuthBridge {
  async refreshToken(): Promise<TokenBundle> {
    return {
      token: 'demo-refreshed-token',
    };
  }
}

const signer = new DefaultSigner({
  algorithm: 'HMAC-SHA256',
  secret: 'demo-secret',
  digestProvider: new WebCryptoDigestProvider(),
  defaultSignHeaders: ['X-Access-Token', 'X-Timestamp', 'X-Nonce'],
});

export const voiceClient = new VoiceCaptureClient({
  baseURL: 'https://api.example.com',
  signer,
  nativeAuthBridge: new DemoNativeAuthBridge(),
  getAccessToken: async () => 'demo-token',
  logger: new ConsoleHttpLogger(),
  recorderFactory: () => new RNRecorderAdapter(),
  protocolAdapter: new DefaultVoiceProtocolAdapter(),
});

export async function startStreamingVoiceDemo(): Promise<void> {
  const session = voiceClient.createSession({
    url: '/voice/ws',
    mode: 'streaming',
    onPartialResult: (message) => {
      console.log('partial', message.data);
    },
    onFinalResult: (message) => {
      console.log('final', message.data);
    },
    onError: (error) => {
      console.warn('voice error', error.message);
    },
  });

  await session.start();
}
