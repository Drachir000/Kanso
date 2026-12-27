import { describe, expect, it } from 'vitest';
import { describeImageFile, formatFileSize, formatName } from '@/core/image-file';
import { PHOTO, PLATE } from '../fixtures/images';

const text = (content: string) => new Uint8Array(Buffer.from(content));

describe('describeImageFile', () => {
  it.each([
    ['OEBPS/images/plate-01.png', 'plate-01.png'],
    ['plate.PNG', 'plate.PNG'],
    ['images/第一章 挿絵.png', '第一章 挿絵.png'],
    ['images/vol.1.plate.png', 'vol.1.plate.png'],
    // What a name claims does not matter, and Android would append the right ending to a wrong one.
    ['images/plate.jpg', 'plate.png'],
    ['images/plate', 'plate.png'],
    ['images/.png', 'image.png'],
    ['images/a:b?.png', 'a_b_.png'],
    ['', 'image.png'],
  ])('names the PNG at "%s" "%s"', (path, filename) => {
    expect(describeImageFile(PLATE.bytes, path)).toEqual({ filename, mimeType: 'image/png' });
  });

  it('accepts all usual endings of JPEG files', () => {
    for (const name of ['a.jpg', 'a.jpeg', 'a.JPG', 'a.jpe']) {
      expect(describeImageFile(PHOTO.bytes, name)?.filename).toBe(name);
    }
    expect(describeImageFile(PHOTO.bytes, 'a.webp')?.filename).toBe('a.jpg');
  });

  it('relies on the name if the content has no signature', () => {
    const svg = text('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(describeImageFile(svg, 'images/map.svg')).toEqual({
      filename: 'map.svg',
      mimeType: 'image/svg+xml',
    });
    expect(describeImageFile(svg, 'images/map.png')).toBeNull();
    expect(describeImageFile(svg, '')).toBeNull();
  });
});

it('names formats the way people do', () => {
  expect(formatName('image/png')).toBe('PNG');
  expect(formatName('image/jpeg')).toBe('JPEG');
  expect(formatName('image/svg+xml')).toBe('SVG');
});

it.each([
  [0, '0 B'],
  [999, '999 B'],
  [1000, '1.0 KB'],
  [9_940, '9.9 KB'],
  [9_960, '10 KB'],
  [254_321, '254 KB'],
  [999_499, '999 KB'],
  [999_999, '1.0 MB'],
  [2_440_000, '2.4 MB'],
  [18_600_000, '19 MB'],
  [3_200_000_000, '3.2 GB'],
])('writes %i bytes as %s', (bytes, expected) => {
  expect(formatFileSize(bytes)).toBe(expected);
});
