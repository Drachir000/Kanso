import type { Page } from '@playwright/test';
import type * as Decoder from '../../src/engines/comic/image-decoder';
import { AVIF, CMYK_JPEG, DEEP_PNG, GIF, WEBP } from '../fixtures/image-types';
import { PHOTO, sha256Of } from '../fixtures/images';
import { createPng } from '../fixtures/png';
import { expect, test } from './fixtures';

/*
 * Decodes real images with the real browser. Runs against the dev server, where a page can import
 * a single module.
 */
const DECODER_MODULE = '/src/engines/comic/image-decoder.ts';

test.beforeEach(async ({ page }) => {
  // Any page without the app will do.
  await page.goto('/manifest.webmanifest');
});

interface DecodeOptions {
  mimeType: string;
  maxDimension?: number;
  /** Acts like a browser that cannot do this. */
  without?: 'createImageBitmap' | 'OffscreenCanvas';
}

/** Decodes an image, shows the result, and reports what is really on the screen. */
const decode = (page: Page, bytes: Uint8Array, options: DecodeOptions) =>
  page.evaluate(
    async ([modulePath, encoded, { mimeType, maxDimension, without }]) => {
      if (without === 'createImageBitmap') {
        window.createImageBitmap = () => Promise.reject(new Error('Not supported'));
      }
      if (without === 'OffscreenCanvas') Reflect.deleteProperty(window, 'OffscreenCanvas');
      const { decodeForDisplay } = (await import(modulePath)) as typeof Decoder;
      const original = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const { displayUrl, ...result } = await decodeForDisplay(
        { bytes: original, mimeType },
        maxDimension === undefined ? {} : { maxDimension },
      );

      const image = new Image();
      image.src = displayUrl;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      context.drawImage(image, 0, 0);
      const middle = context.getImageData(image.naturalWidth >> 1, image.naturalHeight >> 1, 1, 1);
      const shown = await (await fetch(displayUrl)).blob();
      const hash = await crypto.subtle.digest('SHA-256', original);
      return {
        ...result,
        shown: {
          width: image.naturalWidth,
          height: image.naturalHeight,
          type: shown.type,
          color: [...middle.data],
        },
        originalSha256: Array.from(new Uint8Array(hash), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
      };
    },
    [DECODER_MODULE, Buffer.from(bytes).toString('base64'), options] as const,
  );

for (const [name, image] of Object.entries({ WEBP, AVIF, GIF, CMYK_JPEG, DEEP_PNG })) {
  for (const without of [undefined, 'createImageBitmap'] as const) {
    test(`shows ${name}${without ? ` without ${without}` : ''}`, async ({ page }) => {
      const { bytes, mimeType, width, height } = image;
      const result = await decode(page, bytes, { mimeType, ...(without && { without }) });

      expect(result).toMatchObject({
        naturalWidth: width,
        naturalHeight: height,
        displayWidth: width,
        displayHeight: height,
        wasDownscaled: false,
        shown: { width, height, type: mimeType },
      });
      // Halfway between red and blue. A decoder that fails silently would give black or nothing.
      const [red = 0, , blue = 0, alpha] = result.shown.color;
      expect(red).toBeGreaterThan(60);
      expect(blue).toBeGreaterThan(60);
      expect(alpha).toBe(255);
    });
  }
}

for (const without of [undefined, 'createImageBitmap', 'OffscreenCanvas'] as const) {
  test(`shows a smaller copy of a huge page${without ? ` without ${without}` : ''}`, async ({
    page,
  }) => {
    const huge = createPng(5000, 100, [200, 60, 90]);
    const result = await decode(page, huge, {
      mimeType: 'image/png',
      ...(without && { without }),
    });

    expect(result).toMatchObject({
      naturalWidth: 5000,
      naturalHeight: 100,
      displayWidth: 4096,
      displayHeight: 82,
      wasDownscaled: true,
      shown: { width: 4096, height: 82, type: 'image/webp' },
      originalSha256: sha256Of(huge),
    });
    const expected = [200, 60, 90, 255];
    for (const [channel, value] of result.shown.color.entries()) {
      expect(Math.abs(value - (expected[channel] ?? 0))).toBeLessThan(6);
    }
  });
}

test('keeps photos as JPEG when it makes them smaller', async ({ page }) => {
  const result = await decode(page, PHOTO.bytes, { mimeType: 'image/jpeg', maxDimension: 48 });
  expect(result).toMatchObject({
    naturalWidth: 96,
    displayWidth: 48,
    displayHeight: 32,
    wasDownscaled: true,
    shown: { width: 48, height: 32, type: 'image/jpeg' },
    originalSha256: PHOTO.sha256,
  });
});

test('rejects what is no image', async ({ page }) => {
  await expect(decode(page, Buffer.from('no image'), { mimeType: 'image/png' })).rejects.toThrow(
    'cannot be shown',
  );
});
