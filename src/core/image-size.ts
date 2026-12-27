import { detectImageFormat } from './magic-bytes';

export interface ImageSize {
  width: number;
  height: number;
}

/** The size is almost always within the first bytes. Photos may have long notes in front of it. */
export const MAX_IMAGE_HEAD_BYTES = 64 * 1024;

/** Enough to recognize every kind of image. */
const SIGNATURE_BYTES = 16;

/**
 * Reads the size of an image from the beginning of its file, without decoding it. Null if it is not
 * there. Ignores that a photo may be meant to be shown rotated.
 */
export function readImageSize(head: Uint8Array): ImageSize | null {
  const format = detectImageFormat(head)?.extension;
  const reader = format && READERS[format];
  if (!reader) return null;
  try {
    const size = reader(new DataView(head.buffer, head.byteOffset, head.byteLength));
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch (error) {
    // Reading behind the end, because the file is cut off or the size comes later.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** Whether more of the file could still tell something about the image. */
export function needsMoreOfImage(head: Uint8Array): boolean {
  if (head.length < SIGNATURE_BYTES) return true;
  if (head.length >= MAX_IMAGE_HEAD_BYTES || !detectImageFormat(head)) return false;
  return readImageSize(head) === null;
}

const READERS: Readonly<Record<string, (file: DataView) => ImageSize | null>> = {
  png: (file) => ({ width: file.getUint32(16), height: file.getUint32(20) }),
  gif: (file) => ({ width: file.getUint16(6, true), height: file.getUint16(8, true) }),
  jpg: readJpegSize,
  webp: readWebpSize,
  avif: readAvifSize,
};

/** A JPEG file is a list of segments. One of those that start a frame contains the size. */
function readJpegSize(file: DataView): ImageSize | null {
  let position = 2;
  for (;;) {
    if (file.getUint8(position) !== 0xff) return null;
    const marker = file.getUint8(position + 1);
    // Segments may be padded with any number of these.
    if (marker === 0xff) {
      position += 1;
      continue;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      return { width: file.getUint16(position + 7), height: file.getUint16(position + 5) };
    }
    // The image itself has begun.
    if (marker === 0xda || marker === 0xd9) return null;
    const hasNoContent = marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
    position += hasNoContent ? 2 : 2 + file.getUint16(position + 2);
  }
}

const textAt = (file: DataView, position: number) =>
  String.fromCharCode(...[0, 1, 2, 3].map((offset) => file.getUint8(position + offset)));

function readWebpSize(file: DataView): ImageSize | null {
  const uint24 = (position: number) =>
    file.getUint16(position, true) | (file.getUint8(position + 2) << 16);
  switch (textAt(file, 12)) {
    case 'VP8X':
      return { width: uint24(24) + 1, height: uint24(27) + 1 };
    case 'VP8L': {
      // 14 bits each, right behind each other.
      const bits = file.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8 ':
      // The upper two bits are a scale that nobody uses.
      return {
        width: file.getUint16(26, true) & 0x3fff,
        height: file.getUint16(28, true) & 0x3fff,
      };
    default:
      return null;
  }
}

/** Large images consist of tiles. Each has a size of its own, so the largest one counts. */
function readAvifSize(file: DataView): ImageSize | null {
  let largest: ImageSize | null = null;
  for (let position = 0; position + 20 <= file.byteLength; position += 1) {
    if (file.getUint8(position + 4) !== 0x69 || textAt(file, position + 4) !== 'ispe') continue;
    const size = { width: file.getUint32(position + 12), height: file.getUint32(position + 16) };
    if (!largest || size.width * size.height > largest.width * largest.height) largest = size;
  }
  return largest;
}
