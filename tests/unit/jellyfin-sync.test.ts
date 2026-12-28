import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { JellyfinError } from '@/core/jellyfin';
import {
  bookFinished,
  connectServer,
  downloadBook,
  listLibraryItems,
  listServers,
  loadPluginState,
  markBook,
  receiveNewerPosition,
  syncAfterReading,
  syncPending,
  syncServer,
  testConnection,
  toggleBookreaderPlugin,
} from '@/services/jellyfin-service';
import { deleteBook, getBookById, type LibraryBook } from '@/services/library-service';
import { getProgress, markOpened, saveProgress } from '@/services/progress-service';
import {
  FakeJellyfin,
  fakeId,
  PASSWORD,
  USER_ID,
  USERNAME,
  type FakeItem,
} from '../fixtures/fake-jellyfin';
import { createCbz } from '../fixtures/synthetic-comic';
import { installDomParsing } from '../helpers/dom-parsing';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';
import { connectTo, type Network } from '../helpers/jellyfin';
import { smallEpub } from '../helpers/library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const BASE = 'http://nas.local:8096';
const LIBRARY = { id: fakeId(901), name: 'Books' };
const EBOOK = fakeId(1);
const COMIC = fakeId(2);
const played = (method: string, itemId = EBOOK) =>
  `${method} /Users/${USER_ID}/PlayedItems/${itemId}`;
const pushed = (itemId = EBOOK) => `PUT /api/BookReader/books/${itemId}/progress`;

let db: MemoryDatabase;
let adapters: TestAdapters;
let server: FakeJellyfin;
let network: Network;
let serverId: string;

beforeAll(installDomParsing);

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  vi.stubGlobal('Worker', InThreadArchiveWorker);
  // What the app notes when nobody waits for a sync.
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  server = new FakeJellyfin(BASE);
  network = connectTo(server, adapters);
  const item = (id: string, name: string, extension: string, file: Uint8Array): FakeItem => ({
    id,
    name,
    path: `/media/Books/${name}.${extension}`,
    file,
    libraryId: LIBRARY.id,
  });
  server.items = [
    item(EBOOK, 'Ebook', 'epub', smallEpub({ title: 'Ebook' })),
    item(COMIC, 'Comic', 'cbz', createCbz()),
  ];
  serverId = (await connectServer({ baseUrl: BASE, username: USERNAME, password: PASSWORD })).id;
});
afterEach(() => db.close());

async function take(itemId: string): Promise<LibraryBook> {
  const { items } = await listLibraryItems(serverId, LIBRARY);
  const item = items.find(({ id }) => id === itemId);
  if (!item) throw new Error('No such item');
  const result = await downloadBook(serverId, item);
  if (result.status !== 'added') throw new Error('Not added');
  server.requests.length = 0;
  return result.book;
}

async function read({ id }: LibraryBook, percent: number, cfi = `epubcfi(/6/4!/4/${percent})`) {
  await markOpened(id);
  await saveProgress(id, {
    locationCfi: cfi,
    chapterIndex: 3,
    charOffset: 40,
    scrollFraction: 0.5,
    percent,
  });
}
const turnTo = ({ id }: LibraryBook, pageIndex: number, percent: number) =>
  saveProgress(id, { pageIndex, scrollFraction: 0.5, percent });

const statusOf = async ({ id }: LibraryBook) => (await getBookById(id))?.readStatus;
const lastSync = async () => (await listServers())[0]?.lastSyncedAt ?? null;
const isPlayed = (itemId = EBOOK) => server.item(itemId).isPlayed ?? false;
/** The answers of the server come after a few more steps than those that a call waits for. */
const settled = () => syncPending();

