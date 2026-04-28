import { HttpError } from '../../network/errors/HttpError';
import { TokenManager } from '../../network/auth/TokenManager';
import type { BusinessErrorDefinition } from '../../network/types/business';
import type { HttpLogger } from '../../network/types/logger';
import type { SignResult, Signer } from '../../network/types/token';
import { mergeHeaders } from '../../network/utils/mergeHeaders';
import { extractPathname, joinURL } from '../../network/utils/url';
import { PCMChunker } from '../encoder/PCMChunker';
import type {
  InternalVoiceSessionConfig,
  IVoiceSession,
  RecorderAdapter,
  VoiceChunk,
  VoiceProtocolAdapter,
  VoiceResultMessage,
  VoiceSessionEventMap,
  VoiceSessionEventName,
  VoiceSessionState,
  VoiceWSClient,
} from '../types/voice';

type ListenerMap<TResult> = {
  [K in VoiceSessionEventName]: Set<(payload: VoiceSessionEventMap<TResult>[K]) => void>;
};

function createListenerMap<TResult>(): ListenerMap<TResult> {
  return {
    state: new Set(),
    chunk: new Set(),
    partial_result: new Set(),
    final_result: new Set(),
    error: new Set(),
    close: new Set(),
    ws_open: new Set(),
    ws_close: new Set(),
  };
}

export interface VoiceSessionDependencies<TResult = unknown> {
  tokenManager: TokenManager;
  signer: Signer;
  logger?: HttpLogger;
  recorder: RecorderAdapter;
  wsClient: VoiceWSClient<TResult>;
  protocolAdapter: VoiceProtocolAdapter<unknown, TResult>;
}

export class VoiceSession<TResult = unknown> implements IVoiceSession<TResult> {
  readonly id: string;

  private currentState: VoiceSessionState = 'idle';
  private readonly listeners = createListenerMap<TResult>();
  private readonly chunker: PCMChunker;
  private chunkCount = 0;
  private closed = false;

  constructor(
    private readonly config: InternalVoiceSessionConfig<TResult>,
    private readonly dependencies: VoiceSessionDependencies<TResult>,
  ) {
    this.id = config.sessionId;
    this.chunker = new PCMChunker({
      sampleRate: config.sampleRate,
      channels: config.channels,
      bitsPerSample: config.bitsPerSample,
      chunkDurationMs: config.chunkDurationMs,
    });
  }

  get state(): VoiceSessionState {
    return this.currentState;
  }

  async start(): Promise<void> {
    if (this.currentState !== 'idle') {
      return;
    }

    await this.dependencies.recorder.prepare({
      format: this.config.format,
      sampleRate: this.config.sampleRate,
      channels: this.config.channels,
      bitsPerSample: this.config.bitsPerSample,
      mode: this.config.mode,
      maxDurationMs: this.config.maxDurationMs,
      chunkDurationMs: this.config.chunkDurationMs,
    });

    if (this.config.mode === 'streaming') {
      await this.openSocket();
      this.log('info', 'voice:session:start');
      this.setState('recording');
      await this.dependencies.recorder.start((bytes) => {
        void this.handleRecorderChunk(bytes);
      });
      return;
    }

    this.log('info', 'voice:session:start');
    this.setState('recording');
    await this.dependencies.recorder.start(() => {
      return;
    });
  }

  async stop(): Promise<void> {
    if (this.currentState === 'stopping' || this.closed || this.currentState === 'closed') {
      return;
    }

    this.setState('stopping');

    if (this.config.mode === 'streaming') {
      await this.dependencies.recorder.stop();
      for (const chunk of this.chunker.flush()) {
        this.sendChunk(chunk);
      }
      this.sendTextControl(
        this.dependencies.protocolAdapter.buildStopMessage({
          sessionId: this.id,
        }),
      );
      this.log('info', 'voice:session:stop');
      await this.finalizeClose('stopped');
      return;
    }

    const payload = await this.dependencies.recorder.stop();
    this.setState('uploading');
    await this.openSocket();

    if (payload) {
      for (const chunk of this.chunker.push(payload)) {
        this.sendChunk(chunk);
      }

      for (const remainder of this.chunker.flush()) {
        this.sendChunk(remainder);
      }
    }

    this.sendTextControl(
      this.dependencies.protocolAdapter.buildStopMessage({
        sessionId: this.id,
      }),
    );
    this.log('info', 'voice:session:stop');
    await this.finalizeClose('stopped');
  }

