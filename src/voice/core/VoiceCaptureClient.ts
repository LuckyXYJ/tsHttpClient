import { TokenManager } from '../../network/auth/TokenManager';
import type { Signer } from '../../network/types/token';
import { DefaultVoiceProtocolAdapter } from '../protocol/DefaultVoiceProtocolAdapter';
import { RNRecorderAdapter } from '../recorder/RNRecorderAdapter';
import type {
  InternalVoiceSessionConfig,
  IVoiceSession,
  VoiceClientOptions,
  VoiceProtocolAdapter,
  VoiceSessionConfig,
} from '../types/voice';
import { createVoiceSessionId } from '../utils/sessionId';
import { DefaultVoiceWSClient } from '../ws/VoiceWSClient';
import { VoiceSession } from './VoiceSession';

export class VoiceCaptureClient<TResult = unknown> {
  private readonly tokenManager: TokenManager;
  private readonly signer: Signer;
  private readonly options: VoiceClientOptions<TResult>;
  private readonly protocolAdapter: VoiceProtocolAdapter<unknown, TResult>;

  constructor(options: VoiceClientOptions<TResult>) {
    this.options = options;
    this.signer = options.signer;
    this.tokenManager = new TokenManager({
      nativeAuthBridge: options.nativeAuthBridge,
      getAccessToken: options.getAccessToken,
    });
    this.protocolAdapter =
      options.protocolAdapter ??
      new DefaultVoiceProtocolAdapter<TResult>();
  }

  createSession(config: VoiceSessionConfig<TResult>): IVoiceSession<TResult> {
    const normalizedConfig: InternalVoiceSessionConfig<TResult> = {
      baseURL: this.options.baseURL,
      mode: 'streaming',
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      format: 'pcm16le',
      chunkDurationMs: 100,
      connectTimeoutMs: 10000,
      autoReconnect: false,
      ...config,
      sessionId: createVoiceSessionId(),
    };

    return new VoiceSession(normalizedConfig, {
      tokenManager: this.tokenManager,
      signer: this.signer,
      logger: this.options.logger,
      recorder: this.options.recorderFactory?.() ?? new RNRecorderAdapter(),
      protocolAdapter: this.protocolAdapter,
      wsClient: new DefaultVoiceWSClient({
        parseServerMessage: (raw) => this.protocolAdapter.parseServerMessage(raw),
        webSocketFactory: this.options.webSocketFactory,
      }),
    });
  }
}