describe('finished books', () => {
  it('are marked as played', async () => {
    const book = await take(EBOOK);
    await read(book, 100);
    await bookFinished(book.id);
    expect(server.changes).toEqual([played('POST')]);
    expect(isPlayed()).toBe(true);
    expect(await lastSync()).not.toBeNull();

    // Once is enough.
    await bookFinished(book.id);
    await syncAfterReading(book.id);
    await syncServer(serverId);
    expect(server.changes).toEqual([played('POST')]);
  });

  it('are nobody else’s business if they are from somewhere else', async () => {
    const book = await take(EBOOK);
    await db.execute('UPDATE books SET jellyfin_server_id = NULL, jellyfin_item_id = NULL');
    await read(book, 100);
    await bookFinished(book.id);
    await syncAfterReading(book.id);
    await markBook(book.id, true);
    await settled();
    expect(server.requests).toEqual([]);
  });

  it('wait until the server can be reached', async () => {
    const book = await take(EBOOK);
    network.isOffline = true;
    await read(book, 100);
    // Never rejects, since nobody could do anything about it while reading.
    await bookFinished(book.id);
    await syncAfterReading(book.id);
    await syncPending();
    expect(await getProgress(book.id)).toMatchObject({ percent: 100, chapterIndex: 3 });
    expect(await statusOf(book)).toBe('finished');
    expect(await lastSync()).toBeNull();
    await expect(syncServer(serverId)).rejects.toEqual(new JellyfinError('unreachable'));

    network.isOffline = false;
    // What the reader sees is what they have done, not what the server has heard of.
    const { items } = await listLibraryItems(serverId, LIBRARY);
    expect(items.find(({ id }) => id === EBOOK)?.isPlayed).toBe(true);
    await syncPending();
    expect(server.changes).toEqual([played('POST')]);
    expect(await lastSync()).not.toBeNull();
    server.requests.length = 0;
    // Nothing is left to do.
    await syncPending();
    expect(server.requests).toEqual([]);
  });

  it('are only unmarked if the reader says so', async () => {
    const book = await take(EBOOK);
    await read(book, 100);
    await bookFinished(book.id);
    // Looking up something in the first chapter does not mean that the book is unread.
    await read(book, 5);
    await syncAfterReading(book.id);
    await syncServer(serverId);
    expect(server.changes).toEqual([played('POST')]);

    await markBook(book.id, false);
    await vi.waitFor(() => expect(isPlayed()).toBe(false));
    expect(server.changes).toEqual([played('POST'), played('DELETE')]);
    expect(await statusOf(book)).toBe('unread');
    // The position is still there.
    expect(await getProgress(book.id)).toMatchObject({ percent: 5 });
    await markBook(book.id, true);
    await vi.waitFor(() => expect(isPlayed()).toBe(true));
    expect(await statusOf(book)).toBe('finished');
  });

  it('only send the last decision', async () => {
    const book = await take(EBOOK);
    network.isOffline = true;
    await markBook(book.id, true);
    await markBook(book.id, false);
    await markBook(book.id, true);
    await settled();
    network.isOffline = false;
    await syncServer(serverId);
    expect(server.changes).toEqual([played('POST')]);
  });

  it('are sent later if they were finished before they were linked', async () => {
    const book = await take(EBOOK);
    await db.execute('UPDATE books SET jellyfin_server_id = NULL, jellyfin_item_id = NULL');
    await read(book, 100);
    await take(EBOOK);
    await syncServer(serverId);
    expect(server.changes).toEqual([played('POST')]);
  });

  it('come from the server as well, unless the book is being read here', async () => {
    const [ebook, comic] = [await take(EBOOK), await take(COMIC)];
    await read(ebook, 30);
    server.item(EBOOK).isPlayed = true;
    server.item(COMIC).isPlayed = true;
    await syncServer(serverId);
    expect(await statusOf(ebook)).toBe('reading');
    expect(await statusOf(comic)).toBe('finished');
    expect(server.changes).toEqual([]);

    // Taken back over there. That is about the server, so nothing happens here.
    server.item(COMIC).isPlayed = false;
    await syncServer(serverId);
    await syncServer(serverId);
    expect(await statusOf(comic)).toBe('finished');
    expect(server.changes).toEqual([]);
  });

  it('do not matter any more once they are deleted', async () => {
    const [ebook, comic] = [await take(EBOOK), await take(COMIC)];
    await markBook(comic.id, true);
    await vi.waitFor(() => expect(isPlayed(COMIC)).toBe(true));
    server.items = server.items.filter(({ id }) => id !== EBOOK);
    // Gone from the server.
    await markBook(ebook.id, true);
    await syncServer(serverId);
    // Gone from the library.
    await deleteBook(comic.id);
    await syncServer(serverId);
    const [row] = await db.query<{ value_json: string }>(
      "SELECT value_json FROM app_settings WHERE key LIKE 'jellyfinSync:%'",
    );
    expect(row?.value_json).not.toContain(comic.id);
  });

  it('ask many books at once', async () => {
    const book = await take(EBOOK);
    await db.execute('PRAGMA foreign_keys = ON');
    for (let number = 10; number < 130; number += 1) {
      await db.execute(
        `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title,
           file_size, added_at, jellyfin_server_id, jellyfin_item_id)
         VALUES (?, ?, 'x', 'opfs', 'epub', 'x', 'x', 1, 1, ?, ?)`,
        [`book-${number}`, `hash-${number}`, serverId, fakeId(number)],
      );
    }
    server.requests.length = 0;
    await syncServer(serverId);
    expect(server.requests).toHaveLength(3);
    expect(await statusOf(book)).toBe('unread');
  });

  it('do not hide that the server is off, even if there are no books', async () => {
    await syncServer(serverId);
    network.isOffline = true;
    await expect(syncServer(serverId)).rejects.toEqual(new JellyfinError('unreachable'));
  });
});

