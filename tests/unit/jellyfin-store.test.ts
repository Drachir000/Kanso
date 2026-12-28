// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import {
  describeServerProblem,
  downloadKey,
  useJellyfinStore,
  type Download,
} from '@/store/jellyfin-store';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';
import { FakeJellyfin, fakeId, PASSWORD, TOKEN, USERNAME } from '../fixtures/fake-jellyfin';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';
import { connectTo, type Network } from '../helpers/jellyfin';
import { smallEpub } from '../helpers/library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));
vi.mock('@/services/index-service', () => ({ bookIndexer: { start: vi.fn() } }));

const LOGIN = { baseUrl: 'nas.local:8096', username: USERNAME, password: PASSWORD };
const store = () => useJellyfinStore.getState();
const toast = () => useUiStore.getState().toast?.message ?? null;
const titles = () => store().items?.map(({ title }) => title);
const initial = useJellyfinStore.getInitialState();

let db: MemoryDatabase;
let adapters: TestAdapters;
let server: FakeJellyfin;
let network: Network;

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  vi.stubGlobal('Worker', InThreadArchiveWorker);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  server = new FakeJellyfin('http://nas.local:8096');
  network = connectTo(server, adapters);
  server.libraries.push({ id: fakeId(903), name: 'Manga', type: 'books' });
  for (let number = 1; number <= 70; number += 1) {
    const name = `Book ${String(number).padStart(2, '0')}`;
    const file = smallEpub({ title: name });
    const path = `/media/${name}.epub`;
    server.items.push({ id: fakeId(number), name, path, file, libraryId: fakeId(901) });
  }
  useJellyfinStore.setState(initial, true);
  useUiStore.setState({ toast: null });
});
afterEach(() => {
  store().forgetCheck();
  return db.close();
});

const settled = () => vi.waitFor(() => expect(store()).toMatchObject({ isLoading: false }));

async function connect(): Promise<string> {
  expect(await store().connect(LOGIN)).toBeNull();
  await vi.waitFor(() => expect(store().items).not.toBeNull());
  await settled();
  return store().serverId ?? '';
}
const itemAt = (index: number) => {
  const item = store().items?.[index];
  if (!item) throw new Error('No such book');
  return item;
};

describe('browsing', () => {
  it('starts with the first library, and shows more on demand', async () => {
    await store().load();
    expect(store()).toMatchObject({ servers: [], serverId: null });
    await connect();
    expect(store()).toMatchObject({ libraryId: fakeId(901), nextIndex: 60 });
    // Twice in a row counts once.
    await Promise.all([store().loadMore(), store().loadMore()]);
    expect(titles()).toHaveLength(70);
    expect(new Set(titles()).size).toBe(70);
    expect(store().nextIndex).toBeNull();

    // Coming back to the page keeps the list as long as it was.
    await store().load();
    expect(titles()).toHaveLength(70);

    await store().showLibrary(fakeId(903));
    expect(store()).toMatchObject({ items: [], libraryId: fakeId(903), nextIndex: null });
  });

  it('only searches once somebody stops typing', async () => {
    await connect();
    server.requests.length = 0;
    for (const term of ['B', 'Book 4', 'Book 42']) store().setSearchTerm(term);
    // There is no next page until it is clear what is being looked for.
    expect(store().nextIndex).toBeNull();
    await vi.waitFor(() => expect(titles()).toEqual(['Book 42']));
    expect(server.requests).toHaveLength(1);
  });

  it('ignores answers that nobody waits for any more', async () => {
    await connect();
    const answer = adapters.http.get.getMockImplementation();
    adapters.http.get.mockImplementationOnce(async (request) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (!answer) throw new Error('Not connected');
      return answer(request);
    });
    const slow = store().showLibrary(fakeId(901));
    await store().showLibrary(fakeId(903));
    await slow;
    expect(store()).toMatchObject({ items: [], libraryId: fakeId(903), isLoading: false });
  });

  it('keeps the books on the screen if the server is gone', async () => {
    await connect();
    network.isOffline = true;
    await store().load();
    expect(store().problem).toBe('unreachable');
    expect(titles()).toHaveLength(60);
    network.isOffline = false;
    await store().retry();
    expect(store().problem).toBeNull();
  });

  it('says that the reader has to sign in again, and goes on after that', async () => {
    const id = await connect();
    server.tokens.clear();
    await store().retry();
    expect(store().problem).toBe('signed-out');
    expect(await store().connect({ ...LOGIN, password: 'wrong' }, id)).toBe('wrong-login');
    expect(await store().connect(LOGIN, id)).toBeNull();
    await vi.waitFor(() => expect(store()).toMatchObject({ problem: null, serverId: id }));
    expect(store().servers).toHaveLength(1);
  });
});

