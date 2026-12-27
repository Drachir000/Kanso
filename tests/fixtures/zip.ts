import { crc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  data: Uint8Array | string;
  /** Written without compression, as EPUB requires for its `mimetype` entry. */
  stored?: boolean;
}

const UTF8_NAMES = 0x0800;
const DEFLATE = 8;
/** 1 January 1980, so equal content always produces equal bytes. */
const DOS_DATE = 0x0021;

/** Minimal ZIP writer, so tests can build archives without a dependency or binary files. */
export function createZip(entries: readonly ZipEntry[]): Uint8Array {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const { name, data, stored = false } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const content = Buffer.from(data);
    const packed = stored ? content : deflateRawSync(content);

    // These 26 bytes are identical in the local header and the central directory.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(UTF8_NAMES, 2);
    shared.writeUInt16LE(stored ? 0 : DEFLATE, 4);
    shared.writeUInt16LE(DOS_DATE, 8);
    shared.writeUInt32LE(crc32(content), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(content.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);

    files.push(Buffer.from('PK\x03\x04', 'latin1'), shared, nameBytes, packed);

    const location = Buffer.alloc(14);
    location.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), shared, location, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }

  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...files, directoryBytes, end]));
}
