import type { ApiResponse, HttpResponse, InternalRequestConfig } from './http';
import type { HttpLogLevel } from './logger';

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
