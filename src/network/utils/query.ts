import { isPlainObject } from './isPlainObject';

function stringifyPrimitive(value: unknown): string {
  if (value === null) {
    return 'null';
  }

  return String(value);
}

function appendValue(
  parts: string[],
  key: string,
  value: unknown,
): void {
  if (value === undefined) {
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => appendValue(parts, key, item));
    return;
  }

  if (isPlainObject(value)) {
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(JSON.stringify(value))}`);
    return;
  }

  parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(stringifyPrimitive(value))}`);
}

export function stringifyQuery(
  params?: Record<string, unknown>,
): string {
  if (!params) {
    return '';
  }

  const parts: string[] = [];
  const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b));

  for (const [key, value] of entries) {
    appendValue(parts, key, value);
  }

  return parts.join('&');
}
