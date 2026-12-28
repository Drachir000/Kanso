import { getAdapters } from '@/adapters';
import {
  downloadUrl,
  itemsUrl,
  JellyfinError,
  logoutUrl,
  normalizeServerUrl,
  readItems,
  readLibraries,
  viewsUrl,
  type ItemsQuery,
  type JellyfinItem,
  type JellyfinLibrary,
} from '@/core/jellyfin';
import { createQueue } from '@/core/queue';
import {
  findSession,
  loadSessions,
  logIn,
  openSession,
  type JellyfinAccount,
} from './jellyfin-client';
import { forgetCovers } from './jellyfin-covers';
import {
  checkPlugin,
  findUnsentStates,
  forgetSyncNotes,
  loadPluginState,
  receivePlayed,
  type PluginState,
} from './jellyfin-sync';
import {
  appStorage,
  getBookById,
  importBookFiles,
  type ImportFailure,
  type LibraryBook,
} from './library-service';

/*
 * Servers of the reader: signing in, browsing, and taking books along. The books are ordinary ones
 * afterwards. They stay when a server is disconnected, and never need it for reading.
 */

export { loadServerCoverObjectUrl } from './jellyfin-covers';
export type { JellyfinAccount } from './jellyfin-client';
export {
  bookFinished,
  loadPluginState,
  markBook,
  receiveNewerPosition,
  syncAfterReading,
  syncPending,
  syncServer,
  type PluginState,
} from './jellyfin-sync';

export async function listServers(): Promise<JellyfinAccount[]> {
  return (await loadSessions()).map(({ account }) => account);
}

export interface Credentials {
  /** Empty for the name of the computer. */
  name?: string;
  baseUrl: string;
  username: string;
  password: string;
}

/**
 * Signs in, and keeps the token instead of the password. The ID comes from Jellyfin, so signing in
 * again renews the token of the same server, and brings back the links of books after a disconnect.
 * `renews` keeps Jellyfin from listing this device twice.
 */
export async function connectServer(
  { name = '', baseUrl, username, password }: Credentials,
  { renews }: { renews?: string } = {},
): Promise<JellyfinAccount> {
  const url = normalizeServerUrl(baseUrl);
  if (url === null) throw new JellyfinError('no-address');
  const { database } = getAdapters();
  const [known] = await database.query<{ device_id: string }>(
    'SELECT device_id FROM jellyfin_servers WHERE id = ?',
    [renews ?? ''],
  );
  const deviceId = known?.device_id ?? crypto.randomUUID();
  const login = await logIn({ baseUrl: url, username: username.trim(), password, deviceId });

  const id = `${login.serverId}-${login.userId}`;
  await database.execute(
    `INSERT INTO jellyfin_servers
       (id, name, base_url, user_id, username, access_token, device_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name,
       base_url = excluded.base_url,
       username = excluded.username,
       access_token = excluded.access_token,
       device_id = excluded.device_id`,
    [
      id,
      name.trim() || new URL(url).hostname,
      url,
      login.userId,
      login.username || username.trim(),
      login.accessToken,
      deviceId,
      Date.now(),
    ],
  );
  return (await openSession(id)).account;
}

/** Books that came from the server stay in the library, and know where they came from. */
export async function disconnectServer(serverId: string): Promise<void> {
  const session = await findSession(serverId);
  await getAdapters().database.execute('DELETE FROM jellyfin_servers WHERE id = ?', [serverId]);
  await forgetSyncNotes(serverId);
  await forgetCovers(serverId);
  // Makes the token worthless. If the server is off, the reader can still do that over there.
  session
    ?.request('post', logoutUrl(session.account.baseUrl))
    .catch((error: unknown) => console.info('Could not sign out of Jellyfin', error));
}

/** Turning it on also finds out if the server has the plugin. */
export async function toggleBookreaderPlugin(
  serverId: string,
  enabled: boolean,
): Promise<PluginState> {
  await getAdapters().database.execute(
    'UPDATE jellyfin_servers SET bookreader_plugin_enabled = ? WHERE id = ?',
    [enabled ? 1 : 0, serverId],
  );
  return enabled ? checkPlugin(await openSession(serverId)) : loadPluginState(serverId);
}

/** Rejects with a `JellyfinError` that says what is wrong. */
export async function testConnection(serverId: string): Promise<{ libraries: number }> {
  const session = await openSession(serverId);
  const libraries = await listBookLibraries(serverId);
  if (session.account.bookreaderPluginEnabled) await checkPlugin(session);
  return { libraries: libraries.length };
}

export async function listBookLibraries(serverId: string): Promise<JellyfinLibrary[]> {
  const session = await openSession(serverId);
  const { baseUrl, userId } = session.account;
  return readLibraries(await session.request('get', viewsUrl(baseUrl, userId)));
}

