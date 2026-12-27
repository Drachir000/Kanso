import { describe, expect, it } from 'vitest';
import { inspectRar4, inspectRar5, isSevenZipComplete } from '@/core/archive-headers';
import { createRar, type RarOptions } from '../fixtures/rar';
import { ENCRYPTED_7Z, ENCRYPTED_NAMES_7Z, SOLID_7Z } from '../fixtures/seven-zip';
import { comicFiles } from '../fixtures/synthetic-comic';

const inspect = { rar4: inspectRar4, rar5: inspectRar5 };
const END_MARKER = { rar4: 7, rar5: 8 };

describe.each(['rar4', 'rar5'] as const)('%s headers', (format) => {
  const create = (options: Omit<RarOptions, 'format'> = {}) =>
    createRar(comicFiles(), { format, ...options });
  const traitsOf = (archive: Uint8Array) => inspect[format](archive);

  it('tell normal, solid and encrypted archives apart', () => {
    const normal = { isSolid: false, isEncrypted: false, isComplete: true };
    expect(traitsOf(create())).toMatchObject(normal);
    expect(traitsOf(create({ isCompressed: true }))).toMatchObject(normal);
    expect(traitsOf(create({ isSolid: true }))).toMatchObject({ ...normal, isSolid: true });
    expect(traitsOf(create({ encrypted: 'content' })).isEncrypted).toBe(true);
    expect(traitsOf(create({ encrypted: 'names' })).isEncrypted).toBe(true);
  });

  it('show that something is missing', () => {
    const archive = create();
    const missed = [];
    for (let length = 10; length < archive.length - END_MARKER[format]; length += 1) {
      if (traitsOf(archive.slice(0, length)).isComplete) missed.push(length);
    }
    // Archives of RAR 2 have no end marker. A newer one that ends exactly between two files looks
    // the same, and UnRAR accepts it as well.
    let end = 7 + 13;
    const betweenFiles = [
      end,
      ...comicFiles().map(({ path, data }) => (end += 32 + path.length + data.length)),
    ];
    expect(missed).toEqual(format === 'rar4' ? betweenFiles.slice(0, -1) : []);
  });

  it('ignore what comes after the end', () => {
    const archive = Buffer.concat([create(), Buffer.from('some signature')]);
    expect(traitsOf(archive).isComplete).toBe(true);
  });

  it('never hang or fail with flipped bits', () => {
    const archive = create();
    for (let position = 0; position < archive.length; position += 1) {
      for (const mask of [0x01, 0x80, 0xff]) {
        const damaged = archive.slice();
        damaged[position] = (damaged[position] ?? 0) ^ mask;
        expect(() => traitsOf(damaged)).not.toThrow();
      }
    }
  });
});

describe('archives in several parts', () => {
  it('are incomplete in RAR4', () => {
    const later = createRar(comicFiles(), { format: 'rar4' });
    // Flags of the main header: a part, but not the first one.
    later[7 + 3] = 0x01;
    expect(inspectRar4(later).isComplete).toBe(false);
    later[7 + 4] = 0x01;
    expect(inspectRar4(later).isComplete).toBe(true);

    const first = createRar(comicFiles(), { format: 'rar4' });
    // Flags of the end marker: continued in the next part.
    first[first.length - 4] = 0x01;
    expect(inspectRar4(first).isComplete).toBe(false);
  });

  it('are incomplete in RAR5', () => {
    const later = createRar(comicFiles(), { format: 'rar5' });
    // The main header: checksum, size, type, flags, archive flags.
    later[8 + 7] = 0x02;
    expect(inspectRar5(later).isComplete).toBe(false);

    const first = createRar(comicFiles(), { format: 'rar5' });
    first[first.length - 1] = 0x01;
    expect(inspectRar5(first).isComplete).toBe(false);
  });
});

it('recognizes old compression in RAR4', () => {
  const archive = createRar(comicFiles(), { format: 'rar4', isCompressed: true });
  expect(inspectRar4(archive).isOldCompression).toBe(false);
  // Follows the signature and the main header, and has the version at its byte 24.
  archive[7 + 13 + 24] = 20;
  expect(inspectRar4(archive).isOldCompression).toBe(true);
});

it('knows how long a 7z archive has to be', () => {
  for (const { length } of [new Uint8Array(), new Uint8Array(31)]) {
    expect(isSevenZipComplete(new Uint8Array(length))).toBe(false);
  }
  for (const archive of [SOLID_7Z.bytes, ENCRYPTED_7Z, ENCRYPTED_NAMES_7Z]) {
    expect(isSevenZipComplete(archive)).toBe(true);
    expect(isSevenZipComplete(archive.slice(0, -1))).toBe(false);
  }
});
