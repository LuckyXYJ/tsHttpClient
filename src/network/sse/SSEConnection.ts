import { TokenManager } from '../auth/TokenManager';
import { HttpError } from '../errors/HttpError';
import type { BusinessErrorDefinition } from '../types/business';
import type { HttpLogger } from '../types/logger';
import type { SignResult, Signer } from '../types/token';
import type {
  InternalSSEConnectConfig,
  ISSEConnection,
  SSEConnectionState,
  SSEMessageEvent,
  SSERawEvent,
  SSETransport,
  SSETransportOpenConfig,
} from '../types/sse';
import { mergeHeaders } from '../utils/mergeHeaders';
import { extractPathname, joinURL } from '../utils/url';
import { SSEParser } from './SSEParser';

type ReconnectConfig = Pick<
  InternalSSEConnectConfig<any>,
  'reconnectInterval' | 'reconnectBackoffMultiplier' | 'reconnectMaxInterval' | '_reconnectCount'
>;

type Listener<T> = (message: SSEMessageEvent<T>) => void;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createConnectionId(): string {
  return `sse-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeReconnectDelay(config: ReconnectConfig): number {
  const base = config.reconnectInterval ?? 1000;
  const multiplier = config.reconnectBackoffMultiplier ?? 1.5;
  const max = config.reconnectMaxInterval ?? 15000;
  const attempt = config._reconnectCount ?? 0;

  if (attempt <= 0) {
    return base;
  }

  return Math.min(base * multiplier ** Math.max(attempt - 1, 0), max);
}

function parseSSEJson(rawData: string): unknown {
  const trimmed = rawData.trim();

  if (!trimmed) {
    return trimmed;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return rawData;
  }
}

export interface SSEConnectionDependencies {
  tokenManager: TokenManager;
  signer: Signer;
  logger?: HttpLogger;
  tokenExpiredCodes: Array<number | string>;
  businessErrorMap?: Record<string, BusinessErrorDefinition>;
  resolveBusinessError?: (
    input: {
      eventName: string;
      rawData: string;
      payload: {
        code: number | string;
        message: string;
        data: unknown;
      };
      config: InternalSSEConnectConfig<any>;
    },
  ) => BusinessErrorDefinition | undefined;
  resolveAuthEvent?: (eventName: string, rawData: string) => {
    code?: number | string;
    message?: string;
  } | null;
  transportFactory: () => SSETransport;
}

export class SSEConnection<T = unknown> implements ISSEConnection<T> {
  readonly id: string;

  private currentState: SSEConnectionState = 'idle';
  private currentConfig: InternalSSEConnectConfig<T>;
  private readonly parser = new SSEParser();
  private readonly dependencies: SSEConnectionDependencies;
  private transport: SSETransport | null = null;
  private readonly listeners = new Map<string, Set<Listener<T>>>();
  private isManuallyClosed = false;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private openPromise: Promise<void> | null = null;

  constructor(
    config: InternalSSEConnectConfig<T>,
    dependencies: SSEConnectionDependencies,
  ) {
    this.id = config._connectionId || createConnectionId();
    this.currentConfig = {
      autoReconnect: true,
      heartbeatTimeout: 60000,
      maxReconnectAttempts: Number.POSITIVE_INFINITY,
      reconnectInterval: 1000,
      reconnectBackoffMultiplier: 1.5,
      reconnectMaxInterval: 15000,
      parser: (rawData) => parseSSEJson(rawData) as T,
      ...config,
      _connectionId: config._connectionId || this.id,
      _reconnectCount: config._reconnectCount ?? 0,
      _lastEventId: config.lastEventId ?? config._lastEventId,
    };
    this.dependencies = dependencies;
  }

  get state(): SSEConnectionState {
    return this.currentState;
  }

  get lastEventId(): string | undefined {
    return this.currentConfig._lastEventId;
  }

  async open(): Promise<void> {
    if (this.currentState === 'open') {
      return;
    }

    if (this.openPromise) {
      return this.openPromise;
    }

    this.isManuallyClosed = false;
    this.openPromise = this.doOpen();

    try {
      await this.openPromise;
    } finally {
      this.openPromise = null;
    }
  }

  close(reason = 'manual_close'): void {
    this.isManuallyClosed = true;
    this.clearHeartbeatTimer();
    this.parser.reset();
    this.transport?.close(reason);
    this.transport = null;
    this.updateState('closed');
    this.log('info', 'sse:connect:close', {
      message: reason,
    });
    this.currentConfig.onClosed?.(reason);
  }

  async reconnect(): Promise<void> {
    if (this.isManuallyClosed) {
      return;
    }

    this.transport?.close('reconnect');
    this.transport = null;
    this.clearHeartbeatTimer();
    await this.scheduleReconnect(null);
  }

  addEventListener(
    event: string,
    handler: (message: SSEMessageEvent<T>) => void,
  ): () => void {
    const listeners = this.listeners.get(event) ?? new Set<Listener<T>>();
    listeners.add(handler);
    this.listeners.set(event, listeners);

    return () => {
      this.removeEventListener(event, handler);
    };
  }

  removeEventListener(
    event: string,
    handler: (message: SSEMessageEvent<T>) => void,
  ): void {
    const listeners = this.listeners.get(event);

    if (!listeners) {
      return;
    }

    listeners.delete(handler);

    if (listeners.size === 0) {
      this.listeners.delete(event);
    }
  }

  private async doOpen(): Promise<void> {
    this.updateState(this.currentState === 'reconnecting' ? 'reconnecting' : 'connecting');
    this.currentConfig._startedAt = Date.now();
    const preparedConfig = await this.prepareConfigForOpen();
    this.currentConfig = preparedConfig;
    this.transport = this.dependencies.transportFactory();

    this.log('info', 'sse:connect:start', {
      attempt: this.currentConfig._reconnectCount,
    });

    try {
      await this.transport.open(this.toTransportConfig(preparedConfig), {
        onOpen: () => {
          this.updateState('open');
          this.currentConfig._reconnectCount = 0;
          this.refreshHeartbeat();
          this.log('info', 'sse:connect:open');
          this.currentConfig.onOpen?.();
        },
        onChunk: (chunk) => {
          this.refreshHeartbeat();
          this.handleChunk(chunk);
        },
        onError: (error) => {
          void this.handleTransportError(error);
        },
        onClosed: (reason) => {
          this.clearHeartbeatTimer();

          if (this.isManuallyClosed) {
            this.updateState('closed');
            this.currentConfig.onClosed?.(reason);
            return;
          }

          void this.scheduleReconnect(
            new HttpError({
              message: reason ?? 'SSE connection closed',
              isNetworkError: true,
            }),
          );
        },
      });
    } catch (error) {
      const normalizedError =
        error instanceof HttpError
          ? error
          : new HttpError({
              message: error instanceof Error ? error.message : 'SSE connection failed',
              cause: error,
              isNetworkError: true,
            });
      this.clearHeartbeatTimer();
      this.log('error', 'sse:connect:error', {
        message: normalizedError.message,
        status: normalizedError.status,
        code: normalizedError.code,
      });
      this.currentConfig.onError?.(normalizedError);
      throw normalizedError;
    }
  }

  private async prepareConfigForOpen(): Promise<InternalSSEConnectConfig<T>> {
    const token = await this.dependencies.tokenManager.getAccessToken();
    const headers = mergeHeaders(this.currentConfig.headers);

    delete headers.Authorization;
    delete headers['X-Access-Token'];
    delete headers['X-Timestamp'];
    delete headers['X-Nonce'];
    delete headers['X-Sign'];
    delete headers['Last-Event-ID'];

    if (token) {
      headers.Authorization = `Bearer ${token}`;
      headers['X-Access-Token'] = token;
    }

    if (this.currentConfig._lastEventId) {
      headers['Last-Event-ID'] = this.currentConfig._lastEventId;
    }

    if (this.currentConfig.skipSign) {
      return {
        ...this.currentConfig,
        headers,
        _originURL: joinURL(this.currentConfig.baseURL, this.currentConfig.url),
      };
    }

    const fullURL = joinURL(this.currentConfig.baseURL, this.currentConfig.url);
    const signResult = await this.dependencies.signer.sign({
      method: 'GET',
      path: extractPathname(fullURL),
      headers,
      params: this.currentConfig.params,
      signHeaders: this.currentConfig.signHeaders,
      signParams: this.currentConfig.signParams,
      signBodyFields: this.currentConfig.signBodyFields,
      headerPolicy: this.currentConfig.headerSignPolicy,
      paramPolicy: this.currentConfig.paramSignPolicy,
      bodyPolicy: this.currentConfig.bodySignPolicy,
    });

    return {
      ...this.currentConfig,
      headers: this.applySignHeaders(headers, signResult),
      _originURL: fullURL,
    };
  }

  private applySignHeaders(
    headers: Record<string, string>,
    signResult: SignResult,
  ): Record<string, string> {
    return {
      ...headers,
      'X-Timestamp': signResult.timestamp,
      'X-Nonce': signResult.nonce,
      'X-Sign': signResult.sign,
    };
  }

  private handleChunk(chunk: string): void {
    const events = this.parser.push(chunk);

    for (const rawEvent of events) {
      if (rawEvent.retry !== undefined) {
        this.currentConfig.reconnectInterval = rawEvent.retry;
      }

      const messageEvent = this.normalizeMessageEvent(rawEvent);

      if (messageEvent.id) {
        this.currentConfig._lastEventId = messageEvent.id;
      }

      this.log('debug', 'sse:message', {
        message: messageEvent.event,
        meta: {
          lastEventId: this.currentConfig._lastEventId,
        },
      });

      const authEvent = this.dependencies.resolveAuthEvent?.(
        messageEvent.event,
        messageEvent.rawData,
      );

      if (
        authEvent &&
        authEvent.code !== undefined &&
        this.dependencies.tokenExpiredCodes.includes(authEvent.code)
      ) {
        void this.handleTransportError(
          new HttpError({
            message: authEvent.message ?? 'SSE auth event received',
            code: authEvent.code,
            isAuthError: true,
          }),
        );
        continue;
      }

      const businessError = this.resolveBusinessError(
        messageEvent.event,
        messageEvent.rawData,
      );

      if (businessError) {
        const error = new HttpError({
          message: businessError.message ?? 'SSE business error',
          code: businessError.code,
          isBusinessError: true,
          category: businessError.category ?? 'business',
          userMessage: businessError.userMessage,
          retryable: businessError.retryable,
          logLevel: businessError.logLevel,
        });
        this.currentConfig.onError?.(error);
        this.log(businessError.logLevel ?? 'warn', 'sse:connect:error', {
          message: error.message,
          code: error.code,
        });
        continue;
      }

      this.currentConfig.onMessage?.(messageEvent);
      this.dispatchEvent(messageEvent.event, messageEvent);
      this.dispatchEvent('*', messageEvent);
    }
  }

  private normalizeMessageEvent(rawEvent: SSERawEvent): SSEMessageEvent<T> {
    const rawData = rawEvent.dataLines.join('\n');
    const eventName = rawEvent.event ?? 'message';
    const parser = this.currentConfig.parser ?? ((value: string) => value as unknown as T);
    const data = parser(rawData, eventName);

    return {
      id: rawEvent.id,
      event: eventName,
      rawData,
      data,
      origin: this.currentConfig._originURL,
      lastEventId: this.currentConfig._lastEventId,
      receivedAt: Date.now(),
    };
  }

  private dispatchEvent(eventName: string, event: SSEMessageEvent<T>): void {
    const listeners = this.listeners.get(eventName);

    if (!listeners) {
      return;
    }

    for (const listener of listeners) {
      listener(event);
    }
  }

  private async handleTransportError(error: HttpError): Promise<void> {
    this.clearHeartbeatTimer();
    this.log('error', 'sse:connect:error', {
      message: error.message,
      status: error.status,
      code: error.code,
    });
    this.currentConfig.onError?.(error);

    if (
      error.isAuthError ||
      (error.status === 401 && this.currentConfig.skipAuthRefresh !== true)
    ) {
      const refreshed = await this.tryRefreshToken(error);

      if (refreshed) {
        return;
      }
    }

    await this.scheduleReconnect(error);
  }

  private async tryRefreshToken(error: HttpError): Promise<boolean> {
    if (this.currentConfig.skipAuthRefresh) {
      return false;
    }

    this.log('info', 'sse:auth:refresh:start', {
      message: error.message,
    });

    try {
      const token = await this.dependencies.tokenManager.refreshToken();
      this.dependencies.tokenManager.setToken(token);
      this.log('info', 'sse:auth:refresh:success');
      this.currentConfig._reconnectCount = 0;
      this.updateState('reconnecting');
      await this.doOpen();
      return true;
    } catch (refreshError) {
      this.log('error', 'sse:auth:refresh:error', {
        message:
          refreshError instanceof Error
            ? refreshError.message
            : 'SSE auth refresh failed',
      });
      this.currentConfig.onError?.(
        refreshError instanceof HttpError
          ? refreshError
          : new HttpError({
              message:
                refreshError instanceof Error
                  ? refreshError.message
                  : 'SSE auth refresh failed',
              cause: refreshError,
              isAuthError: true,
            }),
      );
      this.close('auth_refresh_failed');
      return false;
    }
  }

  private async scheduleReconnect(error: HttpError | null): Promise<void> {
    if (this.isManuallyClosed) {
      return;
    }

    if (this.currentConfig.autoReconnect === false) {
      this.close(error?.message ?? 'auto_reconnect_disabled');
      return;
    }

    const nextAttempt = (this.currentConfig._reconnectCount ?? 0) + 1;
    const maxAttempts = this.currentConfig.maxReconnectAttempts ?? Number.POSITIVE_INFINITY;

    if (nextAttempt > maxAttempts) {
      this.close('max_reconnect_attempts_reached');
      return;
    }

    if (this.currentConfig.shouldReconnect && !this.currentConfig.shouldReconnect(error, nextAttempt)) {
      this.close(error?.message ?? 'reconnect_rejected');
      return;
    }

    this.currentConfig._reconnectCount = nextAttempt;
    this.updateState('reconnecting');
    const delay = normalizeReconnectDelay(this.currentConfig);

    this.log('info', 'sse:reconnect:scheduled', {
      attempt: nextAttempt,
      meta: { delayMs: delay },
      message: error?.message,
    });
    this.currentConfig.onReconnect?.(nextAttempt, delay);

    await sleep(delay);

    if (this.isManuallyClosed) {
      return;
    }

    this.log('info', 'sse:reconnect:start', {
      attempt: nextAttempt,
    });

    await this.doOpen();
  }

  private refreshHeartbeat(): void {
    this.clearHeartbeatTimer();
    const heartbeatTimeout = this.currentConfig.heartbeatTimeout;

    if (!heartbeatTimeout || heartbeatTimeout <= 0) {
      return;
    }

    this.heartbeatTimer = setTimeout(() => {
      void this.handleTransportError(
        new HttpError({
          message: 'SSE heartbeat timeout',
          isTimeoutError: true,
          isNetworkError: false,
        }),
      );
    }, heartbeatTimeout);
    (this.heartbeatTimer as { unref?: () => void }).unref?.();
  }

  private clearHeartbeatTimer(): void {
    if (!this.heartbeatTimer) {
      return;
    }

    clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private updateState(state: SSEConnectionState): void {
    this.currentState = state;
  }

  private resolveBusinessError(
    eventName: string,
    rawData: string,
  ): BusinessErrorDefinition | undefined {
    try {
      const parsed = JSON.parse(rawData) as { code?: number | string };

      if (parsed.code === undefined) {
        return undefined;
      }

      const mapped = this.currentConfig.businessErrorMap?.[String(parsed.code)]
        ?? this.dependencies.businessErrorMap?.[String(parsed.code)];

      if (mapped) {
        return mapped;
      }

      if (!this.currentConfig.resolveBusinessError && !this.dependencies.resolveBusinessError) {
        return undefined;
      }

      const payload = {
        code: parsed.code,
        message:
          typeof parsed === 'object' && parsed && 'message' in parsed
            ? String((parsed as { message?: unknown }).message ?? '')
            : '',
        data: parsed,
      };

      const resolved = this.dependencies.resolveBusinessError?.({
        eventName,
        rawData,
        payload,
        config: this.currentConfig as InternalSSEConnectConfig<any>,
      });

      if (resolved) {
        return resolved;
      }

      return this.currentConfig.resolveBusinessError?.({
        eventName,
        rawData,
        payload,
        config: this.currentConfig,
      });
    } catch {
      return undefined;
    }
  }

  private log(
    level: 'debug' | 'info' | 'warn' | 'error',
    type:
      | 'sse:connect:start'
      | 'sse:connect:open'
      | 'sse:connect:error'
      | 'sse:connect:close'
      | 'sse:message'
      | 'sse:reconnect:scheduled'
      | 'sse:reconnect:start'
      | 'sse:auth:refresh:start'
      | 'sse:auth:refresh:success'
      | 'sse:auth:refresh:error',
    options?: {
      attempt?: number;
      status?: number;
      code?: number | string;
      message?: string;
      meta?: Record<string, unknown>;
    },
  ): void {
    if (this.currentConfig.disableLog) {
      return;
    }

    this.dependencies.logger?.log(level, {
      type,
      url: this.currentConfig._originURL ?? joinURL(this.currentConfig.baseURL, this.currentConfig.url),
      requestId: this.currentConfig._connectionId,
      attempt: options?.attempt ?? this.currentConfig._reconnectCount,
      status: options?.status,
      code: options?.code,
      message: options?.message,
      meta: {
        connectionState: this.currentState,
        lastEventId: this.currentConfig._lastEventId,
        ...(this.currentConfig.meta ?? {}),
        ...(options?.meta ?? {}),
      },
    });
  }

  private toTransportConfig(
    config: InternalSSEConnectConfig<T>,
  ): SSETransportOpenConfig {
    return {
      url: config.url,
      baseURL: config.baseURL,
      headers: config.headers,
      params: config.params,
      timeout: config.timeout,
      withCredentials: config.withCredentials,
    };
  }
}
