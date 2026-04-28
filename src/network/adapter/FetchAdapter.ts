import { HttpError } from '../errors/HttpError';
import type {
  HttpAdapter,
  HttpResponse,
  HttpResponseType,
  InternalRequestConfig,
  TransferProgress,
} from '../types/http';
import { stringifyQuery } from '../utils/query';
import { joinURL } from '../utils/url';

type XHREventTargetLike = {
  onprogress: ((event: ProgressEvent<EventTarget>) => void) | null;
};

type XHRBody =
  | XMLHttpRequestBodyInit
  | Document
  | null
  | undefined;

function parseHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};

  headers.forEach((value, key) => {
    result[key] = value;
  });

  return result;
}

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

function serializeBody(data: unknown): BodyInit | undefined {
  if (data === undefined || data === null) {
    return undefined;
  }

  if (
    typeof data === 'string' ||
    data instanceof FormData ||
    data instanceof URLSearchParams ||
    data instanceof Blob
  ) {
    return data;
  }

  return JSON.stringify(data);
}

function serializeXHRBody(data: unknown): XHRBody {
  const body = serializeBody(data);

  if (body === undefined) {
    return undefined;
  }

  return body as XMLHttpRequestBodyInit;
}

function shouldUseJsonBody(data: unknown): boolean {
  if (data === undefined || data === null) {
    return false;
  }

  return !(
    typeof data === 'string' ||
    data instanceof FormData ||
    data instanceof URLSearchParams ||
    data instanceof Blob
  );
}

async function parseResponseData(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();

  if (!text) {
    return null;
  }

  if (contentType.includes('application/json')) {
    return JSON.parse(text);
  }

  return text;
}

async function parseByResponseType(
  response: Response,
  responseType: HttpResponseType,
): Promise<unknown> {
  if (responseType === 'raw') {
    return response;
  }

  if (responseType === 'blob') {
    return response.blob();
  }

  if (responseType === 'arrayBuffer') {
    return response.arrayBuffer();
  }

  if (responseType === 'text') {
    return response.text();
  }

  return parseResponseData(response);
}

function emitProgress(
  callback: ((progress: TransferProgress) => void) | undefined,
  loaded: number,
  total?: number,
  lengthComputable?: boolean,
): void {
  if (!callback) {
    return;
  }

  callback({
    loaded,
    total,
    progress:
      typeof total === 'number' && total > 0 ? loaded / total : undefined,
    lengthComputable: !!lengthComputable,
  });
}

function shouldUseXHR(config: InternalRequestConfig): boolean {
  return !!config.onUploadProgress || !!config.onDownloadProgress;
}

function parseXHRResponse(
  xhr: XMLHttpRequest,
  responseType: HttpResponseType,
): unknown {
  if (responseType === 'arrayBuffer') {
    return xhr.response;
  }

  if (responseType === 'blob') {
    return xhr.response;
  }

  if (responseType === 'raw') {
    return xhr;
  }

  if (responseType === 'text') {
    return xhr.responseText;
  }

  const contentType = xhr.getResponseHeader('content-type') ?? '';
  const text = xhr.responseText;

  if (!text) {
    return null;
  }

  if (contentType.includes('application/json')) {
    return JSON.parse(text);
  }

  return text;
}

function createTransportError(
  config: InternalRequestConfig,
  error: unknown,
  cancelled = false,
): HttpError {
  return new HttpError({
    message: cancelled ? 'Request cancelled or timeout' : 'Network request failed',
    config,
    cause: error,
    isNetworkError: !cancelled,
    isTimeoutError: cancelled,
    isCancelled: cancelled,
    isUploadError: config.requestType === 'upload',
    isDownloadError: config.requestType === 'download',
  });
}

export class FetchAdapter implements HttpAdapter {
  async request<T = unknown>(
    config: InternalRequestConfig,
  ): Promise<HttpResponse<T>> {
    if (shouldUseXHR(config)) {
      return this.requestWithXHR<T>(config);
    }

    return this.requestWithFetch<T>(config);
  }

