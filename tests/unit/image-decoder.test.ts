import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeForDisplay } from '@/engines/comic/image-decoder';
import { CMYK_JPEG } from '../fixtures/image-types';
import { sha256Of } from '../fixtures/images';
import { createPng } from '../fixtures/png';

/*
 * Node.js has no image decoder, so this covers the decisions around it. The browser tests decode
 * real images of every type.
 */

const urls = new Map<string, Blob>();
const closeBitmap = vi.fn();
const drawImage = vi.fn();
let size = { width: 0, height: 0 };

class FakeCanvas {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  getContext = () => ({ drawImage });
  convertToBlob = ({ type }: { type: string }) => Promise.resolve(new Blob(['copy'], { type }));
}

beforeEach(() => {
  vi.clearAllMocks();
  let count = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:${(count += 1)}`;
    urls.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void urls.delete(url));
  vi.stubGlobal('createImageBitmap', () => Promise.resolve({ ...size, close: closeBitmap }));
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
});

afterEach(() => urls.clear());

const png = (width: number, height: number) => {
  size = { width, height };
  return { bytes: createPng(width, height, [200, 60, 60]), mimeType: 'image/png' };
};

describe('decodeForDisplay', () => {
  it.each([
    [800, 1200],
    [4096, 100],
    [100, 4096],
    [1, 1],
  ])('shows %i x %i pixels as they are', async (width, height) => {
    const image = png(width, height);
    const { displayUrl, ...rest } = await decodeForDisplay(image);

    expect(rest).toEqual({
      naturalWidth: width,
      naturalHeight: height,
      displayWidth: width,
      displayHeight: height,
      wasDownscaled: false,
    });
    const shown = urls.get(displayUrl);
    expect(shown?.type).toBe('image/png');
    expect(new Uint8Array((await shown?.arrayBuffer()) ?? [])).toEqual(image.bytes);
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });

  it.each([
    [5000, 100, 4096, 82],
    [100, 5000, 82, 4096],
    [4097, 4097, 4096, 4096],
    [20000, 1, 4096, 1],
  ])('shows a smaller copy of %i x %i pixels', async (width, height, smallWidth, smallHeight) => {
    const image = png(width, height);
    const before = sha256Of(image.bytes);
    const { displayUrl, ...rest } = await decodeForDisplay(image);

    expect(rest).toEqual({
      naturalWidth: width,
      naturalHeight: height,
      displayWidth: smallWidth,
      displayHeight: smallHeight,
      wasDownscaled: true,
    });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, smallWidth, smallHeight);
    // Not JPEG, since the original may be transparent.
    expect(urls.get(displayUrl)?.type).toBe('image/webp');
    expect(sha256Of(image.bytes)).toBe(before);
    expect(urls.size).toBe(1);
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });

  it('accepts another limit, and keeps photos as JPEG', async () => {
    size = { width: 24, height: 16 };
    const { displayUrl, ...rest } = await decodeForDisplay(CMYK_JPEG, { maxDimension: 12 });
    expect(rest).toMatchObject({ displayWidth: 12, displayHeight: 8, wasDownscaled: true });
    expect(urls.get(displayUrl)?.type).toBe('image/jpeg');
  });

  describe('with a long strip', () => {
    it('puts its pieces next to each other, if the caller can handle that', async () => {
      const image = png(800, 18_000);
      const { displayUrl, ...rest } = await decodeForDisplay(image, { allowColumns: true });

      expect(rest).toMatchObject({
        naturalWidth: 800,
        naturalHeight: 18_000,
        displayWidth: 4080,
        displayHeight: 3616,
        wasDownscaled: true,
        columns: { columnCount: 5, columnWidth: 800, columnHeight: 3600 },
      });
      expect([...urls.keys()]).toEqual([displayUrl]);
      // The last drawing of every piece is the one that counts: from where, and to where.
      const pieces = drawImage.mock.calls
        .filter((_, index) => index % 2 === 1)
        .map(([, ...numbers]: unknown[]) => numbers);
      expect(pieces).toEqual([
        [0, 0, 800, 3608, 8, 8, 800, 3608],
        [0, 3592, 800, 3616, 824, 0, 800, 3616],
        [0, 7192, 800, 3616, 1640, 0, 800, 3616],
        [0, 10_792, 800, 3616, 2456, 0, 800, 3616],
        [0, 14_392, 800, 3608, 3272, 0, 800, 3608],
      ]);
    });

    it('makes it smaller otherwise', async () => {
      const shown = await decodeForDisplay(png(800, 18_000));
      expect(shown).toMatchObject({ displayWidth: 182, displayHeight: 4096 });
      expect(shown).not.toHaveProperty('columns');
    });
  });

  describe('when createImageBitmap refuses an image', () => {
    const decode = vi.fn<() => Promise<void>>();

    beforeEach(() => {
      vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('unsupported colours')));
      vi.stubGlobal(
        'Image',
        class {
          src = '';
          decode = decode;
          naturalWidth = size.width;
          naturalHeight = size.height;
        },
      );
    });

    it('tries an <img> element, and frees its URL', async () => {
      decode.mockResolvedValue();
      const { displayUrl, ...rest } = await decodeForDisplay(png(5000, 100));
      expect(rest).toMatchObject({ naturalWidth: 5000, displayWidth: 4096, wasDownscaled: true });
      expect([...urls.keys()]).toEqual([displayUrl]);
    });

    it('never holds two URLs at once', async () => {
      let atDecoding = 0;
      decode.mockImplementation(() => {
        atDecoding = urls.size;
        return Promise.resolve();
      });
      const freed = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
        // The one for the screen does not exist yet.
        expect([...urls.keys()]).toEqual([url]);
        urls.delete(url);
      });
      await decodeForDisplay(png(10, 10));
      expect(atDecoding).toBe(1);
      expect(freed).toHaveBeenCalledTimes(1);
      expect(urls.size).toBe(1);
    });

    it('rejects if that fails too, and frees everything', async () => {
      decode.mockRejectedValue(new Error('broken'));
      await expect(decodeForDisplay(png(10, 10))).rejects.toThrow('cannot be shown');
      expect(urls.size).toBe(0);
    });
  });

  it('frees everything if there is no memory for the copy', async () => {
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext = () => null;
      },
    );
    await expect(decodeForDisplay(png(5000, 100))).rejects.toThrow('too large');
    expect(urls.size).toBe(0);
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });
});
