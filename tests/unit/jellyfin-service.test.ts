import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { JellyfinError, type JellyfinItem } from '@/core/jellyfin';
import { MAX_COVERS } from '@/services/jellyfin-covers';
import {
  connectServer,
  disconnectServer,
  downloadBook,
  listBookLibraries,
  listLibraryItems,
  listServers,
  loadServerCoverObjectUrl,
  testConnection,
  toggleBookreaderPlugin,
  type DownloadPhase,
  type JellyfinAccount,
} from '@/services/jellyfin-service';
import { deleteBook, importBookFiles, listBooks, loadBookBytes } from '@/services/library-service';
import {
  FakeJellyfin,
  fakeCover,
  fakeId,
  PASSWORD,
  SERVER_ID,
  TOKEN,
  USER_ID,
  USERNAME,
  type FakeItem,
} from '../fixtures/fake-jellyfin';
import { createCbz } from '../fixtures/synthetic-comic';
import { installDomParsing } from '../helpers/dom-parsing';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';
import { connectTo, type Network } from '../helpers/jellyfin';
import { imported, smallEpub, toFile } from '../helpers/library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const BASE = 'http://nas.local:8096';
const LOGIN = { baseUrl: BASE, username: USERNAME, password: PASSWORD };
const LIBRARY = { id: fakeId(901), name: 'Books' };

let db: MemoryDatabase;
let adapters: TestAdapters;
let server: FakeJellyfin;
let network: Network;

beforeAll(installDomParsing);

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  vi.stubGlobal('Worker', InThreadArchiveWorker);
  server = new FakeJellyfin(BASE);
  network = connectTo(server, adapters);
});
afterEach(() => db.close());

const problemOf = async (call: Promise<unknown>) => {
  const error: unknown = await call.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (error !== null && !(error instanceof JellyfinError)) throw new Error('Not a JellyfinError');
  return error?.problem ?? null;
};

function publish(number: number, name: string, more: Partial<FakeItem> = {}): FakeItem {
  const item: FakeItem = {
    id: fakeId(number),
    name,
    path: `/media/Books/${name}.epub`,
    file: smallEpub({ title: name }),
    libraryId: LIBRARY.id,
    ...more,
  };
  server.items.push(item);
  return item;
}

async function browse(account: JellyfinAccount, title?: string) {
  const { items } = await listLibraryItems(account.id, LIBRARY);
  const item = title === undefined ? items[0] : items.find((one) => one.title === title);
  if (!item) throw new Error('The server does not have this book');
  return item;
}

const appFiles = () => [...adapters.fileSystem.files.keys()];
/** Everything that is stored on the device, except for the content of books. */
const everythingStored = async () => {
  const tables = await db.query<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'",
  );
  const rows = [];
  for (const { name } of tables) rows.push(await db.query(`SELECT * FROM "${name}"`));
  return JSON.stringify(rows);
};

