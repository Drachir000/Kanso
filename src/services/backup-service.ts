import { getAdapters } from '@/adapters';
import type { SQLValue } from '@/adapters/database/types';
import {
  bookmarkKey,
  glossaryKey,
  highlightKey,
  mergeRows,
  sessionKey,
  takesSeriesFromBackup,
  vocabKey,
} from '@/core/backup-merge';
import {
  BACKUP_SETTING_KEYS,
  BACKUP_VERSION,
  KansoBackupV1Schema,
  parseBackup,
  type BackupBook,
  type BackupProblem,
  type KansoBackup,
} from '@/core/backup-schema';
import { backupFileNames } from '@/core/file-name';
import { customFontValue, BUILT_IN_FONTS } from '@/core/fonts';
import { normalizeSeriesKey } from '@/core/series-parser';
import type { AppSettings, Progress } from '@/core/types';
import { listAllBookmarks, listAllHighlights } from './annotation-service';
import { listBooks, type LibraryBook } from './book-query';
import { listAllGlossaryEntries } from './glossary-service';
import {
  loadSeriesAliases,
  loadStandaloneBooks,
  saveSeriesAliases,
  setStandalone,
} from './library-records';
import { listProgress } from './progress-service';
import {
  findOrCreateSeries,
  findSeries,
  listSeries,
  removeSeriesIfEmpty,
  type SeriesSummary,
} from './series-service';
import { loadSettings } from './settings-service';
import { listShelves } from './shelf-service';
import { listSessions } from './stats-service';
import { saveValue } from './stored-values';
import { listSavedVocab } from './vocab-service';

/*
 * Backups as one JSON file, and how they become a part of this device. The format is in
 * `core/backup-schema.ts`, and the rules for rows that both sides have are in
 * `core/backup-merge.ts`.
 */

export { ExportUnavailableError } from '@/adapters/native/types';

/** The file is no backup, or this version of Kanso cannot read it. */
export class BackupUnreadableError extends Error {
  override readonly name = 'BackupUnreadableError';
  constructor(
    readonly problem: BackupProblem,
    detail: string,
  ) {
    super(detail);
  }
}

/** What restoring would find. Everything about books only counts those that are on this device. */
export interface BackupPreview {
  valid: true;
  /** As ISO text. */
  exportedAt: string;
  bookCount: number;
  matchedLocalBooks: number;
  /** Titles of the books that are missing here. */
  unmatchedBooks: readonly string[];
  progressCount: number;
  bookmarkCount: number;
  highlightCount: number;
  glossaryCount: number;
  vocabCount: number;
  sessionCount: number;
  shelfCount: number;
  hasSettings: boolean;
}

export type BackupInspection = BackupPreview | { valid: false; problem: BackupProblem };

