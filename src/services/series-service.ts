import { getAdapters } from '@/adapters';
import { isComicFormat } from '@/core/book-format';
import { normalizeSortTitle } from '@/core/book-text';
import { normalizeText } from '@/core/chapter-text';
import { deviceFilename, isOwnFile } from '@/core/device-path';
import { seriesPercent } from '@/core/library-filter';
import {
  compareVolumes,
  detectSeriesInfo,
  normalizeSeriesKey,
  renumberVolumes,
  type SeriesInfo,
} from '@/core/series-parser';
import type { Book, BookFormat, Series, StorageKind } from '@/core/types';
import { getBookById, listBooks, type LibraryBook } from './book-query';
import {
  loadSeriesAliases,
  loadStandaloneBooks,
  saveSeriesAliases,
  setStandalone,
} from './library-records';

export interface SeriesSummary extends Series {
  /** In reading order. Empty if nothing but the glossary is left. */
  volumes: LibraryBook[];
  /** How much of the whole series has been read, 0..100. */
  percent: number;
}

interface SeriesRow {
  id: string;
  name: string;
  sort_name: string;
  auto_detected: number;
  created_at: number;
  updated_at: number;
}

/** In alphabetical order. Whoever has already loaded all books can pass them on. */
export async function listSeries(books?: readonly LibraryBook[]): Promise<SeriesSummary[]> {
  const rows = await getAdapters().database.query<SeriesRow>('SELECT * FROM series');
  const all = books ?? (await listBooks());
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  return rows
    .map((row) => {
      const volumes = all.filter(({ seriesId }) => seriesId === row.id).sort(compareVolumes);
      return {
        id: row.id,
        name: row.name,
        sortName: row.sort_name,
        autoDetected: row.auto_detected === 1,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        volumes,
        percent: seriesPercent(volumes),
      };
    })
    .sort((a, b) => collator.compare(a.sortName, b.sortName) || a.createdAt - b.createdAt);
}

/** New volumes with the old name still find the series. */
export async function renameSeries(seriesId: string, newName: string): Promise<void> {
  const { database } = getAdapters();
  const name = cleanSeriesName(newName);
  await database.transaction(async () => {
    const before = await readSeries(seriesId);
    if (before.name === name) return;
    const [volume] = await database.query<{ language: string }>(
      'SELECT language FROM books WHERE series_id = ? LIMIT 1',
      [seriesId],
    );
    await database.execute(
      `UPDATE series SET name = ?, sort_name = ?, auto_detected = 0, updated_at = ? WHERE id = ?`,
      [name, normalizeSortTitle(name, volume?.language), Date.now(), seriesId],
    );
    await addAlias(before.name, seriesId);
  });
}

/**
 * Moves everything into the target, which keeps its name, and removes the source. The volumes keep
 * their numbers. New volumes with the name of the source go to the target from now on.
 */
export async function mergeSeries(sourceSeriesId: string, targetSeriesId: string): Promise<void> {
  if (sourceSeriesId === targetSeriesId)
    throw new TypeError('A series is already a part of itself');
  const { database } = getAdapters();
  await database.transaction(async () => {
    const source = await readSeries(sourceSeriesId);
    await readSeries(targetSeriesId);
    for (const table of ['books', 'series_glossary']) {
      await database.execute(`UPDATE ${table} SET series_id = ? WHERE series_id = ?`, [
        targetSeriesId,
        sourceSeriesId,
      ]);
    }
    // Only now, because its glossary would be deleted with it.
    await database.execute('DELETE FROM series WHERE id = ?', [sourceSeriesId]);
    await markManual(targetSeriesId);
    await replaceInAliases(sourceSeriesId, targetSeriesId);
    await addAlias(source.name, targetSeriesId);
  });
}

/**
 * Moves a book into another series, or takes it out with `null`. Without a number, it keeps the one
 * it has, or gets the one in its title. From then on, nothing but the reader moves it again.
 */
export async function assignBookToSeries(
  bookId: string,
  seriesId: string | null,
  seriesIndex?: number | null,
): Promise<void> {
  await getAdapters().database.transaction(async () => {
    const book = await getBookById(bookId);
    if (book) await assign(book, seriesId, seriesIndex);
  });
}

/** Puts a book into a series that may not exist yet. */
export async function assignBookToNamedSeries(
  bookId: string,
  name: string,
  seriesIndex?: number | null,
): Promise<string> {
  const seriesName = cleanSeriesName(name);
  return getAdapters().database.transaction(async () => {
    const book = await getBookById(bookId);
    if (!book) throw new Error('This book is not in the library');
    const seriesId = await findOrCreateSeries(seriesName, book, { autoDetected: false });
    await assign(book, seriesId, seriesIndex);
    return seriesId;
  });
}

