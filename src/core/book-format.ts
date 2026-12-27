import type { BookFormat } from './types';

export type EbookFormat = Extract<BookFormat, 'epub' | 'mobi' | 'azw3' | 'fb2'>;

const ZIP_SIGNATURE = 'PK\x03\x04';
/** EPUB archives start with an uncompressed file of this name and content. */
const EPUB_MARKER = 'mimetypeapplication/epub+zip';
const EPUB_MARKER_OFFSET = 30;
const MOBI_MARKER = 'BOOKMOBI';
const MOBI_MARKER_OFFSET = 60;

const startsWithAt = (bytes: Uint8Array, text: string, offset: number) =>
  Array.from(text).every((char, index) => bytes[offset + index] === char.charCodeAt(0));

/**
 * Recognises an ebook by its content, and by its name only where the content is ambiguous.
 * Returns `comic` for comic archives and null for everything else.
 */
export function detectEbookFormat(
  filename: string,
  bytes: Uint8Array,
): EbookFormat | 'comic' | null {
  if (startsWithAt(bytes, EPUB_MARKER, EPUB_MARKER_OFFSET)) return 'epub';

  const name = filename.toLowerCase();
  if (/\.(cbz|cbr|cb7)$/.test(name)) return 'comic';
  if (startsWithAt(bytes, MOBI_MARKER, MOBI_MARKER_OFFSET)) {
    return /\.azw3?$/.test(name) ? 'azw3' : 'mobi';
  }
  if (/\.(fb2|fbz|fb2\.zip)$/.test(name)) return 'fb2';
  // Some EPUB files miss the marker. Opening the file tells whether it really is one.
  return startsWithAt(bytes, ZIP_SIGNATURE, 0) ? 'epub' : null;
}
