import type { RecorderAdapter, RecorderPrepareConfig } from '../types/voice';

export class RNRecorderAdapter implements RecorderAdapter {
  async prepare(_config: RecorderPrepareConfig): Promise<void> {
    throw new Error(
      'RNRecorderAdapter is a placeholder. Bind a real RN audio recorder implementation in the app.',
    );
  }

  async start(_onChunk: (chunk: ArrayBuffer) => void): Promise<void> {
    throw new Error(
      'RNRecorderAdapter is a placeholder. Bind a real RN audio recorder implementation in the app.',
    );
  }

  async stop(): Promise<ArrayBuffer | null> {
    throw new Error(
      'RNRecorderAdapter is a placeholder. Bind a real RN audio recorder implementation in the app.',
    );
  }

  async cancel(): Promise<void> {
    throw new Error(
      'RNRecorderAdapter is a placeholder. Bind a real RN audio recorder implementation in the app.',
    );
  }

  async release(): Promise<void> {
    throw new Error(
      'RNRecorderAdapter is a placeholder. Bind a real RN audio recorder implementation in the app.',
    );
  }
}
