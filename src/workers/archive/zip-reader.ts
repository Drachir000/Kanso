import { Inflate, inflateSync } from 'fflate';
import { MAX_IMAGE_HEAD_BYTES, needsMoreOfImage } from '@/core/image-size';
import { readPackedData, readZipDirectory, type ZipEntry } from '@/core/zip-directory';
import { ArchiveError } from '@/workers/archive-messages';
import { ArchiveContents, classifyEntry, type ArchiveReader } from './archive-reader';

const STORED = 0;
const DEFLATE = 8;
/** Usually enough to find the size of an image. */
const HEAD_CHUNK = 1024;

/** Null if the archive uses a rare compression that fflate does not know. */
export function readZip(archive: Uint8Array): ArchiveReader | null {
  const entries = readZipDirectory(archive);
  if (!entries) throw new ArchiveError('damaged', 'The table of contents is missing or damaged');

  const contents = new ArchiveContents<ZipEntry>();
  for (const entry of entries) {
    const { path, size } = entry;
    const kind = classifyEntry(path, size);
    if (kind === 'ignored') continue;
    if (entry.isEncrypted) throw new ArchiveError('encrypted', `"${path}" is encrypted`);
    if (entry.method !== STORED && entry.method !== DEFLATE) return null;

    const packed = readPackedData(archive, entry);
    if (!packed) throw new ArchiveError('damaged', `"${path}" is missing`);
    try {
      if (kind === 'comic-info') contents.addComicInfo(path, unpack(packed, entry));
      else contents.addPage(path, size, unpackHead(packed, entry), () => entry);
    } catch (error) {
      // One broken file is no reason to refuse all others.
      console.info(`Skipped "${path}"`, error);
    }
  }

  return {
    pages: contents.pages,
    comicInfo: contents.comicInfo,
    extract: (path) => {
      const entry = contents.locate(path);
      const packed = readPackedData(archive, entry);
      if (!packed) throw new ArchiveError('damaged', `"${path}" is missing`);
      return unpack(packed, entry);
    },
  };
}

const unpack = (packed: Uint8Array, { method, size }: ZipEntry): Uint8Array =>
  method === STORED ? packed.slice() : inflateSync(packed, { out: new Uint8Array(size) });

/** Unpacks no more than necessary, so that opening a large archive does not take seconds. */
function unpackHead(packed: Uint8Array, { method, size }: ZipEntry): Uint8Array {
  if (method === STORED) return packed.subarray(0, MAX_IMAGE_HEAD_BYTES);
  const head = new Uint8Array(Math.min(size, MAX_IMAGE_HEAD_BYTES));
  let length = 0;
  const inflate = new Inflate((chunk) => {
    const part = chunk.subarray(0, head.length - length);
    head.set(part, length);
    length += part.length;
  });
  const isDone = () => length === head.length || !needsMoreOfImage(head.subarray(0, length));
  for (let offset = 0; offset < packed.length && !isDone(); offset += HEAD_CHUNK) {
    const end = offset + HEAD_CHUNK;
    inflate.push(packed.subarray(offset, end), end >= packed.length);
  }
  return head.subarray(0, length);
}
