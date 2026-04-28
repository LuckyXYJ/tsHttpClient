import type {
  VoiceAudioConfig,
  VoiceMode,
  VoiceProtocolAdapter,
  VoiceResultMessage,
} from '../types/voice';

export interface VoiceControlMessage {
  type: 'start' | 'stop' | 'cancel';
  sessionId: string;
  mode?: VoiceMode;
  audio?: VoiceAudioConfig;
  meta?: Record<string, unknown>;
  reason?: string;
}

export class DefaultVoiceProtocolAdapter<TResult = unknown>
  implements VoiceProtocolAdapter<VoiceControlMessage, TResult>
{
  buildStartMessage(input: {
    sessionId: string;
    mode: VoiceMode;
    audio: VoiceAudioConfig;
    meta?: Record<string, unknown>;
  }): VoiceControlMessage {
    return {
      type: 'start',
      sessionId: input.sessionId,
      mode: input.mode,
      audio: input.audio,
      meta: input.meta,
    };
  }

  buildStopMessage(input: { sessionId: string }): VoiceControlMessage {
    return {
      type: 'stop',
      sessionId: input.sessionId,
    };
  }

  buildCancelMessage(input: {
    sessionId: string;
    reason?: string;
  }): VoiceControlMessage {
    return {
      type: 'cancel',
      sessionId: input.sessionId,
      reason: input.reason,
    };
  }

  parseServerMessage(raw: string): VoiceResultMessage<TResult> {
    const parsed = JSON.parse(raw) as VoiceResultMessage<TResult>;

    return {
      type: parsed.type,
      sessionId: parsed.sessionId,
      code: parsed.code,
      message: parsed.message,
      retryable: parsed.retryable,
      data: parsed.data,
      detail: parsed.detail,
    };
  }
}
