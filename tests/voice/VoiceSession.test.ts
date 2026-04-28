import { TokenManager } from '../../src/network/auth/TokenManager';
import { HttpError } from '../../src/network/errors/HttpError';
import type { HttpLogEvent, HttpLogger } from '../../src/network/types/logger';
import type { SignInput, SignResult, Signer, TokenBundle } from '../../src/network/types/token';
import { DefaultVoiceProtocolAdapter } from '../../src/voice/protocol/DefaultVoiceProtocolAdapter';
import { VoiceSession } from '../../src/voice/core/VoiceSession';
import { DefaultVoiceSessionManager } from '../../src/voice/core/VoiceSessionManager';
import type {
  InternalVoiceSessionConfig,
  RecorderAdapter,
  VoiceResultMessage,
  VoiceWSClient,
  VoiceWSClientConfig,
  VoiceWSMessageHandlers,
} from '../../src/voice/types/voice';

class MockSigner implements Signer {
  public readonly inputs: SignInput[] = [];
  private counter = 0;

  async sign(input: SignInput): Promise<SignResult> {
    this.inputs.push({
      ...input,
      headers: { ...input.headers },
      params: input.params ? { ...input.params } : undefined,
    });
    this.counter += 1;

    return {
      sign: `voice-sign-${this.counter}`,
      timestamp: `${1000 + this.counter}`,
      nonce: `nonce-${this.counter}`,
      canonical: `canonical-${this.counter}`,
    };
  }
}

class MockLogger implements HttpLogger {
  public readonly entries: Array<{ level: string; event: HttpLogEvent }> = [];

  log(level: 'debug' | 'info' | 'warn' | 'error', event: HttpLogEvent): void {
    this.entries.push({ level, event });
  }
}

class MockRecorder implements RecorderAdapter {
  public onChunk: ((chunk: ArrayBuffer) => void) | null = null;
  public prepared = false;
  public stopped = false;
  public released = false;
  public canceled = false;
  public clipResult: ArrayBuffer | null = null;

  async prepare(): Promise<void> {
    this.prepared = true;
  }

  async start(onChunk: (chunk: ArrayBuffer) => void): Promise<void> {
    this.onChunk = onChunk;
  }

  async stop(): Promise<ArrayBuffer | null> {
    this.stopped = true;
    return this.clipResult;
  }

  async cancel(): Promise<void> {
    this.canceled = true;
  }

  async release(): Promise<void> {
    this.released = true;
  }
}

class MockWSClient implements VoiceWSClient {
  public connectedConfig: VoiceWSClientConfig | null = null;
  public handlers: VoiceWSMessageHandlers | null = null;
  public binaryPayloads: Array<ArrayBuffer> = [];
  public textPayloads: string[] = [];
  public closed = false;

  async connect(
    config: VoiceWSClientConfig,
    handlers: VoiceWSMessageHandlers,
  ): Promise<void> {
    this.connectedConfig = config;
    this.handlers = handlers;
    handlers.onOpen();
  }

  sendBinary(payload: ArrayBuffer): void {
    this.binaryPayloads.push(payload);
  }

  sendText(payload: string): void {
    this.textPayloads.push(payload);
  }

  close(): void {
    this.closed = true;
  }
}

function createTokenManager(token = 'initial-token'): TokenManager {
  let current = token;

  return new TokenManager({
    nativeAuthBridge: {
      async refreshToken(): Promise<TokenBundle> {
        current = 'refreshed-token';
        return { token: current };
      },
    },
    getAccessToken: async () => current,
  });
}

function createConfig(
  overrides: Partial<InternalVoiceSessionConfig> = {},
): InternalVoiceSessionConfig {
  return {
    url: '/voice/ws',
    baseURL: 'https://api.example.com',
    sessionId: 'voice-1',
    mode: 'streaming',
    sampleRate: 16000,
    channels: 1,
    bitsPerSample: 16,
    format: 'pcm16le',
    chunkDurationMs: 100,
    connectTimeoutMs: 1000,
    autoReconnect: false,
    ...overrides,
  };
}

