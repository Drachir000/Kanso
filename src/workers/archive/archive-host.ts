import {
  inspectRar4,
  inspectRar5,
  isSevenZipComplete,
  type ArchiveTraits,
} from '@/core/archive-headers';
import { parseComicInfoXml } from '@/core/comic-info';
import { detectArchiveType, detectImageFormat, type ArchiveType } from '@/core/magic-bytes';
import { comparePaths } from '@/core/natural-sort';
import {
  ArchiveError,
  type ArchiveCommand,
  type ArchiveManifest,
  type ExtractedEntry,
} from '@/workers/archive-messages';
import type { ArchiveReader, WasmFiles } from './archive-reader';
import { readWithLibarchive } from './libarchive-reader';
import { readWithUnrar } from './unrar-reader';
import { readZip } from './zip-reader';

const INCOMPLETE = 'A part of the archive is missing';

/** Everything that `archive.worker.ts` does, apart from sending messages. */
export class ArchiveHost {
  private readonly archives = new Map<string, ArchiveReader>();

  constructor(private readonly wasm: WasmFiles) {}

  handle(command: ArchiveCommand): Promise<unknown> {
    switch (command.type) {
      case 'openArchive':
        return this.open(command.archiveId, command.bytes);
      case 'extractEntry':
        return this.extract(command.archiveId, command.path);
      case 'closeArchive':
        this.archives.delete(command.archiveId);
        return Promise.resolve();
    }
  }

  private async open(archiveId: string, bytes: Uint8Array): Promise<ArchiveManifest> {
    const archiveType = detectArchiveType(bytes);
    if (!archiveType) throw new ArchiveError('damaged', 'This is no ZIP, RAR or 7z archive');
    const reader = await this.read(archiveType, bytes);
    if (reader.pages.length === 0) {
      throw new ArchiveError('no-pages', 'The archive contains no images');
    }
    this.archives.set(archiveId, reader);
    return {
      archiveType,
      pages: reader.pages.toSorted((a, b) => comparePaths(a.path, b.path)),
      comicInfo: reader.comicInfo && parseComicInfoXml(decodeXml(reader.comicInfo)),
    };
  }

  private async read(type: ArchiveType, bytes: Uint8Array): Promise<ArchiveReader> {
    const { libarchive } = this.wasm;
    switch (type) {
      case 'zip':
        return readZip(bytes) ?? readWithLibarchive(bytes, libarchive, { isSolid: false });
      case '7z':
        if (!isSevenZipComplete(bytes)) throw new ArchiveError('damaged', INCOMPLETE);
        return readWithLibarchive(bytes, libarchive, { isSolid: true });
      case 'rar4': {
        const { isOldCompression, ...traits } = inspectRar4(bytes);
        return this.readRar(bytes, traits, !traits.isSolid && !isOldCompression);
      }
      case 'rar5':
        return this.readRar(bytes, inspectRar5(bytes), true);
    }
  }

  /** libarchive can jump to single pages, UnRAR reads more archives. */
  private async readRar(
    bytes: Uint8Array,
    { isSolid, isEncrypted, isComplete }: ArchiveTraits,
    isKnownToLibarchive: boolean,
  ): Promise<ArchiveReader> {
    if (isEncrypted) throw new ArchiveError('encrypted', 'The archive is encrypted');
    if (!isComplete) throw new ArchiveError('damaged', INCOMPLETE);
    if (isKnownToLibarchive) {
      try {
        const reader = await readWithLibarchive(bytes, this.wasm.libarchive, { isSolid });
        if (reader.pages.length > 0) return reader;
      } catch (error) {
        console.info('Trying UnRAR, because libarchive failed', error);
      }
    }
    return readWithUnrar(bytes, this.wasm.unrar);
  }

  private extract(archiveId: string, path: string): Promise<ExtractedEntry> {
    // Turns an error into a rejection.
    return Promise.resolve().then(() => {
      const reader = this.archives.get(archiveId);
      if (!reader) throw new Error('The archive is not open');
      const bytes = reader.extract(path);
      const format = detectImageFormat(bytes);
      if (!format) throw new ArchiveError('damaged', `"${path}" is damaged`);
      return { bytes, mimeType: format.mimeType, format: format.extension };
    });
  }
}

/** XML is UTF-8, unless a mark at its start says otherwise. The decoder removes the mark. */
function decodeXml(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder().decode(bytes);
}
