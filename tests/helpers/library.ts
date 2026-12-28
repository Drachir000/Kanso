import type { BookFile, ImportResult, LibraryBook } from '../../src/services/library-service';
import { createCbz, type ComicInfoFields } from '../fixtures/synthetic-comic';
import { createSyntheticEpub, type SyntheticEpubOptions } from '../fixtures/synthetic-epub';

/** A small ebook. Every title makes another file. */
export const smallEpub = (options: SyntheticEpubOptions = {}): Uint8Array =>
  createSyntheticEpub({ chapters: 1, paragraphsPerChapter: 1, ...options }).bytes;

export const epub = (title: string, packageMetadata = '', name = `${title}.epub`): BookFile =>
  toFile(name, smallEpub({ title, packageMetadata }));

export const comic = (name: string, info: ComicInfoFields | null = null): BookFile =>
  toFile(name, createCbz(info));

export const toFile = (name: string, bytes: Uint8Array): BookFile => ({
  name,
  read: () => Promise.resolve(bytes),
});

export function imported(result: ImportResult | undefined): LibraryBook {
  if (result?.status !== 'imported') throw new Error(`Not imported: ${JSON.stringify(result)}`);
  return result.book;
}
