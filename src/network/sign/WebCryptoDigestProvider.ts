import type { DigestProvider } from '../types/token';

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function encodeUtf8(input: string): Uint8Array {
  return new TextEncoder().encode(input);
}

function toArrayBufferView(input: Uint8Array): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(input.byteLength);
  const view = new Uint8Array(buffer);
  view.set(input);
  return view;
}

type MinimalSubtleCrypto = {
  digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer>;
  importKey(
    format: string,
    keyData: BufferSource,
    algorithm: unknown,
    extractable: boolean,
    keyUsages: string[],
  ): Promise<unknown>;
  sign(
    algorithm: string,
    key: unknown,
    data: BufferSource,
  ): Promise<ArrayBuffer>;
};

function getSubtleCrypto(): MinimalSubtleCrypto {
  const runtimeCrypto = (
    globalThis as { crypto?: { subtle?: MinimalSubtleCrypto } }
  ).crypto;
  const subtle = runtimeCrypto?.subtle;

  if (!subtle) {
    throw new Error(
      'Web Crypto subtle is not available. Inject a custom DigestProvider for this runtime.',
    );
  }

  return subtle;
}

export class WebCryptoDigestProvider implements DigestProvider {
  async sha256(content: string): Promise<string> {
    const subtle = getSubtleCrypto();
    const digest = await subtle.digest('SHA-256', toArrayBufferView(encodeUtf8(content)));
    return toHex(digest);
  }

  async hmacSHA256(content: string, secret: string): Promise<string> {
    const subtle = getSubtleCrypto();
    const key = await subtle.importKey(
      'raw',
      toArrayBufferView(encodeUtf8(secret)),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = await subtle.sign('HMAC', key, toArrayBufferView(encodeUtf8(content)));
    return toHex(signature);
  }
}