describe('with the plugin', () => {
  beforeEach(async () => {
    server.hasPlugin = true;
    expect(await toggleBookreaderPlugin(serverId, true)).toBe('found');
    server.requests.length = 0;
  });

  it('sends the position of an ebook when it is closed', async () => {
    const book = await take(EBOOK);
    await read(book, 41.237);
    await syncAfterReading(book.id);
    expect(server.changes).toEqual([pushed()]);
    expect(server.progress.get(EBOOK)).toMatchObject({
      percentage: 41.24,
      position: 'epubcfi(/6/4!/4/41.237)',
      isFinished: false,
    });

    // Only opened and closed again.
    server.requests.length = 0;
    await syncAfterReading(book.id);
    await syncPending();
    expect(server.requests).toEqual([]);

    await read(book, 100);
    await bookFinished(book.id);
    await syncAfterReading(book.id);
    expect(server.changes).toEqual([played('POST'), pushed()]);
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 100, isFinished: true });
  });

  it('sends the page of a comic', async () => {
    const book = await take(COMIC);
    await turnTo(book, 2, 60);
    await syncAfterReading(book.id);
    const [update] = server.requests.filter(({ method }) => method === 'PUT');
    expect(JSON.parse(update?.body ?? '')).toEqual({
      percentage: 60,
      isFinished: false,
      currentPage: 3,
      totalPages: 4,
    });
  });

  const elsewhere = (itemId: string, more: object, lastReadAt = '2030-01-01T00:00:00.0000000Z') =>
    server.progress.set(itemId, { percentage: 70, isFinished: false, lastReadAt, ...more });

  it('goes on where the reader stopped on another device', async () => {
    const book = await take(EBOOK);
    await read(book, 20);
    await syncAfterReading(book.id);
    elsewhere(EBOOK, { position: 'epubcfi(/6/8)' }, '2020-01-01T00:00:00Z');
    server.requests.length = 0;

    expect(await receiveNewerPosition(book)).toMatchObject({ cfi: 'epubcfi(/6/8)', percent: 70 });
    // Nobody knows the chapter yet. A search for first mentions must not go too far.
    expect(await getProgress(book.id)).toMatchObject({
      locationCfi: 'epubcfi(/6/8)',
      percent: 70,
      chapterIndex: 0,
      charOffset: 0,
    });
    expect(await receiveNewerPosition(book)).toBeNull();
    await syncAfterReading(book.id);
    expect(server.changes).toEqual([]);
  });

  it('understands other apps, as far as possible', async () => {
    const comic = await take(COMIC);
    elsewhere(COMIC, { percentage: 100, isFinished: true });
    expect(await receiveNewerPosition(comic)).toMatchObject({ pageIndex: 3, cfi: null });
    expect(await getProgress(comic.id)).toMatchObject({ pageIndex: 3, percent: 100 });
    expect(await statusOf(comic)).toBe('finished');

    const ebook = await take(EBOOK);
    elsewhere(EBOOK, { position: 'chapter-7', currentPage: 12 });
    expect(await receiveNewerPosition(ebook)).toMatchObject({ cfi: null, percent: 70 });
  });

  it('keeps the page that the reader turns to in the meantime', async () => {
    const book = await take(EBOOK);
    await read(book, 20);
    await syncAfterReading(book.id);
    elsewhere(EBOOK, { position: 'epubcfi(/6/8)' });
    const answer = adapters.http.get.getMockImplementation();
    adapters.http.get.mockImplementationOnce(async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      await read(book, 21);
      if (!answer) throw new Error('Not connected');
      return answer(request);
    });
    expect(await receiveNewerPosition(book)).toBeNull();
    expect(await getProgress(book.id)).toMatchObject({ percent: 21, chapterIndex: 3 });
    await syncAfterReading(book.id);
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 21 });
  });

  it('asks for all books on demand, in both directions', async () => {
    const [ebook, comic] = [await take(EBOOK), await take(COMIC)];
    await read(ebook, 33);
    elsewhere(COMIC, { currentPage: 2, percentage: 25 });
    await syncServer(serverId);
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 33 });
    expect(await getProgress(comic.id)).toMatchObject({ pageIndex: 1, percent: 25 });
    expect(await statusOf(comic)).toBe('reading');
    server.requests.length = 0;
    await syncServer(serverId);
    expect(server.changes).toEqual([]);
  });

  it('sends what was read offline, although the server got the older position later', async () => {
    const book = await take(EBOOK);
    // The clock of the server is ahead.
    server.now = () => '2031-01-01T00:00:00.0000000Z';
    await read(book, 20);
    await syncAfterReading(book.id);
    network.isOffline = true;
    await read(book, 50);
    await syncAfterReading(book.id);
    network.isOffline = false;
    await syncPending();
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 50 });
    expect(await getProgress(book.id)).toMatchObject({ percent: 50 });
  });

  it('lets the newer position win if both have changed', async () => {
    const book = await take(EBOOK);
    await read(book, 20);
    elsewhere(EBOOK, { percentage: 60 }, '2020-01-01T00:00:00Z');
    await syncServer(serverId);
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 20 });

    await read(book, 30);
    elsewhere(EBOOK, { percentage: 80 }, '2099-01-01T00:00:00Z');
    await syncServer(serverId);
    expect(await getProgress(book.id)).toMatchObject({ percent: 80 });
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 80 });
  });

  it.each([
    ['2099-01-01T00:00:00Z', 90],
    ['2020-01-02T00:00:00Z', 20],
  ])('decides again if somebody else was faster, at %s', async (time, percent) => {
    const book = await take(EBOOK);
    await read(book, 20);
    elsewhere(EBOOK, { percentage: 10 }, '2020-01-01T00:00:00Z');
    const answer = adapters.http.put.getMockImplementation();
    adapters.http.put.mockImplementationOnce((request) => {
      elsewhere(EBOOK, { percentage: 90 }, time);
      if (!answer) throw new Error('Not connected');
      return answer(request);
    });
    await syncServer(serverId);
    expect(await getProgress(book.id)).toMatchObject({ percent });
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: percent });
  });

  it('does without the plugin if it is gone, and asks again only on demand', async () => {
    const book = await take(EBOOK);
    server.hasPlugin = false;
    await read(book, 100);
    await bookFinished(book.id);
    await syncAfterReading(book.id);
    expect(isPlayed()).toBe(true);
    expect(await loadPluginState(serverId)).toBe('missing');

    server.requests.length = 0;
    await read(book, 40);
    await syncAfterReading(book.id);
    await syncPending();
    expect(await receiveNewerPosition(book)).toBeNull();
    expect(server.requests).toEqual([]);

    await syncServer(serverId);
    expect(server.requests.filter(({ url }) => url.includes('/api/'))).toHaveLength(1);
    server.hasPlugin = true;
    await testConnection(serverId);
    expect(await loadPluginState(serverId)).toBe('found');
    await syncServer(serverId);
    expect(server.progress.get(EBOOK)).toMatchObject({ percentage: 40 });
  });

  it('is not used once it is turned off', async () => {
    const book = await take(EBOOK);
    await toggleBookreaderPlugin(serverId, false);
    await read(book, 40);
    await syncAfterReading(book.id);
    await syncServer(serverId);
    expect(await receiveNewerPosition(book)).toBeNull();
    expect(server.requests.filter(({ url }) => url.includes('/api/'))).toEqual([]);
  });
});

it('notices that a server never had the plugin', async () => {
  expect(await toggleBookreaderPlugin(serverId, true)).toBe('missing');
  expect((await listServers())[0]?.bookreaderPluginEnabled).toBe(true);
  // A server that is off says nothing about it.
  network.isOffline = true;
  await expect(testConnection(serverId)).rejects.toEqual(new JellyfinError('unreachable'));
  expect(await loadPluginState(serverId)).toBe('missing');
});
