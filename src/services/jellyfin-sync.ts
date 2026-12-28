import { z } from 'zod';
import { getAdapters } from '@/adapters';
import { isComicFormat } from '@/core/book-format';
import {
  buildPluginUpdate,
  checkStatus,
  fitToBook,
  JellyfinError,
  knownItemsUrl,
  NO_ITEM,
  playedUrl,
  pluginProgressUrl,
  positionKey,
  readPlayedStates,
  readPluginConflict,
  readPluginProgress,
  resolveProgress,
  viewsUrl,
  type ExchangedPosition,
  type RemoteProgress,
} from '@/core/jellyfin';
import { createQueue } from '@/core/queue';
import type { Book, BookFormat, EpochMs, ReadStatus } from '@/core/types';
import { findSession, loadSessions, openSession, type JellyfinSession } from './jellyfin-client';
import { getProgress, receiveProgress, setReadStatus } from './progress-service';
import { deleteValue, loadValue, saveValue, type Schema } from './stored-values';

/*
 * Tells Jellyfin what was read, and the other way round. Reading never waits for any of this. What
 * could not be sent stays noted, and goes out with the next sync.
 *
 * Without the plugin, a server only knows whether a book is finished. With it, also the position.
 */

/** Whether the server has the plugin. Unknown until it was asked. */
export type PluginState = 'unknown' | 'found' | 'missing';

interface BookNote {
  /** What the server last said or heard about the book being played. Null if that never came up. */
  played: boolean | null;
  /** What the server still has to hear about that. */
  wanted: boolean | null;
  /** `positionKey()` of what both sides had after the last sync. */
  position: string | null;
}

interface SyncNotes {
  plugin: PluginState;
  /** By the ID of the book in the library. */
  books: Record<string, BookNote>;
}

const EMPTY_NOTE: BookNote = { played: null, wanted: null, position: null };
const NO_NOTES: SyncNotes = { plugin: 'unknown', books: {} };

const notesSchema: Schema<SyncNotes> = z.object({
  plugin: z.enum(['unknown', 'found', 'missing']).catch('unknown'),
  books: z.record(
    z.object({
      played: z.boolean().nullable().catch(null),
      wanted: z.boolean().nullable().catch(null),
      position: z.string().nullable().catch(null),
    }),
  ),
});

const notesKey = (serverId: string) => `jellyfinSync:${serverId}`;
const loadNotes = (serverId: string) => loadValue(notesKey(serverId), notesSchema, NO_NOTES);

/** Short changes of the notes. They must not wait for a server, so requests have a queue of their own. */
const changing = createQueue();
const syncing = createQueue();

function changeNotes(serverId: string, change: (notes: SyncNotes) => SyncNotes): Promise<void> {
  return changing(async () => {
    // Notes about a server that is gone would stay forever.
    if (!(await findSession(serverId))) return;
    await saveValue(notesKey(serverId), change(await loadNotes(serverId)));
  });
}

const changeNote = (serverId: string, bookId: string, change: (note: BookNote) => BookNote) =>
  changeNotes(serverId, (notes) => ({
    ...notes,
    books: { ...notes.books, [bookId]: change(notes.books[bookId] ?? EMPTY_NOTE) },
  }));

const setPluginState = (serverId: string, plugin: PluginState) =>
  changeNotes(serverId, (notes) => ({ ...notes, plugin }));

export const forgetSyncNotes = (serverId: string): Promise<void> =>
  changing(() => deleteValue(notesKey(serverId)));

export const loadPluginState = async (serverId: string): Promise<PluginState> =>
  (await loadNotes(serverId)).plugin;

/** A book of the library that came from a server. */
interface LinkedBook {
  id: string;
  serverId: string;
  itemId: string;
  format: BookFormat;
  pageCount: number | null;
  readStatus: ReadStatus;
  wasOpened: boolean;
}

