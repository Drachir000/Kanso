/*
 * Addresses of servers that the reader runs or knows, such as one for translations or Jellyfin.
 */

/**
 * An address as people type it, such as `192.168.178.20:5000/`, without a slash at the end. Null if
 * it is none, and if it contains a password, which would end up in places where nobody expects it.
 */
export function parseServerUrl(typed: string): string | null {
  const text = typed.trim();
  if (text === '') return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** Whether anybody in the same network could read along. Not on this device itself. */
export function isUnencrypted(serverUrl: string): boolean {
  return /^http:\/\/(?!(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$))/i.test(serverUrl);
}
