import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import {
  addWatchedFolder,
  forgetPickedFolder,
  isInside,
  listWatchedFolders,
  removeWatchedFolder,
  scanAllWatchedFolders,
  scanWatchedFolder,
  type ScanOptions,
} from '@/services/folder-service';
import { bookIndexer } from '@/services/index-service';
import {
  deleteBook,
  importBookFiles,
  listBooks,
  toBookFile,
  type LibraryBook,
} from '@/services/library-service';
import { listSeries } from '@/services/series-service';
import { epub3Series } from '../fixtures/synthetic-epub';
import { installDomParsing } from '../helpers/dom-parsing';
import { countRows } from '../helpers/fixtures';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';
import { smallEpub } from '../helpers/library';
import { createTestAdapters, type MemoryFileSystem } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const BOOKS = '/storage/emulated/0/Books';

let db: MemoryDatabase;
let files: MemoryFileSystem;
let isAndroid = true;

beforeAll(installDomParsing);

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  const adapters = createTestAdapters(db);
  isAndroid = true;
  adapters.nativeHooks.isNativeAndroid = () => isAndroid;
  files = adapters.fileSystem;
  current.adapters = adapters;
  vi.stubGlobal('Worker', InThreadArchiveWorker);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

afterEach(() => db.close());

const put = (path: string, title: string, packageMetadata = '') =>
  files.putOnDevice(`${BOOKS}/${path}`, smallEpub({ title, packageMetadata }));
const titles = async () => (await listBooks()).map(({ title }) => title).toSorted();
const byTitle = async (title: string): Promise<LibraryBook> => {
  const book = (await listBooks()).find((other) => other.title === title);
  if (!book) throw new Error(`There is no book called ${title}`);
  return book;
};
const watch = () => addWatchedFolder(BOOKS, 'Books');
/** What a scan did, in one word per new file. */
const scan = async (options?: ScanOptions) => {
  const { results, ...rest } = await scanAllWatchedFolders(options);
  return { did: results.map(({ status }) => status), ...rest };
};

