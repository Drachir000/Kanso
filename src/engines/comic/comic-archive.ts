import { describeImageFile, type ImageFile } from '@/core/image-file';
import type { ArchiveManifest } from '@/workers/archive-messages';
import { ArchiveClient } from './archive-client';

export { ArchiveError, type ArchiveManifest } from '@/workers/archive-messages';

const sharedClient = new ArchiveClient();

interface OpenOptions {
  /** Gives the bytes to the worker instead of copying them. The caller cannot use them any more. */
  transfer?: boolean;
  client?: ArchiveClient;
}

/** An open CBZ, CBR or CB7 file. Must be closed, because it may keep all pages in memory. */
export class ComicArchive {
  /** Rejects with an `ArchiveError` if the file has no pages or cannot be read. */
  static async open(
    bytes: Uint8Array,
    { transfer = false, client = sharedClient }: OpenOptions = {},
  ): Promise<ComicArchive> {
    const id = crypto.randomUUID();
    return new ComicArchive(id, client, await client.open(id, bytes, { transfer }));
  }

  private constructor(
    private readonly id: string,
    private readonly client: ArchiveClient,
    private readonly manifest: ArchiveManifest,
  ) {}

  /** The pages in reading order, and what the comic says about itself. */
  getManifest(): ArchiveManifest {
    return this.manifest;
  }

  /** A page exactly as it is stored in the archive. Counts from 0. */
  async extractRawPage(index: number): Promise<ImageFile> {
    const page = this.manifest.pages[index];
    if (!page) throw new RangeError(`There is no page ${index}`);
    const { bytes, mimeType, format } = await this.client.extract(this.id, page.path);
    const filename = describeImageFile(bytes, page.path)?.filename ?? `image.${format}`;
    return { bytes, mimeType, filename };
  }

  /** The page that is marked as the front cover, or the first one. */
  extractCover(): Promise<ImageFile> {
    const marked = this.manifest.comicInfo?.coverIndex ?? 0;
    return this.extractRawPage(marked in this.manifest.pages ? marked : 0);
  }

  close(): Promise<void> {
    return this.client.close(this.id);
  }
}