  async cancel(reason = 'cancelled'): Promise<void> {
    if (this.closed) {
      return;
    }

    try {
      await this.dependencies.recorder.cancel();
    } finally {
      this.log('info', 'voice:session:cancel', {
        message: reason,
      });
      try {
        this.sendTextControl(
          this.dependencies.protocolAdapter.buildCancelMessage({
            sessionId: this.id,
            reason,
          }),
        );
      } catch {
        // Ignore send failures during cancellation.
      }

      await this.finalizeClose(reason);
    }
  }

  sendTextControl(message: unknown): void {
    this.dependencies.wsClient.sendText(JSON.stringify(message));
  }

  on<TEvent extends VoiceSessionEventName>(
    event: TEvent,
    handler: (payload: VoiceSessionEventMap<TResult>[TEvent]) => void,
  ): () => void {
    this.listeners[event].add(handler as never);

    return () => {
      this.listeners[event].delete(handler as never);
    };
  }

  private async openSocket(): Promise<void> {
    const fullURL = joinURL(this.config.baseURL, this.config.url);
    const headers = await this.buildSignedHeaders(fullURL);
    const url = this.buildSocketURL(fullURL);

    await this.dependencies.wsClient.connect(
      {
        url,
        headers,
        withCredentials: this.config.withCredentials,
        timeoutMs: this.config.connectTimeoutMs,
      },
      {
        onOpen: () => {
          this.log('info', 'voice:ws:open');
          this.emit('ws_open', {
            url,
          });
          this.sendTextControl(
            this.dependencies.protocolAdapter.buildStartMessage({
              sessionId: this.id,
              mode: this.config.mode,
              audio: {
                format: this.config.format,
                sampleRate: this.config.sampleRate,
                channels: this.config.channels,
                bitsPerSample: this.config.bitsPerSample,
              },
              meta: this.config.meta,
            }),
          );
        },
        onMessage: (message) => {
          this.handleServerMessage(message);
        },
        onClose: (event) => {
          this.log('info', 'voice:ws:close', {
            message: event.reason,
            status: event.code,
          });
          this.emit('ws_close', {
            code: event.code,
            reason: event.reason,
          });
          if (!this.closed && this.currentState !== 'stopping') {
            void this.finalizeClose(event.reason ?? 'ws_closed');
          }
        },
        onError: (error) => {
          this.handleError(error);
        },
      },
    );
  }

  private async buildSignedHeaders(fullURL: string): Promise<Record<string, string>> {
    const token = await this.dependencies.tokenManager.getAccessToken();
    const headers = mergeHeaders(this.config.headers);

    if (token) {
      headers.Authorization = headers.Authorization ?? `Bearer ${token}`;
      headers['X-Access-Token'] = headers['X-Access-Token'] ?? token;
    }

    if (this.config.skipSign) {
      return headers;
    }

    const signResult = await this.dependencies.signer.sign({
      method: 'GET',
      path: extractPathname(fullURL),
      headers,
      params: this.config.params,
      signHeaders: this.config.signHeaders,
      signParams: this.config.signParams,
      signBodyFields: this.config.signBodyFields,
      headerPolicy: this.config.headerSignPolicy,
      paramPolicy: this.config.paramSignPolicy,
      bodyPolicy: this.config.bodySignPolicy,
    });

    return this.applySignHeaders(headers, signResult);
  }

