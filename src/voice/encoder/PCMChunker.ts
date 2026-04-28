import type { VoiceChunk } from '../types/voice';

export class PCMChunker {
  private readonly chunkSizeBytes: number;
  private readonly chunkDurationMs: number;
  private readonly bytesPerMillisecond: number;
  private buffer = new Uint8Array(0);
  private index = 0;

  constructor(options: {
    sampleRate: number;
    channels: number;
    bitsPerSample: number;
    chunkDurationMs: number;
  }) {
    this.chunkDurationMs = options.chunkDurationMs;
    const bytesPerSample = options.bitsPerSample / 8;
    this.bytesPerMillisecond =
      (options.sampleRate * options.channels * bytesPerSample) / 1000;
    this.chunkSizeBytes = Math.max(
      1,
      Math.round(this.bytesPerMillisecond * options.chunkDurationMs),
    );
  }

  push(bytes: ArrayBuffer): VoiceChunk[] {
    const incoming = new Uint8Array(bytes);
    const merged = new Uint8Array(this.buffer.length + incoming.length);
    merged.set(this.buffer);
    merged.set(incoming, this.buffer.length);
    this.buffer = merged;

    const chunks: VoiceChunk[] = [];

    while (this.buffer.length >= this.chunkSizeBytes) {
      const next = this.buffer.slice(0, this.chunkSizeBytes);
      this.buffer = this.buffer.slice(this.chunkSizeBytes);
      chunks.push(this.buildChunk(next.buffer));
    }

    return chunks;
  }

  flush(): VoiceChunk[] {
    if (this.buffer.length === 0) {
      return [];
    }

    const remainder = this.buffer;
    this.buffer = new Uint8Array(0);
    return [this.buildChunk(remainder.buffer)];
  }

  reset(): void {
    this.buffer = new Uint8Array(0);
    this.index = 0;
  }

  private buildChunk(bytes: ArrayBuffer): VoiceChunk {
    const view = new Uint8Array(bytes);
    const durationMs = Math.max(
      1,
      Math.round(view.byteLength / this.bytesPerMillisecond),
    );

    return {
      index: this.index++,
      bytes,
      byteLength: view.byteLength,
      durationMs,
      timestamp: Date.now(),
    };
  }
}
