import { getAdapters } from '@/adapters';
import { FileUnavailableError, type FileProblem } from '@/adapters/filesystem/types';
import { detectBookFormat, isComicFormat } from '@/core/book-format';
import { normalizeSortTitle } from '@/core/book-text';
import { deviceFilename, isOwnFile, storageKindOf } from '@/core/device-path';
import { createQueue } from '@/core/queue';
import { detectSeriesInfo, normalizeSeriesKey, type SeriesInfo } from '@/core/series-parser';
import type { Book, BookFormat, StorageKind, WritingMode } from '@/core/types';
import { ArchiveError } from '@/engines/comic/comic-archive';
import { readComicMetadata } from '@/engines/comic/comic-metadata';
import { readBookMetadata } from '@/engines/epub/book-metadata';
import { findBook, getBookById, listBooks, type LibraryBook } from './book-query';
import { sha256 } from './file-hash';
import { bookIndexer, deleteText } from './index-service';
import { loadStandaloneBooks, setStandalone } from './library-records';
import { groupBook, removeSeriesIfEmpty } from './series-service';

export { getBookById, listBooks, type LibraryBook } from './book-query';

export interface BookFile {
  name: string;
  read: () => Promise<Uint8Array>;
  /** Where the file is, if Kanso can copy it from there without loading it, or read it in place. */
  externalPath?: string;
  /** Kanso keeps access to the file, so it does not need a copy. */
  staysAccessible?: boolean;
  /** One of the app files. It is moved, because a large comic should not need its space twice. */
  appFile?: string;
  /** What somebody else says about the series. Only counts if the file does not name one. */
  seriesFallback?: { name: string; index: number } | null;
}