export async function addBooksToSeries(
  seriesId: string,
  bookIds: readonly string[],
): Promise<void> {
  await getAdapters().database.transaction(async () => {
    for (const bookId of bookIds) {
      const book = await getBookById(bookId);
      if (book) await assign(book, seriesId);
    }
  });
}

/** Brings all volumes into this order. See `renumberVolumes()` for the numbers they get. */
export async function reorderSeriesBooks(
  seriesId: string,
  orderedBookIds: readonly string[],
): Promise<void> {
  const { database } = getAdapters();
  await database.transaction(async () => {
    const rows = await database.query<{ id: string; series_index: number | null }>(
      'SELECT id, series_index FROM books WHERE series_id = ?',
      [seriesId],
    );
    const before = new Map(rows.map((row) => [row.id, row.series_index]));
    const isComplete =
      orderedBookIds.length === before.size &&
      new Set(orderedBookIds).size === before.size &&
      orderedBookIds.every((id) => before.has(id));
    if (!isComplete) throw new Error('These are not the volumes of the series');

    const numbers = renumberVolumes(orderedBookIds.map((id) => before.get(id) ?? null));
    for (const [position, id] of orderedBookIds.entries()) {
      const index = numbers[position] ?? null;
      if (index === before.get(id)) continue;
      await database.execute('UPDATE books SET series_index = ? WHERE id = ?', [index, id]);
    }
    await markManual(seriesId);
  });
}

/** Only for a series without volumes, which its glossary keeps alive. */
export async function deleteEmptySeries(seriesId: string): Promise<void> {
  await getAdapters().database.execute(
    `DELETE FROM series
     WHERE id = ? AND NOT EXISTS (SELECT 1 FROM books WHERE series_id = series.id)`,
    [seriesId],
  );
}

/*
 * Parts of larger changes. They have to run in a transaction, because more than one statement
 * belongs together.
 */

/**
 * Puts a book into the series that was detected. A doubtful number, as in "Fahrenheit 451", only
 * counts once there is another volume.
 */
export async function groupBook(
  book: Pick<Book, 'id' | 'format' | 'language'>,
  info: SeriesInfo | null,
): Promise<boolean> {
  if (!info) return false;
  const others = await findUngroupedVolumes(book, normalizeSeriesKey(info.name));
  if (!info.isCertain) {
    const isKnown = (await findSeries(info.name, book.format)) !== null;
    if (!isKnown && !others.some(({ index }) => index !== info.index)) return false;
  }
  const seriesId = await findOrCreateSeries(info.name, book, { autoDetected: true });
  for (const { id, index } of [{ id: book.id, index: info.index }, ...others]) {
    await setSeries(id, seriesId, index);
  }
  return true;
}

