import { detectArchiveType } from './magic-bytes';
import type { Book, BookFormat } from './types';
import { readZipDirectory } from './zip-directory';

export type ComicFormat = Extract<BookFormat, 'cbz' | 'cbr' | 'cb7'>;
export type EbookFormat = Exclude<BookFormat, ComicFormat>;

/** Comics have an engine of their own and must never be opened as an ebook, or the other way round. */
export const isComicFormat = (format: BookFormat): format is ComicFormat =>
  format === 'cbz' || format === 'cbr' || format === 'cb7';

/** A short line about a comic for people, such as `CBZ · 24 pages`. Null for other books. */
export function describeComic(book: Pick<Book, 'format' | 'pageCount'>): string | null {
  const { format, pageCount } = book;
  if (!isComicFormat(format)) return null;
  const name = format.toUpperCase();
  return pageCount === null ? name : `${name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`;
}

/** EPUB archives start with an uncompressed file of this name and content. */
const EPUB_MARKER = 'mimetypeapplication/epub+zip';
const EPUB_MARKER_OFFSET = 30;
/** Every EPUB has this file. Some miss the marker. */
const EPUB_CONTAINER = 'META-INF/container.xml';
const MOBI_MARKER = 'BOOKMOBI';
const MOBI_MARKER_OFFSET = 60;

const startsWithAt = (bytes: Uint8Array, text: string, offset: number) =>
  Array.from(text).every((char, index) => bytes[offset + index] === char.charCodeAt(0));

/**
 * Recognises a book or comic by its content, and by its name only where the content is ambiguous.
 * Null for everything else. The name of an archive is often wrong, so a ZIP archive called `.cbr`
 * is a `cbz`, and a RAR archive called `.cbz` is a `cbr`.
 */
export function detectBookFormat(filename: string, bytes: Uint8Array): BookFormat | null {
  const name = filename.toLowerCase();
  switch (detectArchiveType(bytes)) {
    case 'rar4':
    case 'rar5':
      return 'cbr';
    case '7z':
      return 'cb7';
    case 'zip':
      return detectZipFormat(name, bytes);
    case null:
      if (startsWithAt(bytes, MOBI_MARKER, MOBI_MARKER_OFFSET)) {
        return /\.azw3?$/.test(name) ? 'azw3' : 'mobi';
      }
      return name.endsWith('.fb2') ? 'fb2' : null;
  }
}

function detectZipFormat(name: string, bytes: Uint8Array): BookFormat {
  if (startsWithAt(bytes, EPUB_MARKER, EPUB_MARKER_OFFSET)) return 'epub';
  if (/\.(fbz|fb2\.zip|fb2)$/.test(name)) return 'fb2';
  const entries = readZipDirectory(bytes);
  return entries?.some(({ path }) => path === EPUB_CONTAINER) ? 'epub' : 'cbz';
}
