import { isComicInfoPath, isExcludedArchiveEntry } from '@/core/comic-info';
import { readImageSize } from '@/core/image-size';
import { detectImageFormat } from '@/core/magic-bytes';
import { ArchiveError, type ComicPageEntry } from '@/workers/archive-messages';

/** One open archive. Dropping the last reference frees its memory, also that of a WASM instance. */
export interface ArchiveReader {
  /** Every image, in no particular order. */
  readonly pages: readonly ComicPageEntry[];
  /** The content of `ComicInfo.xml`. */
  readonly comicInfo: Uint8Array | null;
  /** The original bytes in a buffer of their own, so that the caller can give it away. */
  extract(path: string): Uint8Array;
}

/** Loads the WASM files. Tests read them from the disk instead. */
export interface WasmFiles {
  libarchive: () => Promise<ArrayBuffer>;
  unrar: () => Promise<ArrayBuffer>;
}

/** No page is that large. Damaged archives may claim any size. */
const MAX_ENTRY_BYTES = 256 * 1024 * 1024;
const MAX_COMIC_INFO_BYTES = 1024 * 1024;

/** What to do with a file, judging by its name and size. */
export function classifyEntry(path: string, size: number): 'page' | 'comic-info' | 'ignored' {
  if (size === 0) return 'ignored';
  if (isComicInfoPath(path)) return size <= MAX_COMIC_INFO_BYTES ? 'comic-info' : 'ignored';
  if (isExcludedArchiveEntry(path)) return 'ignored';
  if (size > MAX_ENTRY_BYTES) throw new ArchiveError('too-large', `"${path}" is too large`);
  return 'page';
}

/** Collects what is in an archive while a reader goes through it. */
export class ArchiveContents<Location> {
  private readonly found = new Map<string, { page: ComicPageEntry; location: Location }>();
  private info: { path: string; bytes: Uint8Array } | null = null;

  /**
   * Adds a file if its first bytes are those of an image. Some archives contain notes or web pages
   * with the ending of an image, which would show up as blank pages. Like when unpacking to a
   * disk, the last one of several files with the same path wins.
   */
  addPage(path: string, size: number, head: Uint8Array, location: () => Location): void {
    const format = detectImageFormat(head);
    if (!format) return;
    const { width, height } = readImageSize(head) ?? { width: null, height: null };
    this.found.set(path, {
      page: { path, size, mimeType: format.mimeType, format: format.extension, width, height },
      location: location(),
    });
  }

  /** The file closest to the root counts. Others belong to single chapters. */
  addComicInfo(path: string, bytes: Uint8Array): void {
    const depth = (name: string) => name.split('/').length;
    if (!this.info || depth(path) < depth(this.info.path)) this.info = { path, bytes };
  }

  get pages(): ComicPageEntry[] {
    return Array.from(this.found.values(), ({ page }) => page);
  }

  get comicInfo(): Uint8Array | null {
    return this.info?.bytes ?? null;
  }

  locate(path: string): Location {
    const entry = this.found.get(path);
    if (!entry) throw new ArchiveError('damaged', `"${path}" is not a page of this archive`);
    return entry.location;
  }
}

/** For archives that were unpacked as a whole, because single files cannot be reached directly. */
export function createUnpackedReader(contents: ArchiveContents<Uint8Array>): ArchiveReader {
  return {
    pages: contents.pages,
    comicInfo: contents.comicInfo,
    extract: (path) => contents.locate(path).slice(),
  };
}
