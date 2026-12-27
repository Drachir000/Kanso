import { describe, expect, it } from 'vitest';
import { detectImageFormat } from '@/core/magic-bytes';
import { PHOTO, PLATE } from '../fixtures/images';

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
