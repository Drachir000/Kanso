import { z } from 'zod';
import { isComicFormat } from './book-format';
import type { Book, ReadStatus } from './types';

/** Which books the library shows, and in which order. */

export const FORMAT_FILTERS = ['all', 'ebook', 'comic'] as const;
export type FormatFilter = (typeof FORMAT_FILTERS)[number];

export const STATUS_FILTERS = ['all', 'unread', 'reading', 'finished'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const SORT_ORDERS = ['added_at', 'last_opened', 'title', 'author'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

/** What is remembered until the reader changes it. */
export interface LibraryFilters {
  format: FormatFilter;
  status: StatusFilter;
  /** Main language such as `ja`, or null for all. */
  language: string | null;
  sort: SortOrder;
}

export const DEFAULT_LIBRARY_FILTERS: Readonly<LibraryFilters> = {
  format: 'all',
  status: 'all',
  language: null,
  sort: 'added_at',
};

export const libraryFiltersSchema = z.object({
  format: z.enum(FORMAT_FILTERS),
  status: z.enum(STATUS_FILTERS),
  language: z.string().nullable(),
  sort: z.enum(SORT_ORDERS),
});

type FilteredBook = Pick<
  Book,
  | 'format'
  | 'language'
  | 'readStatus'
  | 'title'
  | 'sortTitle'
  | 'author'
  | 'addedAt'
  | 'lastOpenedAt'
> & { shelfIds: readonly string[] };

/** `en` for `en-GB`, because nobody looks for British books only. */
export const mainLanguage = (language: string): string =>
  language.split(/[-_]/)[0]?.toLowerCase() ?? '';

/** Whether anything but the order differs from showing all books. */
export const hasActiveFilter = ({ format, status, language }: LibraryFilters): boolean =>
  format !== 'all' || status !== 'all' || language !== null;

/** Sorts by letters like people do, and by numbers like `naturalCompare()`. */
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const byTitle = (a: FilteredBook, b: FilteredBook) =>
  collator.compare(a.sortTitle, b.sortTitle) || b.addedAt - a.addedAt;

const COMPARE: Readonly<Record<SortOrder, (a: FilteredBook, b: FilteredBook) => number>> = {
  added_at: (a, b) => b.addedAt - a.addedAt || byTitle(a, b),
  // Books that were never opened come last, the newest first.
  last_opened: (a, b) =>
    (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.addedAt - a.addedAt || byTitle(a, b),
  title: byTitle,
  // Books without an author come last.
  author: (a, b) =>
    Number(a.author === '') - Number(b.author === '') ||
    collator.compare(a.author, b.author) ||
    byTitle(a, b),
};

/** All conditions have to be met. Those that are left out let everything pass. */
export function filterAndSortBooks<T extends FilteredBook>(
  books: readonly T[],
  options: Partial<LibraryFilters> & { shelfId?: string | null; query?: string },
): T[] {
  const { format = 'all', status = 'all', language = null, shelfId = null } = options;
  const words = toSearchable(options.query ?? '').split(' ');
  return books
    .filter((book) => {
      const text = toSearchable(`${book.title} ${book.author}`);
      return (
        (format === 'all' || isComicFormat(book.format) === (format === 'comic')) &&
        (status === 'all' || book.readStatus === status) &&
        (language === null || mainLanguage(book.language) === language) &&
        (shelfId === null || book.shelfIds.includes(shelfId)) &&
        words.every((word) => text.includes(word))
      );
    })
    .sort(COMPARE[options.sort ?? DEFAULT_LIBRARY_FILTERS.sort]);
}

/** Also finds `émile` when somebody types `emile`, and full-width letters. */
const toSearchable = (text: string) =>
  text
    .normalize('NFKD')
    // Only accents of Latin letters. In Japanese, the mark makes another letter: は is not ば.
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Main languages of these books, in alphabetical order. */
export function listLanguages(books: readonly Pick<Book, 'language'>[]): string[] {
  return [...new Set(books.map(({ language }) => mainLanguage(language)))].sort();
}

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language' });

/** `Japanese` for `ja`. Books can claim to have any language, so there may be no name. */
export function languageName(language: string): string {
  if (['', 'und', 'unknown'].includes(language)) return 'Unknown language';
  try {
    return LANGUAGE_NAMES.of(language) ?? language;
  } catch {
    return language;
  }
}

/** How much of a series has been read, 0..100. A finished volume counts completely. */
export function seriesPercent(
  volumes: readonly { readStatus: ReadStatus; percent: number }[],
): number {
  if (volumes.length === 0) return 0;
  const total = volumes.reduce(
    (sum, { readStatus, percent }) => sum + (readStatus === 'finished' ? 100 : percent),
    0,
  );
  return total / volumes.length;
}
