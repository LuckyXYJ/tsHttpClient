import { HttpClient } from '../../src/network/core/HttpClient';
import { HttpError } from '../../src/network/errors/HttpError';
import type {
  ApiResponse,
  HttpAdapter,
  HttpResponse,
  InternalRequestConfig,
} from '../../src/network/types/http';
import type { HttpLogEvent, HttpLogger } from '../../src/network/types/logger';
import type {
  NativeAuthBridge,
  SignInput,
  SignResult,
  Signer,
  TokenBundle,
} from '../../src/network/types/token';

class MockSigner implements Signer {
  public readonly inputs: SignInput[] = [];
  private counter = 0;

  async sign(input: SignInput): Promise<SignResult> {
    this.inputs.push({
      ...input,
      headers: { ...input.headers },
      params: input.params ? { ...input.params } : undefined,
      data:
        input.data && typeof input.data === 'object' && !Array.isArray(input.data)
          ? { ...(input.data as Record<string, unknown>) }
          : input.data,
    });
    this.counter += 1;

    return {
      sign: `sign-${this.counter}`,
      timestamp: `${1000 + this.counter}`,
      nonce: `nonce-${this.counter}`,
      canonical: `canonical-${this.counter}`,
    };
  }
}

class MockNativeAuthBridge implements NativeAuthBridge {
  refreshCount = 0;
  token = 'refreshed-token';

  async refreshToken(): Promise<TokenBundle> {
    this.refreshCount += 1;
    return {
      token: this.token,
    };
  }
}

class QueueAdapter implements HttpAdapter {
  private queue: Array<(config: InternalRequestConfig) => Promise<HttpResponse<ApiResponse<unknown>>>> = [];
  public readonly seenConfigs: InternalRequestConfig[] = [];

  enqueue(
    handler: (config: InternalRequestConfig) => Promise<HttpResponse<ApiResponse<unknown>>>,
  ): void {
    this.queue.push(handler);
  }

  async request<T = unknown>(config: InternalRequestConfig): Promise<HttpResponse<T>> {
    this.seenConfigs.push({
      ...config,
      headers: config.headers ? { ...config.headers } : undefined,
    });

    const next = this.queue.shift();

    if (!next) {
      throw new Error('No mocked adapter response available');
    }

    return (await next(config)) as HttpResponse<T>;
  }
}

class MockLogger implements HttpLogger {
  public readonly entries: Array<{ level: string; event: HttpLogEvent }> = [];

  log(level: 'debug' | 'info' | 'warn' | 'error', event: HttpLogEvent): void {
    this.entries.push({ level, event });
  }
}

function createApiResponse<T>(
  config: InternalRequestConfig,
  code: number | string,
  data: T,
  message = 'ok',
): HttpResponse<ApiResponse<T>> {
  return {
    config,
    status: 200,
    headers: {},
    data: {
      code,
      message,
      data,
    },
  };
}

