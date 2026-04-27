export function mergeHeaders(
  ...headersList: Array<Record<string, string> | undefined>
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const headers of headersList) {
    if (!headers) {
      continue;
    }

    for (const [key, value] of Object.entries(headers)) {
      result[key] = value;
    }
  }

  return result;
}
