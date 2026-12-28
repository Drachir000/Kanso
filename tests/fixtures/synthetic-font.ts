import { brotliCompressSync } from 'node:zlib';

/*
 * Builds a tiny but valid font in memory, so that no font file has to be part of the repository.
 * Every character from the space to `~` is the same box. It is far wider than in any real font,
 * so a test can measure whether the browser really uses it.
 */

/** Width of every character of the font, in em. */
export const FONT_ADVANCE_EM = 1.25;

const UNITS_PER_EM = 1000;
const ADVANCE = FONT_ADVANCE_EM * UNITS_PER_EM;
const FIRST_CHAR = 0x20;
const LAST_CHAR = 0x7e;
const BOX = { left: 100, bottom: 0, right: 1100, top: 700 };

type Field = readonly ['u8' | 'u16' | 'i16' | 'u32', number] | string | Uint8Array;

/** Writes big-endian numbers, ASCII text and raw bytes one after the other. */
function pack(...fields: Field[]): Uint8Array {
  const parts = fields.map((field) => {
    if (typeof field === 'string') return Buffer.from(field, 'latin1');
    if (field instanceof Uint8Array) return Buffer.from(field);
    const [type, value] = field;
    const buffer = Buffer.alloc(type === 'u8' ? 1 : type === 'u32' ? 4 : 2);
    if (type === 'u8') buffer.writeUInt8(value);
    else if (type === 'u32') buffer.writeUInt32BE(value);
    else if (type === 'i16') buffer.writeInt16BE(value);
    else buffer.writeUInt16BE(value);
    return buffer;
  });
  return new Uint8Array(Buffer.concat(parts));
}

const u8 = (value: number) => ['u8', value] as const;
const u16 = (value: number) => ['u16', value] as const;
const i16 = (value: number) => ['i16', value] as const;
const u32 = (value: number) => ['u32', value] as const;
const zeros = (count: number) => new Uint8Array(count);

const bounds = () => [i16(BOX.left), i16(BOX.bottom), i16(BOX.right), i16(BOX.top)];

function boxGlyph(): Uint8Array {
  const points = [
    [BOX.left, BOX.bottom],
    [BOX.left, BOX.top],
    [BOX.right, BOX.top],
    [BOX.right, BOX.bottom],
  ] as const;
  /** Each coordinate is the distance from the one before. */
  const deltas = (axis: 0 | 1) =>
    points.map((point, index) => i16(point[axis] - (points[index - 1]?.[axis] ?? 0)));
  return pack(
    i16(1), // contours
    ...bounds(),
    u16(points.length - 1),
    u16(0), // no instructions
    ...points.map(() => u8(1)), // on the curve
    ...deltas(0),
    ...deltas(1),
  );
}

/** `others` are the codes of all characters behind `~`, in ascending order. */
function characterMap(others: readonly number[]): Uint8Array {
  const count = LAST_CHAR - FIRST_CHAR + 1;
  const segmentCount = others.length + 2;
  const segments = pack(
    ...[LAST_CHAR, ...others, 0xffff].map(u16),
    u16(0),
    ...[FIRST_CHAR, ...others, 0xffff].map(u16),
    // What leads from the code to the glyph 1.
    ...[0, ...others.map((code) => 0x10001 - code), 1].map(u16),
    // The list of glyphs for the first segment follows directly after these offsets.
    ...[2 * segmentCount, ...others.map(() => 0), 0].map(u16),
    ...Array.from({ length: count }, () => u16(1)),
  );
  const power = Math.floor(Math.log2(segmentCount));
  const range = 2 ** power * 2;
  const subtable = pack(
    ...[4, 14 + segments.length, 0].map(u16), // format, length, language
    ...[2 * segmentCount, range, power, 2 * segmentCount - range].map(u16),
    segments,
  );
  return pack(u16(0), u16(1), u16(3), u16(1), u32(12), subtable);
}

function names(family: string): Uint8Array {
  const strings = [family, 'Regular', `${family} 1`, family, 'Version 1', family.replace(/ /g, '')];
  const encoded = strings.map((text) => Buffer.from(text, 'utf16le').swap16());
  let offset = 0;
  const records = encoded.flatMap((text, index) => {
    const record = [3, 1, 0x409, index + 1, text.length, offset].map(u16);
    offset += text.length;
    return record;
  });
  return pack(u16(0), u16(strings.length), u16(6 + strings.length * 12), ...records, ...encoded);
}

function weightAxis(): Uint8Array {
  const fixed = (value: number) => u32(value * 0x10000);
  return pack(
    ...[1, 0, 16, 2, 1, 20, 0, 8].map(u16),
    'wght',
    ...[100, 400, 900].map(fixed),
    u16(0),
    u16(256),
  );
}

export interface SyntheticFontOptions {
  family?: string;
  /** Adds a weight axis. Enough to be recognized, but not to be shown. */
  variable?: boolean;
  /** These get the box as well. In vertical lines, each of them is 1 em high. */
  characters?: string;
}

type Tables = readonly (readonly [tag: string, data: Uint8Array])[];