/** A file in a folder that Kanso has permanent access to. */
export interface DeviceFile {
  name: string;
  path: string;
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
  /** The file of this book was gone. It can be opened again, with everything the reader had. */
  | { status: 'reconnected'; book: LibraryBook }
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

/** Files of the device that stay where they are. In browsers, Kanso needs a copy anyway. */
export const toBookFile = ({ name, path }: DeviceFile): BookFile => ({
  name,
  read: () => getAdapters().fileSystem.readFileBytes(path, storageKindOf(path)),
  externalPath: path,
  staysAccessible: true,
});

/** The reader may pick files while a folder is scanned, and another app may open one as well. */
const inOrder = createQueue();

/**
 * Adds files one after another, so that only one is in memory at a time. A file that fails does not
 * affect the others.
 */
export async function importBookFiles(files: readonly BookFile[]): Promise<ImportResult[]> {
  const results: ImportResult[] = [];
  for (const file of files) results.push(await inOrder(() => importBookFile(file)));
  return results;
}

async function importBookFile(file: BookFile): Promise<ImportResult> {
  const { name, externalPath } = file;
  const failed = (reason: ImportFailure): ImportResult => ({
    status: 'failed',
    filename: name,
    reason,
  });

  if (externalPath !== undefined && file.staysAccessible) {
    const known = await findBook('file_path', externalPath);
    if (known) return { status: 'duplicate', book: known };
  }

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
    if (existing) {
      if (await canBeRead(existing)) return { status: 'duplicate', book: existing };
      return { status: 'reconnected', book: await reconnect(existing, file, bytes) };
    }

    const size = bytes.length;
    let details: BookDetails;
    try {
      details = await readDetails(format, bytes, name, {
        givesAway: file.appFile !== undefined || isUsedOnDevice(file),
        seriesFallback: file.seriesFallback ?? null,
      });
    } catch (error) {
      console.info(`Could not read "${name}"`, error);
      if (!isComicFormat(format)) return failed('damaged');
      return failed(error instanceof ArchiveError ? error.code : 'unreadable');
    }
    const book = await storeBook(file, { format, bytes, size, hash }, details);
    return { status: 'imported', book };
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
  series: SeriesInfo | null;
}

/**
 * Comics have an engine of their own. They never reach the one for ebooks. If nobody needs the bytes
 * afterwards, a large comic does not have to be in memory twice.
 */
async function readDetails(
  format: BookFormat,
  bytes: Uint8Array,
  filename: string | null,
  options: { givesAway: boolean; seriesFallback?: BookFile['seriesFallback'] },
): Promise<BookDetails> {
  const name = filename ?? `book.${format}`;
  if (isComicFormat(format)) {
    const comic = await readComicMetadata(bytes, name, { transfer: options.givesAway });
    const { title, author, comicInfo } = comic;
    const detected = detectSeriesInfo({ title, filename, comicInfo });
    return { ...comic, series: withFallback(detected, author, options) };
  }
  const ebook = await readBookMetadata(bytes, name);
  const { title, author, series: epub } = ebook;
  const detected = detectSeriesInfo({ title, filename, epub });
  return { ...ebook, pageCount: null, series: withFallback(detected, author, options) };
}

/** Many people have one folder per author, which other programs then take for a series. */
function withFallback(
  detected: SeriesInfo | null,
  author: string,
  { seriesFallback }: Pick<BookFile, 'seriesFallback'>,
): SeriesInfo | null {
  if (detected?.isCertain || !seriesFallback) return detected;
  const isAuthor = normalizeSeriesKey(seriesFallback.name) === normalizeSeriesKey(author);
  return isAuthor ? detected : { ...seriesFallback, isCertain: true };
}

interface FileContent {
  format: BookFormat;
  /** Empty if they were given away. */
  bytes: Uint8Array;
  size: number;
  hash: string;
}

/** Files first, then the row, so the library never lists a book whose file is missing. */
async function storeBook(
  file: BookFile,
  { format, bytes, size, hash }: FileContent,
  details: BookDetails,
): Promise<LibraryBook> {
  const { database, fileSystem } = getAdapters();
  const id = crypto.randomUUID();
  const { title, author, language, cover, pageCount } = details;
  const place = placeFor(file, id, format);
  const coverType = Object.entries(COVER_TYPES).find(([, type]) => type === cover?.mimeType);
  const coverPath = cover && coverType ? `covers/${id}.${coverType[0]}` : null;

  try {
    await storeFile(file, place, bytes);
    if (cover && coverPath) await fileSystem.writeAppFile(coverPath, cover.bytes);
    await database.transaction(async () => {
      await database.execute(
        `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title,
           author, language, cover_path, page_count, file_size, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          hash,
          place.path,
          place.storageKind,
          format,
          title,
          normalizeSortTitle(title, language),
          author,
          language,
          coverPath,
          pageCount,
          size,
          Date.now(),
        ],
      );
      await groupBook({ id, format, language }, details.series);
    });
  } catch (error) {
    await deleteFiles([ownPath(place), coverPath]);
    throw error;
  }

  const book = await getBookById(id);
  if (!book) throw new Error('The new book is missing from the library');
  return book;
}

interface Place {
  path: string;
  storageKind: StorageKind;
}

/** Covers and copies of books. */
export const appStorage = (): StorageKind =>
  getAdapters().nativeHooks.isNativeAndroid() ? 'internal' : 'opfs';

/** Null for a file that belongs to the reader. Kanso must never delete those. */
const ownPath = ({ path, storageKind }: Place) => (isOwnFile(storageKind) ? path : null);

/** Browsers may ask for access to a folder again at any time, so only Android can rely on it. */
const isUsedOnDevice = ({ externalPath }: BookFile) =>
  externalPath !== undefined && getAdapters().nativeHooks.isNativeAndroid();

function placeFor(file: BookFile, id: string, format: BookFormat): Place {
  const { externalPath } = file;
  if (externalPath !== undefined && file.staysAccessible && isUsedOnDevice(file)) {
    return { path: externalPath, storageKind: storageKindOf(externalPath) };
  }
  return { path: `books/${id}.${format}`, storageKind: appStorage() };
}

async function storeFile(file: BookFile, place: Place, bytes: Uint8Array): Promise<void> {
  if (!isOwnFile(place.storageKind)) return;
  const { fileSystem } = getAdapters();
  if (file.appFile !== undefined) {
    await fileSystem.moveAppFile(file.appFile, place.path);
  } else if (file.externalPath !== undefined && isUsedOnDevice(file)) {
    await fileSystem.copyIntoAppFiles(file.externalPath, place.path);
  } else {
    await fileSystem.writeAppFile(place.path, bytes);
  }
}

async function canBeRead(book: LibraryBook): Promise<boolean> {
  const stat = getAdapters().fileSystem.statFile(book.filePath, book.storageKind);
  return (await stat.catch(() => null)) !== null;
}

/** The reader moved the file of a book, and now shows where it is. */
async function reconnect(
  book: LibraryBook,
  file: BookFile,
  bytes: Uint8Array,
): Promise<LibraryBook> {
  const place = placeFor(file, book.id, book.format);
  await storeFile(file, place, bytes);
  await getAdapters().database.execute(
    'UPDATE books SET file_path = ?, storage_kind = ? WHERE id = ?',
    [place.path, place.storageKind, book.id],
  );
  // Reading its text may have failed while the file was gone.
  if (!book.ftsIndexed) bookIndexer.start({ first: [book.id] });
  return { ...book, filePath: place.path, storageKind: place.storageKind };
}

/**
 * Looks for the series of all books that belong to none, for example because they were added before
 * Kanso could do that. Has to read every one of these files. Leaves alone what the reader has
 * decided. Resolves to the number of books that are in a series now.
 */
export async function autoGroupUngroupedBooks(
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  const standalone = new Set(await loadStandaloneBooks());
  const isWaiting = ({ id, seriesId }: LibraryBook) => seriesId === null && !standalone.has(id);
  const books = (await listBooks()).filter(isWaiting);
  for (const [index, { id }] of books.entries()) {
    onProgress?.(index, books.length);
    await inOrder(async () => {
      // It may have been deleted, or found together with another volume.
      const book = await getBookById(id);
      if (!book || !isWaiting(book)) return;
      const series = await detectSeriesOf(book);
      await getAdapters().database.transaction(() => groupBook(book, series));
    });
  }
  const after = await listBooks();
  const grouped = new Set(after.filter(({ seriesId }) => seriesId !== null).map(({ id }) => id));
  return books.filter(({ id }) => grouped.has(id)).length;
}

async function detectSeriesOf(book: LibraryBook): Promise<SeriesInfo | null> {
  const filename = isOwnFile(book.storageKind) ? null : deviceFilename(book.filePath);
  try {
    const bytes = await loadBookBytes(book);
    return (await readDetails(book.format, bytes, filename, { givesAway: true })).series;
  } catch (error) {
    console.info(`Could not read "${book.title}" again`, error);
    return detectSeriesInfo({ title: book.title, filename });
  }
}

/** Remembers how the reader wants to see this one book. `auto` follows the book itself. */
export async function saveWritingMode(id: string, writingMode: WritingMode): Promise<void> {
  await getAdapters().database.execute('UPDATE books SET writing_mode = ? WHERE id = ?', [
    writingMode,
    id,
  ]);
}

/**
 * Removes a book with its reading position, its text in the search, and its files. A file that Kanso
 * only reads in place belongs to the reader and is never touched.
 */
export async function deleteBook(id: string): Promise<void> {
  const book = await getBookById(id);
  if (!book) return;
  const { database } = getAdapters();
  await bookIndexer.pauseFor(id, () =>
    database.transaction(async () => {
      await deleteText(id);
      await database.execute('DELETE FROM books WHERE id = ?', [id]);
      await removeSeriesIfEmpty(book.seriesId);
      await setStandalone(id, false);
    }),
  );
  // The files go last. If deleting one fails, that wastes some space but breaks nothing.
  await deleteFiles([
    ownPath({ path: book.filePath, storageKind: book.storageKind }),
    book.coverPath,
  ]);
}

export type { FileProblem } from '@/adapters/filesystem/types';

/** Why a file of the device cannot be opened any more. Null if the file itself is the problem. */
export const findFileProblem = (error: unknown): FileProblem | null =>
  error instanceof FileUnavailableError ? error.reason : null;

/** Rejects with an error that `findFileProblem()` understands if the file is gone. */
export function loadBookBytes(book: Book): Promise<Uint8Array> {
  return getAdapters().fileSystem.readFileBytes(book.filePath, book.storageKind);
}

/** The caller owns the URL and must pass it to `URL.revokeObjectURL()` when done. */
export async function loadCoverObjectUrl(book: Book): Promise<string | null> {
  if (!book.coverPath) return null;
  const bytes = await getAdapters().fileSystem.readFileBytes(book.coverPath, appStorage());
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
