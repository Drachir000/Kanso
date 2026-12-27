import { normalizeEntryPath } from '@/core/archive-path';
import { ArchiveError, type ArchiveErrorCode } from '@/workers/archive-messages';
import {
  ArchiveContents,
  classifyEntry,
  createUnpackedReader,
  type ArchiveReader,
} from './archive-reader';

const ERROR_CODES: Readonly<Record<string, ArchiveErrorCode>> = {
  ERAR_MISSING_PASSWORD: 'encrypted',
  ERAR_BAD_PASSWORD: 'encrypted',
  ERAR_NO_MEMORY: 'too-large',
};

/** The official UnRAR, for RAR archives that libarchive cannot read. Unpacks all pages at once. */
export async function readWithUnrar(
  archive: Uint8Array,
  loadWasm: () => Promise<ArrayBuffer>,
): Promise<ArchiveReader> {
  const [{ createExtractorFromData }, wasmBinary] = await Promise.all([
    import('node-unrar-js'),
    loadWasm(),
  ]);
  const contents = new ArchiveContents<Uint8Array>();
  // Only looks at `buffer`, so the archive has to fill it.
  const { buffer: data } =
    archive.byteLength === archive.buffer.byteLength ? archive : new Uint8Array(archive);
  const extractor = await createExtractorFromData({ wasmBinary, data: data as ArrayBuffer });
  try {
    const { files } = extractor.extract({
      files: ({ name, unpSize, flags }) =>
        !flags.directory && classifyEntry(normalizeEntryPath(name), unpSize) !== 'ignored',
    });
    for (const { fileHeader, extraction } of files) {
      if (!extraction) continue;
      const path = normalizeEntryPath(fileHeader.name);
      if (classifyEntry(path, extraction.length) === 'comic-info') {
        contents.addComicInfo(path, extraction);
      } else {
        contents.addPage(path, extraction.length, extraction, () => extraction);
      }
    }
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    const reason = (error as { reason?: string } | null)?.reason ?? '';
    throw new ArchiveError(ERROR_CODES[reason] ?? 'damaged', String(error), { cause: error });
  } finally {
    // The library keeps its last extractor, and with it the whole archive.
    Object.assign(extractor, { dataFiles: {}, dataFileMap: {} });
  }
  return createUnpackedReader(contents);
}
