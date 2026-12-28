import { getAdapters } from '@/adapters';
import { normalizeText } from '@/core/chapter-text';
import type { GlossaryEntry } from '@/core/types';
import { getBookById } from './book-query';
import { cleanSeriesName, findOrCreateSeries } from './series-service';

/** An entry together with what its source is called now. */
export interface GlossaryCard extends GlossaryEntry {
  /** Null if the book was removed, or if there never was one. */
  sourceTitle: string | null;
}

export interface NewGlossaryEntry {
  term: string;
  definition: string;
  sourceBookId?: string | null;
  sourceChapterIndex?: number | null;
  sourceCfi?: string | null;
}

interface GlossaryRow {
  id: string;
  series_id: string;
  term: string;
  definition: string;
  source_book_id: string | null;
  source_chapter_index: number | null;
  source_cfi: string | null;
  created_at: number;
}

const toEntry = (row: GlossaryRow): GlossaryEntry => ({
  id: row.id,
  seriesId: row.series_id,
  term: row.term,
  definition: row.definition,
  sourceBookId: row.source_book_id,
  sourceChapterIndex: row.source_chapter_index,
  sourceCfi: row.source_cfi,
  createdAt: row.created_at,
});

/** In alphabetical order. */
export async function listGlossary(seriesId: string): Promise<GlossaryCard[]> {
  const rows = await getAdapters().database.query<GlossaryRow & { source_title: string | null }>(
    `SELECT series_glossary.*, books.title AS source_title
     FROM series_glossary LEFT JOIN books ON books.id = series_glossary.source_book_id
     WHERE series_glossary.series_id = ?`,
    [seriesId],
  );
  return rows
    .map((row) => ({ ...toEntry(row), sourceTitle: row.source_title }))
    .sort((a, b) => a.term.localeCompare(b.term) || a.createdAt - b.createdAt);
}

/** Of all series, the oldest one first. */
export async function listAllGlossaryEntries(): Promise<GlossaryEntry[]> {
  const rows = await getAdapters().database.query<GlossaryRow>(
    'SELECT * FROM series_glossary ORDER BY created_at, id',
  );
  return rows.map(toEntry);
}

export async function pinToGlossary(
  entry: NewGlossaryEntry & { seriesId: string },
): Promise<GlossaryEntry> {
  const created: GlossaryEntry = {
    id: crypto.randomUUID(),
    seriesId: entry.seriesId,
    term: cleanTerm(entry.term),
    definition: entry.definition.trim(),
    sourceBookId: entry.sourceBookId ?? null,
    sourceChapterIndex: entry.sourceChapterIndex ?? null,
    sourceCfi: entry.sourceCfi ?? null,
    createdAt: Date.now(),
  };
  await insertGlossaryEntry(created);
  return created;
}

/** Also brings back a deleted entry exactly as it was. */
export async function insertGlossaryEntry(entry: GlossaryEntry): Promise<void> {
  await getAdapters().database.execute(
    `INSERT INTO series_glossary (id, series_id, term, definition, source_book_id,
       source_chapter_index, source_cfi, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.seriesId,
      entry.term,
      entry.definition,
      entry.sourceBookId,
      entry.sourceChapterIndex,
      entry.sourceCfi,
      entry.createdAt,
    ],
  );
}

export async function updateGlossaryEntry(
  id: string,
  { term, definition }: { term: string; definition: string },
): Promise<void> {
  await getAdapters().database.execute(
    'UPDATE series_glossary SET term = ?, definition = ? WHERE id = ?',
    [cleanTerm(term), definition.trim(), id],
  );
}

export async function deleteGlossaryEntry(id: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM series_glossary WHERE id = ?', [id]);
}

/**
 * For the first entry of a book that belongs to no series: puts the book into one, and the entry
 * into its glossary. A series with the same name is used if there is one. The book gets no number,
 * so it never counts as an earlier volume before the reader says so.
 */
export async function createSeriesAndPin({
  bookId,
  seriesName,
  entry,
}: {
  bookId: string;
  seriesName: string;
  entry: NewGlossaryEntry;
}): Promise<GlossaryEntry> {
  const { database } = getAdapters();
  const name = cleanSeriesName(seriesName);
  cleanTerm(entry.term);
  return database.transaction(async () => {
    const book = await getBookById(bookId);
    if (!book) throw new Error('This book is not in the library');
    if (book.seriesId !== null) return pinToGlossary({ ...entry, seriesId: book.seriesId });
    const seriesId = await findOrCreateSeries(name, book, { autoDetected: false });
    await database.execute('UPDATE books SET series_id = ? WHERE id = ?', [seriesId, bookId]);
    return pinToGlossary({ ...entry, seriesId });
  });
}

function cleanTerm(term: string): string {
  const cleaned = normalizeText(term);
  if (cleaned === '') throw new TypeError('A glossary entry needs a term');
  return cleaned;
}