interface LinkedRow {
  id: string;
  jellyfin_server_id: string;
  jellyfin_item_id: string;
  format: BookFormat;
  page_count: number | null;
  read_status: ReadStatus;
  last_opened_at: number | null;
}

const LINKED_COLUMNS =
  'id, jellyfin_server_id, jellyfin_item_id, format, page_count, read_status, last_opened_at';

const toLinkedBook = (row: LinkedRow): LinkedBook => ({
  id: row.id,
  serverId: row.jellyfin_server_id,
  itemId: row.jellyfin_item_id,
  format: row.format,
  pageCount: row.page_count,
  readStatus: row.read_status,
  wasOpened: row.last_opened_at !== null,
});

async function listLinkedBooks(serverId: string): Promise<LinkedBook[]> {
  const rows = await getAdapters().database.query<LinkedRow>(
    `SELECT ${LINKED_COLUMNS} FROM books
     WHERE jellyfin_server_id = ? AND jellyfin_item_id IS NOT NULL ORDER BY added_at, id`,
    [serverId],
  );
  return rows.map(toLinkedBook);
}

async function findLinkedBook(bookId: string): Promise<LinkedBook | null> {
  const [row] = await getAdapters().database.query<LinkedRow>(
    `SELECT ${LINKED_COLUMNS} FROM books
     WHERE id = ? AND jellyfin_server_id IS NOT NULL AND jellyfin_item_id IS NOT NULL`,
    [bookId],
  );
  return row ? toLinkedBook(row) : null;
}

/** The end of a book was reached. Never rejects. */
export function bookFinished(bookId: string): Promise<void> {
  return quietly(async () => {
    const book = await findLinkedBook(bookId);
    if (!book) return;
    await changeNote(book.serverId, bookId, (note) => ({
      ...note,
      wanted: note.played === true ? null : true,
    }));
    await syncOneBook(book, { withPosition: false });
  });
}

/** What the reader says about a book, no matter how far they have read. */
export async function markBook(bookId: string, isRead: boolean): Promise<void> {
  await setReadStatus(bookId, isRead ? 'finished' : 'unread');
  const book = await findLinkedBook(bookId);
  if (!book) return;
  await changeNote(book.serverId, bookId, (note) => ({ ...note, wanted: isRead }));
  void quietly(() => syncOneBook(book, { withPosition: false }));
}

/** Sends what happened while a book was open. Never rejects. */
export function syncAfterReading(bookId: string): Promise<void> {
  return quietly(async () => {
    const book = await findLinkedBook(bookId);
    // Most of the time, somebody has only looked at a page.
    if (book && (await isPending(book))) await syncOneBook(book, { withPosition: true });
  });
}

/** Sends what is left from earlier, if there is anything. Never rejects. */
export function syncPending(): Promise<void> {
  return quietly(async () => {
    for (const { account } of await loadSessions()) {
      const books = await findPending(account.id);
      if (books.length === 0) continue;
      await quietly(() => syncing(() => syncBooks(account.id, books)));
    }
  });
}

/**
 * Compares all books with the server. Unlike everything else in here, rejects with a `JellyfinError`
 * if that is not possible, because the reader has asked for it.
 */
export function syncServer(serverId: string): Promise<void> {
  return syncing(async () => {
    const session = await openSession(serverId);
    if (session.account.bookreaderPluginEnabled) await checkPlugin(session);
    const books = await listLinkedBooks(serverId);
    // Otherwise it would look as if everything was fine while the server is off.
    if (books.length === 0) {
      const { baseUrl, userId } = session.account;
      await session.request('get', viewsUrl(baseUrl, userId));
    }
    await forgetDeletedBooks(serverId, books);
    await syncBooks(serverId, books);
  });
}

/** Asks the plugin about a book that does not exist, and notes whether it answers. */
export async function checkPlugin(session: JellyfinSession): Promise<PluginState> {
  const { id, baseUrl } = session.account;
  const { status, json } = await session.send('get', pluginProgressUrl(baseUrl, NO_ITEM));
  // These say nothing about the plugin.
  if (status === 401 || status === 403 || status >= 500) checkStatus(status);
  const state = readPluginProgress(status, json).state === 'missing' ? 'missing' : 'found';
  await setPluginState(id, state);
  return state;
}

