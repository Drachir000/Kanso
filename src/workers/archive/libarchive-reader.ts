import { MAX_IMAGE_HEAD_BYTES } from '@/core/image-size';
import { ArchiveError } from '@/workers/archive-messages';
import {
  ArchiveContents,
  classifyEntry,
  createUnpackedReader,
  type ArchiveReader,
} from './archive-reader';
import { Libarchive } from './libarchive';

/**
 * Reads RAR and 7z archives, and ZIP archives with rare compression.
 *
 * `isSolid` means that reaching a file takes unpacking everything before it. Then all pages are
 * unpacked right away and the archive itself is dropped, which needs about the same memory.
 */
export async function readWithLibarchive(
  archive: Uint8Array,
  loadWasm: () => Promise<ArrayBuffer>,
  { isSolid }: { isSolid: boolean },
): Promise<ArchiveReader> {
  const library = await Libarchive.create(loadWasm);
  try {
    library.load(archive);
    if (isSolid) return readAll(library);
    return readOnDemand(library);
  } catch (error) {
    throw asArchiveError(error);
  }
}

function readAll(library: Libarchive): ArchiveReader {
  const contents = new ArchiveContents<Uint8Array>();
  library.forEachEntry(({ path, size, read }) => {
    const kind = classifyEntry(path, size);
    if (kind === 'ignored') return;
    const bytes = read(size);
    if (kind === 'comic-info') contents.addComicInfo(path, bytes);
    else contents.addPage(path, size, bytes, () => bytes);
  });
  return createUnpackedReader(contents);
}

function readOnDemand(library: Libarchive): ArchiveReader {
  const contents = new ArchiveContents<number>();
  library.forEachEntry(({ index, path, size, read }) => {
    const kind = classifyEntry(path, size);
    if (kind === 'comic-info') contents.addComicInfo(path, read(size));
    if (kind === 'page') {
      contents.addPage(path, size, read(Math.min(size, MAX_IMAGE_HEAD_BYTES)), () => index);
    }
  });
  return {
    pages: contents.pages,
    comicInfo: contents.comicInfo,
    extract: (path) => {
      const position = contents.locate(path);
      const found: Uint8Array[] = [];
      try {
        library.forEachEntry(({ index, size, read }) => {
          if (index === position) found.push(read(size));
        }, position);
      } catch (error) {
        throw asArchiveError(error);
      }
      const [bytes] = found;
      if (!bytes) throw new ArchiveError('damaged', `"${path}" is missing`);
      return bytes;
    },
  };
}

/** Damaged archives can also make the WASM code itself fail. */
const asArchiveError = (error: unknown): ArchiveError =>
  error instanceof ArchiveError
    ? error
    : new ArchiveError('damaged', String(error), { cause: error });