  private async requestWithFetch<T = unknown>(
    config: InternalRequestConfig,
  ): Promise<HttpResponse<T>> {
    const method = config.method ?? 'GET';
    const query = stringifyQuery(config.params);
    const joinedURL = joinURL(config.baseURL, config.url);
    const requestURL = query
      ? `${joinedURL}${joinedURL.includes('?') ? '&' : '?'}${query}`
      : joinedURL;
    const timeout = config.timeout ?? 15000;
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort('timeout'), timeout);

    if (config.signal?.aborted) {
      clearTimeout(timer);
      throw createTransportError(config, config.signal.reason, true);
    }

    const relayAbort = () => {
      timeoutController.abort(
        (config.signal as AbortSignal & { reason?: unknown })?.reason ?? 'cancelled',
      );
    };

    config.signal?.addEventListener('abort', relayAbort, { once: true });

    try {
      const headers = { ...(config.headers ?? {}) };
      const responseType = config.responseType ?? 'json';

      if (shouldUseJsonBody(config.data) && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }

      const response = await fetch(requestURL, {
        method,
        headers,
        body: ['GET', 'DELETE'].includes(method) ? undefined : serializeBody(config.data),
        signal: timeoutController.signal,
      });
      const data = await parseByResponseType(response, responseType);

      return {
        config,
        status: response.status,
        headers: parseHeaders(response.headers),
        data: data as T,
      };
    } catch (error) {
      const isAbortError =
        error instanceof Error &&
        (error.name === 'AbortError' || error.message.includes('aborted'));

      throw createTransportError(config, error, isAbortError);
    } finally {
      clearTimeout(timer);
      config.signal?.removeEventListener('abort', relayAbort);
    }
  }

  private requestWithXHR<T = unknown>(
    config: InternalRequestConfig,
  ): Promise<HttpResponse<T>> {
    const method = config.method ?? 'GET';
    const query = stringifyQuery(config.params);
    const joinedURL = joinURL(config.baseURL, config.url);
    const requestURL = query
      ? `${joinedURL}${joinedURL.includes('?') ? '&' : '?'}${query}`
      : joinedURL;
    const responseType = config.responseType ?? 'json';

    return new Promise<HttpResponse<T>>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, requestURL, true);
      xhr.timeout = config.timeout ?? 15000;

      if (responseType === 'arrayBuffer') {
        xhr.responseType = 'arraybuffer';
      } else if (responseType === 'blob') {
        xhr.responseType = 'blob';
      } else {
        xhr.responseType = 'text';
      }

      for (const [key, value] of Object.entries(config.headers ?? {})) {
        xhr.setRequestHeader(key, value);
      }

      const uploadTarget = xhr.upload as XHREventTargetLike | undefined;

      if (uploadTarget) {
        uploadTarget.onprogress = (event) => {
          emitProgress(
            config.onUploadProgress,
            event.loaded,
            event.total,
            event.lengthComputable,
          );
        };
      }

      xhr.onprogress = (event) => {
        emitProgress(
          config.onDownloadProgress,
          event.loaded,
          event.total,
          event.lengthComputable,
        );
      };

      xhr.onload = () => {
        try {
          const data = parseXHRResponse(xhr, responseType);
          resolve({
            config,
            status: xhr.status,
            headers: parseRawHeaders(xhr.getAllResponseHeaders()),
            data: data as T,
          });
        } catch (error) {
          reject(createTransportError(config, error, false));
        }
      };

      xhr.onerror = () => {
        reject(createTransportError(config, new Error('XMLHttpRequest error'), false));
      };

      xhr.ontimeout = () => {
        reject(createTransportError(config, new Error('timeout'), true));
      };

      xhr.onabort = () => {
        reject(createTransportError(config, new Error('aborted'), true));
      };

      const relayAbort = () => xhr.abort();
      config.signal?.addEventListener('abort', relayAbort, { once: true });

      try {
        xhr.send(['GET', 'DELETE'].includes(method) ? undefined : serializeXHRBody(config.data));
      } catch (error) {
        config.signal?.removeEventListener('abort', relayAbort);
        reject(createTransportError(config, error, false));
      }
    });
  }
}