describe('VoiceSession', () => {
  it('should stream recorder chunks over websocket', async () => {
    const recorder = new MockRecorder();
    const wsClient = new MockWSClient();
    const signer = new MockSigner();
    const session = new VoiceSession(
      createConfig(),
      {
        tokenManager: createTokenManager(),
        signer,
        recorder,
        wsClient,
        protocolAdapter: new DefaultVoiceProtocolAdapter<unknown>(),
      },
    );

    await session.start();
    await recorder.onChunk?.(new Uint8Array(3200).buffer);

    expect(wsClient.connectedConfig?.url.startsWith('wss://api.example.com/voice/ws')).toBe(true);
    expect(wsClient.connectedConfig?.headers?.['X-Sign']).toBe('voice-sign-1');
    expect(wsClient.binaryPayloads).toHaveLength(1);
    expect(wsClient.textPayloads[0]).toContain('"type":"start"');
  });

  it('should upload clip after recording stops', async () => {
    const recorder = new MockRecorder();
    recorder.clipResult = new Uint8Array(3200).buffer;
    const wsClient = new MockWSClient();
    const session = new VoiceSession(
      createConfig({
        sessionId: 'voice-clip',
        mode: 'clip',
      }),
      {
        tokenManager: createTokenManager(),
        signer: new MockSigner(),
        recorder,
        wsClient,
        protocolAdapter: new DefaultVoiceProtocolAdapter<unknown>(),
      },
    );

    await session.start();
    await session.stop();

    expect(wsClient.binaryPayloads).toHaveLength(1);
    expect(wsClient.textPayloads.some((value) => value.includes('"type":"stop"'))).toBe(true);
    expect(session.state).toBe('closed');
  });

  it('should map business errors from server messages', async () => {
    const recorder = new MockRecorder();
    const wsClient = new MockWSClient();
    const errors: HttpError[] = [];
    const session = new VoiceSession(
      createConfig({
        businessErrorMap: {
          '20017': {
            code: 20017,
            message: 'Inventory not enough',
            userMessage: '库存不足',
            category: 'business',
            retryable: false,
            logLevel: 'warn',
          },
        },
        onError: (error) => {
          errors.push(error);
        },
      }),
      {
        tokenManager: createTokenManager(),
        signer: new MockSigner(),
        recorder,
        wsClient,
        protocolAdapter: new DefaultVoiceProtocolAdapter<unknown>(),
      },
    );

    await session.start();
    wsClient.handlers?.onMessage({
      type: 'error',
      code: 20017,
      message: 'backend raw',
    });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      code: 20017,
      message: 'Inventory not enough',
      userMessage: '库存不足',
      isBusinessError: true,
    });
  });

  it('should emit partial and final results', async () => {
    const recorder = new MockRecorder();
    const wsClient = new MockWSClient();
    const partials: Array<VoiceResultMessage> = [];
    const finals: Array<VoiceResultMessage> = [];
    const session = new VoiceSession(
      createConfig(),
      {
        tokenManager: createTokenManager(),
        signer: new MockSigner(),
        recorder,
        wsClient,
        protocolAdapter: new DefaultVoiceProtocolAdapter<unknown>(),
      },
    );

    session.on('partial_result', (payload) => {
      partials.push(payload);
    });
    session.on('final_result', (payload) => {
      finals.push(payload);
    });

    await session.start();
    wsClient.handlers?.onMessage({
      type: 'partial_result',
      data: { text: 'hello' },
    });
    wsClient.handlers?.onMessage({
      type: 'final_result',
      data: { text: 'hello world' },
    });

    expect(partials).toHaveLength(1);
    expect(finals).toHaveLength(1);
  });

  it('should cancel and release resources', async () => {
    const recorder = new MockRecorder();
    const wsClient = new MockWSClient();
    const session = new VoiceSession(
      createConfig(),
      {
        tokenManager: createTokenManager(),
        signer: new MockSigner(),
        recorder,
        wsClient,
        protocolAdapter: new DefaultVoiceProtocolAdapter<unknown>(),
      },
    );

    await session.start();
    await session.cancel('user_cancel');

    expect(recorder.canceled).toBe(true);
    expect(recorder.released).toBe(true);
    expect(wsClient.closed).toBe(true);
    expect(session.state).toBe('closed');
  });
});

describe('DefaultVoiceSessionManager', () => {
  it('should get or create keyed sessions and clear all', async () => {
    const manager = new DefaultVoiceSessionManager({
      baseURL: 'https://api.example.com',
      signer: new MockSigner(),
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          return { token: 'refreshed-token' };
        },
      },
      getAccessToken: async () => 'initial-token',
      recorderFactory: () => new MockRecorder(),
      protocolAdapter: new DefaultVoiceProtocolAdapter<unknown>(),
      webSocketFactory: (_url, _protocols, _options) =>
        ({
          readyState: WebSocket.OPEN,
          send() {
            return;
          },
          close() {
            return;
          },
        } as unknown as WebSocket),
      logger: new MockLogger(),
    });

    const a1 = manager.getOrCreate('room:a', {
      url: '/voice/ws',
    });
    const a2 = manager.getOrCreate('room:a', {
      url: '/voice/ws',
    });
    const b1 = manager.create('room:b', {
      url: '/voice/ws',
      mode: 'clip',
    });

    expect(a1).toBe(a2);
    expect(manager.keys().sort()).toEqual(['room:a', 'room:b']);

    await manager.clearAll('cleanup');

    expect(manager.keys()).toEqual([]);
    expect(a1.state).toBe('closed');
    expect(b1.state).toBe('closed');
  });
});
