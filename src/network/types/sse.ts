import type { HttpError } from '../errors/HttpError';
import type {
  BusinessErrorDefinition,
  BusinessErrorResolver,
  SSEBusinessErrorResolver,
} from './business';
import type { HttpLogger } from './logger';
import type { SignFieldPolicy, Signer, NativeAuthBridge } from './token';

export type SSEConnectionState =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'closed';

export interface SSEMessageEvent<T = unknown> {
  id?: string;
  event: string;
  data: T;
  rawData: string;
  origin?: string;
  lastEventId?: string;
  receivedAt: number;
}

export interface SSERawEvent {
  id?: string;
  event?: string;
  dataLines: string[];
  retry?: number;
}

export interface SSEErrorContext {
  connectionId: string;
  lastEventId?: string;
  phase: 'connect' | 'stream' | 'reconnect' | 'auth-refresh';
}

export interface SSEConnectConfig<TParsed = unknown> {
  url: string;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  timeout?: number;
  heartbeatTimeout?: number;
  autoReconnect?: boolean;
  maxReconnectAttempts?: number;
  reconnectInterval?: number;
  reconnectBackoffMultiplier?: number;
  reconnectMaxInterval?: number;
  withCredentials?: boolean;
  skipAuthRefresh?: boolean;
  skipSign?: boolean;
  signHeaders?: string[];
  signParams?: string[];
  signBodyFields?: string[];
  headerSignPolicy?: SignFieldPolicy;
  paramSignPolicy?: SignFieldPolicy;
  bodySignPolicy?: SignFieldPolicy;
  lastEventId?: string;
  parser?: (rawData: string, eventName: string) => TParsed;
  businessErrorMap?: Record<string, BusinessErrorDefinition>;
  resolveBusinessError?: SSEBusinessErrorResolver;
  shouldReconnect?: (error: HttpError | null, attempt: number) => boolean;
  onOpen?: () => void;
  onMessage?: (event: SSEMessageEvent<TParsed>) => void;
  onError?: (error: HttpError) => void;
  onReconnect?: (attempt: number, delayMs: number) => void;
  onClosed?: (reason?: string) => void;
  disableLog?: boolean;
  meta?: Record<string, unknown>;
}

export interface InternalSSEConnectConfig<T = unknown>
  extends SSEConnectConfig<T> {
  _connectionId: string;
  _startedAt?: number;
  _reconnectCount?: number;
  _lastEventId?: string;
  _originURL?: string;
}

export interface ISSEConnection<T = unknown> {
  readonly id: string;
  readonly state: SSEConnectionState;
  readonly lastEventId?: string;

  open(): Promise<void>;
  close(reason?: string): void;
  reconnect(): Promise<void>;
  addEventListener(
    event: string,
    handler: (message: SSEMessageEvent<T>) => void,
  ): () => void;
  removeEventListener(
    event: string,
    handler: (message: SSEMessageEvent<T>) => void,
  ): void;
}

export interface ISSEClient {
  connect<T = unknown>(config: SSEConnectConfig<T>): ISSEConnection<T>;
}

export interface ISSEConnectionManager {
  get<T = unknown>(key: string): ISSEConnection<T> | undefined;
  create<T = unknown>(key: string, config: SSEConnectConfig<T>): ISSEConnection<T>;
  getOrCreate<T = unknown>(key: string, config: SSEConnectConfig<T>): ISSEConnection<T>;
  close(key: string, reason?: string): boolean;
  closeAll(reason?: string): void;
  keys(): string[];
}

export interface SSETransportHandlers {
  onOpen(headers?: Record<string, string>): void;
  onChunk(chunk: string): void;
  onError(error: HttpError): void;
  onClosed(reason?: string): void;
}

export interface SSETransportOpenConfig {
  url: string;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  timeout?: number;
  withCredentials?: boolean;
}

export interface SSETransport {
  open(
    config: SSETransportOpenConfig,
    handlers: SSETransportHandlers,
  ): Promise<void>;
  close(reason?: string): void;
}

export interface SSEClientOptions {
  baseURL: string;
  defaultHeaders?: Record<string, string>;
  tokenExpiredCodes: Array<number | string>;
  signer: Signer;
  nativeAuthBridge: NativeAuthBridge;
  getAccessToken?: () => string | null | Promise<string | null>;
  logger?: HttpLogger;
  businessErrorMap?: Record<string, BusinessErrorDefinition>;
  resolveBusinessError?: SSEBusinessErrorResolver;
  transportFactory?: () => SSETransport;
  resolveAuthEvent?: (eventName: string, rawData: string) => {
    code?: number | string;
    message?: string;
  } | null;
  parseErrorResponse?: (raw: string) => {
    code?: number | string;
    message?: string;
  };
}
