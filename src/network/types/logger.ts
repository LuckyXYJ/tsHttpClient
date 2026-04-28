export type HttpLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type HttpLogEventType =
  | 'request:start'
  | 'request:success'
  | 'request:error'
  | 'request:retry'
  | 'request:cancel'
  | 'auth:refresh:start'
  | 'auth:refresh:success'
  | 'auth:refresh:error'
  | 'sse:connect:start'
  | 'sse:connect:open'
  | 'sse:connect:error'
  | 'sse:connect:close'
  | 'sse:message'
  | 'sse:reconnect:scheduled'
  | 'sse:reconnect:start'
  | 'sse:auth:refresh:start'
  | 'sse:auth:refresh:success'
  | 'sse:auth:refresh:error'
  | 'voice:session:start'
  | 'voice:session:stop'
  | 'voice:session:cancel'
  | 'voice:ws:open'
  | 'voice:ws:error'
  | 'voice:ws:close'
  | 'voice:chunk:send'
  | 'voice:result:partial'
  | 'voice:result:final'
  | 'voice:recorder:error';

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
