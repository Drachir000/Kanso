import { pickLanguage, titleFromFilename } from '@/core/book-text';
import type { ImageFile } from '@/core/image-file';
import { ComicArchive } from './comic-archive';

export interface ComicMetadata {
  title: string;
  author: string;
  language: string;
  pageCount: number;
  cover: ImageFile | null;
}

/** Reads everything that the library shows about a comic. Rejects with an `ArchiveError`. */
export async function readComicMetadata(
  bytes: Uint8Array,
  filename: string,
): Promise<ComicMetadata> {
  // A copy goes to the worker, because the original is about to be stored.
  const archive = await ComicArchive.open(bytes);
  try {
    const { pages, comicInfo } = archive.getManifest();
    return {
      title: comicInfo?.title || titleFromFilename(filename),
      author: comicInfo?.author ?? '',
      language: pickLanguage(comicInfo?.languageIso),
      pageCount: pages.length,
      cover: await archive.extractCover().catch((error: unknown) => {
        // A broken cover is no reason to refuse the comic.
        console.info(`No cover for "${filename}"`, error);
        return null;
      }),
    };
  } finally {
    await archive.close();
  }
}
