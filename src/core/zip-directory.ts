import { decodeEntryName } from './archive-path';

/** A file in a ZIP archive, as its table of contents describes it. */
export interface ZipEntry {
  path: string;
  /** 0 is stored, 8 is Deflate. */
  method: number;
  isEncrypted: boolean;
  /** Where the header in front of the data starts. */
  headerOffset: number;
  packedSize: number;
  size: number;
}

const END_OF_DIRECTORY = 0x06054b50;
const END_OF_DIRECTORY_SIZE = 22;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_END_OF_DIRECTORY = 0x06064b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const MAX_COMMENT = 0xffff;
/** Stands for "see the ZIP64 field". */
const IN_ZIP64_FIELD = 0xffffffff;

/**
 * Lists the files of a ZIP archive, without folders. Null if the table of contents at its end is
 * missing or damaged, which is what happens to archives that were not downloaded completely.
 */
export function readZipDirectory(archive: Uint8Array): ZipEntry[] | null {
  try {
    return readEntries(archive);
  } catch (error) {
    // Reading past the end.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** The data of a file, still packed. Null if it is not where the table of contents says. */
export function readPackedData(archive: Uint8Array, entry: ZipEntry): Uint8Array | null {
  const { headerOffset, packedSize } = entry;
  if (headerOffset + 30 > archive.length) return null;
  const view = viewOf(archive);
  if (view.getUint32(headerOffset, true) !== LOCAL_HEADER) return null;
  // Name and extra field may differ in length from those in the table of contents.
  const start =
    headerOffset +
    30 +
    view.getUint16(headerOffset + 26, true) +
    view.getUint16(headerOffset + 28, true);
  const end = start + packedSize;
  return end <= archive.length ? archive.subarray(start, end) : null;
}

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function readEntries(archive: Uint8Array): ZipEntry[] | null {
  const view = viewOf(archive);
  const directory = findDirectory(view);
  if (!directory) return null;

  const entries: ZipEntry[] = [];
  let offset = directory.offset;
  for (let index = 0; index < directory.count; index += 1) {
    if (view.getUint32(offset, true) !== DIRECTORY_ENTRY) return null;
    const flags = view.getUint16(offset + 8, true);
    const nameEnd = offset + 46 + view.getUint16(offset + 28, true);
    const extraEnd = nameEnd + view.getUint16(offset + 30, true);
    const path = decodeEntryName(archive.subarray(offset + 46, nameEnd));
    if (!path.endsWith('/')) {
      entries.push({
        path,
        method: view.getUint16(offset + 10, true),
        isEncrypted: (flags & 0x0001) !== 0,
        ...readSizes(view, offset, nameEnd, extraEnd),
      });
    }
    offset = extraEnd + view.getUint16(offset + 32, true);
  }
  return entries;
}

function findDirectory(view: DataView): { count: number; offset: number } | null {
  // A comment of unknown length may follow.
  const last = view.byteLength - END_OF_DIRECTORY_SIZE;
  let end = last;
  while (end >= 0 && view.getUint32(end, true) !== END_OF_DIRECTORY) {
    end -= 1;
    if (last - end > MAX_COMMENT) return null;
  }
  if (end < 0) return null;

  const locator = end - 20;
  if (locator >= 0 && view.getUint32(locator, true) === ZIP64_LOCATOR) {
    const large = readUint64(view, locator + 8);
    if (view.getUint32(large, true) === ZIP64_END_OF_DIRECTORY) {
      return { count: readUint64(view, large + 32), offset: readUint64(view, large + 48) };
    }
  }
  return { count: view.getUint16(end + 10, true), offset: view.getUint32(end + 16, true) };
}

function readSizes(view: DataView, entry: number, extraStart: number, extraEnd: number) {
  const sizes = {
    packedSize: view.getUint32(entry + 20, true),
    size: view.getUint32(entry + 24, true),
    headerOffset: view.getUint32(entry + 42, true),
  };
  let field = extraStart;
  while (field + 4 <= extraEnd) {
    const id = view.getUint16(field, true);
    let value = field + 4;
    if (id === 1) {
      // Contains only the values that did not fit, in this order.
      for (const key of ['size', 'packedSize', 'headerOffset'] as const) {
        if (sizes[key] !== IN_ZIP64_FIELD) continue;
        sizes[key] = readUint64(view, value);
        value += 8;
      }
      break;
    }
    field = value + view.getUint16(field + 2, true);
  }
  return sizes;
}

/** Exact up to 9 PB, and larger values are far behind the end of any file anyway. */
const readUint64 = (view: DataView, offset: number) => Number(view.getBigUint64(offset, true));
