import type { BusinessErrorDefinition } from '../../network/types/business';
import type { HttpError } from '../../network/errors/HttpError';
import type { HttpLogger } from '../../network/types/logger';
import type { NativeAuthBridge, SignFieldPolicy, Signer } from '../../network/types/token';

export type VoiceMode = 'streaming' | 'clip';
export type AudioFormat = 'pcm16le';
export type VoiceSessionState =
  | 'idle'
  | 'recording'
  | 'uploading'
  | 'stopping'
  | 'closed'
  | 'error';

export type VoiceSessionEventName =
  | 'state'
  | 'chunk'
  | 'partial_result'
  | 'final_result'
  | 'error'
  | 'close'
  | 'ws_open'
  | 'ws_close';

export interface VoiceAudioConfig {
  format: AudioFormat;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

export interface VoiceChunk {
  index: number;
  bytes: ArrayBuffer;
  byteLength: number;
  durationMs: number;
  timestamp: number;
}

export interface VoiceResultMessage<T = unknown> {
  type: 'ack' | 'partial_result' | 'final_result' | 'error' | 'closed';
  sessionId?: string;
  code?: number | string;
  message?: string;
  retryable?: boolean;
  data?: T;
  detail?: unknown;
}

export interface VoiceSessionEventMap<TResult = unknown> {
  state: {
    state: VoiceSessionState;
  };
  chunk: VoiceChunk;
  partial_result: VoiceResultMessage<TResult>;
  final_result: VoiceResultMessage<TResult>;
  error: HttpError;
  close: {
    reason?: string;
  };
  ws_open: {
    url: string;
  };
  ws_close: {
    code?: number;
    reason?: string;
  };
}

export interface RecorderPrepareConfig extends VoiceAudioConfig {
  mode: VoiceMode;
  maxDurationMs?: number;
  chunkDurationMs: number;
}

export interface RecorderAdapter {
  prepare(config: RecorderPrepareConfig): Promise<void>;
  start(onChunk: (chunk: ArrayBuffer) => void): Promise<void>;
  stop(): Promise<ArrayBuffer | null>;
  cancel(): Promise<void>;
  release(): Promise<void>;
}

export interface VoiceProtocolAdapter<TControl = unknown, TResult = unknown> {
  buildStartMessage(input: {
    sessionId: string;
    mode: VoiceMode;
    audio: VoiceAudioConfig;
    meta?: Record<string, unknown>;
  }): TControl;
  buildStopMessage(input: {
    sessionId: string;
  }): TControl;
  buildCancelMessage(input: {
    sessionId: string;
    reason?: string;
  }): TControl;
  parseServerMessage(raw: string): VoiceResultMessage<TResult>;
}

export interface VoiceSessionConfig<TResult = unknown> {
  url: string;
  baseURL?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  mode?: VoiceMode;
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
  format?: AudioFormat;
  chunkDurationMs?: number;
  maxDurationMs?: number;
  connectTimeoutMs?: number;
  autoReconnect?: boolean;
  withCredentials?: boolean;
  skipSign?: boolean;
  signHeaders?: string[];
  signParams?: string[];
  signBodyFields?: string[];
  headerSignPolicy?: SignFieldPolicy;
  paramSignPolicy?: SignFieldPolicy;
  bodySignPolicy?: SignFieldPolicy;
  businessErrorMap?: Record<string, BusinessErrorDefinition>;
  resolveBusinessError?: (
    message: VoiceResultMessage<TResult>,
  ) => BusinessErrorDefinition | undefined;
  onStateChange?: (state: VoiceSessionState) => void;
  onPartialResult?: (message: VoiceResultMessage<TResult>) => void;
  onFinalResult?: (message: VoiceResultMessage<TResult>) => void;
  onError?: (error: HttpError) => void;
  onClose?: (reason?: string) => void;
  disableLog?: boolean;
  meta?: Record<string, unknown>;
}

export interface InternalVoiceSessionConfig<TResult = unknown>
  extends VoiceSessionConfig<TResult> {
  sessionId: string;
  mode: VoiceMode;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  format: AudioFormat;
  chunkDurationMs: number;
  connectTimeoutMs: number;
  autoReconnect: boolean;
}

export interface IVoiceSession<TResult = unknown> {
  readonly id: string;
  readonly state: VoiceSessionState;

  start(): Promise<void>;
  stop(): Promise<void>;
  cancel(reason?: string): Promise<void>;
  sendTextControl(message: Record<string, unknown>): void;
  on<TEvent extends VoiceSessionEventName>(
    event: TEvent,
    handler: (payload: VoiceSessionEventMap<TResult>[TEvent]) => void,
  ): () => void;
}

export interface VoiceClientOptions<TResult = unknown> {
  baseURL: string;
  defaultHeaders?: Record<string, string>;
  signer: Signer;
  nativeAuthBridge: NativeAuthBridge;
  getAccessToken?: () => string | null | Promise<string | null>;
  logger?: HttpLogger;
  recorderFactory: () => RecorderAdapter;
  protocolAdapter?: VoiceProtocolAdapter<unknown, TResult>;
  webSocketFactory?: (
    url: string,
    protocols?: string | string[],
    options?: { headers?: Record<string, string> },
  ) => WebSocket;
}

export interface VoiceWSClientConfig {
  url: string;
  headers?: Record<string, string>;
  withCredentials?: boolean;
  timeoutMs: number;
}

export interface VoiceWSMessageHandlers<TResult = unknown> {
  onOpen(): void;
  onMessage(message: VoiceResultMessage<TResult>): void;
  onClose(event: { code?: number; reason?: string }): void;
  onError(error: HttpError): void;
}

export interface VoiceWSClient<TResult = unknown> {
  connect(
    config: VoiceWSClientConfig,
    handlers: VoiceWSMessageHandlers<TResult>,
  ): Promise<void>;
  sendBinary(payload: ArrayBuffer): void;
  sendText(payload: string): void;
  close(code?: number, reason?: string): void;
}

export interface VoiceConnectionManager {
  get<TResult = unknown>(key: string): IVoiceSession<TResult> | undefined;
  create<TResult = unknown>(
    key: string,
    config: VoiceSessionConfig<TResult>,
  ): IVoiceSession<TResult>;
  getOrCreate<TResult = unknown>(
    key: string,
    config: VoiceSessionConfig<TResult>,
  ): IVoiceSession<TResult>;
  stop(key: string): Promise<boolean>;
  cancel(key: string, reason?: string): Promise<boolean>;
  clearAll(reason?: string): Promise<void>;
  keys(): string[];
}
