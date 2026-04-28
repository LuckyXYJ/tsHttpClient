import type {
  IVoiceSession,
  VoiceClientOptions,
  VoiceConnectionManager,
  VoiceSessionConfig,
} from '../types/voice';
import { VoiceCaptureClient } from './VoiceCaptureClient';

export class DefaultVoiceSessionManager implements VoiceConnectionManager {
  private readonly sessions = new Map<string, IVoiceSession<unknown>>();
  private readonly client: VoiceCaptureClient<unknown>;

  constructor(options: VoiceClientOptions) {
    this.client = new VoiceCaptureClient(options);
  }

  get<TResult = unknown>(key: string): IVoiceSession<TResult> | undefined {
    return this.sessions.get(key) as IVoiceSession<TResult> | undefined;
  }

  create<TResult = unknown>(
    key: string,
    config: VoiceSessionConfig<TResult>,
  ): IVoiceSession<TResult> {
    const existing = this.sessions.get(key);

    if (existing) {
      void existing.cancel('manager_replace');
      this.sessions.delete(key);
    }

    const managerConfig = {
      ...(config as VoiceSessionConfig<unknown>),
      onClose: (reason: string | undefined) => {
        config.onClose?.(reason);
        const current = this.sessions.get(key);

        if (current === session) {
          this.sessions.delete(key);
        }
      },
    };
    const session = this.client.createSession(managerConfig) as IVoiceSession<TResult>;

    this.sessions.set(key, session as IVoiceSession<unknown>);
    return session;
  }

  getOrCreate<TResult = unknown>(
    key: string,
    config: VoiceSessionConfig<TResult>,
  ): IVoiceSession<TResult> {
    const existing = this.get<TResult>(key);

    if (existing) {
      return existing;
    }

    return this.create(key, config);
  }

  async stop(key: string): Promise<boolean> {
    const session = this.sessions.get(key);

    if (!session) {
      return false;
    }

    await session.stop();
    return true;
  }

  async cancel(key: string, reason?: string): Promise<boolean> {
    const session = this.sessions.get(key);

    if (!session) {
      return false;
    }

    await session.cancel(reason);
    this.sessions.delete(key);
    return true;
  }

  async clearAll(reason?: string): Promise<void> {
    for (const [key, session] of this.sessions.entries()) {
      await session.cancel(reason);
      this.sessions.delete(key);
    }
  }

  keys(): string[] {
    return Array.from(this.sessions.keys());
  }
}
