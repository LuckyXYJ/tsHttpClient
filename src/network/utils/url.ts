export function joinURL(baseURL: string | undefined, url: string): string {
  if (!baseURL) {
    return url;
  }

  if (/^https?:\/\//i.test(url)) {
    return url;
  }

  const normalizedBase = baseURL.endsWith('/')
    ? baseURL.slice(0, -1)
    : baseURL;
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;

  return `${normalizedBase}${normalizedPath}`;
}

export function extractPathname(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    const queryIndex = url.indexOf('?');
    return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  }
}
