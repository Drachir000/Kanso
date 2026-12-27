import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_HEAD_BYTES, needsMoreOfImage, readImageSize } from '@/core/image-size';
import { AVIF, CMYK_JPEG, GIF, WEBP } from '../fixtures/image-types';
import { createPng } from '../fixtures/png';

const text = (value: string) => Array.from(value, (char) => char.charCodeAt(0));
const file = (...parts: (string | number[])[]) =>
  Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? text(part) : part)));
const segment = (marker: number, content: number[]) => [
  0xff,
  marker,
  (content.length + 2) >> 8,
  (content.length + 2) & 0xff,
  ...content,
];
/** 8 bits per channel, 700 high and 500 wide, in big-endian order. */
const FRAME = [8, 700 >> 8, 700 & 0xff, 500 >> 8, 500 & 0xff, 3];
const jpeg = (...segments: number[][]) => file([0xff, 0xd8], ...segments);

describe('readImageSize', () => {
  it.each([WEBP, AVIF, GIF, CMYK_JPEG])('reads a real file of type $mimeType', (image) => {
    expect(readImageSize(image.bytes)).toEqual({ width: image.width, height: image.height });
  });

  it('reads PNG', () => {
    expect(readImageSize(createPng(1600, 900, [1, 2, 3]))).toEqual({ width: 1600, height: 900 });
  });

  it('reads GIF', () => {
    const gif = file('GIF89a', [0x20, 0x03, 0xb0, 0x04]);
    expect(readImageSize(gif)).toEqual({ width: 800, height: 1200 });
  });

  it.each([
    ['baseline', 0xc0],
    ['progressive', 0xc2],
  ])('reads %s JPEG behind other segments', (_, marker) => {
    const image = jpeg(
      segment(0xe0, text('JFIF\0')),
      segment(0xc4, [0, 1, 2]),
      [0xff, 0xff],
      segment(marker, FRAME).slice(1),
    );
    expect(readImageSize(image)).toEqual({ width: 500, height: 700 });
  });

  it('is not fooled by a thumbnail inside of a JPEG segment', () => {
    const thumbnail = [...segment(0xc0, [8, 0, 10, 0, 10, 3])];
    const image = jpeg(segment(0xe1, [...text('Exif\0\0'), ...thumbnail]), segment(0xc0, FRAME));
    expect(readImageSize(image)).toEqual({ width: 500, height: 700 });
  });

  it('reads all kinds of WebP', () => {
    const riff = (...chunk: (string | number[])[]) => file('RIFF', [0, 0, 0, 0], 'WEBP', ...chunk);
    const size = { width: 800, height: 1200 };
    expect(
      readImageSize(riff('VP8X', [10, 0, 0, 0, 0, 0, 0, 0], [0x1f, 0x03, 0], [0xaf, 0x04, 0])),
    ).toEqual(size);
    expect(
      readImageSize(
        riff('VP8 ', [0, 0, 0, 0], [0, 0, 0, 0x9d, 0x01, 0x2a], [0x20, 0x03, 0xb0, 0x04]),
      ),
    ).toEqual(size);
    const bits = 799 | (1199 << 14);
    const packed = [bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff];
    expect(readImageSize(riff('VP8L', [0, 0, 0, 0], [0x2f], packed))).toEqual(size);
  });

  it('reads AVIF, and takes the image instead of its tiles', () => {
    const extent = (width: number, height: number) => [
      ...[0, 0, 0, 20, ...text('ispe'), 0, 0, 0, 0],
      ...[0, 0, width >> 8, width & 0xff, 0, 0, height >> 8, height & 0xff],
    ];
    const avif = file([0, 0, 0, 20], 'ftypavif', extent(512, 512), extent(1500, 2200));
    expect(readImageSize(avif)).toEqual({ width: 1500, height: 2200 });
  });

  it.each([
    ['something else', file('<html>hello, world</html>')],
    ['nothing', new Uint8Array()],
    ['a PNG that is cut off', createPng(8, 8, [1, 2, 3]).slice(0, 18)],
    ['a JPEG that is cut off', jpeg(segment(0xe0, text('JFIF')))],
    ['a JPEG without a frame', jpeg(segment(0xda, [0]))],
    ['an empty image', createPng(0, 0, [1, 2, 3])],
  ])('gives up on %s', (_, head) => {
    expect(readImageSize(head)).toBeNull();
  });

  it('works on a part of a larger buffer', () => {
    const png = createPng(30, 40, [1, 2, 3]);
    const buffer = new Uint8Array(png.length + 7);
    buffer.set(png, 7);
    expect(readImageSize(buffer.subarray(7))).toEqual({ width: 30, height: 40 });
  });
});

describe('needsMoreOfImage', () => {
  const png = createPng(30, 40, [1, 2, 3]);

  it('stops as soon as the size is known, or if it is no image', () => {
    expect(needsMoreOfImage(png.subarray(0, 10))).toBe(true);
    expect(needsMoreOfImage(png.subarray(0, 20))).toBe(true);
    expect(needsMoreOfImage(png.subarray(0, 24))).toBe(false);
    expect(needsMoreOfImage(file('<html>hello, world</html>'))).toBe(false);
  });

  it('does not search forever', () => {
    const endless = new Uint8Array(MAX_IMAGE_HEAD_BYTES);
    endless.set(jpeg([0xff, 0xe0, 0xff, 0xff]));
    expect(needsMoreOfImage(endless.subarray(0, 1000))).toBe(true);
    expect(needsMoreOfImage(endless)).toBe(false);
  });
});
