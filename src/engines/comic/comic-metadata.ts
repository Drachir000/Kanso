import { pickLanguage, titleFromFilename } from '@/core/book-text';
import type { ComicInfo } from '@/core/comic-info';
import type { ImageFile } from '@/core/image-file';
import { ComicArchive } from './comic-archive';

export interface ComicMetadata {
  title: string;
  author: string;
  language: string;
  pageCount: number;
  cover: ImageFile | null;
  comicInfo: ComicInfo | null;
}

/**
 * Reads everything that the library shows about a comic. Rejects with an `ArchiveError`. The worker
 * gets a copy of the bytes, or with `transfer` the bytes themselves, which are gone afterwards.
 */
export async function readComicMetadata(
  bytes: Uint8Array,
  filename: string,
  { transfer = false }: { transfer?: boolean } = {},
): Promise<ComicMetadata> {
  const archive = await ComicArchive.open(bytes, { transfer });
  try {
    const { pages, comicInfo } = archive.getManifest();
    return {
      title: comicInfo?.title || titleFromFilename(filename),
      author: comicInfo?.author ?? '',
      language: pickLanguage(comicInfo?.languageIso),
      pageCount: pages.length,
      comicInfo,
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