describe('connecting', () => {
  it('stores the token, and never the password', async () => {
    const account = await connectServer({ ...LOGIN, baseUrl: ' nas.local:8096/web/ ' });
    expect(account).toEqual({
      id: `${SERVER_ID}-${USER_ID}`,
      name: 'nas.local',
      baseUrl: BASE,
      userId: USER_ID,
      username: 'Reader',
      bookreaderPluginEnabled: false,
      lastSyncedAt: null,
      createdAt: account.createdAt,
    });
    // The rest of the app does not even get to see the token.
    expect(JSON.stringify(await listServers())).not.toContain(TOKEN);

    const stored = await everythingStored();
    expect(stored).toContain(TOKEN);
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(JSON.stringify(PASSWORD).slice(1, -1));

    const [login] = server.requests;
    expect(login).toMatchObject({ method: 'POST', url: `${BASE}/Users/AuthenticateByName` });
    expect(JSON.parse(login?.body ?? '')).toEqual({ Username: USERNAME, Pw: PASSWORD });
    expect(login?.headers.Authorization).toMatch(
      /^MediaBrowser Client="Kanso", Device="Browser", DeviceId="[\da-f-]{36}", Version="[\d.]+"$/,
    );
  });

  it('explains why it does not work', async () => {
    expect(await problemOf(connectServer({ ...LOGIN, baseUrl: 'ftp://nas' }))).toBe('no-address');
    expect(await problemOf(connectServer({ ...LOGIN, password: 'wrong' }))).toBe('wrong-login');
    for (const [status, problem] of [
      [301, 'moved'],
      [404, 'not-jellyfin'],
      [200, 'not-jellyfin'],
      [502, 'server-down'],
    ] as const) {
      server.brokenWith = status;
      expect(await problemOf(connectServer(LOGIN))).toBe(problem);
    }
    network.isOffline = true;
    expect(await problemOf(connectServer(LOGIN))).toBe('unreachable');
    expect(await listServers()).toEqual([]);
  });

  it('renews the token of a server that is known, as the same device', async () => {
    const first = await connectServer({ ...LOGIN, name: ' At home ' });
    expect(first.name).toBe('At home');
    await toggleBookreaderPlugin(first.id, true);
    server.tokens.clear();
    expect(await problemOf(testConnection(first.id))).toBe('signed-out');

    const again = await connectServer({ ...LOGIN, name: 'Attic' }, { renews: first.id });
    expect(again).toMatchObject({ id: first.id, name: 'Attic', bookreaderPluginEnabled: true });
    expect(await listServers()).toHaveLength(1);
    expect(await testConnection(first.id)).toEqual({ libraries: 1 });
    const devices = server.requests.map(
      ({ headers }) => /DeviceId="([^"]*)"/.exec(headers.Authorization ?? '')?.[1],
    );
    expect(new Set(devices).size).toBe(1);
  });

  it('ends without touching books', async () => {
    const item = publish(1, 'Kept', { cover: fakeCover(1) });
    const account = await connectServer(LOGIN);
    const known = await browse(account);
    await downloadBook(account.id, known);
    await loadServerCoverObjectUrl(account.id, known);
    await vi.waitFor(() =>
      expect(appFiles()).toContain(`jellyfin-covers/${account.id}/${item.id}.jpg`),
    );

    await disconnectServer(account.id);
    expect(await listServers()).toEqual([]);
    expect(appFiles().filter((path) => path.startsWith('jellyfin-covers'))).toEqual([]);
    expect(await everythingStored()).not.toContain(TOKEN);
    expect(await db.query("SELECT key FROM app_settings WHERE key LIKE 'jellyfin%'")).toEqual([]);
    await vi.waitFor(() => expect(server.tokens.size).toBe(0));
    const [book] = await listBooks();
    if (!book) throw new Error('The book is gone');
    expect(await loadBookBytes(book)).toEqual(item.file);

    // Nobody has to download everything again after coming back.
    expect(await browse(await connectServer(LOGIN))).toMatchObject({ localBookId: book.id });
  });

  it('ends even if the server is off', async () => {
    const account = await connectServer(LOGIN);
    network.isOffline = true;
    await disconnectServer(account.id);
    expect(await listServers()).toEqual([]);
  });
});

describe('browsing', () => {
  it('only shows libraries with books, and their books in parts', async () => {
    server.libraries.push({ id: fakeId(903), name: 'Manga', type: 'books' });
    publish(1, 'Beta', { seriesName: 'Greek', indexNumber: 2, isPlayed: true });
    publish(2, 'Alpha');
    publish(3, 'Gamma', { path: 'D:\\Books\\Gamma.pdf', seriesName: 'Books' });
    publish(4, 'Elsewhere', { libraryId: fakeId(903) });
    const { id } = await connectServer(LOGIN);
    expect(await listBookLibraries(id)).toEqual([LIBRARY, { id: fakeId(903), name: 'Manga' }]);

    const first = await listLibraryItems(id, LIBRARY, { limit: 2 });
    expect(first.items.map(({ title }) => title)).toEqual(['Alpha', 'Beta']);
    expect(first.items[1]).toMatchObject({
      series: { name: 'Greek', index: 2 },
      format: 'epub',
      isPlayed: true,
      localBookId: null,
    });
    expect(first.nextIndex).toBe(2);
    const last = await listLibraryItems(id, LIBRARY, { limit: 2, startIndex: 2 });
    expect(last).toMatchObject({
      items: [{ title: 'Gamma', format: 'pdf', isSupported: false, series: null }],
      nextIndex: null,
    });
    const found = await listLibraryItems(id, LIBRARY, { searchTerm: 'ALPHA' });
    expect(found.items.map(({ title }) => title)).toEqual(['Alpha']);
    const newest = await listLibraryItems(id, LIBRARY, { sort: 'added' });
    expect(newest.items.map(({ title }) => title)).toEqual(['Gamma', 'Alpha', 'Beta']);
  });

  it('knows which books are on this device', async () => {
    publish(1, 'Here');
    publish(2, 'There');
    const account = await connectServer(LOGIN);
    const result = await downloadBook(account.id, await browse(account, 'Here'));
    if (result.status !== 'added') throw new Error('Not added');
    expect(await browse(account, 'Here')).toMatchObject({ localBookId: result.book.id });
    expect(await browse(account, 'There')).toMatchObject({ localBookId: null });
    await deleteBook(result.book.id);
    expect(await browse(account, 'Here')).toMatchObject({ localBookId: null });
  });

  it('says what is wrong', async () => {
    const { id } = await connectServer(LOGIN);
    network.isOffline = true;
    expect(await problemOf(listLibraryItems(id, LIBRARY))).toBe('unreachable');
    network.isOffline = false;
    server.tokens.clear();
    expect(await problemOf(listBookLibraries(id))).toBe('signed-out');
  });
});