/**
 * Notes which books are marked as played, for example while the reader looks at a library. A change
 * that the server has not heard about yet is newer.
 */
export async function receivePlayed(
  serverId: string,
  states: ReadonlyMap<string, boolean>,
): Promise<void> {
  for (const book of await listLinkedBooks(serverId)) {
    const isPlayed = states.get(book.itemId);
    if (isPlayed !== undefined) await receivePlayedState(book, isPlayed);
  }
}

/** Books whose played state on the server is about to change, by the ID they have there. */
export async function findUnsentStates(serverId: string): Promise<Map<string, boolean>> {
  const { books: notes } = await loadNotes(serverId);
  const books = await listLinkedBooks(serverId);
  return new Map(
    books.flatMap(({ id, itemId }) => {
      const wanted = notes[id]?.wanted ?? null;
      return wanted === null ? [] : [[itemId, wanted] as const];
    }),
  );
}

/**
 * Asks whether the book was read further on another device. Stores that position and returns it, or
 * returns null if the one on this device stays. Has to be called before the first page turn, so
 * that opening a book does not count as reading. Never rejects.
 */
export async function receiveNewerPosition(book: Book): Promise<ExchangedPosition | null> {
  let received: ExchangedPosition | null = null;
  await quietly(async () => {
    if (book.jellyfinServerId === null) return;
    const local = await readPosition(book);
    const [session, linked] = [
      await findSession(book.jellyfinServerId),
      await findLinkedBook(book.id),
    ];
    if (!session?.account.bookreaderPluginEnabled || !linked) return;
    const notes = await loadNotes(session.account.id);
    if (notes.plugin === 'missing') return;
    const remote = await notingMissingPlugin(session, () => fetchPosition(session, linked));
    if (!remote) return;
    const lastExchanged = notes.books[book.id]?.position ?? null;
    if (resolveProgress({ local, remote, lastExchanged }) !== 'pull') return;
    if (await storePosition(linked, remote, local)) received = remote;
  });
  return received;
}

/** Books with something that the server does not know yet. */
async function findPending(serverId: string): Promise<LinkedBook[]> {
  const pending: LinkedBook[] = [];
  for (const book of await listLinkedBooks(serverId)) if (await isPending(book)) pending.push(book);
  return pending;
}

async function isPending(book: LinkedBook): Promise<boolean> {
  const { plugin, books } = await loadNotes(book.serverId);
  const note = books[book.id] ?? EMPTY_NOTE;
  if (note.wanted !== null || isUnknownFinish(book, note)) return true;
  const session = await findSession(book.serverId);
  if (!session?.account.bookreaderPluginEnabled || plugin === 'missing') return false;
  const position = await readPosition(book);
  return position !== null && positionKey(position) !== note.position;
}

/** Finished before it was linked to the server, so there was nobody to tell. */
const isUnknownFinish = (book: LinkedBook, note: BookNote) =>
  book.readStatus === 'finished' && note.played === null;

const syncOneBook = (book: LinkedBook, { withPosition }: { withPosition: boolean }) =>
  syncing(async () => {
    const session = await findSession(book.serverId);
    if (!session) return;
    const { [book.id]: note = EMPTY_NOTE } = (await loadNotes(book.serverId)).books;
    if (note.wanted !== null) await sendPlayed(session, book, note.wanted);
    if (withPosition) await syncPositions(session, [book]);
    await noteSync(book.serverId);
  });

/** As many as fit into an address. */
const BOOKS_PER_REQUEST = 50;

