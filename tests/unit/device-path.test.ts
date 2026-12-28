import { describe, expect, it } from 'vitest';
import {
  encodePath,
  extensionOf,
  isBookFilename,
  isOwnFile,
  sortEntries,
  storageKindOf,
} from '@/core/device-path';

describe('files of the device', () => {
  it('knows which ones may be books', () => {
    expect(['a.epub', 'B.CBZ', 'c.d.cb7', 'a.azw3'].every(isBookFilename)).toBe(true);
    expect(['a.zip', 'epub', '.epub', 'a.epub.part', ''].some(isBookFilename)).toBe(false);
    expect(extensionOf('Slime Vol. 3.CBR')).toBe('cbr');
  });

  it('tells paths from the addresses of picked files', () => {
    expect(storageKindOf('/storage/emulated/0/Books/a.epub')).toBe('external');
    expect(storageKindOf('content://com.android.externalstorage.documents/tree/x')).toBe('saf_uri');
  });

  it('only counts copies of Kanso as its own', () => {
    expect((['internal', 'opfs', 'external', 'saf_uri'] as const).filter(isOwnFile)).toEqual([
      'internal',
      'opfs',
    ]);
  });

  it('puts folders first, and volume 2 before volume 10', () => {
    const entry = (name: string, isDirectory = false) => ({ name, isDirectory });
    const entries = [
      entry('Vol. 10.cbz'),
      entry('Manga', true),
      entry('Vol. 2.cbz'),
      entry('Books', true),
    ];
    expect(sortEntries(entries).map(({ name }) => name)).toEqual([
      'Books',
      'Manga',
      'Vol. 2.cbz',
      'Vol. 10.cbz',
    ]);
  });

  it('encodes what would end an address early', () => {
    const path = '/storage/emulated/0/Manga #3/100%? 港.cbz';
    const { pathname, hash, search } = new URL(`http://localhost${encodePath(path)}`);
    expect(decodeURIComponent(pathname)).toBe(path);
    expect([hash, search]).toEqual(['', '']);
  });
});
