import { TokenManager } from '../../src/network/auth/TokenManager';
import { HttpError } from '../../src/network/errors/HttpError';
import { SSEConnection } from '../../src/network/sse/SSEConnection';
import { SSEConnectionManager } from '../../src/network/sse/SSEConnectionManager';
import { SSEClient } from '../../src/network/sse/SSEClient';
import type { HttpLogEvent, HttpLogger } from '../../src/network/types/logger';
import type { SignInput, SignResult, Signer, TokenBundle } from '../../src/network/types/token';
import type {
  InternalSSEConnectConfig,
  SSETransport,
  SSETransportHandlers,
} from '../../src/network/types/sse';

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
      sign: `sse-sign-${this.counter}`,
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

class MockTransport implements SSETransport {
  public handlers: SSETransportHandlers | null = null;
  public openConfigs: InternalSSEConnectConfig[] = [];
  public closeReasons: Array<string | undefined> = [];

  async open(
    config: InternalSSEConnectConfig,
    handlers: SSETransportHandlers,
  ): Promise<void> {
    this.openConfigs.push({
      ...config,
      headers: config.headers ? { ...config.headers } : undefined,
    });
    this.handlers = handlers;
    handlers.onOpen();
  }

  close(reason?: string): void {
    this.closeReasons.push(reason);
  }
}

describe('SSEConnection', () => {
  it('should sign and open SSE connection', async () => {
    const signer = new MockSigner();
    const transport = new MockTransport();
    const tokenManager = new TokenManager({
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          return { token: 'new-token' };
        },
      },
      getAccessToken: async () => 'initial-token',
    });

    const connection = new SSEConnection(
      {
        url: '/stream',
        baseURL: 'https://api.example.com',
        _connectionId: 'conn-1',
      },
      {
        tokenManager,
        signer,
        tokenExpiredCodes: [40101],
        transportFactory: () => transport,
      },
    );

    await connection.open();

    expect(connection.state).toBe('open');
    expect(signer.inputs).toHaveLength(1);
    expect(transport.openConfigs[0]?.headers?.['X-Sign']).toBe('sse-sign-1');
    expect(transport.openConfigs[0]?.headers?.['X-Access-Token']).toBe('initial-token');
  });

  it('should parse messages and dispatch listeners', async () => {
    const signer = new MockSigner();
    const transport = new MockTransport();
    const tokenManager = new TokenManager({
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          return { token: 'new-token' };
        },
      },
      getAccessToken: async () => 'initial-token',
    });
    const received: unknown[] = [];

    const connection = new SSEConnection<{ ok: boolean }>(
      {
        url: '/stream',
        baseURL: 'https://api.example.com',
        _connectionId: 'conn-2',
      },
      {
        tokenManager,
        signer,
        tokenExpiredCodes: [40101],
        transportFactory: () => transport,
      },
    );

    connection.addEventListener('message', (event) => {
      received.push(event.data);
    });

    await connection.open();
    transport.handlers?.onChunk('id: 2\nevent: message\ndata: {"ok":true}\n\n');

    expect(connection.lastEventId).toBe('2');
    expect(received).toEqual([{ ok: true }]);
  });

  it('should refresh token and reopen on auth event', async () => {
    const signer = new MockSigner();
    const transport = new MockTransport();
    const logger = new MockLogger();
    let currentToken = 'initial-token';
    const tokenManager = new TokenManager({
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          currentToken = 'refreshed-token';
          return { token: currentToken };
        },
      },
      getAccessToken: async () => currentToken,
    });

    const connection = new SSEConnection(
      {
        url: '/stream',
        baseURL: 'https://api.example.com',
        _connectionId: 'conn-3',
      },
      {
        tokenManager,
        signer,
        logger,
        tokenExpiredCodes: [40101],
        resolveAuthEvent: (eventName, rawData) => {
          if (eventName !== 'auth_error') {
            return null;
          }

          const parsed = JSON.parse(rawData) as { code: number; message: string };
          return parsed;
        },
        transportFactory: () => transport,
      },
    );

    await connection.open();
    transport.handlers?.onChunk(
      'event: auth_error\ndata: {"code":40101,"message":"token expired"}\n\n',
    );

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(signer.inputs).toHaveLength(2);
    expect(transport.openConfigs).toHaveLength(2);
    expect(transport.openConfigs[1]?.headers?.['X-Access-Token']).toBe('refreshed-token');
    expect(
      logger.entries.some((entry) => entry.event.type === 'sse:auth:refresh:success'),
    ).toBe(true);
  });

  it('should schedule reconnect on transport error', async () => {
    const signer = new MockSigner();
    const transport = new MockTransport();
    const tokenManager = new TokenManager({
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          return { token: 'new-token' };
        },
      },
      getAccessToken: async () => 'initial-token',
    });

    const connection = new SSEConnection(
      {
        url: '/stream',
        baseURL: 'https://api.example.com',
        reconnectInterval: 1,
        reconnectBackoffMultiplier: 1,
        _connectionId: 'conn-4',
      },
      {
        tokenManager,
        signer,
        tokenExpiredCodes: [40101],
        transportFactory: () => transport,
      },
    );

    await connection.open();
    transport.handlers?.onError(
      new HttpError({
        message: 'network broken',
        isNetworkError: true,
      }),
    );

    await new Promise((resolve) => setTimeout(resolve, 5));

    expect(transport.openConfigs.length).toBeGreaterThanOrEqual(2);
  });

  it('should map SSE business error event to HttpError', async () => {
    const signer = new MockSigner();
    const transport = new MockTransport();
    const tokenManager = new TokenManager({
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          return { token: 'new-token' };
        },
      },
      getAccessToken: async () => 'initial-token',
    });
    const errors: HttpError[] = [];

    const connection = new SSEConnection(
      {
        url: '/stream',
        baseURL: 'https://api.example.com',
        _connectionId: 'conn-5',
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
      },
      {
        tokenManager,
        signer,
        tokenExpiredCodes: [40101],
        transportFactory: () => transport,
      },
    );

    await connection.open();
    transport.handlers?.onChunk(
      'event: order_error\ndata: {"code":20017,"message":"backend raw"}\n\n',
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      code: 20017,
      message: 'Inventory not enough',
      userMessage: '库存不足',
      isBusinessError: true,
    });
  });

  it('should manage multiple SSE connections by key', () => {
    const signer = new MockSigner();
    const client = new SSEClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      signer,
      nativeAuthBridge: {
        async refreshToken(): Promise<TokenBundle> {
          return { token: 'new-token' };
        },
      },
      getAccessToken: async () => 'initial-token',
      transportFactory: () => new MockTransport(),
    });
    const manager = new SSEConnectionManager(client);

    const a1 = manager.getOrCreate('room:a', {
      url: '/stream/a',
    });
    const a2 = manager.getOrCreate('room:a', {
      url: '/stream/a',
    });
    const b1 = manager.create('room:b', {
      url: '/stream/b',
    });

    expect(a1).toBe(a2);
    expect(manager.keys().sort()).toEqual(['room:a', 'room:b']);

    manager.closeAll('cleanup');

    expect(manager.keys()).toEqual([]);
    expect(a1.state).toBe('closed');
    expect(b1.state).toBe('closed');
  });
});