async function syncBooks(serverId: string, books: readonly LinkedBook[]): Promise<void> {
  const session = await openSession(serverId);
  const { baseUrl, userId } = session.account;
  for (let start = 0; start < books.length; start += BOOKS_PER_REQUEST) {
    const some = books.slice(start, start + BOOKS_PER_REQUEST);
    const url = knownItemsUrl(
      baseUrl,
      userId,
      some.map(({ itemId }) => itemId),
    );
    const states = readPlayedStates(await session.request('get', url));
    for (const book of some) await syncPlayed(session, book, states.get(book.itemId));
  }
  await syncPositions(session, books);
  await noteSync(serverId);
}

async function noteSync(serverId: string): Promise<void> {
  await getAdapters().database.execute(
    'UPDATE jellyfin_servers SET last_synced_at = ? WHERE id = ?',
    [Date.now(), serverId],
  );
}

async function syncPlayed(
  session: JellyfinSession,
  book: LinkedBook,
  isPlayed: boolean | undefined,
): Promise<void> {
  // The server does not have the book any more.
  if (isPlayed === undefined) return;
  const { [book.id]: note = EMPTY_NOTE } = (await loadNotes(book.serverId)).books;
  const wanted = note.wanted ?? (isUnknownFinish(book, note) ? true : null);
  if (wanted !== null && wanted !== isPlayed) await sendPlayed(session, book, wanted);
  else await receivePlayedState(book, isPlayed);
}

async function sendPlayed(session: JellyfinSession, book: LinkedBook, isPlayed: boolean) {
  const { baseUrl, userId } = session.account;
  await session.request(isPlayed ? 'post' : 'delete', playedUrl(baseUrl, userId, book.itemId));
  await notePlayed(book, isPlayed);
}

/** The reader may have changed their mind while the request was on its way. */
const notePlayed = (book: LinkedBook, isPlayed: boolean) =>
  changeNote(book.serverId, book.id, (note) => ({
    ...note,
    played: isPlayed,
    wanted: note.wanted === isPlayed ? null : note.wanted,
  }));

async function receivePlayedState(book: LinkedBook, isPlayed: boolean): Promise<void> {
  const { [book.id]: note = EMPTY_NOTE } = (await loadNotes(book.serverId)).books;
  // Only somebody who takes it back says that a book is unread. Otherwise nobody has said anything,
  // and the server will hear of it if the book is finished here.
  const isNews = isPlayed ? note.played !== true : note.played === true;
  if (isNews || note.wanted === isPlayed) await notePlayed(book, isPlayed);
  // Whoever has started to read it here knows better how far they are.
  const isUntouched = book.readStatus === 'unread' && !book.wasOpened && note.wanted === null;
  if (isPlayed && isUntouched) await setReadStatus(book.id, 'finished');
}

/** Books that were deleted from the library. */
async function forgetDeletedBooks(serverId: string, books: readonly LinkedBook[]): Promise<void> {
  const known = new Set(books.map(({ id }) => id));
  await changeNotes(serverId, (notes) => ({
    ...notes,
    books: Object.fromEntries(Object.entries(notes.books).filter(([id]) => known.has(id))),
  }));
}

type LocalPosition = ExchangedPosition & { updatedAt: EpochMs };

async function readPosition({
  id,
  format,
}: Pick<LinkedBook, 'id' | 'format'>): Promise<LocalPosition | null> {
  const progress = await getProgress(id);
  if (!progress) return null;
  const { percent, locationCfi, pageIndex, updatedAt } = progress;
  return isComicFormat(format)
    ? { percent, cfi: null, pageIndex, updatedAt }
    : { percent, cfi: locationCfi, pageIndex: null, updatedAt };
}

const fitRemote = (remote: RemoteProgress, { format, pageCount }: LinkedBook) =>
  fitToBook(remote, { isComic: isComicFormat(format), pageCount });

/** Thrown to leave a sync early. Not a problem, because everything else works without the plugin. */
class PluginMissingError extends Error {
  override readonly name = 'PluginMissingError';
}

