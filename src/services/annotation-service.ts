import { getAdapters } from '@/adapters';
import {
  compareBookmarks,
  compareHighlights,
  exportAnnotationsToMarkdown,
} from '@/core/annotation-export';
import { formatDateTime } from '@/core/date-format';
import { datedFileName } from '@/core/file-name';
import { isHighlightColor, type HighlightColor } from '@/core/highlight-colors';
import type { Book, Bookmark, Highlight } from '@/core/types';

/** The device cannot save files where the reader would find them. */
export { ExportUnavailableError } from '@/adapters/native/types';

interface NewBookmark {
  bookId: string;
  /** Where the page starts. Ebooks only. */
  locationCfi?: string | null;
  /** Counted from 0. Comics only. */
  pageIndex?: number | null;
  chapterTitle: string;
  label?: string;
  excerpt?: string;
}

interface NewHighlight {
  bookId: string;
  cfiRange: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  color: HighlightColor;
  note?: string;
}

interface BookmarkRow {
  id: string;
  book_id: string;
  location_cfi: string | null;
  page_index: number | null;
  chapter_title: string;
  label: string;
  excerpt: string;
  created_at: number;
}

interface HighlightRow {
  id: string;
  book_id: string;
  cfi_range: string;
  chapter_index: number;
  chapter_title: string;
  selected_text: string;
  color: HighlightColor;
  note: string;
  created_at: number;
  updated_at: number;
}

const toBookmark = (row: BookmarkRow): Bookmark => ({
  id: row.id,
  bookId: row.book_id,
  locationCfi: row.location_cfi,
  pageIndex: row.page_index,
  chapterTitle: row.chapter_title,
  label: row.label,
  excerpt: row.excerpt,
  createdAt: row.created_at,
});

