import { getAdapters } from '@/adapters';
import { detectBookFormat, isComicFormat } from '@/core/book-format';
import { normalizeSortTitle } from '@/core/book-text';
import type { Book, BookFormat, ReadStatus, StorageKind, WritingMode } from '@/core/types';
import { ArchiveError } from '@/engines/comic/comic-archive';
import { readComicMetadata } from '@/engines/comic/comic-metadata';
import { readBookMetadata } from '@/engines/epub/book-metadata';
import { sha256 } from './file-hash';
import { bookIndexer, deleteText } from './index-service';

/** A book together with how far it has been read. */
export interface LibraryBook extends Book {
  /** 0..100 */
  percent: number;
}

export interface BookFile {
  name: string;
  read: () => Promise<Uint8Array>;
}

export type ImportFailure =
  /** Neither a book nor a comic. */
  | 'unsupported'
  /** Looks like one, but is broken or incomplete. */
  | 'damaged'
  /** A comic that needs a password. */
  | 'encrypted'
  /** An archive without images. */
  | 'no-pages'
  /** Does not fit into memory. */
  | 'too-large'
  /** The file could not be loaded, for example because it is gone. */
  | 'unreadable'
  /** Storing the book failed. */
  | 'not-saved';

export type ImportResult =
  | { status: 'imported' | 'duplicate'; book: LibraryBook }
  | { status: 'failed'; filename: string; reason: ImportFailure };

/** Also fixes the file extension under which a cover is stored, and its type when it is shown. */
const COVER_TYPES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

/** Opens the file picker. Must be called from a user gesture. Empty when the user cancels. */
export function pickBookFiles(): Promise<BookFile[]> {
  return getAdapters().fileSystem.pickBookFiles();
}

/**
 * Adds files one after another, so that only one is in memory at a time. A file that fails does not
 * affect the others.
 */
export async function importBookFiles(files: readonly BookFile[]): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (const file of files) results.push(await importBookFile(file));
  return results;
}

async function importBookFile(file: BookFile): Promise<ImportResult> {
  const { name } = file;
  const failed = (reason: ImportFailure): ImportResult => ({
    status: 'failed',
    filename: name,
    reason,
  });

  let bytes: Uint8Array;
  try {
    bytes = await file.read();
  } catch (error) {
    console.info(`Could not load "${name}"`, error);
    return failed(error instanceof RangeError ? 'too-large' : 'unreadable');
  }
  const format = detectBookFormat(name, bytes);
  if (!format) return failed('unsupported');

  try {
    const hash = await sha256(bytes);
    const existing = await findBook('file_hash', hash);
    if (existing) return { status: 'duplicate', book: existing };

    let metadata: BookDetails;
    try {
      metadata = await readDetails(format, bytes, name);
    } catch (error) {
      console.info(`Could not read "${name}"`, error);
      if (!isComicFormat(format)) return failed('damaged');
      return failed(error instanceof ArchiveError ? error.code : 'unreadable');
    }
    return { status: 'imported', book: await storeBook(format, bytes, hash, metadata) };
  } catch (error) {
    console.error(`Could not add "${name}"`, error);
    return failed('not-saved');
  }
}

/** What a file says about itself. */
interface BookDetails {
  title: string;
  author: string;
  language: string;
  cover: { bytes: Uint8Array; mimeType: string } | null;
  /** Only known for comics. */
  pageCount: number | null;
}

/** Comics have an engine of their own. They never reach the one for ebooks. */
async function readDetails(
  format: BookFormat,
  bytes: Uint8Array,
  filename: string,
): Promise<BookDetails> {
  if (isComicFormat(format)) return readComicMetadata(bytes, filename);
  return { ...(await readBookMetadata(bytes, filename)), pageCount: null };
}

/** Files first, then the row, so the library never lists a book whose file is missing. */
async function storeBook(
  format: BookFormat,
  bytes: Uint8Array,
  hash: string,
  details: BookDetails,
): Promise<LibraryBook> {
  const { database, fileSystem, nativeHooks } = getAdapters();
  const id = crypto.randomUUID();
  const { title, author, language, cover, pageCount } = details;
  const bookPath = `books/${id}.${format}`;
  const coverType = Object.entries(COVER_TYPES).find(([, type]) => type === cover?.mimeType);
  const coverPath = cover && coverType ? `covers/${id}.${coverType[0]}` : null;

  try {
    await fileSystem.writeAppFile(bookPath, bytes);
    if (cover && coverPath) await fileSystem.writeAppFile(coverPath, cover.bytes);
    await database.execute(
      `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title,
         author, language, cover_path, page_count, file_size, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        hash,
        bookPath,
        nativeHooks.isNativeAndroid() ? 'internal' : 'opfs',
        format,
        title,
        normalizeSortTitle(title, language),
        author,
        language,
        coverPath,
        pageCount,
        bytes.length,
        Date.now(),
      ],
    );
  } catch (error) {
    await deleteFiles([bookPath, coverPath]);
    throw error;
  }

  const book = await getBookById(id);
  if (!book) throw new Error('The new book is missing from the library');
  return book;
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

/** Remembers how the reader wants to see this one book. `auto` follows the book itself. */
export async function saveWritingMode(id: string, writingMode: WritingMode): Promise<void> {
  await getAdapters().database.execute('UPDATE books SET writing_mode = ? WHERE id = ?', [
    writingMode,
    id,
  ]);
}

/** Removes a book with its reading position, its text in the search, and its files. */
export async function deleteBook(id: string): Promise<void> {
  const book = await getBookById(id);
  if (!book) return;
  const { database } = getAdapters();
  await bookIndexer.pauseFor(id, () =>
    database.transaction(async () => {
      await deleteText(id);
      await database.execute('DELETE FROM books WHERE id = ?', [id]);
    }),
  );
  // The files go last. If deleting one fails, that wastes some space but breaks nothing.
  await deleteFiles([book.filePath, book.coverPath]);
}

export function loadBookBytes(book: Book): Promise<Uint8Array> {
  return getAdapters().fileSystem.readFileBytes(book.filePath, book.storageKind);
}

/** The caller owns the URL and must pass it to `URL.revokeObjectURL()` when done. */
export async function loadCoverObjectUrl(book: Book): Promise<string | null> {
  if (!book.coverPath) return null;
  const bytes = await getAdapters().fileSystem.readFileBytes(book.coverPath, book.storageKind);
  const extension = book.coverPath.slice(book.coverPath.lastIndexOf('.') + 1);
  // Without the right type, browsers refuse to show SVG images.
  const type = COVER_TYPES[extension] ?? '';
  return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
}

async function deleteFiles(paths: readonly (string | null)[]): Promise<void> {
  const { fileSystem } = getAdapters();
  for (const path of paths) {
    if (!path) continue;
    await fileSystem
      .deleteAppFile(path)
      .catch((error: unknown) => console.error(`Could not delete ${path}`, error));
  }
}

const SELECT_BOOKS = `SELECT books.*, progress.percent AS percent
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
}

async function findBook(column: 'id' | 'file_hash', value: string): Promise<LibraryBook | null> {
  const [row] = await getAdapters().database.query<BookRow>(
    `${SELECT_BOOKS} WHERE books.${column} = ?`,
    [value],
  );
  return row ? toLibraryBook(row) : null;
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
  };
}
