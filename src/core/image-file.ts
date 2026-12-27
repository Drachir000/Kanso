import { detectImageFormat, type ImageFormat } from './magic-bytes';

/** An image exactly as it is stored in a book. The bytes are never changed, so it can be exported. */
export interface ImageFile {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  /** In pixels. */
  width?: number;
  height?: number;
}

/** Images that browsers show, but that have no signature that Kanso looks for. */
const BY_EXTENSION: Readonly<Record<string, ImageFormat>> = {
  svg: { mimeType: 'image/svg+xml', extension: 'svg' },
  bmp: { mimeType: 'image/bmp', extension: 'bmp' },
};

const JPEG_EXTENSIONS = ['jpg', 'jpeg', 'jpe', 'jfif'];

/** Not allowed in file names on Windows or Android, or invisible. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[\\/:*?"<>|\x00-\x1f\x7f]/g;

const FALLBACK_NAME = 'image';

/**
 * Finds out the type of an image from its content, and from its name only if the content says
 * nothing. Null if it is no image. `path` may be empty.
 */
export function describeImageFile(
  bytes: Uint8Array,
  path: string,
): Pick<ImageFile, 'filename' | 'mimeType'> | null {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(UNSAFE_CHARACTERS, '_');
  const [, stem = name, extension = ''] = /^(.*)\.([^.]*)$/.exec(name) ?? [];
  const named = extension.toLowerCase();

  const format = detectImageFormat(bytes) ?? BY_EXTENSION[named];
  if (!format) return null;
  // Books are full of JPEG files called `.png`. Android would append a second ending to those.
  const fits =
    named === format.extension || (format.extension === 'jpg' && JPEG_EXTENSIONS.includes(named));
  return {
    mimeType: format.mimeType,
    filename: `${stem.trim() || FALLBACK_NAME}.${fits ? extension : format.extension}`,
  };
}

const FORMAT_NAMES: Readonly<Record<string, string>> = { 'image/svg+xml': 'SVG' };

/** The type of an image for people, such as `PNG`. */
export const formatName = (mimeType: string): string =>
  FORMAT_NAMES[mimeType] ?? mimeType.slice(mimeType.indexOf('/') + 1).toUpperCase();

const UNITS = ['KB', 'MB', 'GB'];

/** The size of a file for people, such as `2.4 MB`. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  let size = bytes / 1000;
  let unit = 0;
  // Compares the rounded number, so that 999,999 bytes are not "1000 KB".
  while (Math.round(size) >= 1000 && unit < UNITS.length - 1) {
    size /= 1000;
    unit += 1;
  }
  return `${size < 9.95 ? size.toFixed(1) : Math.round(size)} ${UNITS[unit] ?? ''}`;
}
