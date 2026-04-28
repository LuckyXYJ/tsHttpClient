import { HttpError } from '../../network/errors/HttpError';
import type {
  VoiceResultMessage,
  VoiceWSClient,
  VoiceWSClientConfig,
  VoiceWSMessageHandlers,
} from '../types/voice';

export interface VoiceWSClientDependencies<TResult = unknown> {
  parseServerMessage: (raw: string) => VoiceResultMessage<TResult>;
  webSocketFactory?: (
    url: string,
    protocols?: string | string[],
    options?: { headers?: Record<string, string> },
  ) => WebSocket;
}

type RNStyleWebSocketConstructor = new (
  url: string,
  protocols?: string | string[],
  options?: { headers?: Record<string, string> },
) => WebSocket;

export class DefaultVoiceWSClient<TResult = unknown>
  implements VoiceWSClient<TResult>
{
  private socket: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly dependencies: VoiceWSClientDependencies<TResult>) {}

  async connect(
    config: VoiceWSClientConfig,
    handlers: VoiceWSMessageHandlers<TResult>,
  ): Promise<void> {
    this.close();

    const factory =
      this.dependencies.webSocketFactory
      ?? ((url: string, _protocols?: string | string[], options?: { headers?: Record<string, string> }) =>
        new (WebSocket as unknown as RNStyleWebSocketConstructor)(url, undefined, options));
    const socket = factory(config.url, undefined, {
      headers: config.headers,
    });
    this.socket = socket;

    return new Promise<void>((resolve, reject) => {
      let opened = false;
      this.timer = setTimeout(() => {
        if (opened) {
          return;
        }

        reject(
          new HttpError({
            message: 'Voice WebSocket connect timeout',
            isTimeoutError: true,
          }),
        );
        this.close();
      }, config.timeoutMs);

      socket.onopen = () => {
        opened = true;
        this.clearTimer();
        handlers.onOpen();
        resolve();
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') {
          return;
        }

        try {
          handlers.onMessage(this.dependencies.parseServerMessage(event.data));
        } catch (error) {
          handlers.onError(
            new HttpError({
              message: error instanceof Error ? error.message : 'Invalid voice WS message',
              cause: error,
            }),
          );
        }
      };

      socket.onerror = (event) => {
        const error = new HttpError({
          message: 'Voice WebSocket error',
          cause: event,
          isNetworkError: true,
        });
        this.clearTimer();

        if (!opened) {
          reject(error);
          return;
        }

        handlers.onError(error);
      };

      socket.onclose = (event) => {
        this.clearTimer();

        if (!opened) {
          reject(
            new HttpError({
              message: event.reason || 'Voice WebSocket closed before open',
              status: event.code,
            }),
          );
          return;
        }

        handlers.onClose({
          code: event.code,
          reason: event.reason,
        });
      };
    });
  }

  sendBinary(payload: ArrayBuffer): void {
    this.assertOpen();
    this.socket?.send(payload);
  }

  sendText(payload: string): void {
    this.assertOpen();
    this.socket?.send(payload);
  }

  close(code?: number, reason?: string): void {
    this.clearTimer();

    if (!this.socket) {
      return;
    }

    this.socket.close(code, reason);
    this.socket = null;
  }

  private assertOpen(): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('Voice WebSocket is not open');
    }
  }

  private clearTimer(): void {
    if (!this.timer) {
      return;
    }

    clearTimeout(this.timer);
    this.timer = null;
  }
}
