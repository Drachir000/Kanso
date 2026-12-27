import { planDisplayCopy, type DisplayCopy } from '@/core/display-copy';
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
  /** Set if the copy shows a long strip in pieces that stand next to each other. */
  columns?: DisplayCopy;
}

interface DecodeOptions {
  maxDimension?: number;
  /** Set if the caller can put the pieces of a long strip together again. */
  allowColumns?: boolean;
}

const COPY_QUALITY = 0.92;

/**
 * Prepares a page for the screen. Only reads `bytes`, so exporting the page still gives the
 * original. Rejects if the browser cannot show the image at all.
 */
export async function decodeForDisplay(
  { bytes, mimeType }: Pick<ImageFile, 'bytes' | 'mimeType'>,
  { maxDimension = MAX_DISPLAY_DIMENSION, allowColumns = false }: DecodeOptions = {},
): Promise<DisplayImage> {
  const original = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType });
  const decoded = await decode(original);
  try {
    const { width: naturalWidth, height: naturalHeight } = decoded;
    const plan = planDisplayCopy(decoded, maxDimension, { allowColumns });
    if (!plan) {
      return {
        displayUrl: URL.createObjectURL(original),
        naturalWidth,
        naturalHeight,
        displayWidth: naturalWidth,
        displayHeight: naturalHeight,
        wasDownscaled: false,
      };
    }
    // Other types may be transparent, which JPEG cannot store.
    const type = mimeType === 'image/jpeg' ? mimeType : 'image/webp';
    const copy = await drawCopy(decoded, plan, type);
    return {
      displayUrl: URL.createObjectURL(copy),
      naturalWidth,
      naturalHeight,
      displayWidth: plan.width,
      displayHeight: plan.height,
      wasDownscaled: true,
      ...(plan.columnCount > 1 && { columns: plan }),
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
    throw new Error('The image cannot be shown', { cause: error });
  } finally {
    // The element keeps the image. The caller counts on at most one address per page.
    URL.revokeObjectURL(url);
  }
  return {
    source: element,
    width: element.naturalWidth,
    height: element.naturalHeight,
    release: () => undefined,
  };
}

async function drawCopy(
  { source, width: sourceWidth }: DecodedImage,
  plan: DisplayCopy,
  type: string,
): Promise<Blob> {
  const { width, height } = plan;
  const draw = (
    context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null,
  ): void => {
    if (!context) throw new Error('The image is too large to be shown');
    context.imageSmoothingQuality = 'high';
    if (plan.columnCount === 1) context.drawImage(source, 0, 0, width, height);
    else drawColumns(context, source, sourceWidth, plan);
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

/** Cuts a strip into pieces. Each one starts a little early and ends a little late. */
function drawColumns(
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  source: ImageBitmap | HTMLImageElement,
  sourceWidth: number,
  { columnCount, columnWidth, columnHeight, stripHeight, margin, scale }: DisplayCopy,
): void {
  for (let index = 0; index < columnCount; index += 1) {
    const start = Math.max(0, index * columnHeight - margin);
    const end = Math.min(stripHeight, (index + 1) * columnHeight + margin);
    const left = index * (columnWidth + 2 * margin) + margin;
    const top = margin - (index * columnHeight - start);
    // The first, slightly larger one fills the space around the piece. When the browser scales the
    // copy, the edges would otherwise blend with the emptiness next to them and show up as lines.
    for (const extra of [margin, 0]) {
      context.drawImage(
        source,
        0,
        start / scale,
        sourceWidth,
        (end - start) / scale,
        left - extra,
        top - extra,
        columnWidth + 2 * extra,
        end - start + 2 * extra,
      );
    }
  }
}
