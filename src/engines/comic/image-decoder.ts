import type { ImageFile } from '@/core/image-file';

/**
 * Longest edge that is shown as it is, in pixels. Graphics chips show larger images as black
 * boxes, or the WebView crashes.
 */
export const MAX_DISPLAY_DIMENSION = 4096;

export interface DisplayImage {
  /** Belongs to the caller, who must pass it to `URL.revokeObjectURL()`. */
  displayUrl: string;
  /** Size of the original in pixels. */
  naturalWidth: number;
  naturalHeight: number;
  displayWidth: number;
  displayHeight: number;
  /** True if `displayUrl` is a smaller copy instead of the original. */
  wasDownscaled: boolean;
}

const COPY_QUALITY = 0.92;

/**
 * Prepares a page for the screen. Only reads `bytes`, so exporting the page still gives the
 * original. Rejects if the browser cannot show the image at all.
 */
export async function decodeForDisplay(
  { bytes, mimeType }: Pick<ImageFile, 'bytes' | 'mimeType'>,
  { maxDimension = MAX_DISPLAY_DIMENSION }: { maxDimension?: number } = {},
): Promise<DisplayImage> {
  const original = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType });
  const decoded = await decode(original);
  try {
    const { width: naturalWidth, height: naturalHeight } = decoded;
    const scale = maxDimension / Math.max(naturalWidth, naturalHeight);
    if (scale >= 1) {
      return {
        displayUrl: URL.createObjectURL(original),
        naturalWidth,
        naturalHeight,
        displayWidth: naturalWidth,
        displayHeight: naturalHeight,
        wasDownscaled: false,
      };
    }
    const displayWidth = Math.max(1, Math.round(naturalWidth * scale));
    const displayHeight = Math.max(1, Math.round(naturalHeight * scale));
    // Other types may be transparent, which JPEG cannot store.
    const type = mimeType === 'image/jpeg' ? mimeType : 'image/webp';
    const copy = await drawCopy(decoded.source, displayWidth, displayHeight, type);
    return {
      displayUrl: URL.createObjectURL(copy),
      naturalWidth,
      naturalHeight,
      displayWidth,
      displayHeight,
      wasDownscaled: true,
    };
  } finally {
    decoded.release();
  }
}

interface DecodedImage {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  release: () => void;
}

async function decode(image: Blob): Promise<DecodedImage> {
  try {
    const bitmap = await createImageBitmap(image);
    const { width, height } = bitmap;
    return { source: bitmap, width, height, release: () => bitmap.close() };
  } catch {
    // Some browsers refuse unusual colours, such as CMYK, here but not in an <img>.
    return decodeWithElement(image);
  }
}

async function decodeWithElement(image: Blob): Promise<DecodedImage> {
  const url = URL.createObjectURL(image);
  const element = new Image();
  element.src = url;
  try {
    await element.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw new Error('The image cannot be shown', { cause: error });
  }
  return {
    source: element,
    width: element.naturalWidth,
    height: element.naturalHeight,
    release: () => URL.revokeObjectURL(url),
  };
}

async function drawCopy(
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
  type: string,
): Promise<Blob> {
  const draw = (
    context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null,
  ): void => {
    if (!context) throw new Error('The image is too large to be shown');
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
  };

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    draw(canvas.getContext('2d'));
    return canvas.convertToBlob({ type, quality: COPY_QUALITY });
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image is too large to be shown'))),
      type,
      COPY_QUALITY,
    ),
  );
}
