import type { SignFieldPolicy } from '../types/token';

function matchesPrefix(key: string, prefixes: string[] | undefined): boolean {
  if (!prefixes || prefixes.length === 0) {
    return false;
  }

  return prefixes.some((prefix) => key.startsWith(prefix));
}

export function shouldIncludeField(
  key: string,
  whitelist?: string[],
  policy?: SignFieldPolicy,
): boolean {
  if (whitelist && whitelist.length > 0) {
    return whitelist.includes(key);
  }

  const mode = policy?.mode ?? 'all';

  if (mode === 'all') {
    return true;
  }

  const fields = policy?.fields ?? [];
  const matchedField = fields.includes(key);
  const matchedPrefix = matchesPrefix(key, policy?.prefixes);

  if (mode === 'whitelist') {
    return matchedField || matchedPrefix;
  }

  return !(matchedField || matchedPrefix);
}