describe('HttpClient', () => {
  it('should sign request before sending', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge = new MockNativeAuthBridge();
    const adapter = new QueueAdapter();

    adapter.enqueue(async (config) => createApiResponse(config, 0, { ok: true }));

    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
      getAccessToken: async () => 'initial-token',
    });

    const result = await client.get<{ ok: boolean }>('/ping');

    expect(result).toEqual({ ok: true });
    expect(signer.inputs).toHaveLength(1);
    expect(adapter.seenConfigs[0]?.headers?.['X-Sign']).toBe('sign-1');
    expect(adapter.seenConfigs[0]?.headers?.['X-Access-Token']).toBe('initial-token');
  });

  it('should refresh token and resend request with a new signature', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge = new MockNativeAuthBridge();
    const adapter = new QueueAdapter();

    adapter.enqueue(async (config) => createApiResponse(config, 40101, null, 'token expired'));
    adapter.enqueue(async (config) => createApiResponse(config, 0, { ok: true }));

    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
      getAccessToken: async () => 'initial-token',
    });

    const result = await client.post<{ ok: boolean }, { amount: number }>(
      '/order/create',
      { amount: 10 },
    );

    expect(result).toEqual({ ok: true });
    expect(nativeAuthBridge.refreshCount).toBe(1);
    expect(signer.inputs).toHaveLength(2);
    expect(adapter.seenConfigs[0]?.headers?.['X-Sign']).toBe('sign-1');
    expect(adapter.seenConfigs[1]?.headers?.['X-Sign']).toBe('sign-2');
    expect(adapter.seenConfigs[1]?.headers?.['X-Access-Token']).toBe('refreshed-token');
  });

  it('should only refresh once for concurrent auth failures', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge = new MockNativeAuthBridge();
    const adapter = new QueueAdapter();

    adapter.enqueue(async (config) => createApiResponse(config, 40101, null, 'token expired'));
    adapter.enqueue(async (config) => createApiResponse(config, 40101, null, 'token expired'));
    adapter.enqueue(async (config) => createApiResponse(config, 0, { from: 'A' }));
    adapter.enqueue(async (config) => createApiResponse(config, 0, { from: 'B' }));

    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
      getAccessToken: async () => 'initial-token',
    });

    const [resultA, resultB] = await Promise.all([
      client.get<{ from: string }>('/a'),
      client.get<{ from: string }>('/b'),
    ]);

    expect(resultA).toEqual({ from: 'A' });
    expect(resultB).toEqual({ from: 'B' });
    expect(nativeAuthBridge.refreshCount).toBe(1);
  });

  it('should map business errors to unified HttpError', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge = new MockNativeAuthBridge();
    const adapter = new QueueAdapter();

    adapter.enqueue(async (config) =>
      createApiResponse(config, 20017, null, 'raw backend message'),
    );

    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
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
      getAccessToken: async () => 'initial-token',
    });

    await expect(client.post('/order/create', { amount: 10 })).rejects.toMatchObject({
      code: 20017,
      message: 'Inventory not enough',
      userMessage: '库存不足',
      isBusinessError: true,
      category: 'business',
    });
  });

  it('should log request lifecycle events', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge = new MockNativeAuthBridge();
    const adapter = new QueueAdapter();
    const logger = new MockLogger();

    adapter.enqueue(async (config) => createApiResponse(config, 0, { ok: true }));

    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
      logger,
      getAccessToken: async () => 'initial-token',
    });

    await client.get('/ping');

    expect(logger.entries.some((item) => item.event.type === 'request:start')).toBe(true);
    expect(logger.entries.some((item) => item.event.type === 'request:success')).toBe(true);
  });

  it('should support canceling previous request by cancelKey', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge = new MockNativeAuthBridge();
    const adapter = new QueueAdapter();

    adapter.enqueue(async (config) => {
      if (config.signal?.aborted) {
        throw new HttpError({
          message: 'Request cancelled or timeout',
          config,
          isCancelled: true,
        });
      }

      await new Promise((resolve) => setTimeout(resolve, 5));

      if (config.signal?.aborted) {
        throw new HttpError({
          message: 'Request cancelled or timeout',
          config,
          isCancelled: true,
        });
      }

      return createApiResponse(config, 0, { requestId: config._requestId });
    });

    adapter.enqueue(async (config) =>
      createApiResponse(config, 0, { requestId: config._requestId }),
    );

    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
      getAccessToken: async () => 'initial-token',
    });

    const first = client.get('/search', {
      cancelKey: 'search',
      cancelPrevious: true,
    });
    const second = client.get('/search', {
      cancelKey: 'search',
      cancelPrevious: true,
    });

    await expect(first).rejects.toMatchObject({ isCancelled: true });
    await expect(second).resolves.toMatchObject({
      requestId: adapter.seenConfigs[1]?._requestId,
    });
  });

  it('should throw auth error when refresh token fails', async () => {
    const signer = new MockSigner();
    const nativeAuthBridge: NativeAuthBridge = {
      async refreshToken(): Promise<TokenBundle> {
        throw new Error('refresh failed');
      },
    };
    const adapter = new QueueAdapter();

    adapter.enqueue(async (config) => createApiResponse(config, 40101, null, 'token expired'));

    const onAuthFailed = jest.fn();
    const client = new HttpClient({
      baseURL: 'https://api.example.com',
      tokenExpiredCodes: [40101],
      successCode: 0,
      signer,
      nativeAuthBridge,
      adapter,
      onAuthFailed,
      getAccessToken: async () => 'initial-token',
    });

    await expect(client.get('/secure')).rejects.toBeInstanceOf(HttpError);
    expect(onAuthFailed).toHaveBeenCalledTimes(1);
  });
});
