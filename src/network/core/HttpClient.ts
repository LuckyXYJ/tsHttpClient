import { HttpError } from '../errors/HttpError';
import type {
  ApiResponse,
  HttpClientOptions,
  HttpResponse,
  HttpRequestType,
  InternalRequestConfig,
  IRequestClient,
  HttpRequestConfig,
} from '../types/http';
import type { SignResult } from '../types/token';
import { mergeHeaders } from '../utils/mergeHeaders';
import { redactRecord } from '../utils/redact';
import { extractPathname, joinURL } from '../utils/url';
import { InterceptorManager } from './InterceptorManager';
import { TokenManager } from '../auth/TokenManager';
import { RequestCanceler } from './RequestCanceler';

function cloneConfig<TData = unknown>(
  config: InternalRequestConfig<TData>,
): InternalRequestConfig<TData> {
  return {
    ...config,
    headers: config.headers ? { ...config.headers } : undefined,
    params: config.params ? { ...config.params } : undefined,
    data:
      config.data && typeof config.data === 'object' && !Array.isArray(config.data)
        ? ({ ...(config.data as Record<string, unknown>) } as TData)
        : config.data,
  };
}

function isApiResponse(value: unknown): value is ApiResponse {
  return (
    !!value &&
    typeof value === 'object' &&
    'code' in value &&
    'message' in value
  );
}

export class HttpClient implements IRequestClient {
  readonly requestInterceptors = new InterceptorManager<InternalRequestConfig>();
  readonly responseInterceptors = new InterceptorManager<HttpResponse>();

  private readonly options: HttpClientOptions;
  private readonly tokenManager: TokenManager;
  private readonly requestCanceler = new RequestCanceler();

  constructor(options: HttpClientOptions) {
    this.options = options;
    this.tokenManager = new TokenManager({
      nativeAuthBridge: options.nativeAuthBridge,
      getAccessToken: options.getAccessToken,
    });
  }

  async request<T = unknown, D = unknown>(
    config: HttpRequestConfig<D>,
  ): Promise<T> {
    const internalConfig = this.normalizeConfig(config);

    return this.execute<T, D>(internalConfig);
  }

  private async execute<T, D = unknown>(config: InternalRequestConfig<D>): Promise<T> {
    const executableConfig = cloneConfig(config);

    try {
      const finalConfig = await this.runRequestPipeline(executableConfig);
      this.logRequestStart(finalConfig);
      const response = await this.options.adapter.request<ApiResponse<T>>(finalConfig);
      const interceptedResponse = (await this.responseInterceptors.runFulfilled(
        response as HttpResponse,
      )) as HttpResponse<ApiResponse<T>>;
      const businessData = await this.handleBusinessResponse<T>(interceptedResponse);
      this.logRequestSuccess(interceptedResponse);
      return businessData;
    } catch (error) {
      return this.handleRequestError<T>(error, executableConfig);
    } finally {
      this.releaseCancelKey(executableConfig);
    }
  }

  get<T = unknown>(
    url: string,
    config: Omit<HttpRequestConfig, 'url' | 'method'> = {},
  ): Promise<T> {
    return this.request<T>({ ...config, url, method: 'GET' });
  }

  post<T = unknown, D = unknown>(
    url: string,
    data?: D,
    config: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data'> = {},
  ): Promise<T> {
    return this.request<T, D>({ ...config, url, data, method: 'POST' });
  }

  put<T = unknown, D = unknown>(
    url: string,
    data?: D,
    config: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data'> = {},
  ): Promise<T> {
    return this.request<T, D>({ ...config, url, data, method: 'PUT' });
  }

  delete<T = unknown>(
    url: string,
    config: Omit<HttpRequestConfig, 'url' | 'method'> = {},
  ): Promise<T> {
    return this.request<T>({ ...config, url, method: 'DELETE' });
  }

  upload<T = unknown, D = FormData | Blob | string | ArrayBuffer | unknown>(
    url: string,
    data?: D,
    config: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data' | 'requestType'> = {},
  ): Promise<T> {
    return this.request<T, D>({
      ...config,
      url,
      data,
      method: 'POST',
      requestType: 'upload',
    });
  }

  download<T = ArrayBuffer>(
    url: string,
    config: Omit<HttpRequestConfig, 'url' | 'method' | 'requestType' | 'responseType'> = {},
  ): Promise<T> {
    return this.request<T>({
      ...config,
      url,
      method: 'GET',
      requestType: 'download',
      responseType: 'arrayBuffer',
    });
  }

  cancelRequest(cancelKey: string, reason?: string): boolean {
    return this.requestCanceler.cancel(cancelKey, reason);
  }

  cancelAllRequests(reason?: string): void {
    this.requestCanceler.cancelAll(reason);
  }