/** Null if nobody has read the book yet. */
async function fetchPosition(
  session: JellyfinSession,
  book: LinkedBook,
): Promise<RemoteProgress | null> {
  const url = pluginProgressUrl(session.account.baseUrl, book.itemId);
  const { status, json } = await session.send('get', url);
  if (status === 401 || status === 403 || status >= 500) checkStatus(status);
  const answer = readPluginProgress(status, json);
  if (answer.state === 'missing') throw new PluginMissingError();
  return answer.state === 'saved' ? fitRemote(answer.progress, book) : null;
}

async function syncPositions(
  session: JellyfinSession,
  books: readonly LinkedBook[],
): Promise<void> {
  const { id: serverId, bookreaderPluginEnabled } = session.account;
  if (!bookreaderPluginEnabled || (await loadPluginState(serverId)) === 'missing') return;
  await notingMissingPlugin(session, async () => {
    for (const book of books) await syncPosition(session, book);
  });
}

/** Notes if the plugin turns out to be missing. Kanso only asks again when the reader wants it to. */
async function notingMissingPlugin<T>(
  session: JellyfinSession,
  sync: () => Promise<T>,
): Promise<T | null> {
  try {
    return await sync();
  } catch (error) {
    if (!(error instanceof PluginMissingError)) throw error;
    await setPluginState(session.account.id, 'missing');
    return null;
  }
}

async function syncPosition(session: JellyfinSession, book: LinkedBook): Promise<void> {
  const local = await readPosition(book);
  const { [book.id]: note = EMPTY_NOTE } = (await loadNotes(book.serverId)).books;
  let remote = await fetchPosition(session, book);
  // Somebody else may save something at the same moment. If that happens twice, there is a next time.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const decision = resolveProgress({ local, remote, lastExchanged: note.position });
    if (decision === 'pull' && remote) {
      await storePosition(book, remote, local);
      return;
    }
    if (decision !== 'push' || !local) {
      if (remote) await notePosition(book, remote);
      return;
    }
    const conflict = await sendPosition(session, book, local, remote);
    if (!conflict) return;
    remote = conflict;
  }
}

/** Returns what the server has instead if that is newer. */
async function sendPosition(
  session: JellyfinSession,
  book: LinkedBook,
  local: LocalPosition,
  replaced: RemoteProgress | null,
): Promise<RemoteProgress | null> {
  const update = buildPluginUpdate({
    ...local,
    pageCount: book.pageCount,
    isFinished: book.readStatus === 'finished',
    replaces: replaced?.lastReadAt ?? null,
  });
  const url = pluginProgressUrl(session.account.baseUrl, book.itemId);
  const { status, json } = await session.send('put', url, update);
  if (status === 409) {
    const conflict = readPluginConflict(json);
    if (!conflict) throw new JellyfinError('not-jellyfin');
    return fitRemote(conflict, book);
  }
  // The plugin is there, since it has just answered. So it is the book that is gone.
  if (status === 404) return null;
  checkStatus(status);
  await notePosition(book, local);
  return null;
}

const notePosition = (book: LinkedBook, position: ExchangedPosition) =>
  changeNote(book.serverId, book.id, (note) => ({ ...note, position: positionKey(position) }));

async function storePosition(
  book: LinkedBook,
  remote: RemoteProgress,
  local: LocalPosition | null,
): Promise<boolean> {
  const { cfi, pageIndex, percent, isFinished } = remote;
  const isStored = await receiveProgress(
    book.id,
    { locationCfi: cfi, pageIndex: pageIndex ?? 0, percent },
    { isFinished, replaces: local?.updatedAt ?? null },
  );
  // Even if the reader was faster. Then only this device has changed since.
  await notePosition(book, remote);
  return isStored;
}

/** For everything that nobody waits for. The message of the error contains no secrets. */
async function quietly(sync: () => Promise<unknown>): Promise<void> {
  try {
    await sync();
  } catch (error) {
    console.info('Could not sync with Jellyfin', error);
  }
}
