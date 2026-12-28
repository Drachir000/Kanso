import { createHash } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import {
  deleteBook,
  findFileProblem,
  getBookById,
  importBookFiles,
  listBooks,
  loadBookBytes,
  loadCoverObjectUrl,
  saveWritingMode,
  toBookFile,
  type BookFile,
  type ImportResult,
  type LibraryBook,
} from '@/services/library-service';
import { createRar } from '../fixtures/rar';
import { ENCRYPTED_7Z, SOLID_7Z } from '../fixtures/seven-zip';
import { comicPage, createCbz, LANTERN_INFO } from '../fixtures/synthetic-comic';
import { createSyntheticEpub, type SyntheticEpubOptions } from '../fixtures/synthetic-epub';
import { createZip } from '../fixtures/zip';
import { installDomParsing } from '../helpers/dom-parsing';
import { countRows } from '../helpers/fixtures';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';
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
  vi.stubGlobal('Worker', InThreadArchiveWorker);
});

afterEach(() => db.close());

const small = (options: SyntheticEpubOptions = {}) =>
  createSyntheticEpub({ chapters: 2, paragraphsPerChapter: 2, ...options });

const file = (name: string, bytes: Uint8Array): BookFile => ({
  name,
  read: () => Promise.resolve(bytes),
});

const page = { path: '1.png', data: comicPage(1) };

function imported(result: ImportResult | undefined): LibraryBook {
  if (result?.status !== 'imported') throw new Error(`Not imported: ${JSON.stringify(result)}`);
  return result.book;
}

describe('importing', () => {
  it('stores metadata, the original file and the original cover', async () => {
    const { bytes, cover } = small({ title: 'The Lamp', author: 'Ada Example', language: 'en-GB' });
    const [result] = await importBookFiles([file('lamp.epub', bytes)]);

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
    const book = imported((await importBookFiles([file('old.epub', bytes)]))[0]);
    expect(book.title).toBe('The Quiet Harbour');
    expect(adapters.fileSystem.files.get(book.coverPath ?? '')).toEqual(cover);
  });

  it('accepts books without cover, author or title', async () => {
    const { bytes } = small({ cover: false, title: '', author: '' });
    const book = imported((await importBookFiles([file('My_Notes.epub', bytes)]))[0]);
    expect(book).toMatchObject({ title: 'My Notes', author: '', coverPath: null });
    expect(await loadCoverObjectUrl(book)).toBeNull();
  });

  it('marks files on Android as internal', async () => {
    adapters.nativeHooks.isNativeAndroid = () => true;
    const [result] = await importBookFiles([file('a.epub', small().bytes)]);
    expect(imported(result).storageKind).toBe('internal');
  });

  it('recognises the same file again, also within one pick and under another name', async () => {
    const { bytes } = small();
    const results = await importBookFiles([file('a.epub', bytes), file('copy of a.epub', bytes)]);
    const book = imported(results[0]);
    expect(results[1]).toEqual({ status: 'duplicate', book });
    expect(await importBookFiles([file('a.epub', bytes)])).toEqual([{ status: 'duplicate', book }]);
    expect(await countRows(db, 'books')).toBe(1);
    expect(adapters.fileSystem.files.size).toBe(2);
  });

  it('skips files it cannot open and still imports the others', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const page = createZip([{ name: '1.png', data: 'x' }]);
    const results = await importBookFiles([
      file('manga.cbz', page),
      file('notes.txt', new TextEncoder().encode('hello')),
      file('not-a-book.epub', page),
      file('cut-off.epub', small().bytes.slice(0, 200)),
      file('good.epub', small().bytes),
    ]);
    expect(results.map((result) => ('reason' in result ? result.reason : result.status))).toEqual([
      'no-pages',
      'unsupported',
      // Neither the content of an EPUB nor of a comic, whatever its name says.
      'no-pages',
      'damaged',
      'imported',
    ]);
    expect(await countRows(db, 'books')).toBe(1);
  });

  it('leaves no files behind when the book cannot be saved', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));
    expect(await importBookFiles([file('a.epub', small().bytes)])).toEqual([
      { status: 'failed', filename: 'a.epub', reason: 'not-saved' },
    ]);
    expect(adapters.fileSystem.files.size).toBe(0);
    expect(logged).toHaveBeenCalled();
  });
});