  private normalizeConfig<TData = unknown>(
    config: HttpRequestConfig<TData> | InternalRequestConfig<TData>,
  ): InternalRequestConfig<TData> {
    const internalConfig = config as InternalRequestConfig<TData>;
    const startedAt = Date.now();
    const requestId =
      internalConfig._requestId ?? `${startedAt}-${Math.random().toString(16).slice(2)}`;
    const abortController = new AbortController();
    if (config.signal) {
      if (config.signal.aborted) {
        abortController.abort((config.signal as AbortSignal & { reason?: unknown }).reason);
      } else {
        config.signal.addEventListener(
          'abort',
          () => {
            abortController.abort((config.signal as AbortSignal & { reason?: unknown }).reason);
          },
          { once: true },
        );
      }
    }

    if (config.cancelKey) {
      this.requestCanceler.register(
        config.cancelKey,
        abortController,
        config.cancelPrevious,
        'Cancelled previous request',
      );
    }

    return {
      method: 'GET',
      retryOnAuthError: true,
      skipAuthRefresh: false,
      skipSign: false,
      timeout: this.options.timeout,
      baseURL: this.options.baseURL,
      ...config,
      signal: abortController.signal,
      headers: mergeHeaders(this.options.defaultHeaders, config.headers),
      _retryCount: internalConfig._retryCount ?? 0,
      _requestId: requestId,
      _startedAt: internalConfig._startedAt ?? startedAt,
      _abortController: internalConfig._abortController ?? abortController,
    };
  }

  private async runRequestPipeline<TData = unknown>(
    config: InternalRequestConfig<TData>,
  ): Promise<InternalRequestConfig<TData>> {
    const interceptedConfig = (await this.requestInterceptors.runFulfilled(
      cloneConfig(config) as InternalRequestConfig,
    )) as InternalRequestConfig<TData>;
    return this.attachAuthAndSign(interceptedConfig);
  }

