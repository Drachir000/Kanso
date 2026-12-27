import { describe, expect, it } from 'vitest';
import { detectArchiveType, detectImageFormat } from '@/core/magic-bytes';
import { AVIF, CMYK_JPEG, DEEP_PNG, GIF, WEBP } from '../fixtures/image-types';
import { PHOTO, PLATE } from '../fixtures/images';
import { createRar } from '../fixtures/rar';
import { SOLID_7Z } from '../fixtures/seven-zip';
import { createZip } from '../fixtures/zip';

const file = (...parts: (string | number[])[]) =>
  Uint8Array.from(
    parts.flatMap((part) => (typeof part === 'string' ? [...Buffer.from(part, 'latin1')] : part)),
  );

describe('detectImageFormat', () => {
  it.each([
    ['JPEG', file([0xff, 0xd8, 0xff, 0xe0], 'more'), 'image/jpeg', 'jpg'],
    ['PNG', file([0x89], 'PNG\r\n\x1a\n', 'more'), 'image/png', 'png'],
    ['WebP', file('RIFF', [0x24, 0x10, 0, 0], 'WEBPVP8 '), 'image/webp', 'webp'],
    ['AVIF', file([0, 0, 0, 0x20], 'ftypavif', 'more'), 'image/avif', 'avif'],
    ['GIF87a', file('GIF87a'), 'image/gif', 'gif'],
    ['GIF89a', file('GIF89a'), 'image/gif', 'gif'],
  ])('recognizes %s', (_, bytes, mimeType, extension) => {
    expect(detectImageFormat(bytes)).toEqual({ mimeType, extension });
  });

  it('recognizes real files', () => {
    expect(detectImageFormat(PLATE.bytes)?.extension).toBe('png');
    expect(detectImageFormat(PHOTO.bytes)?.extension).toBe('jpg');
    for (const { bytes, mimeType } of [WEBP, AVIF, GIF, CMYK_JPEG, DEEP_PNG]) {
      expect(detectImageFormat(bytes)?.mimeType).toBe(mimeType);
    }
  });

  it.each([
    ['an empty file', file()],
    ['text', file('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a sound in the same container as WebP', file('RIFF', [0, 0, 0, 0], 'WAVEfmt ')],
    ['a film in the same container as AVIF', file([0, 0, 0, 0x20], 'ftypisom')],
    ['a file that ends within the signature', PLATE.bytes.subarray(0, 7)],
    ['a signature at the wrong place', file([0], 'GIF89a')],
    ['an archive', file('PK\x03\x04')],
  ])('does not recognize %s', (_, bytes) => {
    expect(detectImageFormat(bytes)).toBeNull();
  });

  it('works on a part of a larger buffer', () => {
    const buffer = new Uint8Array(PLATE.bytes.length + 5);
    buffer.set(PLATE.bytes, 5);
    expect(detectImageFormat(buffer)).toBeNull();
    expect(detectImageFormat(buffer.subarray(5))?.extension).toBe('png');
  });
});

describe('detectArchiveType', () => {
  it.each([
    ['ZIP', file('PK\x03\x04'), 'zip'],
    ['an empty ZIP', file('PK\x05\x06'), 'zip'],
    ['a ZIP in several parts', file('PK\x07\x08'), 'zip'],
    ['RAR4', file('Rar!\x1a\x07\x00'), 'rar4'],
    ['RAR5', file('Rar!\x1a\x07\x01\x00'), 'rar5'],
    ['7z', file('7z', [0xbc, 0xaf, 0x27, 0x1c]), '7z'],
  ])('recognizes %s', (_, bytes, type) => {
    expect(detectArchiveType(bytes)).toBe(type);
  });

  it('recognizes real files', () => {
    const page = { path: '1.png', data: PLATE.bytes };
    expect(detectArchiveType(createZip([]))).toBe('zip');
    expect(detectArchiveType(createRar([page], { format: 'rar4' }))).toBe('rar4');
    expect(detectArchiveType(createRar([page], { format: 'rar5' }))).toBe('rar5');
    expect(detectArchiveType(SOLID_7Z.bytes)).toBe('7z');
  });

  it.each([
    ['an empty file', file()],
    ['a cut-off RAR signature', file('Rar!\x1a\x07')],
    ['a cut-off RAR5 signature', file('Rar!\x1a\x07\x01')],
    ['an unknown version of RAR', file('Rar!\x1a\x07\x02\x00')],
    ['a cut-off ZIP signature', file('PK\x03')],
    ['another ZIP record', file('PK\x01\x02')],
    ['a cut-off 7z signature', file('7z', [0xbc, 0xaf])],
    ['a signature at the wrong place', file([0], 'PK\x03\x04')],
    ['an image', PLATE.bytes],
  ])('does not recognize %s', (_, bytes) => {
    expect(detectArchiveType(bytes)).toBeNull();
  });
});
