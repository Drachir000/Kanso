import type { ComicInfo } from '@/core/comic-info';
import type { ArchiveType } from '@/core/magic-bytes';

/** Message contract between `comic-archive.ts` and `archive.worker.ts`. */
export type ArchiveCommand =
  | { type: 'openArchive'; archiveId: string; bytes: Uint8Array }
  | { type: 'extractEntry'; archiveId: string; path: string }
  | { type: 'closeArchive'; archiveId: string };

export type ArchiveRequest = ArchiveCommand & { id: number };

export type ArchiveResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: { message: string; code?: ArchiveErrorCode } };

/** An image in an archive. What kind it is was read from its first bytes, not from its name. */
export interface ComicPageEntry {
  /** Unique within the archive. */
  path: string;
  /** Unpacked, in bytes. */
  size: number;
  mimeType: string;
  /** The usual file extension of this type, without a dot. */
  format: string;
  /**
   * In pixels, as noted at the start of the image. Null if it is not there. A photo that is meant
   * to be shown rotated still has the size from before.
   */
  width: number | null;
  height: number | null;
}

/** The answer to `openArchive`. */
export interface ArchiveManifest {
  archiveType: ArchiveType;
  /** In reading order. Never empty. */
  pages: ComicPageEntry[];
  comicInfo: ComicInfo | null;
}

/** The answer to `extractEntry`. */
export interface ExtractedEntry {
  /** Exactly as in the archive. */
  bytes: Uint8Array;
  mimeType: string;
  format: string;
}

export type ArchiveErrorCode =
  /** Needs a password. */
  | 'encrypted'
  /** Can be read, but contains no image. */
  | 'no-pages'
  /** Incomplete, broken, or not an archive. */
  | 'damaged'
  /** Does not fit into memory. */
  | 'too-large';

export class ArchiveError extends Error {
  override readonly name = 'ArchiveError';

  constructor(
    readonly code: ArchiveErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
