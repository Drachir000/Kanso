import { describe, expect, it } from 'vitest';
import type { ImportFailure, ImportResult, LibraryBook } from '@/services/library-service';
import { describeImport } from '@/store/import-message';

const ok = (status: 'imported' | 'duplicate' | 'reconnected', title = 'Emma'): ImportResult => ({
  status,
  book: { title } as LibraryBook,
});
const failed = (filename: string, reason: ImportFailure = 'damaged'): ImportResult => ({
  status: 'failed',
  filename,
  reason,
});

describe('describeImport', () => {
  it.each([
    [[ok('imported')], 'Added “Emma”.'],
    [[ok('duplicate')], '“Emma” is already in your library.'],
    [[failed('a.epub')], '“a.epub” is damaged and can’t be opened.'],
    [[failed('a.txt', 'unsupported')], '“a.txt” isn’t a book or comic Kanso can open.'],
    [
      [failed('a.cbr', 'encrypted')],
      '“a.cbr” is protected with a password, so Kanso can’t open it.',
    ],
    [[failed('a.cbz', 'no-pages')], '“a.cbz” doesn’t contain any images.'],
    [[failed('a.cb7', 'too-large')], '“a.cb7” is too large to open on this device.'],
    [[failed('a.cbz', 'unreadable')], '“a.cbz” couldn’t be read. Try again.'],
    [[ok('imported'), ok('imported')], 'Added 2 books.'],
    [
      [ok('imported'), ok('duplicate'), failed('a.epub'), failed('b.txt', 'unsupported')],
      'Added 1 book. 1 was already in your library. Couldn’t add a.epub, b.txt.',
    ],
    [[ok('duplicate'), ok('duplicate')], '2 were already in your library.'],
    [[ok('reconnected')], 'Found “Emma” again. You can go on where you left off.'],
    [[ok('imported'), ok('reconnected')], 'Added 1 book. Found 1 book again.'],
  ])('%#: %s', (results, message) => {
    expect(describeImport(results)).toBe(message);
  });
});
