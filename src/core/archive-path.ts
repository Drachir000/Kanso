/**
 * Turns the name of a file in an archive into a path like `ch1/page 2.png`.
 *
 * Old programs saved names in the encoding of their system without saying which. Shift_JIS is a good
 * guess for manga. If it is wrong, some letters are, but digits, dots and slashes always survive, so
 * the order of the pages stays right.
 */
export function decodeEntryName(name: Uint8Array): string {
  for (const encoding of ['utf-8', 'shift_jis']) {
    try {
      return normalizeEntryPath(new TextDecoder(encoding, { fatal: true }).decode(name));
    } catch {
      // Not this one.
    }
  }
  return normalizeEntryPath(Array.from(name, (byte) => String.fromCharCode(byte)).join(''));
}

/** Some programs write backslashes, or start every path with `./`. */
export const normalizeEntryPath = (path: string): string =>
  path.replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '');