describe('downloads', () => {
  it('end up in the library, one after the other', async () => {
    const id = await connect();
    const seen = new Set<Download['phase'] | undefined>();
    const first = store().download(itemAt(0));
    const stop = useJellyfinStore.subscribe(({ downloads }) =>
      seen.add(downloads.get(downloadKey(id, itemAt(1).id))?.phase),
    );
    const both = [first, store().download(itemAt(1))];
    // A second tap does nothing.
    await store().download(itemAt(1));
    await Promise.all(both);
    stop();
    expect([...seen]).toEqual(['waiting', 'downloading', 'adding', undefined]);
    expect(store().downloads.size).toBe(0);
    expect(toast()).toBe('Added “Book 02”.');
    const { books } = useLibraryStore.getState();
    expect(books?.map(({ title }) => title).sort()).toEqual(['Book 01', 'Book 02']);
    const ids = books?.map((book) => book.id);
    expect(ids).toContain(itemAt(0).localBookId);
    expect(ids).toContain(itemAt(1).localBookId);
  });

  it('can be cancelled', async () => {
    await connect();
    const first = store().download(itemAt(0));
    const second = store().download(itemAt(1));
    store().cancelDownload(itemAt(1).id);
    expect(store().downloads.size).toBe(1);
    await Promise.all([first, second]);
    expect(itemAt(0).localBookId).not.toBeNull();
    expect(itemAt(1).localBookId).toBeNull();
    expect(toast()).toBe('Added “Book 01”.');
  });

  it('say why they have failed', async () => {
    await connect();
    server.mayDownload = false;
    await store().download(itemAt(0));
    expect(toast()).toBe(
      'Couldn’t download “Book 01”. Your Jellyfin account isn’t allowed to download. The owner of the server can change that.',
    );
    server.mayDownload = true;
    server.item(itemAt(0).id).file = new TextEncoder().encode('nothing');
    await store().download(itemAt(0));
    expect(toast()).toBe('“Book 01.epub” isn’t a book or comic Kanso can open.');
    expect(store().problem).toBeNull();
    server.tokens.clear();
    await store().download(itemAt(0));
    expect(store().problem).toBe('signed-out');
    expect(store().downloads.size).toBe(0);
  });
});

describe('the settings of a server', () => {
  it('tell how a test or a sync went', async () => {
    const id = await connect();
    await store().testConnection(id);
    expect(store().check).toEqual({
      status: 'done',
      message: 'Connected. The server has 2 book libraries.',
    });
    expect(store().servers?.[0]?.lastSyncedAt).toBeNull();
    await store().syncNow(id);
    expect(store().check).toMatchObject({ status: 'done' });
    expect(store().servers?.[0]?.lastSyncedAt).not.toBeNull();
    await settled();
    network.isOffline = true;
    await store().syncNow(id);
    expect(store().check).toEqual({ status: 'failed', problem: 'unreachable' });
  });

  it('look for the plugin', async () => {
    const id = await connect();
    await store().togglePlugin(id, true);
    expect(store().plugins[id]).toBe('missing');
    expect(store().servers?.[0]?.bookreaderPluginEnabled).toBe(true);
    server.hasPlugin = true;
    await store().togglePlugin(id, true);
    expect(store().plugins[id]).toBe('found');
    expect(store().check).toEqual({ status: 'done', message: 'The plugin is there.' });
    await store().togglePlugin(id, false);
    expect(store().servers?.[0]?.bookreaderPluginEnabled).toBe(false);
  });

  it('end the connection, and everything that is on its way', async () => {
    await connect();
    const [account] = store().servers ?? [];
    if (!account) throw new Error('Not connected');
    const running = store().download(itemAt(0));
    await store().disconnect(account);
    await running;
    expect(store()).toMatchObject({ servers: [], serverId: null, items: null });
    expect(await db.query('SELECT id FROM books')).toEqual([]);
    expect(toast()).toBe('Disconnected from “nas.local”.');
  });
});

it('never shows the token or the password in a message', async () => {
  const messages: (string | undefined)[] = [];
  const stop = useUiStore.subscribe((state) => messages.push(state.toast?.message));
  const typed = JSON.stringify(PASSWORD).slice(1, -1);
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const id = await connect();
  const [account] = store().servers ?? [];
  if (!account) throw new Error('Not connected');
  const item = itemAt(0);
  const quote = (request: unknown): Promise<never> =>
    Promise.reject(new Error(`Failed: ${JSON.stringify(request)}`));
  const { http } = adapters;
  for (const method of [http.get, http.post, http.put, http.delete])
    method.mockImplementation(quote);
  http.download.mockImplementation(quote);

  await store().download(item);
  await store().syncNow(id);
  await store().testConnection(id);
  await store().togglePlugin(id, true);
  await store().retry();
  const problem = await store().connect(LOGIN, id);
  messages.push(describeServerProblem(problem ?? 'unknown'), JSON.stringify(store()));
  await store().disconnect(account);
  stop();

  const logged = log.mock.calls
    .flat()
    .map((value) => (value instanceof Error ? `${value.message} ${value.stack}` : String(value)));
  const told = [...messages, ...logged].join('\n');
  expect(told).toContain('“Book 01.epub” couldn’t be saved.');
  expect(told).toContain('[hidden]');
  for (const secret of [TOKEN, PASSWORD, typed]) expect(told).not.toContain(secret);
});
