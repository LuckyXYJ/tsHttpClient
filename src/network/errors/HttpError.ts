import type { BusinessErrorCategory } from '../types/business';
import type { HttpResponse, InternalRequestConfig } from '../types/http';
import type { HttpLogLevel } from '../types/logger';

export interface HttpErrorOptions<T = unknown> {
  message: string;
  code?: number | string;
  status?: number;
  response?: HttpResponse<T>;
  config?: InternalRequestConfig;
  cause?: unknown;
  isNetworkError?: boolean;
  isTimeoutError?: boolean;
  isAuthError?: boolean;
  isCancelled?: boolean;
  isBusinessError?: boolean;
  isUploadError?: boolean;
  isDownloadError?: boolean;
  category?: BusinessErrorCategory;
  userMessage?: string;
  retryable?: boolean;
  logLevel?: HttpLogLevel;
}

export class HttpError<T = unknown> extends Error {
  code?: number | string;
  status?: number;
  response?: HttpResponse<T>;
  config?: InternalRequestConfig;
  cause?: unknown;
  isNetworkError?: boolean;
  isTimeoutError?: boolean;
  isAuthError?: boolean;
  isCancelled?: boolean;
  isBusinessError?: boolean;
  isUploadError?: boolean;
  isDownloadError?: boolean;
  category?: BusinessErrorCategory;
  userMessage?: string;
  retryable?: boolean;
  logLevel?: HttpLogLevel;

  constructor(options: HttpErrorOptions<T>) {
    super(options.message);
    this.name = 'HttpError';
    this.code = options.code;
    this.status = options.status;
    this.response = options.response;
    this.config = options.config;
    this.cause = options.cause;
    this.isNetworkError = options.isNetworkError;
    this.isTimeoutError = options.isTimeoutError;
    this.isAuthError = options.isAuthError;
    this.isCancelled = options.isCancelled;
    this.isBusinessError = options.isBusinessError;
    this.isUploadError = options.isUploadError;
    this.isDownloadError = options.isDownloadError;
    this.category = options.category;
    this.userMessage = options.userMessage;
    this.retryable = options.retryable;
    this.logLevel = options.logLevel;
  }
}
