export type HttpLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type HttpLogEventType =
  | 'request:start'
  | 'request:success'
  | 'request:error'
  | 'request:retry'
  | 'request:cancel'
  | 'auth:refresh:start'
  | 'auth:refresh:success'
  | 'auth:refresh:error';

export interface HttpLogEvent {
  type: HttpLogEventType;
  requestId?: string;
  method?: string;
  url?: string;
  status?: number;
  code?: number | string;
  durationMs?: number;
  attempt?: number;
  message?: string;
  errorType?: string;
  category?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  data?: unknown;
  meta?: Record<string, unknown>;
}

export interface HttpLogger {
  log(level: HttpLogLevel, event: HttpLogEvent): void;
}

export interface HttpLoggerRedactOptions {
  headers?: string[];
  params?: string[];
  body?: string[];
}
