import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeEntryName, normalizeEntryPath } from '@/core/archive-path';
import { readPackedData, readZipDirectory } from '@/core/zip-directory';
import { createZip } from '../fixtures/zip';

const text = 'Hello Hello Hello Hello';
const zip = createZip([
  { name: 'ch1/', data: '' },
  { name: 'ch1/a.txt', data: text },
  { name: 'b.txt', data: text, stored: true },
]);

describe('readZipDirectory', () => {
  it('lists files, but no folders', () => {
    expect(readZipDirectory(zip)).toMatchObject([
      { path: 'ch1/a.txt', method: 8, isEncrypted: false, size: text.length },
      { path: 'b.txt', method: 0, isEncrypted: false, size: text.length, packedSize: text.length },
    ]);
    expect(readZipDirectory(createZip([]))).toEqual([]);
  });

  it('points to the data', () => {
    const [packed, stored] = readZipDirectory(zip) ?? [];
    if (!packed || !stored) throw new Error('Expected two files');
    const data = readPackedData(zip, packed) ?? new Uint8Array();
    expect(inflateRawSync(data).toString()).toBe(text);
    expect(Buffer.from(readPackedData(zip, stored) ?? []).toString()).toBe(text);
    expect(readPackedData(zip, { ...stored, packedSize: 1e6 })).toBeNull();
    expect(readPackedData(zip, { ...stored, headerOffset: 1 })).toBeNull();
    expect(readPackedData(zip, { ...stored, headerOffset: 1e12 })).toBeNull();
  });

  it('finds the directory in front of a comment', () => {
    const comment = Buffer.from('Scanned with love. PK\x05\x06');
    const withComment = Buffer.concat([zip, comment]);
    withComment.writeUInt16LE(comment.length, zip.length - 2);
    expect(readZipDirectory(withComment)).toHaveLength(2);
  });

  it('works on a part of a larger buffer', () => {
    const buffer = Buffer.concat([Buffer.alloc(5), zip]);
    expect(readZipDirectory(buffer.subarray(5))).toHaveLength(2);
  });

  it('reads the format for large archives', () => {
    const { bytes, content } = createZip64();
    const [entry] = readZipDirectory(bytes) ?? [];
    expect(entry).toMatchObject({ path: 'a.txt', size: 5, packedSize: 5, headerOffset: 0 });
    if (entry) expect(readPackedData(bytes, entry)).toEqual(content);
  });

  it('returns null for files that are cut off or something else', () => {
    for (let length = 0; length < zip.length; length += 1) {
      expect(readZipDirectory(zip.subarray(0, length))).toBeNull();
    }
    expect(readZipDirectory(new Uint8Array(100_000))).toBeNull();
  });

  it('never fails with flipped bits', () => {
    for (let position = 0; position < zip.length; position += 1) {
      const damaged = zip.slice();
      damaged[position] = (damaged[position] ?? 0) ^ 0xff;
      expect(() => readZipDirectory(damaged)).not.toThrow();
    }
  });
});

/** Sizes and positions stand in additional fields with 64 bits, as in archives above 4 GB. */
function createZip64() {
  const content = new Uint8Array(Buffer.from('hello'));
  const name = Buffer.from('a.txt');
  const local = Buffer.alloc(30);
  local.write('PK\x03\x04', 'latin1');
  local.writeUInt16LE(name.length, 26);
  const directoryOffset = local.length + name.length + content.length;

  const extra = Buffer.alloc(28);
  extra.writeUInt16LE(1, 0);
  extra.writeUInt16LE(24, 2);
  extra.writeBigUInt64LE(5n, 4);
  extra.writeBigUInt64LE(5n, 12);
  extra.writeBigUInt64LE(0n, 20);
  const entry = Buffer.alloc(46);
  entry.write('PK\x01\x02', 'latin1');
  entry.writeUInt32LE(0xffffffff, 20);
  entry.writeUInt32LE(0xffffffff, 24);
  entry.writeUInt16LE(name.length, 28);
  entry.writeUInt16LE(extra.length, 30);
  entry.writeUInt32LE(0xffffffff, 42);

  const end64Offset = directoryOffset + entry.length + name.length + extra.length;
  const end64 = Buffer.alloc(56);
  end64.write('PK\x06\x06', 'latin1');
  end64.writeBigUInt64LE(1n, 32);
  end64.writeBigUInt64LE(BigInt(directoryOffset), 48);
  const locator = Buffer.alloc(20);
  locator.write('PK\x06\x07', 'latin1');
  locator.writeBigUInt64LE(BigInt(end64Offset), 8);
  const end = Buffer.alloc(22, 0xff);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(0, 20);
  const bytes = Buffer.concat([local, name, content, entry, name, extra, end64, locator, end]);
  return { bytes: new Uint8Array(bytes), content };
}

describe('names in archives', () => {
  it('are UTF-8, Shift_JIS or, as a last resort, single bytes', () => {
    expect(decodeEntryName(Buffer.from('第1話/表.png'))).toBe('第1話/表.png');
    // The second byte of 表 is a backslash, which must not become a folder.
    const shiftJis = Uint8Array.of(0x95, 0x5c, 0x2f, 0x31, 0x2e, 0x70, 0x6e, 0x67);
    expect(decodeEntryName(shiftJis)).toBe('表/1.png');
    expect(decodeEntryName(Uint8Array.of(0x31, 0xff, 0xfe, 0x2e, 0x70, 0x6e, 0x67))).toBe(
      '1ÿþ.png',
    );
  });

  it('have normal slashes and no leading dots', () => {
    expect(normalizeEntryPath('ch1\\page2.png')).toBe('ch1/page2.png');
    expect(normalizeEntryPath('./ch1/page2.png')).toBe('ch1/page2.png');
    expect(normalizeEntryPath('/ch1/page2.png')).toBe('ch1/page2.png');
    expect(normalizeEntryPath('.hidden/page2.png')).toBe('.hidden/page2.png');
  });
});
