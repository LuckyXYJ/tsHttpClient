import { HttpError } from '../errors/HttpError';
import type {
  InternalSSEConnectConfig,
  SSETransport,
  SSETransportHandlers,
} from '../types/sse';
import { stringifyQuery } from '../utils/query';
import { joinURL } from '../utils/url';

function parseRawHeaders(rawHeaders: string): Record<string, string> {
  return rawHeaders
    .trim()
    .split(/[\r\n]+/)
    .filter(Boolean)
    .reduce<Record<string, string>>((acc, line) => {
      const index = line.indexOf(':');

      if (index < 0) {
        return acc;
      }

      const key = line.slice(0, index).trim().toLowerCase();
      const value = line.slice(index + 1).trim();
      acc[key] = value;
      return acc;
    }, {});
}

function createSSEError(
  config: InternalSSEConnectConfig,
  options: {
    message: string;
    status?: number;
    code?: number | string;
    cause?: unknown;
    isAuthError?: boolean;
    isCancelled?: boolean;
    isTimeoutError?: boolean;
    isNetworkError?: boolean;
  },
): HttpError {
  return new HttpError({
    message: options.message,
    status: options.status,
    code: options.code,
    cause: options.cause,
    isAuthError: options.isAuthError,
    isCancelled: options.isCancelled,
    isTimeoutError: options.isTimeoutError,
    isNetworkError: options.isNetworkError,
  });
}

export class XHRSSETransport implements SSETransport {
  private xhr: XMLHttpRequest | null = null;
  private lastResponseLength = 0;
  private isClosedByClient = false;

  constructor(
    private readonly parseErrorResponse?: (raw: string) => {
      code?: number | string;
      message?: string;
    },
  ) {}

  async open(
    config: InternalSSEConnectConfig,
    handlers: SSETransportHandlers,
  ): Promise<void> {
    this.close();
    this.isClosedByClient = false;
    this.lastResponseLength = 0;

    const xhr = new XMLHttpRequest();
    this.xhr = xhr;

    const fullURL = joinURL(config.baseURL, config.url);
    const query = stringifyQuery(config.params);
    const requestURL = query
      ? `${fullURL}${fullURL.includes('?') ? '&' : '?'}${query}`
      : fullURL;
    let opened = false;

    return new Promise<void>((resolve, reject) => {
      xhr.open('GET', requestURL, true);
      xhr.timeout = config.timeout ?? 0;
      xhr.withCredentials = !!config.withCredentials;

      for (const [key, value] of Object.entries(config.headers ?? {})) {
        xhr.setRequestHeader(key, value);
      }

      xhr.setRequestHeader('Accept', 'text/event-stream');
      xhr.setRequestHeader('Cache-Control', 'no-cache');

      xhr.onreadystatechange = () => {
        if (xhr.readyState >= 2 && !opened) {
          opened = true;
          const headers = parseRawHeaders(xhr.getAllResponseHeaders());
          const contentType = headers['content-type'] ?? '';

          if (xhr.status >= 400) {
            const parsedError = this.parseErrorResponse?.(xhr.responseText);
            const error = createSSEError(config, {
              message: parsedError?.message ?? `SSE connect failed with status ${xhr.status}`,
              status: xhr.status,
              code: parsedError?.code,
              isAuthError: xhr.status === 401,
              isNetworkError: false,
            });
            reject(error);
            return;
          }

          if (!contentType.includes('text/event-stream')) {
            const parsedError = this.parseErrorResponse?.(xhr.responseText);
            const error = createSSEError(config, {
              message: parsedError?.message ?? 'Unexpected SSE content-type',
              status: xhr.status,
              code: parsedError?.code,
              isNetworkError: false,
            });
            reject(error);
            return;
          }

          handlers.onOpen(headers);
          resolve();
        }

        if (xhr.readyState >= 3) {
          const responseText = xhr.responseText ?? '';
          const chunk = responseText.slice(this.lastResponseLength);

          if (chunk) {
            this.lastResponseLength = responseText.length;
            handlers.onChunk(chunk);
          }
        }

        if (xhr.readyState === 4) {
          if (this.isClosedByClient) {
            handlers.onClosed('client_closed');
            return;
          }

          if (xhr.status >= 200 && xhr.status < 400) {
            handlers.onClosed('server_closed');
            return;
          }

          const parsedError = this.parseErrorResponse?.(xhr.responseText);
          handlers.onError(
            createSSEError(config, {
              message: parsedError?.message ?? `SSE stream closed with status ${xhr.status}`,
              status: xhr.status,
              code: parsedError?.code,
              isAuthError: xhr.status === 401,
              isNetworkError: false,
            }),
          );
        }
      };

      xhr.onerror = () => {
        const error = createSSEError(config, {
          message: 'SSE network error',
          isNetworkError: true,
        });

        if (!opened) {
          reject(error);
          return;
        }

        handlers.onError(error);
      };

      xhr.ontimeout = () => {
        const error = createSSEError(config, {
          message: 'SSE timeout',
          isTimeoutError: true,
          isNetworkError: false,
        });

        if (!opened) {
          reject(error);
          return;
        }

        handlers.onError(error);
      };

      xhr.onabort = () => {
        const error = createSSEError(config, {
          message: 'SSE aborted',
          isCancelled: true,
          isNetworkError: false,
        });

        if (!opened) {
          reject(error);
          return;
        }

        if (!this.isClosedByClient) {
          handlers.onError(error);
        } else {
          handlers.onClosed('client_closed');
        }
      };

      try {
        xhr.send();
      } catch (error) {
        reject(
          createSSEError(config, {
            message: 'Failed to open SSE transport',
            cause: error,
            isNetworkError: true,
          }),
        );
      }
    });
  }

  close(reason?: string): void {
    if (!this.xhr) {
      return;
    }

    this.isClosedByClient = true;
    this.xhr.abort();
    this.xhr = null;
    this.lastResponseLength = 0;

    void reason;
  }
}
