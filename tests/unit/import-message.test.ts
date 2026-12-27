import { describe, expect, it } from 'vitest';
import type { ImportFailure, ImportResult, LibraryBook } from '@/services/library-service';
import { describeImport } from '@/store/import-message';

const ok = (status: 'imported' | 'duplicate', title = 'Emma'): ImportResult => ({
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
    [[failed('a.cbz', 'comic')], '“a.cbz” is a comic archive, which Kanso can’t open.'],
    [[ok('imported'), ok('imported')], 'Added 2 books.'],
    [
      [ok('imported'), ok('duplicate'), failed('a.epub'), failed('b.txt', 'unsupported')],
      'Added 1 book. 1 was already in your library. Couldn’t add a.epub, b.txt.',
    ],
    [[ok('duplicate'), ok('duplicate')], '2 were already in your library.'],
  ])('%#: %s', (results, message) => {
    expect(describeImport(results)).toBe(message);
  });
});
