import { getAdapters } from '@/adapters';
import { normalizeSortTitle } from '@/core/book-text';
import { normalizeText } from '@/core/chapter-text';
import type { GlossaryEntry } from '@/core/types';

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
  source_title: string | null;
}

/** In alphabetical order. */
export async function listGlossary(seriesId: string): Promise<GlossaryCard[]> {
  const rows = await getAdapters().database.query<GlossaryRow>(
    `SELECT series_glossary.*, books.title AS source_title
     FROM series_glossary LEFT JOIN books ON books.id = series_glossary.source_book_id
     WHERE series_glossary.series_id = ?`,
    [seriesId],
  );
  return rows
    .map((row) => ({
      id: row.id,
      seriesId: row.series_id,
      term: row.term,
      definition: row.definition,
      sourceBookId: row.source_book_id,
      sourceChapterIndex: row.source_chapter_index,
      sourceCfi: row.source_cfi,
      createdAt: row.created_at,
      sourceTitle: row.source_title,
    }))
    .sort((a, b) => a.term.localeCompare(b.term) || a.createdAt - b.createdAt);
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
  const name = normalizeText(seriesName);
  if (name === '') throw new TypeError('A series needs a name');
  cleanTerm(entry.term);
  return database.transaction(async () => {
    const [book] = await database.query<{ series_id: string | null }>(
      'SELECT series_id FROM books WHERE id = ?',
      [bookId],
    );
    let seriesId = book?.series_id ?? (await findSeries(name));
    if (seriesId === null) {
      seriesId = crypto.randomUUID();
      const now = Date.now();
      await database.execute(
        `INSERT INTO series (id, name, sort_name, auto_detected, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?)`,
        [seriesId, name, normalizeSortTitle(name), now, now],
      );
    }
    await database.execute('UPDATE books SET series_id = ? WHERE id = ?', [seriesId, bookId]);
    return pinToGlossary({ ...entry, seriesId });
  });
}

async function findSeries(name: string): Promise<string | null> {
  const all = await getAdapters().database.query<{ id: string; name: string }>(
    'SELECT id, name FROM series ORDER BY created_at',
  );
  const wanted = name.toLowerCase();
  return all.find((series) => normalizeText(series.name).toLowerCase() === wanted)?.id ?? null;
}

function cleanTerm(term: string): string {
  const cleaned = normalizeText(term);
  if (cleaned === '') throw new TypeError('A glossary entry needs a term');
  return cleaned;
}