  private async attachAuthAndSign<TData = unknown>(
    config: InternalRequestConfig<TData>,
  ): Promise<InternalRequestConfig<TData>> {
    const token = await this.tokenManager.getAccessToken();
    const headers = mergeHeaders(config.headers);

    if (token) {
      headers.Authorization = headers.Authorization ?? `Bearer ${token}`;
      headers['X-Access-Token'] = headers['X-Access-Token'] ?? token;
    }

    if (config.skipSign) {
      return {
        ...config,
        headers,
      };
    }

    const fullURL = joinURL(config.baseURL, config.url);
    const signResult = await this.options.signer.sign({
      method: config.method ?? 'GET',
      path: extractPathname(fullURL),
      headers,
      params: config.params,
      data: config.data,
      signHeaders: config.signHeaders,
      signParams: config.signParams,
      signBodyFields: config.signBodyFields,
      headerPolicy: config.headerSignPolicy,
      paramPolicy: config.paramSignPolicy,
      bodyPolicy: config.bodySignPolicy,
    });

    return {
      ...config,
      headers: this.applySignHeaders(headers, signResult),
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

  private async handleBusinessResponse<T>(response: HttpResponse<ApiResponse<T>>): Promise<T> {
    if (!isApiResponse(response.data)) {
      if (this.options.unwrapResponseData === false) {
        return response as unknown as T;
      }

      return response.data as unknown as T;
    }

    const { code, message, data } = response.data;

    if (this.isTokenExpiredCode(code)) {
      throw new HttpError({
        message,
        code,
        status: response.status,
        response,
        config: response.config,
        isAuthError: true,
        category: 'auth',
      });
    }

    if (!this.isSuccessCode(code)) {
      const businessDefinition = this.resolveBusinessError(response);
      throw new HttpError({
        message: businessDefinition?.message ?? message,
        code,
        status: response.status,
        response,
        config: response.config,
        isBusinessError: true,
        category: businessDefinition?.category ?? 'business',
        userMessage: businessDefinition?.userMessage,
        retryable: businessDefinition?.retryable,
        logLevel: businessDefinition?.logLevel,
      });
    }

    return data;
  }

  private async handleRequestError<T>(
    error: unknown,
    fallbackConfig: InternalRequestConfig,
  ): Promise<T> {
    const normalizedError = error instanceof HttpError
      ? error
      : new HttpError({
          message: error instanceof Error ? error.message : 'Unknown request error',
          cause: error,
          config: fallbackConfig,
        });

    const config = normalizedError.config ?? fallbackConfig;
    const maybeHandled = await this.responseInterceptors.runRejected(normalizedError);

    if (!(maybeHandled instanceof HttpError)) {
      return maybeHandled as T;
    }

    if (
      maybeHandled instanceof HttpError &&
      maybeHandled.isAuthError &&
      this.shouldRetryAuth(config)
    ) {
      return this.retryWithFreshToken<T>(maybeHandled, config);
    }

    this.logRequestError(maybeHandled, config);

    throw maybeHandled;
  }

  private shouldRetryAuth(config: InternalRequestConfig): boolean {
    return (
      config.retryOnAuthError !== false &&
      config.skipAuthRefresh !== true &&
      (config._retryCount ?? 0) < 1
    );
  }

  private isTokenExpiredCode(code: number | string): boolean {
    return this.options.tokenExpiredCodes.includes(code);
  }

  private isSuccessCode(code: number | string): boolean {
    if (this.options.successCodes && this.options.successCodes.length > 0) {
      return this.options.successCodes.includes(code);
    }

    if (this.options.successCode !== undefined) {
      return code === this.options.successCode;
    }

    return true;
  }

  private resolveBusinessError<T>(
    response: HttpResponse<ApiResponse<T>>,
  ) {
    const mapped =
      this.options.businessErrorMap?.[String(response.data.code)];

    if (mapped) {
      return mapped;
    }

    return this.options.resolveBusinessError?.({
      payload: response.data,
      response,
      config: response.config,
    });
  }

  private async retryWithFreshToken<T>(
    error: HttpError,
    config: InternalRequestConfig,
  ): Promise<T> {
    let token: string;

    try {
      this.options.logger?.log('info', {
        type: 'auth:refresh:start',
        requestId: config._requestId,
        method: config.method,
        url: config.url,
        attempt: (config._retryCount ?? 0) + 1,
      });
      token = await this.tokenManager.refreshToken();
      this.options.logger?.log('info', {
        type: 'auth:refresh:success',
        requestId: config._requestId,
        method: config.method,
        url: config.url,
        attempt: (config._retryCount ?? 0) + 1,
      });
    } catch (refreshError) {
      this.options.onAuthFailed?.(refreshError);
      this.options.logger?.log('error', {
        type: 'auth:refresh:error',
        requestId: config._requestId,
        method: config.method,
        url: config.url,
        attempt: (config._retryCount ?? 0) + 1,
        message:
          refreshError instanceof Error ? refreshError.message : 'Auth refresh failed',
      });
      throw new HttpError({
        message: refreshError instanceof Error ? refreshError.message : error.message,
        cause: refreshError,
        config,
        isAuthError: true,
      });
    }

    const nextConfig = cloneConfig(config);
    nextConfig._retryCount = (nextConfig._retryCount ?? 0) + 1;

    if (nextConfig.headers) {
      delete nextConfig.headers.Authorization;
      delete nextConfig.headers['X-Access-Token'];
      delete nextConfig.headers['X-Timestamp'];
      delete nextConfig.headers['X-Nonce'];
      delete nextConfig.headers['X-Sign'];
    }

    this.tokenManager.setToken(token);
    this.options.logger?.log('info', {
      type: 'request:retry',
      requestId: nextConfig._requestId,
      method: nextConfig.method,
      url: nextConfig.url,
      attempt: nextConfig._retryCount,
    });
    return this.execute<T>(nextConfig);
  }

  private logRequestStart(config: InternalRequestConfig): void {
    if (config.disableLog) {
      return;
    }

    this.options.logger?.log('info', {
      type: 'request:start',
      requestId: config._requestId,
      method: config.method,
      url: joinURL(config.baseURL, config.url),
      attempt: config._retryCount,
      headers: redactRecord(config.headers, ['Authorization', 'X-Access-Token']) as
        | Record<string, string>
        | undefined,
      params: redactRecord(config.params, ['token']),
      data: config.data,
      meta: config.meta,
    });
  }

  private logRequestSuccess<T>(response: HttpResponse<T>): void {
    const { config } = response;

    if (config.disableLog) {
      return;
    }

    this.options.logger?.log('info', {
      type: 'request:success',
      requestId: config._requestId,
      method: config.method,
      url: joinURL(config.baseURL, config.url),
      status: response.status,
      durationMs: config._startedAt ? Date.now() - config._startedAt : undefined,
      attempt: config._retryCount,
    });
  }

  private logRequestError(
    error: HttpError,
    config: InternalRequestConfig,
  ): void {
    if (config.disableLog) {
      return;
    }

    const type = error.isCancelled ? 'request:cancel' : 'request:error';

    this.options.logger?.log(error.logLevel ?? 'error', {
      type,
      requestId: config._requestId,
      method: config.method,
      url: joinURL(config.baseURL, config.url),
      status: error.status,
      code: error.code,
      durationMs: config._startedAt ? Date.now() - config._startedAt : undefined,
      attempt: config._retryCount,
      message: error.message,
      errorType: this.resolveErrorType(error, config.requestType),
      category: error.category,
    });
  }

  private resolveErrorType(
    error: HttpError,
    requestType?: HttpRequestType,
  ): string {
    if (error.isCancelled) {
      return 'cancelled';
    }

    if (error.isTimeoutError) {
      return 'timeout';
    }

    if (error.isAuthError) {
      return 'auth';
    }

    if (error.isBusinessError) {
      return 'business';
    }

    if (requestType === 'upload') {
      return 'upload';
    }

    if (requestType === 'download') {
      return 'download';
    }

    if (error.isNetworkError) {
      return 'network';
    }

    return 'unknown';
  }

  private releaseCancelKey(config: InternalRequestConfig): void {
    if (config.cancelKey && config._abortController) {
      this.requestCanceler.clear(config.cancelKey, config._abortController);
    }
  }
}
