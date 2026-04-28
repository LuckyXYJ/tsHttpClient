import type { ApiResponse, HttpResponse, InternalRequestConfig } from './http';
import type { HttpLogLevel } from './logger';
import type { InternalSSEConnectConfig } from './sse';

export type BusinessErrorCategory =
  | 'business'
  | 'auth'
  | 'permission'
  | 'rate_limit'
  | 'risk'
  | 'maintenance';

export interface BusinessErrorDefinition {
  code: number | string;
  name?: string;
  message?: string;
  userMessage?: string;
  category?: BusinessErrorCategory;
  retryable?: boolean;
  logLevel?: HttpLogLevel;
}

export interface BusinessErrorResolverInput<T = unknown> {
  payload: ApiResponse<T>;
  response: HttpResponse<ApiResponse<T>>;
  config: InternalRequestConfig;
}

export type BusinessErrorResolver = <T = unknown>(
  input: BusinessErrorResolverInput<T>,
) => BusinessErrorDefinition | undefined;

export interface SSEBusinessErrorResolverInput<T = unknown> {
  eventName: string;
  rawData: string;
  payload: {
    code: number | string;
    message: string;
    data: T;
  };
  config: InternalSSEConnectConfig<any>;
}

export type SSEBusinessErrorResolver = <T = unknown>(
  input: SSEBusinessErrorResolverInput<T>,
) => BusinessErrorDefinition | undefined;
