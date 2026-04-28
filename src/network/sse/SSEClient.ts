import { TokenManager } from '../auth/TokenManager';
import type { Signer } from '../types/token';
import type {
  InternalSSEConnectConfig,
  ISSEClient,
  ISSEConnection,
  SSEClientOptions,
  SSEConnectConfig,
  SSETransport,
} from '../types/sse';
import { mergeHeaders } from '../utils/mergeHeaders';
import { SSEConnection } from './SSEConnection';
import { XHRSSETransport } from './XHRSSETransport';

function createConnectionId(): string {
  return `sse-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class SSEClient implements ISSEClient {
  private readonly tokenManager: TokenManager;
  private readonly signer: Signer;
  private readonly options: SSEClientOptions;

  constructor(options: SSEClientOptions) {
    this.options = options;
    this.signer = options.signer;
    this.tokenManager = new TokenManager({
      nativeAuthBridge: options.nativeAuthBridge,
      getAccessToken: options.getAccessToken,
    });
  }

  connect<T = unknown>(config: SSEConnectConfig<T>): ISSEConnection<T> {
    const internalConfig: InternalSSEConnectConfig<T> = {
      autoReconnect: true,
      heartbeatTimeout: 60000,
      maxReconnectAttempts: Number.POSITIVE_INFINITY,
      reconnectInterval: 1000,
      reconnectBackoffMultiplier: 1.5,
      reconnectMaxInterval: 15000,
      skipAuthRefresh: false,
      skipSign: false,
      baseURL: this.options.baseURL,
      ...config,
      headers: mergeHeaders(this.options.defaultHeaders, config.headers),
      _connectionId: createConnectionId(),
      _startedAt: Date.now(),
      _reconnectCount: 0,
      _lastEventId: config.lastEventId,
    };

    return new SSEConnection<T>(internalConfig, {
      tokenManager: this.tokenManager,
      signer: this.signer,
      logger: this.options.logger,
      tokenExpiredCodes: this.options.tokenExpiredCodes,
      businessErrorMap: this.options.businessErrorMap,
      resolveBusinessError: this.options.resolveBusinessError,
      resolveAuthEvent: this.options.resolveAuthEvent,
      transportFactory: this.resolveTransportFactory(),
    });
  }

  private resolveTransportFactory(): () => SSETransport {
    if (this.options.transportFactory) {
      return this.options.transportFactory;
    }

    return () => new XHRSSETransport(this.options.parseErrorResponse);
  }
}