function buildTables(options: SyntheticFontOptions): Tables {
  const { family = 'Kanso Boxes', variable, characters = '' } = options;
  const others = [...new Set(characters)]
    .map((char) => char.charCodeAt(0))
    .filter((code) => code > LAST_CHAR)
    .sort((a, b) => a - b);
  const glyph = boxGlyph();
  const metrics = [u16(ADVANCE), i16(BOX.left)];
  const tables: [string, Uint8Array][] = [
    [
      'OS/2',
      pack(
        ...[4, ADVANCE, 400, 5, 0].map(u16),
        ...[650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0].map(i16),
        zeros(10), // panose
        ...[1, 0, 0, 0].map(u32), // Basic Latin
        'TEST',
        ...[0x40, FIRST_CHAR, others.at(-1) ?? LAST_CHAR].map(u16),
        ...[800, -200, 0].map(i16),
        ...[800, 200].map(u16),
        ...[1, 0].map(u32), // Latin 1
        ...[500, 700].map(i16),
        ...[0, 0x20, 1].map(u16),
      ),
    ],
    ['cmap', characterMap(others)],
    ['glyf', glyph],
    [
      'head',
      pack(
        ...[0x10000, 0x10000, 0, 0x5f0f3cf5].map(u32),
        ...[0x0803, UNITS_PER_EM].map(u16),
        zeros(16), // dates
        ...bounds(),
        ...[0, 8].map(u16),
        ...[2, 1, 0].map(i16), // `loca` has long offsets
      ),
    ],
    [
      'hhea',
      pack(
        u32(0x10000),
        ...[800, -200, 0].map(i16),
        u16(ADVANCE),
        ...[BOX.left, ADVANCE - BOX.right, BOX.right, 1, 0, 0, 0, 0, 0, 0, 0].map(i16),
        u16(2),
      ),
    ],
    ['hmtx', pack(...metrics, ...metrics)],
    // The first glyph stands for unknown characters and is empty.
    ['loca', pack(...[0, 0, glyph.length].map(u32))],
    ['maxp', pack(u32(0x10000), ...[2, 4, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0].map(u16))],
    ['name', names(family)],
    ['post', pack(u32(0x30000), u32(0), i16(-100), i16(50), zeros(20))],
  ];
  if (variable) tables.push(['fvar', weightAxis()]);
  return tables;
}

const padded = (length: number) => Math.ceil(length / 4) * 4;

function checksum(data: Uint8Array): number {
  const view = new DataView(new Uint8Array([...data, ...zeros(3)]).buffer);
  let sum = 0;
  for (let at = 0; at < data.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
  return sum;
}

function sizeOfSfnt(tables: Tables): number {
  return tables.reduce((sum, [, data]) => sum + 16 + padded(data.length), 12);
}

/** A TrueType font as `.ttf`. */
export function createSyntheticTtf(options: SyntheticFontOptions = {}): Uint8Array {
  const tables = buildTables(options);
  const power = Math.floor(Math.log2(tables.length));
  const range = 2 ** power * 16;
  let offset = 12 + tables.length * 16;
  const directory = tables.flatMap(([tag, data]) => {
    const entry = [tag, u32(checksum(data)), u32(offset), u32(data.length)];
    offset += padded(data.length);
    return entry;
  });
  return pack(
    u32(0x10000),
    ...[tables.length, range, power, tables.length * 16 - range].map(u16),
    ...directory,
    ...tables.flatMap(([, data]) => [data, zeros(padded(data.length) - data.length)]),
  );
}

/** The same with the signature of an OpenType font. Good enough to be recognized as `.otf`. */
export function createSyntheticOtf(): Uint8Array {
  const bytes = createSyntheticTtf();
  bytes.set(Buffer.from('OTTO'));
  return bytes;
}

const WOFF2_TAGS = 'cmap head hhea hmtx maxp name OS/2 post cvt fpgm glyf loca'.split(' ');

/** The same font as `.woff2`. Its glyphs are stored as they are, which the format allows. */
export function createSyntheticWoff2(options: SyntheticFontOptions = {}): Uint8Array {
  // `loca` has to follow `glyf`.
  const tables = [...buildTables(options)].sort(
    ([a], [b]) => WOFF2_TAGS.indexOf(a) - WOFF2_TAGS.indexOf(b),
  );
  const directory = pack(
    ...tables.flatMap(([tag, data]) => {
      const known = WOFF2_TAGS.indexOf(tag);
      const isUntransformed = tag === 'glyf' || tag === 'loca';
      const id = known < 0 ? [u8(0x3f), tag] : [u8(known | (isUntransformed ? 3 << 6 : 0))];
      const { length } = data;
      // Seven bits per byte.
      return [...id, ...(length > 127 ? [u8((length >> 7) | 0x80)] : []), u8(length & 0x7f)];
    }),
  );
  const content = brotliCompressSync(pack(...tables.map(([, data]) => data)));
  const end = 48 + directory.length + content.length;
  return pack(
    'wOF2',
    ...[0x10000, padded(end)].map(u32),
    ...[tables.length, 0].map(u16),
    ...[sizeOfSfnt(tables), content.length].map(u32),
    ...[1, 0].map(u16),
    ...[0, 0, 0, 0, 0].map(u32), // no metadata and no private data
    directory,
    content,
    zeros(padded(end) - end),
  );
}