  private buildSocketURL(fullURL: string): string {
    const url = new URL(fullURL);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';

    for (const [key, value] of Object.entries(this.config.params ?? {})) {
      url.searchParams.set(key, String(value));
    }

    return url.toString();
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

  private async handleRecorderChunk(bytes: ArrayBuffer): Promise<void> {
    for (const chunk of this.chunker.push(bytes)) {
      this.sendChunk(chunk);
    }
  }

  private sendChunk(chunk: VoiceChunk): void {
    this.chunkCount += 1;
    this.dependencies.wsClient.sendBinary(chunk.bytes);
    this.log('debug', 'voice:chunk:send', {
      meta: {
        chunkIndex: chunk.index,
        bytes: chunk.byteLength,
        durationMs: chunk.durationMs,
      },
    });
    this.emit('chunk', chunk);
  }

  private handleServerMessage(message: VoiceResultMessage<TResult>): void {
    if (message.type === 'error') {
      const mapped = this.resolveBusinessError(message);
      const error = new HttpError({
        message: mapped?.message ?? message.message ?? 'Voice server error',
        code: mapped?.code ?? message.code,
        isBusinessError: true,
        category: mapped?.category ?? 'business',
        retryable: mapped?.retryable ?? message.retryable,
        userMessage: mapped?.userMessage,
        logLevel: mapped?.logLevel,
      });
      this.handleError(error);
      return;
    }

    if (message.type === 'partial_result') {
      this.log('info', 'voice:result:partial');
      this.config.onPartialResult?.(message);
      this.emit('partial_result', message);
      return;
    }

    if (message.type === 'final_result') {
      this.log('info', 'voice:result:final');
      this.config.onFinalResult?.(message);
      this.emit('final_result', message);
      return;
    }

    if (message.type === 'closed') {
      void this.finalizeClose(message.message ?? 'server_closed');
    }
  }

  private resolveBusinessError(
    message: VoiceResultMessage<TResult>,
  ): BusinessErrorDefinition | undefined {
    if (message.code !== undefined) {
      const mapped = this.config.businessErrorMap?.[String(message.code)];

      if (mapped) {
        return mapped;
      }
    }

    return this.config.resolveBusinessError?.(message);
  }

  private handleError(error: HttpError): void {
    this.currentState = 'error';
    this.log(error.logLevel ?? 'error', 'voice:ws:error', {
      code: error.code,
      message: error.message,
    });
    this.config.onError?.(error);
    this.emit('error', error);
  }

  private async finalizeClose(reason?: string): Promise<void> {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.dependencies.wsClient.close();
    await this.dependencies.recorder.release();
    this.setState('closed');
    this.config.onClose?.(reason);
    this.emit('close', {
      reason,
    });
  }

  private setState(state: VoiceSessionState): void {
    this.currentState = state;
    this.config.onStateChange?.(state);
    this.emit('state', {
      state,
    });
  }

  private emit<TEvent extends VoiceSessionEventName>(
    event: TEvent,
    payload: VoiceSessionEventMap<TResult>[TEvent],
  ): void {
    for (const handler of this.listeners[event]) {
      handler(payload as never);
    }
  }

  private log(
    level: 'debug' | 'info' | 'warn' | 'error',
    type:
      | 'voice:session:start'
      | 'voice:session:stop'
      | 'voice:session:cancel'
      | 'voice:ws:open'
      | 'voice:ws:error'
      | 'voice:ws:close'
      | 'voice:chunk:send'
      | 'voice:result:partial'
      | 'voice:result:final'
      | 'voice:recorder:error',
    options?: {
      code?: number | string;
      message?: string;
      status?: number;
      meta?: Record<string, unknown>;
    },
  ): void {
    if (this.config.disableLog) {
      return;
    }

    this.dependencies.logger?.log(level, {
      type: type as never,
      requestId: this.id,
      url: joinURL(this.config.baseURL, this.config.url),
      code: options?.code,
      status: options?.status,
      message: options?.message,
      meta: {
        mode: this.config.mode,
        sampleRate: this.config.sampleRate,
        channels: this.config.channels,
        bitsPerSample: this.config.bitsPerSample,
        chunkCount: this.chunkCount,
        ...(this.config.meta ?? {}),
        ...(options?.meta ?? {}),
      },
    });
  }
}