describe('importing comics', () => {
  beforeEach(() => vi.spyOn(console, 'info').mockImplementation(() => undefined));

  it('stores what ComicInfo.xml says, the marked cover and the original file', async () => {
    const bytes = createCbz({ ...LANTERN_INFO, frontCover: 2 });
    const book = imported((await importBookFiles([file('lantern.cbz', bytes)]))[0]);

    expect(book).toMatchObject({
      title: 'The Paper Lantern',
      sortTitle: 'the paper lantern',
      author: 'Mio Kanda, Ren Abe',
      language: 'ja',
      format: 'cbz',
      pageCount: 4,
      storageKind: 'opfs',
      // The direction in ComicInfo.xml is only a hint, which must not look like a choice.
      writingMode: 'auto',
      readStatus: 'unread',
      lastOpenedAt: null,
      percent: 0,
      fileSize: bytes.length,
      fileHash: createHash('sha256').update(bytes).digest('hex'),
      filePath: `books/${book.id}.cbz`,
      coverPath: `covers/${book.id}.png`,
    });
    expect(await getBookById(book.id)).toEqual(book);
    expect(await loadBookBytes(book)).toEqual(createCbz({ ...LANTERN_INFO, frontCover: 2 }));
    expect(adapters.fileSystem.files.get(book.coverPath ?? '')).toEqual(comicPage(3));
  });

  it('goes by the content of an archive, not by its name', async () => {
    const results = await importBookFiles([
      file('misnamed.cbr', createCbz(null)),
      file('River_Letters.cbz', createRar([page], { format: 'rar5' })),
      file('Night Train.epub', createRar([page], { format: 'rar4', isSolid: true })),
      file('orchard.zip', SOLID_7Z.bytes),
    ]);
    expect(
      results
        .map(imported)
        .map(({ title, format, filePath, pageCount }) => [
          title,
          format,
          filePath.slice(-4),
          pageCount,
        ]),
    ).toEqual([
      ['misnamed', 'cbz', '.cbz', 4],
      ['River Letters', 'cbr', '.cbr', 1],
      ['Night Train', 'cbr', '.cbr', 1],
      ['The Glass Orchard', 'cb7', '.cb7', 4],
    ]);
  });

  it('recognises the same comic again and deletes it with its cover', async () => {
    const [first, second] = await importBookFiles([
      file('a.cbz', createCbz()),
      file('b.cbr', createCbz()),
    ]);
    const book = imported(first);
    expect(second).toEqual({ status: 'duplicate', book });
    expect(adapters.fileSystem.files.size).toBe(2);

    await deleteBook(book.id);
    expect(await listBooks()).toEqual([]);
    expect(adapters.fileSystem.files.size).toBe(0);
    imported((await importBookFiles([file('a.cbz', createCbz())]))[0]);
  });

  it('says why a comic cannot be opened, and stores nothing of it', async () => {
    const results = await importBookFiles([
      file('a.cb7', ENCRYPTED_7Z),
      file('b.cbz', createZip([{ name: 'fake.jpg', data: 'text' }])),
      file('c.cbr', createRar([page], { format: 'rar5' }).slice(0, -20)),
      { name: 'd.cbz', read: () => Promise.reject(new DOMException('gone', 'NotFoundError')) },
      { name: 'e.cbz', read: () => Promise.reject(new RangeError('Array buffer allocation')) },
    ]);
    expect(results).toEqual(
      ['encrypted', 'no-pages', 'damaged', 'unreadable', 'too-large'].map((reason, index) => ({
        status: 'failed',
        filename: ['a.cb7', 'b.cbz', 'c.cbr', 'd.cbz', 'e.cbz'][index],
        reason,
      })),
    );
    expect(await countRows(db, 'books')).toBe(0);
    expect(adapters.fileSystem.files.size).toBe(0);
  });

  it('leaves no files behind when the comic cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));
    expect(await importBookFiles([file('a.cbz', createCbz())])).toEqual([
      { status: 'failed', filename: 'a.cbz', reason: 'not-saved' },
    ]);
    expect(adapters.fileSystem.files.size).toBe(0);
  });

  it('loads the picked files one after another', async () => {
    const events: string[] = [];
    const watched = (name: string, bytes: Uint8Array): BookFile => ({
      name,
      read: () => {
        events.push(`read ${name}`);
        return Promise.resolve(bytes);
      },
    });
    const write = adapters.fileSystem.writeAppFile.bind(adapters.fileSystem);
    vi.spyOn(adapters.fileSystem, 'writeAppFile').mockImplementation((path, data) => {
      events.push(`write ${path.split('/')[0] ?? ''}`);
      return write(path, data);
    });
    await importBookFiles([watched('a.cbz', createCbz()), watched('b.cb7', SOLID_7Z.bytes)]);
    expect(events).toEqual([
      'read a.cbz',
      'write books',
      'write covers',
      'read b.cb7',
      'write books',
      'write covers',
    ]);
  });
});

