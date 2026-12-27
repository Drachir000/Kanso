import { createHash } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import {
  deleteBook,
  getBookById,
  importBookFiles,
  listBooks,
  loadBookBytes,
  loadCoverObjectUrl,
  saveWritingMode,
  type ImportResult,
  type LibraryBook,
} from '@/services/library-service';
import { createSyntheticEpub, type SyntheticEpubOptions } from '../fixtures/synthetic-epub';
import { createZip } from '../fixtures/zip';
import { installDomParsing } from '../helpers/dom-parsing';
import { countRows } from '../helpers/fixtures';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let db: MemoryDatabase;
let adapters: TestAdapters;

beforeAll(installDomParsing);

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
});

afterEach(() => db.close());

const small = (options: SyntheticEpubOptions = {}) =>
  createSyntheticEpub({ chapters: 2, paragraphsPerChapter: 2, ...options });

function imported(result: ImportResult | undefined): LibraryBook {
  if (result?.status !== 'imported') throw new Error(`Not imported: ${JSON.stringify(result)}`);
  return result.book;
}

describe('importing', () => {
  it('stores metadata, the original file and the original cover', async () => {
    const { bytes, cover } = small({ title: 'The Lamp', author: 'Ada Example', language: 'en-GB' });
    const [result] = await importBookFiles([{ name: 'lamp.epub', bytes }]);

    const book = imported(result);
    expect(book).toMatchObject({
      title: 'The Lamp',
      sortTitle: 'lamp',
      author: 'Ada Example',
      language: 'en-GB',
      format: 'epub',
      storageKind: 'opfs',
      writingMode: 'auto',
      readStatus: 'unread',
      lastOpenedAt: null,
      percent: 0,
      fileSize: bytes.length,
      fileHash: createHash('sha256').update(bytes).digest('hex'),
      filePath: `books/${book.id}.epub`,
      coverPath: `covers/${book.id}.png`,
    });
    expect(await getBookById(book.id)).toEqual(book);
    expect(await listBooks()).toEqual([book]);
    expect(await loadBookBytes(book)).toEqual(bytes);
    expect(adapters.fileSystem.files.get(book.coverPath ?? '')).toEqual(cover);
  });

  it('reads EPUB 2 files, including their cover', async () => {
    const { bytes, cover } = small({ version: 2 });
    const book = imported((await importBookFiles([{ name: 'old.epub', bytes }]))[0]);
    expect(book.title).toBe('The Quiet Harbour');
    expect(adapters.fileSystem.files.get(book.coverPath ?? '')).toEqual(cover);
  });

  it('accepts books without cover, author or title', async () => {
    const { bytes } = small({ cover: false, title: '', author: '' });
    const book = imported((await importBookFiles([{ name: 'My_Notes.epub', bytes }]))[0]);
    expect(book).toMatchObject({ title: 'My Notes', author: '', coverPath: null });
    expect(await loadCoverObjectUrl(book)).toBeNull();
  });

  it('marks files on Android as internal', async () => {
    adapters.nativeHooks.isNativeAndroid = () => true;
    const [result] = await importBookFiles([{ name: 'a.epub', bytes: small().bytes }]);
    expect(imported(result).storageKind).toBe('internal');
  });

  it('recognises the same file again, also within one pick and under another name', async () => {
    const { bytes } = small();
    const results = await importBookFiles([
      { name: 'a.epub', bytes },
      { name: 'copy of a.epub', bytes },
    ]);
    const book = imported(results[0]);
    expect(results[1]).toEqual({ status: 'duplicate', book });
    expect(await importBookFiles([{ name: 'a.epub', bytes }])).toEqual([
      { status: 'duplicate', book },
    ]);
    expect(await countRows(db, 'books')).toBe(1);
    expect(adapters.fileSystem.files.size).toBe(2);
  });

  it('skips files it cannot open and still imports the others', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const page = createZip([{ name: '1.png', data: 'x' }]);
    const results = await importBookFiles([
      { name: 'manga.cbz', bytes: page },
      { name: 'notes.txt', bytes: new TextEncoder().encode('hello') },
      { name: 'not-a-book.epub', bytes: page },
      { name: 'cut-off.epub', bytes: small().bytes.slice(0, 200) },
      { name: 'good.epub', bytes: small().bytes },
    ]);
    expect(results.map((result) => ('reason' in result ? result.reason : result.status))).toEqual([
      'comic',
      'unsupported',
      'damaged',
      'damaged',
      'imported',
    ]);
    expect(await countRows(db, 'books')).toBe(1);
  });

  it('leaves no files behind when the book cannot be saved', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));
    expect(await importBookFiles([{ name: 'a.epub', bytes: small().bytes }])).toEqual([
      { status: 'failed', filename: 'a.epub', reason: 'not-saved' },
    ]);
    expect(adapters.fileSystem.files.size).toBe(0);
    expect(logged).toHaveBeenCalled();
  });
});

