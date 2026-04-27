import type {
  BusinessErrorDefinition,
  BusinessErrorResolver,
} from './business';
import type { HttpLogger } from './logger';
import type {
  NativeAuthBridge,
  SignFieldPolicy,
  Signer,
} from './token';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
export type HttpResponseType = 'json' | 'text' | 'blob' | 'arrayBuffer' | 'raw';
export type HttpRequestType = 'default' | 'upload' | 'download';

export interface TransferProgress {
  loaded: number;
  total?: number;
  progress?: number;
  lengthComputable: boolean;
}

export interface HttpRequestConfig<TData = unknown> {
  url: string;
  method?: HttpMethod;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  data?: TData;
  timeout?: number;
  retryOnAuthError?: boolean;
  skipAuthRefresh?: boolean;
  skipSign?: boolean;
  signHeaders?: string[];
  signParams?: string[];
  signBodyFields?: string[];
  headerSignPolicy?: SignFieldPolicy;
  paramSignPolicy?: SignFieldPolicy;
  bodySignPolicy?: SignFieldPolicy;
  signal?: AbortSignal;
  cancelKey?: string;
  cancelPrevious?: boolean;
  responseType?: HttpResponseType;
  requestType?: HttpRequestType;
  onUploadProgress?: (progress: TransferProgress) => void;
  onDownloadProgress?: (progress: TransferProgress) => void;
  disableLog?: boolean;
  meta?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

export interface InternalRequestConfig<TData = unknown>
  extends HttpRequestConfig<TData> {
  _retryCount?: number;
  _requestId?: string;
  _startedAt?: number;
  _abortController?: AbortController;
}

export interface HttpResponse<T = unknown> {
  config: InternalRequestConfig;
  status: number;
  headers: Record<string, string>;
  data: T;
}

export interface ApiResponse<T = unknown> {
  code: number | string;
  message: string;
  data: T;
}

export interface HttpAdapter {
  request<T = unknown>(
    config: InternalRequestConfig,
  ): Promise<HttpResponse<T>>;
}

export interface HttpClientOptions {
  baseURL: string;
  timeout?: number;
  defaultHeaders?: Record<string, string>;
  tokenExpiredCodes: Array<number | string>;
  successCodes?: Array<number | string>;
  getAccessToken?: () => string | null | Promise<string | null>;
  onAuthFailed?: (error: unknown) => void;
  signer: Signer;
  nativeAuthBridge: NativeAuthBridge;
  adapter: HttpAdapter;
  successCode?: number | string;
  unwrapResponseData?: boolean;
  logger?: HttpLogger;
  businessErrorMap?: Record<string, BusinessErrorDefinition>;
  resolveBusinessError?: BusinessErrorResolver;
}

export interface IRequestClient {
  request<T = unknown, D = unknown>(config: HttpRequestConfig<D>): Promise<T>;
  get<T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ): Promise<T>;
  post<T = unknown, D = unknown>(
    url: string,
    data?: D,
    config?: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data'>,
  ): Promise<T>;
  put<T = unknown, D = unknown>(
    url: string,
    data?: D,
    config?: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data'>,
  ): Promise<T>;
  delete<T = unknown>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method'>,
  ): Promise<T>;
  upload<T = unknown, D = FormData | Blob | string | ArrayBuffer | unknown>(
    url: string,
    data?: D,
    config?: Omit<HttpRequestConfig<D>, 'url' | 'method' | 'data' | 'requestType'>,
  ): Promise<T>;
  download<T = ArrayBuffer>(
    url: string,
    config?: Omit<HttpRequestConfig, 'url' | 'method' | 'requestType' | 'responseType'>,
  ): Promise<T>;
  cancelRequest(cancelKey: string, reason?: string): boolean;
  cancelAllRequests(reason?: string): void;
}
