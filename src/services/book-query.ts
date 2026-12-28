import { getAdapters } from '@/adapters';
import type { Book, BookFormat, ReadStatus, StorageKind, WritingMode } from '@/core/types';

/** A book together with how far it has been read, and where it has been put. */
export interface LibraryBook extends Book {
  /** 0..100 */
  percent: number;
  shelfIds: readonly string[];
}

/** All books, the most recently added first. */
export async function listBooks(): Promise<LibraryBook[]> {
  const rows = await getAdapters().database.query<BookRow>(
    `${SELECT_BOOKS} ORDER BY books.added_at DESC, books.sort_title`,
  );
  return rows.map(toLibraryBook);
}

export function getBookById(id: string): Promise<LibraryBook | null> {
  return findBook('id', id);
}

export async function findBook(
  column: 'id' | 'file_hash' | 'file_path',
  value: string,
): Promise<LibraryBook | null> {
  const [row] = await getAdapters().database.query<BookRow>(
    `${SELECT_BOOKS} WHERE books.${column} = ?`,
    [value],
  );
  return row ? toLibraryBook(row) : null;
}

const SELECT_BOOKS = `SELECT books.*, progress.percent AS percent,
    (SELECT GROUP_CONCAT(shelf_id) FROM book_shelves WHERE book_id = books.id) AS shelf_ids
  FROM books LEFT JOIN progress ON progress.book_id = books.id`;

interface BookRow {
  id: string;
  file_hash: string;
  file_path: string;
  storage_kind: StorageKind;
  format: BookFormat;
  title: string;
  sort_title: string;
  author: string;
  language: string;
  writing_mode: WritingMode;
  cover_path: string | null;
  page_count: number | null;
  file_size: number;
  series_id: string | null;
  series_index: number | null;
  jellyfin_server_id: string | null;
  jellyfin_item_id: string | null;
  read_status: ReadStatus;
  fts_indexed: number;
  added_at: number;
  last_opened_at: number | null;
  percent: number | null;
  /** Separated by commas, which no id contains. */
  shelf_ids: string | null;
}

function toLibraryBook(row: BookRow): LibraryBook {
  return {
    id: row.id,
    fileHash: row.file_hash,
    filePath: row.file_path,
    storageKind: row.storage_kind,
    format: row.format,
    title: row.title,
    sortTitle: row.sort_title,
    author: row.author,
    language: row.language,
    writingMode: row.writing_mode,
    coverPath: row.cover_path,
    pageCount: row.page_count,
    fileSize: row.file_size,
    seriesId: row.series_id,
    seriesIndex: row.series_index,
    jellyfinServerId: row.jellyfin_server_id,
    jellyfinItemId: row.jellyfin_item_id,
    readStatus: row.read_status,
    ftsIndexed: row.fts_indexed === 1,
    addedAt: row.added_at,
    lastOpenedAt: row.last_opened_at,
    percent: row.percent ?? 0,
    shelfIds: row.shelf_ids?.split(',') ?? [],
  };
}