export interface JellyfinBookItem extends JellyfinItem {
  /** The same book in the library of this device. Null if it was not downloaded. */
  localBookId: string | null;
}

export interface JellyfinBookPage {
  items: JellyfinBookItem[];
  /** Where to go on. Null at the end. */
  nextIndex: number | null;
}

export async function listLibraryItems(
  serverId: string,
  library: JellyfinLibrary,
  query: ItemsQuery = {},
): Promise<JellyfinBookPage> {
  const session = await openSession(serverId);
  const { baseUrl, userId } = session.account;
  const url = itemsUrl(baseUrl, userId, library.id, query);
  const page = readItems(await session.request('get', url), library, query.startIndex);

  await receivePlayed(serverId, new Map(page.items.map(({ id, isPlayed }) => [id, isPlayed])));
  const unsent = await findUnsentStates(serverId);
  const items = page.items.map((item) => ({
    ...item,
    isPlayed: unsent.get(item.id) ?? item.isPlayed,
  }));
  return { ...page, items: await findDownloaded(serverId, items) };
}

/** Checks again which books are on this device. */
export async function findDownloaded<T extends JellyfinItem>(
  serverId: string,
  items: readonly T[],
): Promise<(T & { localBookId: string | null })[]> {
  const rows = await getAdapters().database.query<{ id: string; jellyfin_item_id: string }>(
    'SELECT id, jellyfin_item_id FROM books WHERE jellyfin_server_id = ?',
    [serverId],
  );
  const local = new Map(rows.map((row) => [row.jellyfin_item_id, row.id]));
  return items.map((item) => ({ ...item, localBookId: local.get(item.id) ?? null }));
}

export type DownloadPhase =
  | { phase: 'downloading'; received: number; total: number | null }
  /** The file is there and becomes a book. Too late to cancel. */
  | { phase: 'adding' };

export type DownloadResult =
  /** `isNew` is false if the same file was in the library before. */
  | { status: 'added'; book: LibraryBook; isNew: boolean }
  | { status: 'cancelled' }
  | { status: 'failed'; filename: string; reason: ImportFailure };

/** Only one at a time, so there is never more than one unfinished file. */
const INCOMING = 'incoming/jellyfin-book';
const inOrder = createQueue();

/**
 * Downloads the original file of a book and adds it to the library, like one that was picked. Waits
 * until the downloads before it are done. Rejects with a `JellyfinError` if the server is the problem.
 */
export function downloadBook(
  serverId: string,
  item: JellyfinItem,
  options: { onProgress?: (progress: DownloadPhase) => void; signal?: AbortSignal } = {},
): Promise<DownloadResult> {
  const { onProgress = () => undefined, signal } = options;
  return inOrder(async () => {
    try {
      signal?.throwIfAborted();
      const session = await openSession(serverId);
      const url = downloadUrl(session.account.baseUrl, item.id);
      onProgress({ phase: 'downloading', received: 0, total: null });
      const report = (received: number, total: number | null) =>
        onProgress({ phase: 'downloading', received, total });
      await session.download(url, INCOMING, report, signal);
      onProgress({ phase: 'adding' });
      return await addDownloaded(serverId, item);
    } catch (error) {
      if (signal?.aborted) return { status: 'cancelled' };
      if (error instanceof JellyfinError) throw error;
      console.error('Could not save a download', error);
      return { status: 'failed', filename: item.filename, reason: 'not-saved' };
    } finally {
      await getAdapters()
        .fileSystem.deleteAppFile(INCOMING)
        .catch((error: unknown) => console.error('Could not delete a download', error));
    }
  });
}

async function addDownloaded(serverId: string, item: JellyfinItem): Promise<DownloadResult> {
  const { database, fileSystem } = getAdapters();
  const { filename, series } = item;
  const [result] = await importBookFiles([
    {
      name: filename,
      read: () => fileSystem.readFileBytes(INCOMING, appStorage()),
      appFile: INCOMING,
      seriesFallback: series && series.index !== null ? { ...series, index: series.index } : null,
    },
  ]);
  if (!result) throw new Error('The import has no result');
  if (result.status === 'failed') return result;

  const { id } = result.book;
  await database.execute(
    'UPDATE books SET jellyfin_server_id = ?, jellyfin_item_id = ? WHERE id = ?',
    [serverId, item.id, id],
  );
  await receivePlayed(serverId, new Map([[item.id, item.isPlayed]]));
  const book = await getBookById(id);
  if (!book) throw new Error('The new book is missing from the library');
  return { status: 'added', book, isNew: result.status === 'imported' };
}
