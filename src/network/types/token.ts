export interface TokenBundle {
  token: string;
  refreshToken?: string;
  expireAt?: number;
}

export interface NativeAuthBridge {
  refreshToken(): Promise<TokenBundle>;
}

export type SignFieldMode = 'all' | 'whitelist' | 'blacklist';

export interface SignFieldPolicy {
  mode?: SignFieldMode;
  fields?: string[];
  prefixes?: string[];
}

export interface SignInput {
  method: string;
  path: string;
  headers: Record<string, string>;
  params?: Record<string, unknown>;
  data?: unknown;
  signHeaders?: string[];
  signParams?: string[];
  signBodyFields?: string[];
  headerPolicy?: SignFieldPolicy;
  paramPolicy?: SignFieldPolicy;
  bodyPolicy?: SignFieldPolicy;
  secret?: string;
}

export interface SignResult {
  sign: string;
  timestamp: string;
  nonce: string;
  canonical: string;
}

export interface DigestProvider {
  sha256(content: string): Promise<string> | string;
  hmacSHA256(content: string, secret: string): Promise<string> | string;
}

export interface SignerOptions {
  algorithm: 'HMAC-SHA256' | 'SHA256';
  digestProvider: DigestProvider;
  defaultSignHeaders?: string[];
  defaultSignParams?: string[];
  defaultSignBodyFields?: string[];
  defaultHeaderPolicy?: SignFieldPolicy;
  defaultParamPolicy?: SignFieldPolicy;
  defaultBodyPolicy?: SignFieldPolicy;
  secret?: string;
  nonceFactory?: () => string;
  timestampFactory?: () => string;
}

export interface Signer {
  sign(input: SignInput): Promise<SignResult>;
}
