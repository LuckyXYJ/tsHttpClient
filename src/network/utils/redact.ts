function redactValue(value: string): string {
  if (value.length <= 8) {
    return '***';
  }

  return `${value.slice(0, 3)}***${value.slice(-3)}`;
}

function shouldRedact(key: string, targets: string[] | undefined): boolean {
  if (!targets || targets.length === 0) {
    return false;
  }

  return targets.includes(key);
}

export function redactRecord(
  input: Record<string, unknown> | undefined,
  targets: string[] | undefined,
): Record<string, unknown> | undefined {
  if (!input) {
    return undefined;
  }

  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => {
      if (!shouldRedact(key, targets)) {
        return [key, value];
      }

      return [key, typeof value === 'string' ? redactValue(value) : '***'];
    }),
  );
}