export async function findOrCreateSeries(
  name: string,
  book: Pick<Book, 'format' | 'language'>,
  { autoDetected }: { autoDetected: boolean },
): Promise<string> {
  const existing = await findSeries(name, book.format);
  if (existing !== null) return existing;
  const id = crypto.randomUUID();
  const now = Date.now();
  await getAdapters().database.execute(
    `INSERT INTO series (id, name, sort_name, auto_detected, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, name, normalizeSortTitle(name, book.language), autoDetected ? 1 : 0, now, now],
  );
  return id;
}

/** A series without volumes disappears, unless somebody has written a glossary for it. */
export async function removeSeriesIfEmpty(seriesId: string | null): Promise<void> {
  if (seriesId === null) return;
  await getAdapters().database.execute(
    `DELETE FROM series WHERE id = ?
       AND NOT EXISTS (SELECT 1 FROM books WHERE series_id = series.id)
       AND NOT EXISTS (SELECT 1 FROM series_glossary WHERE series_id = series.id)`,
    [seriesId],
  );
}

export function cleanSeriesName(name: string): string {
  const cleaned = normalizeText(name);
  if (cleaned === '') throw new TypeError('A series needs a name');
  return cleaned;
}

/**
 * The series of this name for a book of this kind. A novel and the manga made from it often share
 * their name, but not their volumes. Only a series that has both, because the reader wanted it so,
 * takes both. Whoever is called like that now comes before those that were called like that once.
 */
export async function findSeries(name: string, format: BookFormat): Promise<string | null> {
  const rows = await getAdapters().database.query<{
    id: string;
    name: string;
    format: BookFormat | null;
  }>(
    `SELECT DISTINCT series.id, series.name, books.format, series.created_at
     FROM series LEFT JOIN books ON books.series_id = series.id
     ORDER BY series.created_at, series.id`,
  );
  const isEmpty = (row: (typeof rows)[number]) => row.format === null;
  const fitting = rows.filter(
    (row) => isEmpty(row) || (row.format && isComicFormat(row.format) === isComicFormat(format)),
  );
  const key = normalizeSeriesKey(name);
  const named = fitting.find((row) => normalizeSeriesKey(row.name) === key);
  if (named) return named.id;
  const formerly = (await loadSeriesAliases())[key] ?? [];
  return fitting.find(({ id }) => formerly.includes(id))?.id ?? null;
}

interface UngroupedRow {
  id: string;
  title: string;
  format: BookFormat;
  file_path: string;
  storage_kind: StorageKind;
}

/** Books that belong to no series, but whose names say that they should be in this one. */
async function findUngroupedVolumes(
  book: Pick<Book, 'id' | 'format'>,
  key: string,
): Promise<{ id: string; index: number | null }[]> {
  const rows = await getAdapters().database.query<UngroupedRow>(
    'SELECT id, title, format, file_path, storage_kind FROM books WHERE series_id IS NULL AND id <> ?',
    [book.id],
  );
  const standalone = new Set(await loadStandaloneBooks());
  return rows
    .filter(
      ({ id, format }) =>
        !standalone.has(id) && isComicFormat(format) === isComicFormat(book.format),
    )
    .flatMap(({ id, title, file_path, storage_kind }) => {
      const filename = isOwnFile(storage_kind) ? null : deviceFilename(file_path);
      const info = detectSeriesInfo({ title, filename });
      return info && normalizeSeriesKey(info.name) === key ? [{ id, index: info.index }] : [];
    });
}

async function assign(
  book: LibraryBook,
  seriesId: string | null,
  seriesIndex?: number | null,
): Promise<void> {
  if (seriesId === null) {
    if (book.seriesId === null) return;
    await setSeries(book.id, null, null);
  } else {
    const { name } = await readSeries(seriesId);
    const index = seriesIndex === undefined ? guessIndex(book, name) : seriesIndex;
    if (seriesId === book.seriesId && index === book.seriesIndex) return;
    await setSeries(book.id, seriesId, index);
    await markManual(seriesId);
  }
  await setStandalone(book.id, seriesId === null);
  if (book.seriesId === null || book.seriesId === seriesId) return;
  await markManual(book.seriesId);
  await removeSeriesIfEmpty(book.seriesId);
}

function guessIndex(book: LibraryBook, seriesName: string): number | null {
  if (book.seriesIndex !== null) return book.seriesIndex;
  const info = detectSeriesInfo({ title: book.title, filename: deviceFilename(book.filePath) });
  if (!info) return null;
  const isSame = normalizeSeriesKey(info.name) === normalizeSeriesKey(seriesName);
  return info.isCertain || isSame ? info.index : null;
}

async function setSeries(bookId: string, seriesId: string | null, index: number | null) {
  await getAdapters().database.execute(
    'UPDATE books SET series_id = ?, series_index = ? WHERE id = ?',
    [seriesId, index, bookId],
  );
}

async function markManual(seriesId: string): Promise<void> {
  await getAdapters().database.execute(
    'UPDATE series SET auto_detected = 0, updated_at = ? WHERE id = ?',
    [Date.now(), seriesId],
  );
}

async function readSeries(seriesId: string): Promise<{ name: string }> {
  const [row] = await getAdapters().database.query<{ name: string }>(
    'SELECT name FROM series WHERE id = ?',
    [seriesId],
  );
  if (!row) throw new Error('This series does not exist any more');
  return row;
}

async function addAlias(name: string, seriesId: string): Promise<void> {
  const aliases = await loadSeriesAliases();
  const key = normalizeSeriesKey(name);
  const ids = aliases[key] ?? [];
  if (!ids.includes(seriesId)) await saveSeriesAliases({ ...aliases, [key]: [...ids, seriesId] });
}

async function replaceInAliases(before: string, after: string): Promise<void> {
  const aliases = Object.entries(await loadSeriesAliases()).map(([key, ids]) => [
    key,
    [...new Set(ids.map((id) => (id === before ? after : id)))],
  ]);
  await saveSeriesAliases(Object.fromEntries(aliases) as Record<string, string[]>);
}