describe('covers', () => {
  const revoke = (url: string | null) => url !== null && URL.revokeObjectURL(url);
  const coverRequests = () => server.requests.filter(({ url }) => url.includes('/Images/'));

  it('are loaded once, with the token in the header', async () => {
    const item = publish(1, 'Pretty', { cover: fakeCover(1) });
    const account = await connectServer(LOGIN);
    const known = await browse(account);
    const url = await loadServerCoverObjectUrl(account.id, known);
    if (url === null) throw new Error('No cover');
    const blob = await (await fetch(url)).blob();
    expect(blob.type).toBe('image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(item.cover);
    revoke(url);

    await vi.waitFor(() =>
      expect(adapters.fileSystem.files.get(`jellyfin-covers/${account.id}/${item.id}.jpg`)).toEqual(
        item.cover,
      ),
    );
    network.isOffline = true;
    revoke(await loadServerCoverObjectUrl(account.id, known));
    expect(coverRequests()).toHaveLength(1);
    expect(coverRequests()[0]?.headers.Authorization).toContain(`Token="${TOKEN}"`);

    // Somebody has chosen another picture on the server.
    network.isOffline = false;
    revoke(await loadServerCoverObjectUrl(account.id, { ...known, coverTag: 'new' }));
    expect(coverRequests()).toHaveLength(2);
    await vi.waitFor(async () => expect(await everythingStored()).toContain('new'));
  });

  it('are not asked for if there is none, or if nobody wants them any more', async () => {
    const account = await connectServer(LOGIN);
    expect(await loadServerCoverObjectUrl(account.id, { id: 'x', coverTag: null })).toBeNull();
    const gone = AbortSignal.abort();
    const late = loadServerCoverObjectUrl(account.id, { id: 'x', coverTag: 'tag' }, gone);
    await expect(late).rejects.toBe(gone.reason);
    expect(coverRequests()).toEqual([]);
  });

  it('do not fill up the device', async () => {
    const account = await connectServer(LOGIN);
    const cover = fakeCover(1);
    const load = async (number: number) => {
      server.items = [{ ...publish(number, 'Any'), cover }];
      revoke(await loadServerCoverObjectUrl(account.id, { id: fakeId(number), coverTag: 'tag' }));
    };
    for (let number = 1; number <= MAX_COVERS; number += 1) await load(number);
    const has = (number: number) =>
      adapters.fileSystem.files.has(`jellyfin-covers/${account.id}/${fakeId(number)}.jpg`);
    await vi.waitFor(() => expect(has(MAX_COVERS)).toBe(true));
    // Looked at again, so the second one is the oldest now.
    await load(1);
    await load(MAX_COVERS + 1);
    await vi.waitFor(() => expect(has(MAX_COVERS + 1)).toBe(true));
    await vi.waitFor(() => expect(has(2)).toBe(false));
    expect(has(1)).toBe(true);
    expect(appFiles()).toHaveLength(MAX_COVERS);
  });
});

describe('downloading', () => {
  const download = async (account: JellyfinAccount, title?: string) => {
    const result = await downloadBook(account.id, await browse(account, title));
    if (result.status !== 'added') throw new Error(`Not added: ${JSON.stringify(result)}`);
    return result;
  };

  it('keeps the original file of an ebook, and links it', async () => {
    const item = publish(1, 'The Lamp');
    const account = await connectServer(LOGIN);
    const phases: DownloadPhase[] = [];
    const result = await downloadBook(account.id, await browse(account), {
      onProgress: (phase) => phases.push(phase),
    });
    if (result.status !== 'added') throw new Error('Not added');
    expect(result).toMatchObject({
      isNew: true,
      book: {
        title: 'The Lamp',
        format: 'epub',
        jellyfinServerId: account.id,
        jellyfinItemId: item.id,
        readStatus: 'unread',
      },
    });
    expect(await loadBookBytes(result.book)).toEqual(item.file);
    const size = item.file.length;
    expect(phases).toEqual([
      { phase: 'downloading', received: 0, total: null },
      { phase: 'downloading', received: 1, total: size },
      { phase: 'downloading', received: size, total: size },
      { phase: 'adding' },
    ]);
    expect(appFiles().filter((path) => path.startsWith('incoming/'))).toEqual([]);
    const [request] = server.requests.filter(({ url }) => url.endsWith('/Download'));
    expect(request?.headers.Authorization).toContain(`Token="${TOKEN}"`);
    expect(request?.url).toBe(`${BASE}/Items/${item.id}/Download`);
  });

  it('looks at the content of comics, not at their names', async () => {
    const file = createCbz();
    publish(1, 'Right', { path: '/media/Books/Right.cbz', file });
    publish(2, 'Wrong', { path: '/media/Books/Wrong.cbr', file: createCbz({ Title: 'Wrong' }) });
    const account = await connectServer(LOGIN);
    expect((await download(account, 'Right')).book).toMatchObject({ format: 'cbz', pageCount: 4 });
    expect((await download(account, 'Wrong')).book).toMatchObject({ format: 'cbz', pageCount: 4 });
  });

  it('moves the file instead of having it twice', async () => {
    publish(1, 'Large', { path: '/media/Books/Large.cbz', file: createCbz() });
    const move = vi.spyOn(adapters.fileSystem, 'moveAppFile');
    const copy = vi.spyOn(adapters.fileSystem, 'copyIntoAppFiles');
    const { book } = await download(await connectServer(LOGIN));
    expect(move).toHaveBeenCalledExactlyOnceWith('incoming/jellyfin-book', book.filePath);
    expect(copy).not.toHaveBeenCalled();
  });

  it('links a book that is there already instead of adding it twice', async () => {
    const item = publish(1, 'Known');
    const before = imported((await importBookFiles([toFile('Known.epub', item.file)]))[0]);
    expect(before.jellyfinItemId).toBeNull();
    const account = await connectServer(LOGIN);
    for (const isNew of [false, false]) {
      const result = await download(account);
      expect(result).toMatchObject({ isNew, book: { id: before.id, jellyfinItemId: item.id } });
    }
    expect(await listBooks()).toHaveLength(1);
    expect(appFiles().filter((path) => path.startsWith('incoming/'))).toEqual([]);
  });

  it('can be cancelled, also before it has begun', async () => {
    publish(1, 'First');
    publish(2, 'Second');
    const account = await connectServer(LOGIN);
    const [first, second] = [await browse(account, 'First'), await browse(account, 'Second')];
    const controller = new AbortController();
    const running = downloadBook(account.id, first, {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    const waiting = downloadBook(account.id, second, { signal: controller.signal });
    expect(await running).toEqual({ status: 'cancelled' });
    expect(await waiting).toEqual({ status: 'cancelled' });
    expect(server.requests.filter(({ url }) => url.endsWith('/Download'))).toHaveLength(1);
    expect(appFiles()).toEqual([]);
    expect(await listBooks()).toEqual([]);
    // The next one is not affected.
    expect(await downloadBook(account.id, second)).toMatchObject({ status: 'added' });
  });

  it('leaves nothing behind if it fails', async () => {
    publish(1, 'Book');
    const { id } = await connectServer(LOGIN);
    const item = await browse((await listServers())[0] as JellyfinAccount);
    server.mayDownload = false;
    expect(await problemOf(downloadBook(id, item))).toBe('forbidden');
    server.items = [];
    server.mayDownload = true;
    expect(await problemOf(downloadBook(id, item))).toBe('not-found');
    network.isOffline = true;
    expect(await problemOf(downloadBook(id, item))).toBe('unreachable');
    network.isOffline = false;

    publish(1, 'Book', { file: new TextEncoder().encode('<html>not a book</html>') });
    expect(await downloadBook(id, item)).toEqual({
      status: 'failed',
      filename: 'Book.epub',
      reason: 'unsupported',
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    adapters.http.download.mockRejectedValueOnce(new Error(`Disk full at ${TOKEN}`));
    expect(await downloadBook(id, item)).toMatchObject({ status: 'failed', reason: 'not-saved' });
    expect(String(log.mock.calls[0]?.[1])).toBe('Error: Disk full at [hidden]');
    expect(appFiles()).toEqual([]);
    expect(await listBooks()).toEqual([]);
  });

  it('makes a book finished that was read elsewhere', async () => {
    publish(1, 'Read', { isPlayed: true });
    const { book } = await download(await connectServer(LOGIN));
    expect(book.readStatus).toBe('finished');
  });
});

describe('the series of a download', () => {
  const seriesOf = async (more: Partial<FakeItem>) => {
    publish(1, 'Dawn', { path: '/media/Books/Dawn.epub', ...more });
    const account = await connectServer(LOGIN);
    const result = await downloadBook(account.id, await browse(account));
    if (result.status !== 'added') throw new Error('Not added');
    const [row] = await db.query<{ name: string; series_index: number }>(
      `SELECT series.name, books.series_index FROM books JOIN series ON series.id = books.series_id
       WHERE books.id = ?`,
      [result.book.id],
    );
    return row ? [row.name, row.series_index] : null;
  };

  it('is the one of Jellyfin if the file does not say', async () => {
    expect(await seriesOf({ seriesName: 'Lighthouse', indexNumber: 3 })).toEqual(['Lighthouse', 3]);
  });

  it('is the one of the file if it does', async () => {
    const packageMetadata =
      '<meta name="calibre:series" content="Own"/><meta name="calibre:series_index" content="7"/>';
    const file = smallEpub({ title: 'Dawn', packageMetadata });
    expect(await seriesOf({ file, seriesName: 'Other', indexNumber: 3 })).toEqual(['Own', 7]);
  });

  it.each([
    ['the folder of the library', { seriesName: 'Books', indexNumber: 3 }],
    ['a folder without numbers', { seriesName: 'New ones' }],
    [
      'the folder of an author',
      {
        seriesName: 'Ada Example',
        indexNumber: 1,
        file: smallEpub({ title: 'Dawn', author: 'Ada Example' }),
      },
    ],
  ])('is not %s', async (_what, more) => {
    expect(await seriesOf(more)).toBeNull();
  });
});

const quote = (request: unknown) => `Failed: ${JSON.stringify(request)}`;

it('never tells anybody the token or the password', async () => {
  const written: unknown[] = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...values: unknown[]) => {
      written.push(
        ...values.map((value) =>
          value instanceof Error ? `${value.message} ${value.stack} ${String(value.cause)}` : value,
        ),
      );
    });
  }
  const keep = (call: Promise<unknown>) =>
    call.then(
      (value) => written.push(value),
      (error: unknown) =>
        written.push(error instanceof Error ? [error.message, error.stack, error.cause] : error),
    );

  publish(1, 'Book', { cover: fakeCover(1) });
  await keep(connectServer({ ...LOGIN, password: `${PASSWORD}!` }));
  await keep(connectServer(LOGIN));
  const [account] = await listServers();
  if (!account) throw new Error('Not connected');
  const { id } = account;
  const item: JellyfinItem = await browse(account);
  const everything = async () => {
    await keep(connectServer(LOGIN, { renews: id }));
    await keep(testConnection(id));
    await keep(listBookLibraries(id));
    await keep(listLibraryItems(id, LIBRARY));
    await keep(loadServerCoverObjectUrl(id, { ...item, coverTag: String(written.length) }));
    await keep(downloadBook(id, item));
    await keep(toggleBookreaderPlugin(id, true));
  };
  await everything();
  for (const status of [200, 302, 401, 403, 404, 500]) {
    server.brokenWith = status;
    await everything();
  }
  server.brokenWith = null;
  // As bad as it can get: whatever fails quotes the whole request, with its headers and its body.
  const fail = (request: unknown): Promise<never> => Promise.reject(new Error(quote(request)));
  const { http } = adapters;
  for (const method of [http.get, http.post, http.put, http.delete])
    method.mockImplementation(fail);
  http.getBytes.mockImplementation(fail);
  http.download.mockImplementation(fail);
  await everything();
  await keep(disconnectServer(id));

  expect(written.length).toBeGreaterThan(50);
  const told = JSON.stringify([written, server.requests.map(({ url }) => url)]);
  const typed = JSON.stringify(PASSWORD).slice(1, -1);
  for (const secret of [TOKEN, PASSWORD, typed, encodeURIComponent(PASSWORD), 'api_key']) {
    expect(told).not.toContain(secret);
    expect(told).not.toContain(JSON.stringify(secret).slice(1, -1));
  }
});
