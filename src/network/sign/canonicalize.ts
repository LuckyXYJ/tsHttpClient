import type { SignFieldPolicy } from '../types/token';
import { isPlainObject } from '../utils/isPlainObject';
import { shouldIncludeField } from '../utils/signPolicy';

function stableStringify(value: unknown): string {
  if (value === undefined) {
    return '';
  }

  if (value === null) {
    return 'null';
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }

  if (isPlainObject(value)) {
    const entries = Object.entries(value)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([keyA], [keyB]) => keyA.localeCompare(keyB));

    return `{${entries
      .map(([key, entryValue]) => `${key}:${stableStringify(entryValue)}`)
      .join(',')}}`;
  }

  return String(value);
}

export function canonicalizeRecord(
  input?: Record<string, unknown>,
  whitelist?: string[],
  policy?: SignFieldPolicy,
): string[] {
  if (!input) {
    return [];
  }

  const entries = Object.entries(input)
    .filter(
      ([key, value]) =>
        value !== undefined && shouldIncludeField(key, whitelist, policy),
    )
    .sort(([keyA], [keyB]) => keyA.localeCompare(keyB));

  return entries.map(([key, value]) => `${key}=${stableStringify(value)}`);
}

export function canonicalizeRequest(input: {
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
}): string {
  const headerLines = canonicalizeRecord(
    input.headers,
    input.signHeaders,
    input.headerPolicy,
  );
  const paramLines = canonicalizeRecord(
    input.params,
    input.signParams,
    input.paramPolicy,
  );
  const bodyLines =
    isPlainObject(input.data) && input.data
      ? canonicalizeRecord(input.data, input.signBodyFields, input.bodyPolicy)
      : input.data === undefined
        ? []
        : [`body=${stableStringify(input.data)}`];

  return [
    `method=${input.method.toUpperCase()}`,
    `path=${input.path}`,
    ...headerLines,
    ...paramLines,
    ...bodyLines,
  ].join('&');
}
