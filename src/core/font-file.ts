import type { FontFormat } from './fonts';

export interface FontInfo {
  format: FontFormat;
  /** Whether one file contains all weights. */
  isVariable: boolean;
}

const SIGNATURES: Readonly<Record<string, FontFormat>> = {
  '\0\x01\0\0': 'ttf',
  // Older fonts from Apple.
  true: 'ttf',
  OTTO: 'otf',
  wOF2: 'woff2',
};

/** Without these, no browser can show any text. */
const REQUIRED_TABLES = ['cmap', 'head'];

/**
 * Recognizes a font by its content, since file names can say anything. Null if it is something
 * else, is cut off, or is of a kind that browsers cannot load, such as a collection of fonts.
 */
export function inspectFont(bytes: Uint8Array): FontInfo | null {
  const format = SIGNATURES[readTag(bytes, 0)];
  if (!format) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return format === 'woff2' ? inspectWoff2(bytes, view) : inspectSfnt(bytes, view, format);
  } catch (error) {
    // Reading past the end of a file that is too short.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

const readTag = (bytes: Uint8Array, offset: number) =>
  String.fromCharCode(...bytes.subarray(offset, offset + 4));

const hasRequired = (tags: readonly string[]) => REQUIRED_TABLES.every((tag) => tags.includes(tag));

function inspectSfnt(bytes: Uint8Array, view: DataView, format: 'ttf' | 'otf'): FontInfo | null {
  const tables = new Map<string, number>();
  const count = view.getUint16(4);
  for (let index = 0; index < count; index += 1) {
    const entry = 12 + index * 16;
    const offset = view.getUint32(entry + 8);
    if (offset + view.getUint32(entry + 12) > bytes.length) return null;
    tables.set(readTag(bytes, entry), offset);
  }
  if (!hasRequired([...tables.keys()])) return null;
  const axes = tables.get('fvar');
  return { format, isVariable: axes !== undefined && hasWeightAxis(bytes, view, axes) };
}

function hasWeightAxis(bytes: Uint8Array, view: DataView, table: number): boolean {
  const first = table + view.getUint16(table + 4);
  const count = view.getUint16(table + 8);
  const size = view.getUint16(table + 10);
  for (let index = 0; index < count; index += 1) {
    if (readTag(bytes, first + index * size) === 'wght') return true;
  }
  return false;
}

/** Numbers that WOFF2 uses for common tables instead of their names. */
const WOFF2_TABLES: Readonly<Record<number, string>> = { 0: 'cmap', 1: 'head', 47: 'fvar' };
const WOFF2_GLYPHS = [10, 11];
const WOFF2_HEADER_SIZE = 48;

/** The tables are compressed, but the list of them is not. */
function inspectWoff2(bytes: Uint8Array, view: DataView): FontInfo | null {
  if (view.getUint32(8) !== bytes.length || readTag(bytes, 4) === 'ttcf') return null;
  let position = WOFF2_HEADER_SIZE;
  const skipNumber = () => {
    // Seven bits per byte. The highest bit says whether another byte follows.
    while (view.getUint8(position++) & 0x80);
  };

  const tags: string[] = [];
  const count = view.getUint16(12);
  for (let index = 0; index < count; index += 1) {
    const flags = view.getUint8(position++);
    const known = flags & 0x3f;
    const version = flags >> 6;
    if (known === 0x3f) {
      tags.push(readTag(bytes, position));
      position += 4;
    } else tags.push(WOFF2_TABLES[known] ?? '');
    skipNumber();
    const isTransformed = WOFF2_GLYPHS.includes(known) ? version !== 3 : version !== 0;
    if (isTransformed) skipNumber();
  }
  return hasRequired(tags) ? { format: 'woff2', isVariable: tags.includes('fvar') } : null;
}
