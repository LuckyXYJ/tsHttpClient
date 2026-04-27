import type { SignInput, SignResult, Signer, SignerOptions } from '../types/token';
import { canonicalizeRequest } from './canonicalize';

function defaultNonceFactory(): string {
  const runtimeCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;

  if (typeof runtimeCrypto?.randomUUID === 'function') {
    return runtimeCrypto.randomUUID().replace(/-/g, '');
  }

  return `${Date.now()}${Math.random().toString(16).slice(2)}`;
}

function defaultTimestampFactory(): string {
  return Math.floor(Date.now() / 1000).toString();
}

export class DefaultSigner implements Signer {
  private readonly options: SignerOptions;

  constructor(options: SignerOptions) {
    this.options = options;
  }

  async sign(input: SignInput): Promise<SignResult> {
    const timestamp = this.options.timestampFactory?.() ?? defaultTimestampFactory();
    const nonce = this.options.nonceFactory?.() ?? defaultNonceFactory();
    const headers = {
      ...input.headers,
      'X-Timestamp': input.headers['X-Timestamp'] ?? timestamp,
      'X-Nonce': input.headers['X-Nonce'] ?? nonce,
    };
    const canonical = canonicalizeRequest({
      method: input.method,
      path: input.path,
      headers,
      params: input.params,
      data: input.data,
      signHeaders: input.signHeaders ?? this.options.defaultSignHeaders,
      signParams: input.signParams ?? this.options.defaultSignParams,
      signBodyFields: input.signBodyFields ?? this.options.defaultSignBodyFields,
      headerPolicy: input.headerPolicy ?? this.options.defaultHeaderPolicy,
      paramPolicy: input.paramPolicy ?? this.options.defaultParamPolicy,
      bodyPolicy: input.bodyPolicy ?? this.options.defaultBodyPolicy,
    });
    const secret = input.secret ?? this.options.secret ?? '';

    const sign =
      this.options.algorithm === 'HMAC-SHA256'
        ? await this.options.digestProvider.hmacSHA256(canonical, secret)
        : await this.options.digestProvider.sha256(`${canonical}${secret}`);

    return {
      sign,
      timestamp: headers['X-Timestamp'],
      nonce: headers['X-Nonce'],
      canonical,
    };
  }
}
