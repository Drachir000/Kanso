/**
 * Normalises a path inside Kanso's private storage to `a/b/c.ext`.
 * Rejects anything that could point outside of it.
 */
export function normalizeAppPath(path: string): string {
  const unified = path.replaceAll('\\', '/');
  if (unified.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(unified)) {
    throw new Error(`App file paths must be relative: ${path}`);
  }

  const segments = unified.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0) throw new Error('App file path is empty');
  if (segments.includes('..') || path.includes('\0')) {
    throw new Error(`App file path leaves the app folder: ${path}`);
  }
  return segments.join('/');
}