describe('library', () => {
  it('lists the newest book first', async () => {
    const now = vi.spyOn(Date, 'now');
    for (const [index, title] of ['First', 'Second'].entries()) {
      now.mockReturnValue(1000 + index);
      await importBookFiles([{ name: 'a.epub', bytes: small({ title }).bytes }]);
    }
    expect((await listBooks()).map((book) => book.title)).toEqual(['Second', 'First']);
  });

  it('creates a cover URL of the right type', async () => {
    const [result] = await importBookFiles([{ name: 'a.epub', bytes: small().bytes }]);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cover');
    expect(await loadCoverObjectUrl(imported(result))).toBe('blob:cover');
    expect((create.mock.calls[0]?.[0] as Blob).type).toBe('image/png');
  });

  it('remembers the writing mode of single books', async () => {
    const files = [small({ title: 'One' }), small({ title: 'Two', direction: 'rtl' })];
    const results = await importBookFiles(
      files.map(({ bytes }, index) => ({ name: `${index}.epub`, bytes })),
    );
    const [one, two] = results.map(imported);
    if (!one || !two) throw new Error('Not imported');
    // Not what the book declares, so better detection later also helps books from before.
    expect([one.writingMode, two.writingMode]).toEqual(['auto', 'auto']);

    const execute = vi.spyOn(db, 'execute');
    for (const mode of ['vertical-rl', 'rtl', 'ltr'] as const) {
      await saveWritingMode(one.id, mode);
      expect(await getBookById(one.id)).toEqual({ ...one, writingMode: mode });
    }
    expect(execute).toHaveBeenCalledTimes(3);
    expect(await getBookById(two.id)).toEqual(two);
    await saveWritingMode(one.id, 'auto');
    expect(await getBookById(one.id)).toEqual(one);
    await expect(saveWritingMode(one.id, 'sideways' as 'auto')).rejects.toThrow();
  });

  it('deletes the row, the reading position and both files, and nothing else', async () => {
    const results = await importBookFiles([
      { name: 'a.epub', bytes: small().bytes },
      { name: 'b.epub', bytes: small({ title: 'Other' }).bytes },
    ]);
    const [book, other] = results.map(imported);
    if (!book || !other) throw new Error('Expected two books');
    await db.execute('INSERT INTO progress (book_id, updated_at) VALUES (?, 1)', [book.id]);

    await deleteBook(book.id);
    expect(await getBookById(book.id)).toBeNull();
    expect(await listBooks()).toEqual([other]);
    expect(await countRows(db, 'progress')).toBe(0);
    expect([...adapters.fileSystem.files.keys()]).toEqual([other.filePath, other.coverPath]);
    await expect(deleteBook(book.id)).resolves.toBeUndefined();
  });

  it('removes a book from the library even if its files cannot be deleted', async () => {
    const [result] = await importBookFiles([{ name: 'a.epub', bytes: small().bytes }]);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(adapters.fileSystem, 'deleteAppFile').mockRejectedValue(new Error('locked'));
    await deleteBook(imported(result).id);
    expect(await listBooks()).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
