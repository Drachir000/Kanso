import type { Bookmark, GlossaryEntry, Highlight, ReadingSession, SavedVocab } from './types';

/*
 * How two devices become one. Nothing is ever deleted, and merging the same backup twice changes
 * nothing the second time.
 *
 * Rows have random ids, so a row that was restored before is found by its id. The keys below find
 * the same thing if it was made on both devices.
 */

const join = (...parts: readonly (string | number | null)[]) => JSON.stringify(parts);

/** One place needs only one bookmark. */
export const bookmarkKey = (row: Pick<Bookmark, 'bookId' | 'locationCfi' | 'pageIndex'>): string =>
  join(row.bookId, row.locationCfi, row.pageIndex);

export const highlightKey = (row: Pick<Highlight, 'bookId' | 'cfiRange'>): string =>
  join(row.bookId, row.cfiRange);

export const glossaryKey = (row: Pick<GlossaryEntry, 'seriesId' | 'term' | 'definition'>): string =>
  join(row.seriesId, row.term.toLowerCase(), row.definition);

export const vocabKey = (
  row: Pick<SavedVocab, 'word' | 'reading' | 'meaning' | 'contextSentence' | 'bookTitle'>,
): string => join(row.word, row.reading, row.meaning, row.contextSentence, row.bookTitle);

export const sessionKey = (row: Pick<ReadingSession, 'bookId' | 'startedAt'>): string =>
  join(row.bookId, row.startedAt);

interface Merged<T> {
  /** In the order of the backup. */
  added: T[];
  /** Rows of this device that the backup knows better. They keep their id. */
  changed: T[];
}

/**
 * Compares the rows of a backup with those on this device. `improve` gets a row that both have, and
 * returns what it should become, or null to leave it alone. Without it, this device always wins.
 */
export function mergeRows<T extends { id: string }>(
  local: readonly T[],
  incoming: readonly T[],
  keyOf: (row: T) => string,
  improve?: (local: T, incoming: T) => T | null,
): Merged<T> {
  const byId = new Map(local.map((row) => [row.id, row]));
  const byKey = new Map(local.map((row) => [keyOf(row), row]));
  const added = new Map<string, T>();
  const changed = new Map<string, T>();
  for (const row of incoming) {
    const known = byId.get(row.id) ?? byKey.get(keyOf(row));
    const improved = known && improve?.(known, row);
    if (known && !improved) continue;
    const result = improved ? { ...improved, id: known.id } : row;
    byId.set(result.id, result);
    byKey.set(keyOf(result), result);
    // The same row can be in a file twice, if somebody has edited it.
    if (known && !added.has(known.id)) changed.set(result.id, result);
    else added.set(result.id, result);
  }
  return { added: [...added.values()], changed: [...changed.values()] };
}

/** The series of a book, as far as it matters for merging. */
interface Membership {
  seriesId: string | null;
  /** Nobody has touched that series yet. */
  isDetected: boolean;
  /** The reader took the book out of its series. */
  isStandalone: boolean;
}

/**
 * Whether the series of a book comes from the backup. What the reader arranged wins against what
 * was only detected. If both sides were arranged, or none, this device stays as it is.
 */
export function takesSeriesFromBackup(local: Membership, backup: Membership): boolean {
  const isDecidedHere = local.isStandalone || (local.seriesId !== null && !local.isDetected);
  if (isDecidedHere) return false;
  if (backup.isStandalone) return true;
  if (backup.seriesId === null) return false;
  return local.seriesId === null || !backup.isDetected;
}
