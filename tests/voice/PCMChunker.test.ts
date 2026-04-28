import { PCMChunker } from '../../src/voice/encoder/PCMChunker';

describe('PCMChunker', () => {
  it('should split PCM data into fixed duration chunks', () => {
    const chunker = new PCMChunker({
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      chunkDurationMs: 100,
    });

    const bytes = new Uint8Array(3200).buffer;
    const chunks = chunker.push(bytes);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.byteLength).toBe(3200);
    expect(chunks[0]?.durationMs).toBe(100);
  });

  it('should buffer partial chunks and flush remainder', () => {
    const chunker = new PCMChunker({
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      chunkDurationMs: 100,
    });

    expect(chunker.push(new Uint8Array(1600).buffer)).toEqual([]);
    const remainder = chunker.flush();

    expect(remainder).toHaveLength(1);
    expect(remainder[0]?.byteLength).toBe(1600);
  });
});
