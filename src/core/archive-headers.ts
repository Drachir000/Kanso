/** What the headers of an archive say, without unpacking anything. */
export interface ArchiveTraits {
  /** Files were packed together, so reaching one means unpacking everything before it. */
  isSolid: boolean;
  isEncrypted: boolean;
  /**
   * False if the end or another part of the archive is missing. libarchive often does not notice
   * that and just finds fewer files.
   */
  isComplete: boolean;
}

export interface Rar4Traits extends ArchiveTraits {
  /** Packed by a program from before 2002. libarchive does not know that kind of compression. */
  isOldCompression: boolean;
}

const RAR4 = {
  signatureSize: 7,
  blockHeaderSize: 7,
  mainHeader: 0x73,
  fileHeader: 0x74,
  endHeader: 0x7b,
  storedMethod: 0x30,
  /** RAR 3 introduced it, and RAR 4 still used it. */
  currentVersion: 29,
} as const;

/** Walks through the headers of an archive in the format of RAR 1.5 to 4. */
export function inspectRar4(archive: Uint8Array): Rar4Traits {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const traits: Rar4Traits = {
    isSolid: false,
    isEncrypted: false,
    isComplete: true,
    isOldCompression: false,
  };
  let position: number = RAR4.signatureSize;
  // Old programs wrote no end marker, so an archive may also end after any block.
  while (position < archive.length) {
    if (position + RAR4.blockHeaderSize > archive.length) return { ...traits, isComplete: false };
    const type = view.getUint8(position + 2);
    const flags = view.getUint16(position + 3, true);
    const size = view.getUint16(position + 5, true);
    // Something else that was appended to the archive.
    if (type < 0x72 || type > RAR4.endHeader || size < RAR4.blockHeaderSize) break;
    if (position + size > archive.length) return { ...traits, isComplete: false };

    if (type === RAR4.mainHeader) {
      traits.isSolid = (flags & 0x0008) !== 0;
      const isVolume = (flags & 0x0001) !== 0;
      const isFirstVolume = (flags & 0x0100) !== 0;
      if (isVolume && !isFirstVolume) traits.isComplete = false;
      if (flags & 0x0080) {
        // So are all other headers.
        traits.isEncrypted = true;
        break;
      }
    }
    if (type === RAR4.fileHeader && size >= 32) {
      if (flags & 0x0004) traits.isEncrypted = true;
      const version = view.getUint8(position + 24);
      const isStored = view.getUint8(position + 25) === RAR4.storedMethod;
      if (!isStored && version < RAR4.currentVersion) traits.isOldCompression = true;
    }
    if (type === RAR4.endHeader) {
      const isContinued = (flags & 0x0001) !== 0;
      if (isContinued) traits.isComplete = false;
      break;
    }
    const hasData = (flags & 0x8000) !== 0 && size >= 11;
    position += size + (hasData ? view.getUint32(position + 7, true) : 0);
    if (position > archive.length) traits.isComplete = false;
  }
  return traits;
}

const RAR5 = {
  signatureSize: 8,
  mainHeader: 1,
  fileHeader: 2,
  encryptionHeader: 4,
  endHeader: 5,
  encryptionRecord: 1,
} as const;

/**
 * Walks through the headers of a RAR5 archive. The format is documented at
 * https://www.rarlab.com/technote.htm.
 */
export function inspectRar5(archive: Uint8Array): ArchiveTraits {
  const traits: ArchiveTraits = { isSolid: false, isEncrypted: false, isComplete: false };
  let position: number = RAR5.signatureSize;

  /** A number with 7 bits per byte. The highest bit tells whether more follow. */
  const readNumber = (): number => {
    let value = 0;
    for (let shift = 0; shift < 50; shift += 7) {
      const byte = archive[position];
      if (byte === undefined) return NaN;
      position += 1;
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    return NaN;
  };

  /** Additional records at the end of a header. */
  const hasEncryptionRecord = (start: number, end: number): boolean => {
    position = start;
    while (position < end) {
      const size = readNumber();
      const next = position + size;
      if (readNumber() === RAR5.encryptionRecord) return true;
      if (!(next > position)) return false;
      position = next;
    }
    return false;
  };

  while (position < archive.length) {
    position += 4; // CRC32
    const size = readNumber();
    const start = position;
    const end = start + size;
    if (!(end <= archive.length)) break;
    const type = readNumber();
    const flags = readNumber();
    const extraSize = flags & 0x01 ? readNumber() : 0;
    const dataSize = flags & 0x02 ? readNumber() : 0;

    if (type === RAR5.encryptionHeader) {
      // The following headers cannot be read, so whether the end is there remains open.
      return { ...traits, isEncrypted: true, isComplete: true };
    }
    if (type === RAR5.mainHeader) {
      const archiveFlags = readNumber();
      traits.isSolid = (archiveFlags & 0x04) !== 0;
      const isLaterVolume = (archiveFlags & 0x02) !== 0;
      if (isLaterVolume) break;
    }
    if (type === RAR5.fileHeader && hasEncryptionRecord(end - extraSize, end)) {
      traits.isEncrypted = true;
    }
    if (type === RAR5.endHeader) {
      const isContinued = (readNumber() & 0x01) !== 0;
      traits.isComplete = !isContinued;
      break;
    }
    position = end + dataSize;
    if (!(position > start)) break;
  }
  return traits;
}

const SEVEN_ZIP_HEADER_SIZE = 32;

/** 7z archives have their table of contents at the end, and say at the start where that is. */
export function isSevenZipComplete(archive: Uint8Array): boolean {
  if (archive.length < SEVEN_ZIP_HEADER_SIZE) return false;
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const offset = Number(view.getBigUint64(12, true));
  const size = Number(view.getBigUint64(20, true));
  return SEVEN_ZIP_HEADER_SIZE + offset + size <= archive.length;
}