const toHighlight = (row: HighlightRow): Highlight => ({
  id: row.id,
  bookId: row.book_id,
  cfiRange: row.cfi_range,
  chapterIndex: row.chapter_index,
  chapterTitle: row.chapter_title,
  selectedText: row.selected_text,
  color: row.color,
  note: row.note,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** In reading order. */
export async function listBookmarks(bookId: string): Promise<Bookmark[]> {
  const rows = await getAdapters().database.query<BookmarkRow>(
    'SELECT * FROM bookmarks WHERE book_id = ?',
    [bookId],
  );
  return rows.map(toBookmark).sort(compareBookmarks);
}

/** Of all books, the oldest one first. */
export async function listAllBookmarks(): Promise<Bookmark[]> {
  const rows = await getAdapters().database.query<BookmarkRow>(
    'SELECT * FROM bookmarks ORDER BY created_at, id',
  );
  return rows.map(toBookmark);
}

export async function createBookmark(bookmark: NewBookmark): Promise<Bookmark> {
  const { locationCfi = null, pageIndex = null } = bookmark;
  if ((locationCfi === null) === (pageIndex === null)) {
    throw new TypeError('A bookmark needs either a CFI or a page');
  }
  const created: Bookmark = {
    id: crypto.randomUUID(),
    bookId: bookmark.bookId,
    locationCfi,
    pageIndex,
    chapterTitle: bookmark.chapterTitle,
    label: bookmark.label?.trim() ?? '',
    excerpt: bookmark.excerpt ?? '',
    createdAt: Date.now(),
  };
  await insertBookmark(created);
  return created;
}

/** Also brings back a deleted bookmark exactly as it was. */
export async function insertBookmark(bookmark: Bookmark): Promise<void> {
  await getAdapters().database.execute(
    `INSERT INTO bookmarks (id, book_id, location_cfi, page_index, chapter_title, label, excerpt, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      bookmark.id,
      bookmark.bookId,
      bookmark.locationCfi,
      bookmark.pageIndex,
      bookmark.chapterTitle,
      bookmark.label,
      bookmark.excerpt,
      bookmark.createdAt,
    ],
  );
}

/** An empty label is fine. */
export async function updateBookmarkLabel(id: string, label: string): Promise<void> {
  await getAdapters().database.execute('UPDATE bookmarks SET label = ? WHERE id = ?', [
    label.trim(),
    id,
  ]);
}

export async function deleteBookmark(id: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM bookmarks WHERE id = ?', [id]);
}

/** In reading order. */
export async function listHighlights(bookId: string): Promise<Highlight[]> {
  const rows = await getAdapters().database.query<HighlightRow>(
    'SELECT * FROM highlights WHERE book_id = ? ORDER BY chapter_index',
    [bookId],
  );
  return rows.map(toHighlight).sort(compareHighlights);
}

/** Of all books, the oldest one first. */
export async function listAllHighlights(): Promise<Highlight[]> {
  const rows = await getAdapters().database.query<HighlightRow>(
    'SELECT * FROM highlights ORDER BY created_at, id',
  );
  return rows.map(toHighlight);
}

export async function createHighlight(highlight: NewHighlight): Promise<Highlight> {
  const now = Date.now();
  const created: Highlight = {
    id: crypto.randomUUID(),
    bookId: highlight.bookId,
    cfiRange: highlight.cfiRange,
    chapterIndex: highlight.chapterIndex,
    chapterTitle: highlight.chapterTitle,
    selectedText: highlight.selectedText,
    color: highlight.color,
    note: highlight.note?.trim() ?? '',
    createdAt: now,
    updatedAt: now,
  };
  await insertHighlight(created);
  return created;
}

/** Also brings back a deleted highlight exactly as it was. */
export async function insertHighlight(highlight: Highlight): Promise<void> {
  assertHighlightColor(highlight.color);
  await getAdapters().database.execute(
    `INSERT INTO highlights (id, book_id, cfi_range, chapter_index, chapter_title, selected_text,
       color, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      highlight.id,
      highlight.bookId,
      highlight.cfiRange,
      highlight.chapterIndex,
      highlight.chapterTitle,
      highlight.selectedText,
      highlight.color,
      highlight.note,
      highlight.createdAt,
      highlight.updatedAt,
    ],
  );
}

/** Leaves alone what is not passed. An empty note removes it. */
export async function updateHighlight(
  id: string,
  { color, note }: { color?: HighlightColor; note?: string },
): Promise<void> {
  if (color !== undefined) assertHighlightColor(color);
  await getAdapters().database.execute(
    `UPDATE highlights
     SET color = COALESCE(?, color), note = COALESCE(?, note), updated_at = ?
     WHERE id = ?`,
    [color ?? null, note?.trim() ?? null, Date.now(), id],
  );
}

export async function deleteHighlight(id: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM highlights WHERE id = ?', [id]);
}

/** The database refuses other colours as well, but its message would be no help. */
function assertHighlightColor(color: unknown): asserts color is HighlightColor {
  if (!isHighlightColor(color)) throw new TypeError(`Unknown highlight colour: ${String(color)}`);
}

/**
 * Saves all highlights, notes and bookmarks of a book as a Markdown file: into `Documents/Kanso`
 * on Android, as a download in a browser. Resolves to where it is now, for people to read.
 */
export async function exportAnnotations(
  book: Pick<Book, 'id' | 'title' | 'author'>,
): Promise<string> {
  const [highlights, bookmarks] = await Promise.all([
    listHighlights(book.id),
    listBookmarks(book.id),
  ]);
  const { savedPath } = await getAdapters().nativeHooks.exportTextFile({
    text: exportAnnotationsToMarkdown({
      title: book.title,
      author: book.author,
      highlights,
      bookmarks,
      formatDate: formatDateTime,
    }),
    filename: datedFileName(book.title, 'md', new Date()),
    mimeType: 'text/markdown',
  });
  return savedPath;
}

export function copyText(text: string): Promise<void> {
  return getAdapters().nativeHooks.copyText(text);
}
