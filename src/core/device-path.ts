import { naturalCompare } from './natural-sort';
import type { StorageKind } from './types';

/*
 * Files of the device that do not belong to Kanso. A path is either a real one, such as
 * `/storage/emulated/0/Books/a.epub`, or an address that Android gave out for a picked file.
 */

/** Files that may be a book. What they really are is decided by their content. */
export const BOOK_EXTENSIONS = ['epub', 'cbz', 'cbr', 'cb7', 'mobi', 'azw3', 'fb2'] as const;

export type DeviceStorageKind = Extract<StorageKind, 'external' | 'saf_uri'>;

export const storageKindOf = (path: string): DeviceStorageKind =>
  path.startsWith('content:') ? 'saf_uri' : 'external';

/** Kanso may only delete what it has written itself. */
export const isOwnFile = (kind: StorageKind): boolean => kind === 'internal' || kind === 'opfs';

/** In lower case, without a dot. Empty if there is none. */
export const extensionOf = (name: string): string =>
  /[^.]\.([a-z\d]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

export const isBookFilename = (name: string): boolean =>
  (BOOK_EXTENSIONS as readonly string[]).includes(extensionOf(name));

/** Folders first, then by name with `2` before `10`. */
export function sortEntries<T extends { name: string; isDirectory: boolean }>(
  entries: readonly T[],
): T[] {
  return [...entries].sort(
    (a, b) => Number(b.isDirectory) - Number(a.isDirectory) || naturalCompare(a.name, b.name),
  );
}

/** For use in an address, where `#`, `?` and `%` have a meaning of their own. */
export const encodePath = (path: string): string =>
  path.split('/').map(encodeURIComponent).join('/');

/**
 * What a file of the device is called, judging by its path. Null if the address of a picked file
 * does not tell.
 */
export function deviceFilename(path: string): string | null {
  const plain = storageKindOf(path) === 'saf_uri' ? decode(path) : path;
  const name = plain.split(/[/:]/).at(-1) ?? '';
  return isBookFilename(name) ? name : null;
}

function decode(address: string): string {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}