describe('library', () => {
  it('lists the newest book first', async () => {
    const now = vi.spyOn(Date, 'now');
    for (const [index, title] of ['First', 'Second'].entries()) {
      now.mockReturnValue(1000 + index);
      await importBookFiles([file('a.epub', small({ title }).bytes)]);
    }
    expect((await listBooks()).map((book) => book.title)).toEqual(['Second', 'First']);
  });

  it('creates a cover URL of the right type', async () => {
    const [result] = await importBookFiles([file('a.epub', small().bytes)]);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cover');
    expect(await loadCoverObjectUrl(imported(result))).toBe('blob:cover');
    expect((create.mock.calls[0]?.[0] as Blob).type).toBe('image/png');
  });

  it('remembers the writing mode of single books', async () => {
    const files = [small({ title: 'One' }), small({ title: 'Two', direction: 'rtl' })];
    const results = await importBookFiles(
      files.map(({ bytes }, index) => file(`${index}.epub`, bytes)),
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
      file('a.epub', small().bytes),
      file('b.epub', small({ title: 'Other' }).bytes),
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
    const [result] = await importBookFiles([file('a.epub', small().bytes)]);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(adapters.fileSystem, 'deleteAppFile').mockRejectedValue(new Error('locked'));
    await deleteBook(imported(result).id);
    expect(await listBooks()).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(2);
  });
});

describe('files of the device', () => {
  const PATH = '/storage/emulated/0/Manga #3/100% Lantern.cbz';
  const onDevice = (path = PATH) => toBookFile({ name: path.split('/').at(-1) ?? '', path });
  /** Another app hands over a file that Kanso may only read for a moment. */
  const lent = (path: string): BookFile => ({ ...onDevice(path), staysAccessible: false });

  beforeEach(() => {
    adapters.nativeHooks.isNativeAndroid = () => true;
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    adapters.fileSystem.putOnDevice(PATH, createCbz());
  });

  it('stay where they are, and only the cover is stored', async () => {
    const write = vi.spyOn(adapters.fileSystem, 'writeAppFile');
    const book = imported((await importBookFiles([onDevice()]))[0]);
    expect(book).toMatchObject({
      filePath: PATH,
      storageKind: 'external',
      fileSize: createCbz().length,
      coverPath: `covers/${book.id}.png`,
      pageCount: 4,
    });
    expect(write).toHaveBeenCalledExactlyOnceWith(book.coverPath, comicPage(1));
    expect(await loadBookBytes(book)).toEqual(createCbz());
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cover');
    expect(await loadCoverObjectUrl(book)).toBe('blob:cover');
  });

  it('are NEVER deleted together with their book', async () => {
    adapters.fileSystem.putOnDevice('content://documents/a', small().bytes);
    const results = await importBookFiles([onDevice(), onDevice('content://documents/a')]);
    const remove = vi.spyOn(adapters.fileSystem, 'deleteAppFile');
    for (const book of results.map(imported)) {
      expect(['external', 'saf_uri']).toContain(book.storageKind);
      await deleteBook(book.id);
      expect(remove).toHaveBeenLastCalledWith(book.coverPath);
    }
    expect(remove).toHaveBeenCalledTimes(2);
    expect(await countRows(db, 'books')).toBe(0);
    expect(adapters.fileSystem.files.size).toBe(0);
    expect([...adapters.fileSystem.device.keys()]).toEqual([PATH, 'content://documents/a']);
  });

  it('leave nothing behind and stay untouched if the book cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));
    const remove = vi.spyOn(adapters.fileSystem, 'deleteAppFile');
    expect(await importBookFiles([onDevice()])).toMatchObject([{ reason: 'not-saved' }]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalledWith(PATH);
    expect(adapters.fileSystem.device.has(PATH)).toBe(true);
  });

  it('are copied without passing through the app if access to them ends soon', async () => {
    const uri = 'content://downloads/17';
    adapters.fileSystem.putOnDevice(uri, small().bytes);
    const copy = vi.spyOn(adapters.fileSystem, 'copyIntoAppFiles');
    const book = imported((await importBookFiles([lent(uri)]))[0]);
    expect(book).toMatchObject({ filePath: `books/${book.id}.epub`, storageKind: 'internal' });
    expect(copy).toHaveBeenCalledExactlyOnceWith(uri, book.filePath);

    adapters.fileSystem.device.delete(uri);
    expect(await loadBookBytes(book)).toEqual(small().bytes);
    await deleteBook(book.id);
    expect(adapters.fileSystem.files.size).toBe(0);
  });

  it('are opened again without reading them', async () => {
    const book = imported((await importBookFiles([onDevice()]))[0]);
    adapters.fileSystem.reads.length = 0;
    expect(await importBookFiles([onDevice()])).toEqual([{ status: 'duplicate', book }]);
    expect(adapters.fileSystem.reads).toEqual([]);
  });

  it('explain why they cannot be opened', async () => {
    const book = imported((await importBookFiles([onDevice()]))[0]);
    const problem = () => loadBookBytes(book).then(() => 'none', findFileProblem);
    expect(await problem()).toBe('none');
    adapters.fileSystem.locked.add('/storage/emulated/0');
    expect(await problem()).toBe('no-access');
    adapters.fileSystem.locked.clear();
    adapters.fileSystem.device.clear();
    expect(await problem()).toBe('missing');
    expect(findFileProblem(new Error('damaged'))).toBeNull();
  });

  it('belong to the same book as before if they were moved', async () => {
    const book = imported((await importBookFiles([onDevice()]))[0]);
    await db.execute('INSERT INTO progress (book_id, percent, updated_at) VALUES (?, 40, 1)', [
      book.id,
    ]);
    // As long as the file is there, a copy of it changes nothing.
    const moved = '/storage/emulated/0/Books/moved.cbz';
    adapters.fileSystem.putOnDevice(moved, createCbz());
    expect(await importBookFiles([onDevice(moved)])).toMatchObject([{ status: 'duplicate' }]);

    adapters.fileSystem.device.delete(PATH);
    const same = { ...book, percent: 40, filePath: moved };
    expect(await importBookFiles([onDevice(moved)])).toEqual([
      { status: 'reconnected', book: same },
    ]);
    expect(await getBookById(book.id)).toEqual(same);

    // Kanso may also have lost access. Then a file from the picker becomes a copy of its own.
    adapters.fileSystem.locked.add('/storage/emulated/0');
    adapters.fileSystem.putOnDevice('content://picked/1', createCbz());
    const [result] = await importBookFiles([lent('content://picked/1')]);
    expect(result).toMatchObject({
      status: 'reconnected',
      book: { id: book.id, filePath: `books/${book.id}.cbz`, storageKind: 'internal' },
    });
    expect(await loadBookBytes(await getBookById(book.id).then((b) => b ?? book))).toEqual(
      createCbz(),
    );
  });

  it('are copied in a browser', async () => {
    adapters.nativeHooks.isNativeAndroid = () => false;
    const book = imported((await importBookFiles([onDevice()]))[0]);
    expect(book).toMatchObject({ filePath: `books/${book.id}.cbz`, storageKind: 'opfs' });
    expect(adapters.fileSystem.files.get(book.filePath)).toEqual(createCbz());
  });
});