/** How much was new. All of it is 0 if the same backup is restored again. */
export interface RestoreSummary {
  matchedBooks: number;
  /** Titles of the books that are missing here. */
  unmatchedBooks: readonly string[];
  /** Positions that were newer in the backup. */
  progress: number;
  bookmarks: number;
  highlights: number;
  glossary: number;
  vocab: number;
  sessions: number;
  /** Glossary entries without a series on this device. */
  skippedGlossary: number;
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

/** Everything that the reader has made, without files, servers or keys. */
export async function createBackupJson(now = new Date()): Promise<string> {
  const { database } = getAdapters();
  // One moment for all tables, so that nothing in the file is about a book that is not in it.
  const backup = await database.transaction(() => collect(now));
  // Restoring refuses what does not fit, so that should be noticed now and not when it is needed.
  return `${JSON.stringify(KansoBackupV1Schema.parse(backup), null, 2)}\n`;
}

/** Saves a backup where the reader finds it. Resolves to where that is, for people to read. */
export async function exportBackup(): Promise<string> {
  const now = new Date();
  const { savedPath } = await getAdapters().nativeHooks.exportTextFile({
    text: await createBackupJson(now),
    ...backupFileNames(now),
    mimeType: 'application/json',
  });
  return savedPath;
}

async function collect(now: Date): Promise<KansoBackup> {
  const books = await listBooks();
  const series = await listSeries(books);
  const shelves = await listShelves();
  const aliases = Object.entries(await loadSeriesAliases());
  const standalone = new Set(await loadStandaloneBooks());
  const settings = await loadSettings();

  const hashes = new Map(books.map(({ id, fileHash }) => [id, fileHash]));
  const shelfNames = new Map(shelves.map(({ id, name }) => [id, name]));
  /** Replaces the id of the book. Rows without one belong to no book at all. */
  const withHash = <T extends { bookId: string }>(rows: readonly T[]) =>
    rows.flatMap(({ bookId, ...row }) => {
      const fileHash = hashes.get(bookId);
      return fileHash === undefined ? [] : [{ ...row, fileHash }];
    });
  const placements = await getAdapters().database.query<{
    book_id: string;
    shelf_id: string;
    added_at: number;
  }>('SELECT * FROM book_shelves ORDER BY added_at, book_id, shelf_id');

  return {
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    appVersion: __APP_VERSION__,
    books: books.map((book) => ({
      fileHash: book.fileHash,
      title: book.title,
      author: book.author,
      format: book.format,
      language: book.language,
      writingMode: book.writingMode,
      seriesId: book.seriesId,
      seriesIndex: book.seriesIndex,
      isStandalone: standalone.has(book.id),
      readStatus: book.readStatus,
      lastOpenedAt: book.lastOpenedAt,
    })),
    series: series.map(({ id, name, autoDetected }) => ({
      id,
      name,
      autoDetected,
      aliases: aliases.flatMap(([key, ids]) => (ids.includes(id) ? [key] : [])),
    })),
    shelves: shelves.map(({ name, sortOrder, createdAt }) => ({ name, sortOrder, createdAt })),
    bookShelves: withHash(
      placements.flatMap(({ book_id: bookId, shelf_id, added_at: addedAt }) => {
        const shelf = shelfNames.get(shelf_id);
        return shelf === undefined ? [] : [{ bookId, shelf, addedAt }];
      }),
    ),
    progress: withHash(await listProgress()),
    bookmarks: withHash(await listAllBookmarks()),
    highlights: withHash(await listAllHighlights()),
    seriesGlossary: (await listAllGlossaryEntries()).map(({ sourceBookId, ...entry }) => ({
      ...entry,
      sourceFileHash: hashes.get(sourceBookId ?? '') ?? null,
    })),
    savedVocab: (await listSavedVocab()).map(({ bookId, ...word }) => ({
      ...word,
      fileHash: hashes.get(bookId ?? '') ?? null,
    })),
    readingSessions: withHash(await listSessions()),
    settings: {
      ...pickBackupSettings(settings),
      comicReadingModes: renameKeys(settings.comicReadingModes, hashes),
    },
  };
}

/** Only what is on the list, so that nothing else can get in. */
const pickBackupSettings = (settings: AppSettings): KansoBackup['settings'] =>
  Object.fromEntries(BACKUP_SETTING_KEYS.map((key) => [key, settings[key]]));

/** Leaves out entries that have no new name. */
const renameKeys = <T>(
  record: Readonly<Record<string, T>>,
  names: ReadonlyMap<string, string>,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(record).flatMap(([key, value]) => {
      const name = names.get(key);
      return name === undefined ? [] : [[name, value]];
    }),
  );

// ---------------------------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------------------------

/** Resolves to the content of the file that was picked, or to null. Needs a user gesture. */
export async function pickBackup(): Promise<string | null> {
  const file = await getAdapters().fileSystem.pickBackupFile();
  return file && new TextDecoder().decode(file.bytes);
}

/** Says what is in a backup, without changing anything. */
export async function inspectBackupJson(json: string): Promise<BackupInspection> {
  const parsed = parseBackup(json);
  if (!parsed.valid) {
    console.warn('Not a usable backup:', parsed.detail);
    return { valid: false, problem: parsed.problem };
  }
  const { backup } = parsed;
  const { local, missing } = matchBooks(backup, await listBooks());
  const countHere = (rows: readonly { fileHash: string }[]) =>
    rows.filter(({ fileHash }) => local.has(fileHash)).length;
  return {
    valid: true,
    exportedAt: backup.exportedAt,
    bookCount: backup.books.length,
    matchedLocalBooks: local.size,
    unmatchedBooks: missing,
    progressCount: countHere(backup.progress),
    bookmarkCount: countHere(backup.bookmarks),
    highlightCount: countHere(backup.highlights),
    glossaryCount: backup.seriesGlossary.length,
    vocabCount: backup.savedVocab.length,
    sessionCount: countHere(backup.readingSessions),
    shelfCount: backup.shelves.length,
    hasSettings: Object.keys(backup.settings).length > 0,
  };
}

/**
 * Adds a backup to what is on this device. Nothing is deleted, and doing it twice changes nothing
 * the second time. Either all of it arrives or nothing. Whoever calls this has to load everything
 * again that it keeps in memory.
 */
export async function restoreBackupJson(
  json: string,
  { includeSettings }: { includeSettings: boolean },
): Promise<RestoreSummary> {
  const parsed = parseBackup(json);
  if (!parsed.valid) throw new BackupUnreadableError(parsed.problem, parsed.detail);
  return getAdapters().database.transaction(() => merge(parsed.backup, includeSettings));
}

function matchBooks(backup: KansoBackup, books: readonly LibraryBook[]) {
  const byHash = new Map(books.map((book) => [book.fileHash, book]));
  const local = new Map<string, LibraryBook>();
  const missing: string[] = [];
  for (const { fileHash, title } of backup.books) {
    const book = byHash.get(fileHash);
    if (book) local.set(fileHash, book);
    else missing.push(title);
  }
  return { local, missing };
}

/** Runs in a transaction. */
async function merge(backup: KansoBackup, includeSettings: boolean): Promise<RestoreSummary> {
  const { local, missing } = matchBooks(backup, await listBooks());
  /** Replaces the hash of the file, and leaves out what is about other books. */
  const withBookId = <T extends { fileHash: string }>(rows: readonly T[]) =>
    rows.flatMap(({ fileHash, ...row }) => {
      const book = local.get(fileHash);
      return book ? [{ ...row, bookId: book.id }] : [];
    });
  const bookIdOf = (fileHash: string | null) => local.get(fileHash ?? '')?.id ?? null;

  const seriesIds = await mergeSeriesOfBooks(backup, local);
  await mergeShelves(backup, withBookId(backup.bookShelves));
  const progress = await mergeProgress(backup.books, local, withBookId(backup.progress));

  const bookmarks = mergeRows(
    await listAllBookmarks(),
    withBookId(backup.bookmarks),
    bookmarkKey,
  ).added;
  await insertRows(
    'bookmarks',
    bookmarks.map((row) => ({
      id: row.id,
      book_id: row.bookId,
      location_cfi: row.locationCfi,
      page_index: row.pageIndex,
      chapter_title: row.chapterTitle,
      label: row.label,
      excerpt: row.excerpt,
      created_at: row.createdAt,
    })),
  );

  const highlights = await mergeHighlights(withBookId(backup.highlights));

  const glossary = backup.seriesGlossary.flatMap(({ sourceFileHash, ...entry }) => {
    const seriesId = seriesIds.get(entry.seriesId);
    return seriesId === undefined
      ? []
      : [{ ...entry, seriesId, sourceBookId: bookIdOf(sourceFileHash) }];
  });
  const vocab = backup.savedVocab.map(({ fileHash, ...word }) => ({
    ...word,
    bookId: bookIdOf(fileHash),
  }));
  const sessions = mergeRows(
    await listSessions(),
    withBookId(backup.readingSessions),
    sessionKey,
  ).added;
  await insertRows(
    'reading_sessions',
    sessions.map((row) => ({
      id: row.id,
      book_id: row.bookId,
      started_at: row.startedAt,
      ended_at: row.endedAt,
      duration_ms: row.durationMs,
    })),
  );

  const summary: RestoreSummary = {
    matchedBooks: local.size,
    unmatchedBooks: missing,
    progress,
    bookmarks: bookmarks.length,
    highlights,
    glossary: await mergeGlossary(glossary),
    vocab: await mergeVocab(vocab),
    sessions: sessions.length,
    skippedGlossary: backup.seriesGlossary.length - glossary.length,
  };
  if (includeSettings) await mergeSettings(backup.settings, local);
  return summary;
}

/**
 * Brings books into their series. Resolves to what the series of the backup are called here. Those
 * that no book on this device needs are only in there if they exist already.
 */
async function mergeSeriesOfBooks(
  backup: KansoBackup,
  local: ReadonlyMap<string, LibraryBook>,
): Promise<Map<string, string>> {
  const { database } = getAdapters();
  const before = new Map((await listSeries()).map((series) => [series.id, series]));
  const standalone = new Set(await loadStandaloneBooks());
  const inBackup = new Map(backup.series.map((series) => [series.id, series]));
  const ids = new Map<string, string>();
  const left = new Set<string>();

  const isDetectedHere = (id: string | null) => before.get(id ?? '')?.autoDetected ?? true;

  for (const { fileHash, seriesId, seriesIndex, isStandalone } of backup.books) {
    const book = local.get(fileHash);
    const series = inBackup.get(seriesId ?? '');
    if (!book) continue;
    const isTaken = takesSeriesFromBackup(
      {
        seriesId: book.seriesId,
        isDetected: isDetectedHere(book.seriesId),
        isStandalone: standalone.has(book.id),
      },
      { seriesId: series?.id ?? null, isDetected: series?.autoDetected ?? true, isStandalone },
    );
    if (!isTaken) continue;
    const target = series ? await findTarget(series, book, before, ids) : null;
    await database.execute('UPDATE books SET series_id = ?, series_index = ? WHERE id = ?', [
      target,
      target === null ? null : seriesIndex,
      book.id,
    ]);
    if (target === null) await setStandalone(book.id, true);
    else if (series?.autoDetected === false) {
      await database.execute('UPDATE series SET auto_detected = 0, updated_at = ? WHERE id = ?', [
        Date.now(),
        target,
      ]);
    }
    if (book.seriesId !== null && book.seriesId !== target) left.add(book.seriesId);
  }

  await findOtherSeries(backup, local, before, ids);
  await mergeAliases(backup, ids);
  // Only now, because another book may have moved into one of them.
  for (const id of left) await removeSeriesIfEmpty(id);
  return ids;
}

type BackupSeries = KansoBackup['series'][number];

async function findTarget(
  { id, name, autoDetected }: BackupSeries,
  book: LibraryBook,
  before: ReadonlyMap<string, SeriesSummary>,
  ids: Map<string, string>,
): Promise<string> {
  const known = ids.get(id);
  if (known !== undefined) return known;
  const target = before.has(id) ? id : await findOrCreateSeries(name, book, { autoDetected });
  ids.set(id, target);
  return target;
}

/** For glossaries: series that are here, although no book had to be moved into them. */
async function findOtherSeries(
  backup: KansoBackup,
  local: ReadonlyMap<string, LibraryBook>,
  before: ReadonlyMap<string, SeriesSummary>,
  ids: Map<string, string>,
): Promise<void> {
  const now = new Map((await listBooks()).map(({ id, seriesId }) => [id, seriesId]));
  for (const { id, name } of backup.series) {
    if (ids.has(id)) continue;
    const volumes = backup.books.filter(({ seriesId }) => seriesId === id);
    // The reader may have called it something else on this device.
    const ofVolumes = volumes
      .map(({ fileHash }) => now.get(local.get(fileHash)?.id ?? ''))
      .find((seriesId) => typeof seriesId === 'string');
    const found =
      (before.has(id) ? id : ofVolumes) ?? (await findSeries(name, volumes[0]?.format ?? 'epub'));
    if (found !== null) ids.set(id, found);
  }
}

/** New volumes with a former name find the series on this device, too. */
async function mergeAliases(backup: KansoBackup, ids: ReadonlyMap<string, string>): Promise<void> {
  const before = await loadSeriesAliases();
  const after = { ...before };
  let hasChanged = false;
  for (const { id, aliases } of backup.series) {
    const target = ids.get(id);
    if (target === undefined) continue;
    for (const alias of aliases) {
      const key = normalizeSeriesKey(alias);
      const known = after[key] ?? [];
      if (known.includes(target)) continue;
      after[key] = [...known, target];
      hasChanged = true;
    }
  }
  if (hasChanged) await saveSeriesAliases(after);
}

async function mergeShelves(
  backup: KansoBackup,
  placements: readonly { bookId: string; shelf: string; addedAt: number }[],
): Promise<void> {
  const before = await listShelves();
  const ids = new Map(before.map(({ id, name }) => [name.toLowerCase(), id]));
  const added = [];
  let sortOrder = Math.max(0, ...before.map((shelf) => shelf.sortOrder));
  for (const { name, createdAt } of [...backup.shelves].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const key = name.toLowerCase();
    if (ids.has(key)) continue;
    const id = crypto.randomUUID();
    ids.set(key, id);
    sortOrder += 1;
    added.push({ id, name, sort_order: sortOrder, created_at: createdAt });
  }
  await insertRows('shelves', added);
  await insertRows(
    'book_shelves',
    placements.flatMap(({ bookId, shelf, addedAt }) => {
      const shelfId = ids.get(shelf.toLowerCase());
      return shelfId === undefined
        ? []
        : [{ book_id: bookId, shelf_id: shelfId, added_at: addedAt }];
    }),
    'ON CONFLICT (book_id, shelf_id) DO NOTHING',
  );
}

/** The latest position wins. Resolves to how many of them came from the backup. */
async function mergeProgress(
  books: readonly BackupBook[],
  local: ReadonlyMap<string, LibraryBook>,
  incoming: readonly Progress[],
): Promise<number> {
  const { database } = getAdapters();
  const before = new Map((await listProgress()).map((row) => [row.bookId, row]));
  const newer = new Map(
    incoming
      .filter(({ bookId, updatedAt }) => updatedAt > (before.get(bookId)?.updatedAt ?? -1))
      .map((row) => [row.bookId, row]),
  );
  await insertRows(
    'progress',
    [...newer.values()].map((row) => ({
      book_id: row.bookId,
      location_cfi: row.locationCfi,
      chapter_index: row.chapterIndex,
      char_offset: row.charOffset,
      page_index: row.pageIndex,
      scroll_fraction: row.scrollFraction,
      percent: row.percent,
      updated_at: row.updatedAt,
    })),
    `ON CONFLICT (book_id) DO UPDATE SET
       location_cfi = excluded.location_cfi,
       chapter_index = excluded.chapter_index,
       char_offset = excluded.char_offset,
       page_index = excluded.page_index,
       scroll_fraction = excluded.scroll_fraction,
       percent = excluded.percent,
       updated_at = excluded.updated_at`,
  );

  for (const { fileHash, readStatus, lastOpenedAt, writingMode } of books) {
    const book = local.get(fileHash);
    if (!book) continue;
    // Somebody can mark a book as read without ever opening it.
    const isOnlyMarked = book.readStatus === 'unread' && !before.has(book.id);
    const after = {
      readStatus: newer.has(book.id) || isOnlyMarked ? readStatus : book.readStatus,
      lastOpenedAt: Math.max(book.lastOpenedAt ?? 0, lastOpenedAt ?? 0) || null,
      writingMode: book.writingMode === 'auto' ? writingMode : book.writingMode,
    };
    const isSame =
      after.readStatus === book.readStatus &&
      after.lastOpenedAt === book.lastOpenedAt &&
      after.writingMode === book.writingMode;
    if (isSame) continue;
    await database.execute(
      'UPDATE books SET read_status = ?, last_opened_at = ?, writing_mode = ? WHERE id = ?',
      [after.readStatus, after.lastOpenedAt, after.writingMode, book.id],
    );
  }
  return newer.size;
}

/** The latest colour and note win. */
async function mergeHighlights(
  incoming: Awaited<ReturnType<typeof listAllHighlights>>,
): Promise<number> {
  const { database } = getAdapters();
  const { added, changed } = mergeRows(
    await listAllHighlights(),
    incoming,
    highlightKey,
    (here, there) =>
      there.updatedAt > here.updatedAt
        ? { ...here, color: there.color, note: there.note, updatedAt: there.updatedAt }
        : null,
  );
  await insertRows(
    'highlights',
    added.map((row) => ({
      id: row.id,
      book_id: row.bookId,
      cfi_range: row.cfiRange,
      chapter_index: row.chapterIndex,
      chapter_title: row.chapterTitle,
      selected_text: row.selectedText,
      color: row.color,
      note: row.note,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
    })),
  );
  for (const { id, color, note, updatedAt } of changed) {
    await database.execute(
      'UPDATE highlights SET color = ?, note = ?, updated_at = ? WHERE id = ?',
      [color, note, updatedAt, id],
    );
  }
  return added.length + changed.length;
}

async function mergeGlossary(
  incoming: Awaited<ReturnType<typeof listAllGlossaryEntries>>,
): Promise<number> {
  const { added, changed } = mergeRows(
    await listAllGlossaryEntries(),
    incoming,
    glossaryKey,
    // The book was missing when this backup was restored before.
    (here, { sourceBookId }) =>
      here.sourceBookId === null && sourceBookId !== null ? { ...here, sourceBookId } : null,
  );
  await insertRows(
    'series_glossary',
    added.map((row) => ({
      id: row.id,
      series_id: row.seriesId,
      term: row.term,
      definition: row.definition,
      source_book_id: row.sourceBookId,
      source_chapter_index: row.sourceChapterIndex,
      source_cfi: row.sourceCfi,
      created_at: row.createdAt,
    })),
  );
  for (const { id, sourceBookId } of changed) {
    await getAdapters().database.execute(
      'UPDATE series_glossary SET source_book_id = ? WHERE id = ?',
      [sourceBookId, id],
    );
  }
  return added.length;
}

async function mergeVocab(incoming: Awaited<ReturnType<typeof listSavedVocab>>): Promise<number> {
  const { added, changed } = mergeRows(
    await listSavedVocab(),
    incoming,
    vocabKey,
    (here, { bookId }) => (here.bookId === null && bookId !== null ? { ...here, bookId } : null),
  );
  await insertRows(
    'saved_vocab',
    added.map((row) => ({
      id: row.id,
      word: row.word,
      reading: row.reading,
      base_form: row.baseForm,
      meaning: row.meaning,
      context_sentence: row.contextSentence,
      book_id: row.bookId,
      book_title: row.bookTitle,
      created_at: row.createdAt,
    })),
  );
  for (const { id, bookId } of changed) {
    await getAdapters().database.execute('UPDATE saved_vocab SET book_id = ? WHERE id = ?', [
      bookId,
      id,
    ]);
  }
  return added.length;
}

async function mergeSettings(
  settings: KansoBackup['settings'],
  local: ReadonlyMap<string, LibraryBook>,
): Promise<void> {
  const before = await loadSettings();
  const fonts = new Set([
    ...BUILT_IN_FONTS.map(({ value }) => value),
    ...before.customFonts.map(customFontValue),
  ]);
  const bookIds = new Map([...local].map(([fileHash, { id }]) => [fileHash, id]));
  const after: KansoBackup['settings'] = {
    ...settings,
    comicReadingModes: {
      ...before.comicReadingModes,
      ...renameKeys(settings.comicReadingModes ?? {}, bookIds),
    },
  };
  // An imported font only exists on the device where that happened.
  for (const key of ['preset:epub:horizontal', 'preset:epub:vertical-rl'] as const) {
    const preset = after[key];
    if (!preset || fonts.has(preset.fontFamily)) continue;
    after[key] = { ...preset, fontFamily: before[key].fontFamily };
  }
  for (const key of BACKUP_SETTING_KEYS) {
    if (after[key] !== undefined) await saveValue(key, after[key]);
  }
}

/** SQLite has a limit for the values of one statement, and Android's is the lowest. */
const MAX_VALUES = 900;

/** One statement for many rows, which is much faster than one for each. */
async function insertRows(
  table: string,
  rows: readonly Readonly<Record<string, SQLValue>>[],
  onConflict = '',
): Promise<void> {
  const [first] = rows;
  if (!first) return;
  const columns = Object.keys(first);
  const batchSize = Math.floor(MAX_VALUES / columns.length);
  const placeholders = `(${columns.map(() => '?').join(', ')})`;
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    await getAdapters().database.execute(
      `INSERT INTO ${table} (${columns.join(', ')})
       VALUES ${batch.map(() => placeholders).join(', ')} ${onConflict}`,
      batch.flatMap((row) => columns.map((column) => row[column] ?? null)),
    );
  }
}
