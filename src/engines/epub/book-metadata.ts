import type { FoliateBook } from 'foliate-js/view.js';
import { joinContributors, pickLanguage, pickText, titleFromFilename } from '@/core/book-text';
import type { WritingMode } from '@/core/types';

export interface BookCover {
  bytes: Uint8Array;
  mimeType: string;
}

export interface ExtractedBookMetadata {
  title: string;
  author: string;
  language: string;
  /** What the book declares about itself. `auto` when it says nothing. */
  writingMode: WritingMode;
  cover: BookCover | null;
}

/** Parses an ebook without rendering it. Rejects when the file is damaged or not an ebook. */
export async function parseBook(bytes: Uint8Array, filename: string): Promise<FoliateBook> {
  const { makeBook } = await import('foliate-js/view.js');
  return makeBook(new File([bytes as Uint8Array<ArrayBuffer>], filename));
}

export async function readBookMetadata(
  bytes: Uint8Array,
  filename: string,
): Promise<ExtractedBookMetadata> {
  const book = await parseBook(bytes, filename);
  try {
    return await extractMetadata(book, filename);
  } finally {
    book.destroy?.();
  }
}

export async function extractMetadata(
  book: FoliateBook,
  filename: string,
): Promise<ExtractedBookMetadata> {
  const { title, author, language } = book.metadata ?? {};
  return {
    title: pickText(title) || titleFromFilename(filename),
    author: joinContributors(author),
    language: pickLanguage(language),
    writingMode: readDeclaredWritingMode(book),
    cover: await readCover(book),
  };
}

/** Reading direction according to the package of the book, without looking at its chapters. */
export function readDeclaredWritingMode(book: FoliateBook): WritingMode {
  // Not part of the EPUB standard, but Japanese ebooks made for Kindle carry it.
  const declared = book.resources?.opf
    .querySelector('meta[name="primary-writing-mode"]')
    ?.getAttribute('content');
  if (declared?.startsWith('vertical')) return 'vertical-rl';
  if (declared === 'horizontal-rl') return 'rtl';
  return book.dir === 'rtl' || book.dir === 'ltr' ? book.dir : 'auto';
}

async function readCover(book: FoliateBook): Promise<BookCover | null> {
  try {
    const cover = await book.getCover?.();
    // Older books may name a page instead of an image as their cover.
    if (!cover?.type.startsWith('image/')) return null;
    return {
      bytes: new Uint8Array(await cover.arrayBuffer()),
      // A common mistake in older books.
      mimeType: cover.type === 'image/jpg' ? 'image/jpeg' : cover.type,
    };
  } catch {
    // A broken cover is no reason to refuse the book.
    return null;
  }
}