describe('watched folders', () => {
  it('are only added once', async () => {
    const folder = await watch();
    expect(folder).toMatchObject({ path: BOOKS, displayName: 'Books', lastScannedAt: null });
    expect(await addWatchedFolder(BOOKS, 'Again')).toEqual(folder);
    await addWatchedFolder('/storage/emulated/0/Archive', 'Archive');
    expect((await listWatchedFolders()).map(({ displayName }) => displayName)).toEqual([
      'Archive',
      'Books',
    ]);
    await removeWatchedFolder(folder.id);
    expect(await listWatchedFolders()).toHaveLength(1);
  });

  it('are searched with everything below, and their files stay where they are', async () => {
    put('Emma.epub', 'Emma');
    put('Slime/Vol. 2.epub', 'The Second', epub3Series('Slime', 2));
    put('Slime/More/Vol. 1.epub', 'The First', epub3Series('Slime', 1));
    files.putOnDevice(`${BOOKS}/notes.txt`, new Uint8Array(3));
    const { id } = await watch();

    const { results } = await scanWatchedFolder(id);
    expect(results.map(({ status }) => status)).toEqual(['imported', 'imported', 'imported']);
    expect(await byTitle('Emma')).toMatchObject({
      filePath: `${BOOKS}/Emma.epub`,
      storageKind: 'external',
    });
    expect((await listSeries())[0]?.volumes.map(({ title }) => title)).toEqual([
      'The First',
      'The Second',
    ]);
    // Only covers were written.
    expect([...files.files.keys()].every((path) => path.startsWith('covers/'))).toBe(true);
    const [folder] = await listWatchedFolders();
    expect(folder?.lastScannedAt).toBeGreaterThan(0);
  });

  it('are not read twice', async () => {
    put('Emma.epub', 'Emma');
    put('copy.epub', 'Emma');
    files.putOnDevice(`${BOOKS}/broken.epub`, new Uint8Array([80, 75, 3, 4]));
    await watch();
    expect((await scan()).did.toSorted()).toEqual(['duplicate', 'failed', 'imported']);

    files.reads.length = 0;
    put('New.epub', 'New');
    expect((await scan()).did).toEqual(['imported']);
    expect(files.reads).toEqual([`${BOOKS}/New.epub`]);

    // A download that is complete now.
    files.putOnDevice(`${BOOKS}/broken.epub`, smallEpub({ title: 'Complete' }), 2);
    expect((await scan()).did).toEqual(['imported']);
  });

  it('do not bring back what the reader has removed', async () => {
    put('Emma.epub', 'Emma');
    const { id } = await watch();
    await scan();
    await deleteBook((await byTitle('Emma')).id);
    expect(files.device.size).toBe(1);
    expect((await scan()).did).toEqual([]);
    expect(await titles()).toEqual([]);

    // Watching the folder again from the start does.
    await removeWatchedFolder(id);
    expect(await countRows(db, 'app_settings')).toBe(0);
    await watch();
    expect((await scan()).did).toEqual(['imported']);
  });

  it('find a book again that was moved', async () => {
    const index = vi.spyOn(bookIndexer, 'start').mockReturnValue();
    put('Emma.epub', 'Emma');
    await watch();
    await scan();
    const before = await byTitle('Emma');
    await db.execute('INSERT INTO progress (book_id, percent, updated_at) VALUES (?, 40, 1)', [
      before.id,
    ]);
    const file = files.device.get(`${BOOKS}/Emma.epub`);
    files.device.clear();
    if (file) files.device.set(`${BOOKS}/Austen/Emma.epub`, file);

    expect((await scan()).did).toEqual(['reconnected']);
    expect(await listBooks()).toEqual([
      { ...before, filePath: `${BOOKS}/Austen/Emma.epub`, percent: 40 },
    ]);
    // Reading its text may have failed in between.
    expect(index).toHaveBeenCalledExactlyOnceWith({ first: [before.id] });
  });

  it('skip books that were already opened from there', async () => {
    put('Emma.epub', 'Emma');
    await importBookFiles([toBookFile({ name: 'Emma.epub', path: `${BOOKS}/Emma.epub` })]);
    await watch();
    files.reads.length = 0;
    expect((await scan()).did).toEqual([]);
    expect(files.reads).toEqual([]);
  });

  it('that cannot be read right now are left alone', async () => {
    put('Emma.epub', 'Emma');
    put('Secret/Diary.epub', 'Diary');
    files.locked.add(`${BOOKS}/Secret`);
    await watch();
    expect(await scan()).toMatchObject({ did: ['imported'], unavailable: [] });

    files.locked.add(BOOKS);
    const [before] = await listWatchedFolders();
    expect(await scan()).toMatchObject({ did: [], unavailable: ['Books'] });
    expect((await listWatchedFolders())[0]).toEqual(before);

    files.locked.clear();
    expect((await scan()).did).toEqual(['imported']);
  });

  it('can be left in the middle, for example when a book is opened', async () => {
    for (const title of ['A', 'B', 'C']) put(`${title}.epub`, title);
    await watch();
    const isOver = vi
      .fn()
      .mockReturnValue(true)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false);
    expect(await scan({ shouldStop: isOver })).toMatchObject({
      did: ['imported'],
      isStopped: true,
    });
    expect((await listWatchedFolders())[0]?.lastScannedAt).toBeNull();

    await deleteBook((await byTitle('A')).id);
    expect(await scan()).toMatchObject({ did: ['imported', 'imported'], isStopped: false });
    expect(await titles()).toEqual(['B', 'C']);
  });

  it('try a file again that could not be loaded', async () => {
    put('Emma.epub', 'Emma');
    await watch();
    const read = vi.spyOn(files, 'readFileBytes').mockRejectedValueOnce(new Error('card is busy'));
    expect((await scan()).did).toEqual(['failed']);
    expect((await scan()).did).toEqual(['imported']);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('are not searched without an end', async () => {
    const deep = Array.from({ length: 12 }, () => 'more').join('/');
    put('Emma.epub', 'Emma');
    put(`${deep}/Deep.epub`, 'Deep');
    await watch();
    expect(await scan()).toMatchObject({ did: ['imported'], isCapped: true });

    vi.spyOn(files, 'listDirectory').mockImplementation((path) =>
      Promise.resolve(
        Array.from({ length: 6000 }, (_, index) => ({
          name: `${index}.epub`,
          path: `${path}/${index}.epub`,
          isDirectory: false,
          size: 1,
          modifiedAt: 1,
        })),
      ),
    );
    let count = 0;
    vi.spyOn(files, 'readFileBytes').mockImplementation(() => {
      count += 1;
      return Promise.resolve(new Uint8Array(1));
    });
    expect((await scan()).isCapped).toBe(true);
    expect(count).toBe(5000);
  });

  it('get a copy of every book in a browser, which may lose access to the folder', async () => {
    isAndroid = false;
    put('Emma.epub', 'Emma');
    await watch();
    await scan();
    const book = await byTitle('Emma');
    expect(book).toMatchObject({ filePath: `books/${book.id}.epub`, storageKind: 'opfs' });
    files.reads.length = 0;
    expect((await scan()).did).toEqual([]);
    expect(files.reads).toEqual([]);
  });

  it('run one after another', async () => {
    put('Emma.epub', 'Emma');
    await watch();
    const both = await Promise.all([scan(), scan()]);
    expect(both.map(({ did }) => did)).toEqual([['imported'], []]);
  });
});

describe('picked folders', () => {
  it('are no longer watched once access is given up', async () => {
    const release = vi.fn(() => Promise.resolve());
    Object.assign(files, { releaseDirectory: release });
    const tree = 'content://documents/tree/primary%3ABooks';
    await addWatchedFolder(tree, 'Books');
    await addWatchedFolder(`${tree}/document/primary%3ABooks%2FManga`, 'Manga');
    await addWatchedFolder('content://documents/tree/primary%3ABooks2', 'Books 2');
    await forgetPickedFolder(tree);
    expect((await listWatchedFolders()).map(({ displayName }) => displayName)).toEqual(['Books 2']);
    expect(release).toHaveBeenCalledExactlyOnceWith(tree);
  });

  it('are told apart from folders with a similar name', () => {
    expect(isInside('/a/b', '/a/b')).toBe(true);
    expect(isInside('/a/b/c', '/a/b')).toBe(true);
    expect(isInside('/a/bc', '/a/b')).toBe(false);
    expect(isInside('/a', '/')).toBe(true);
  });
});
