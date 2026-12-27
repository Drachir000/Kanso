import { crc32 } from 'node:zlib';

export interface RarFile {
  path: string;
  data: Uint8Array;
}

export interface RarOptions {
  format: 'rar4' | 'rar5';
  /** Otherwise the files are stored as they are. */
  isCompressed?: boolean;
  /** Files refer to the content of the files before them. Implies `isCompressed`. */
  isSolid?: boolean;
  /**
   * Marks the content or also the names as encrypted. What is inside is not really encrypted, but
   * without a password no program gets far enough to notice.
   */
  encrypted?: 'content' | 'names';
}

/*
 * Minimal RAR writer, because no free program can create such archives. `unrar t` accepts them.
 * RAR5 is documented at https://www.rarlab.com/technote.htm, and the compression can be read in the
 * unpacking code of libarchive.
 */
export function createRar(files: readonly RarFile[], options: RarOptions): Uint8Array {
  const { format, isSolid = false, isCompressed = isSolid } = options;
  const write = format === 'rar4' ? RAR4 : RAR5;
  const parts = [write.start(options)];
  /** Everything that a file may refer to. */
  let history = Buffer.alloc(0);
  files.forEach(({ path, data }, index) => {
    const content = Buffer.from(data);
    if (!isSolid) history = Buffer.alloc(0);
    const packed = isCompressed ? write.compress(findMatches(history, content)) : content;
    parts.push(write.fileHeader(path, content, packed, index, options), packed);
    history = Buffer.concat([history, content]);
  });
  return new Uint8Array(Buffer.concat([...parts, write.end]));
}

/** A byte, or a reference to bytes that came before. */
type Token = number | { length: number; distance: number };

const MIN_MATCH = 8;
const MAX_MATCH = 200;

function findMatches(history: Buffer, content: Buffer): Token[] {
  const all = Buffer.concat([history, content]);
  const lastSeen = new Map<string, number>();
  const remember = (at: number) => lastSeen.set(all.toString('latin1', at, at + MIN_MATCH), at);
  for (let at = 0; at < history.length; at += 1) remember(at);

  const tokens: Token[] = [];
  let at = history.length;
  while (at < all.length) {
    const candidate = lastSeen.get(all.toString('latin1', at, at + MIN_MATCH));
    let length = 0;
    if (candidate !== undefined && at + MIN_MATCH <= all.length) {
      while (length < MAX_MATCH && at + length < all.length) {
        if (all[candidate + length] !== all[at + length]) break;
        length += 1;
      }
    }
    tokens.push(
      candidate !== undefined && length >= MIN_MATCH
        ? { length, distance: at - candidate }
        : (all[at] ?? 0),
    );
    for (const end = at + Math.max(length, 1); at < end; at += 1) remember(at);
  }
  return tokens;
}

class BitWriter {
  private readonly bytes: number[] = [];
  private count = 0;

  write(value: number, length: number): void {
    for (let bit = length - 1; bit >= 0; bit -= 1) {
      if (this.count % 8 === 0) this.bytes.push(0);
      const last = this.bytes.length - 1;
      if ((value >>> bit) & 1)
        this.bytes[last] = (this.bytes[last] ?? 0) | (128 >> (this.count % 8));
      this.count += 1;
    }
  }

  /** How many bits of the last byte are in use. */
  get bitsInLastByte(): number {
    return ((this.count - 1) % 8) + 1;
  }

  toBuffer = () => Buffer.from(this.bytes);
}

/** A complete Huffman code that ignores how often a symbol occurs. libarchive needs it complete. */
class HuffmanCode {
  private readonly shortLength: number;
  private readonly shortCount: number;

  constructor(readonly size: number) {
    this.shortLength = Math.floor(Math.log2(size));
    this.shortCount = 2 ** (this.shortLength + 1) - size;
  }

  lengthOf = (symbol: number) =>
    symbol < this.shortCount ? this.shortLength : this.shortLength + 1;

  write(bits: BitWriter, symbol: number): void {
    // Longer codes continue where the shorter ones end.
    const code = symbol < this.shortCount ? symbol : symbol + this.shortCount;
    bits.write(code, this.lengthOf(symbol));
  }

  get lengths(): number[] {
    return Array.from({ length: this.size }, (_, symbol) => this.lengthOf(symbol));
  }
}

/** The lengths of all codes, written with a small Huffman code of their own. */
function writeTables(bits: BitWriter, codes: readonly HuffmanCode[]): void {
  const lengths = codes.flatMap((code) => code.lengths);
  const used = [...new Set(lengths)].sort((a, b) => a - b);
  const code = new HuffmanCode(used.length);
  for (let length = 0; length < 20; length += 1) {
    const symbol = used.indexOf(length);
    bits.write(symbol < 0 ? 0 : code.lengthOf(symbol), 4);
  }
  for (const length of lengths) code.write(bits, used.indexOf(length));
}

interface Alphabet {
  main: HuffmanCode;
  distance: HuffmanCode;
  lowDistance: HuffmanCode;
  /** The first symbol in `main` that stands for a match. */
  firstMatch: number;
  minMatch: number;
  /** Matches from further away are one byte longer than written, for each of these. */
  farDistances: readonly number[];
}

function writeTokens(bits: BitWriter, tokens: readonly Token[], alphabet: Alphabet): void {
  const { main, distance: distances, lowDistance, firstMatch, minMatch, farDistances } = alphabet;
  for (const token of tokens) {
    if (typeof token === 'number') {
      main.write(bits, token);
      continue;
    }
    const bonus = farDistances.filter((limit) => token.distance > limit).length;
    const length = token.length - minMatch - bonus;
    if (length < 8) {
      main.write(bits, firstMatch + length);
    } else {
      const extra = Math.floor(Math.log2(length)) - 2;
      main.write(bits, firstMatch + (extra + 1) * 4 + ((length >> extra) & 3));
      bits.write(length & ((1 << extra) - 1), extra);
    }

    const distance = token.distance - 1;
    if (distance < 4) {
      distances.write(bits, distance);
      continue;
    }
    const extra = Math.floor(Math.log2(distance)) - 1;
    distances.write(bits, (extra + 1) * 2 + ((distance >> extra) & 1));
    const rest = distance & ((1 << extra) - 1);
    if (extra < 4) {
      bits.write(rest, extra);
    } else {
      bits.write(rest >> 4, extra - 4);
      lowDistance.write(bits, rest & 15);
    }
  }
}

interface Writer {
  start: (options: RarOptions) => Buffer;
  fileHeader: (
    path: string,
    content: Buffer,
    packed: Buffer,
    index: number,
    options: RarOptions,
  ) => Buffer;
  compress: (tokens: readonly Token[]) => Buffer;
  end: Buffer;
}

const uint8 = (...values: number[]) => Buffer.from(values);

function uint16(value: number): Buffer {
  const bytes = Buffer.alloc(2);
  bytes.writeUInt16LE(value);
  return bytes;
}

function uint32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

const FILE_MODE = 0o100644;

function rar4Block(type: number, flags: number, body: Buffer): Buffer {
  const header = Buffer.concat([uint8(type), uint16(flags), uint16(7 + body.length), body]);
  return Buffer.concat([uint16(crc32(header) & 0xffff), header]);
}

const RAR4: Writer = {
  start: ({ isSolid, encrypted }) =>
    Buffer.concat([
      Buffer.from('Rar!\x1a\x07\x00', 'latin1'),
      rar4Block(0x73, (isSolid ? 0x08 : 0) | (encrypted === 'names' ? 0x80 : 0), Buffer.alloc(6)),
    ]),

  fileHeader: (path, content, packed, index, { isSolid, isCompressed = isSolid, encrypted }) => {
    const name = Buffer.from(path);
    const hasData = 0x8000;
    const isUtf8 = name.length > path.length ? 0x0200 : 0;
    const continues = isSolid && index > 0 ? 0x10 : 0;
    return rar4Block(
      0x74,
      hasData | isUtf8 | continues | (encrypted ? 0x04 : 0),
      Buffer.concat([
        uint32(packed.length),
        uint32(content.length),
        uint8(3), // Unix
        uint32(crc32(content)),
        uint32(0x21 << 16), // 1 January 1980
        isCompressed ? uint8(29, 0x33) : uint8(20, 0x30),
        uint16(name.length),
        uint32(FILE_MODE),
        name,
      ]),
    );
  },

  compress: (tokens) => {
    const alphabet: Alphabet = {
      main: new HuffmanCode(299),
      distance: new HuffmanCode(60),
      lowDistance: new HuffmanCode(17),
      firstMatch: 271,
      minMatch: 3,
      farDistances: [0x1fff, 0x3ffff],
    };
    const bits = new BitWriter();
    bits.write(0b00, 2); // Not PPMd, and tables that do not build on earlier ones.
    const { main, distance, lowDistance } = alphabet;
    writeTables(bits, [main, distance, lowDistance, new HuffmanCode(28)]);
    writeTokens(bits, tokens, alphabet);
    main.write(bits, 256);
    bits.write(0b01, 2); // The file ends here, and the next one brings its own tables.
    return bits.toBuffer();
  },

  end: Buffer.from('c43d7b00400700', 'hex'),
};

/** 7 bits per byte. The highest bit tells whether more follow. */
function vint(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  return uint8(...bytes, rest);
}

function rar5Block(...fields: (number | Buffer)[]): Buffer {
  const body = Buffer.concat(
    fields.map((field) => (typeof field === 'number' ? vint(field) : field)),
  );
  const header = Buffer.concat([vint(body.length), body]);
  return Buffer.concat([uint32(crc32(header)), header]);
}

const RAR5: Writer = {
  start: ({ isSolid, encrypted }) =>
    Buffer.concat([
      Buffer.from('Rar!\x1a\x07\x01\x00', 'latin1'),
      // Type 4 announces that all following headers are encrypted: AES, 2^15 rounds and a salt.
      ...(encrypted === 'names' ? [rar5Block(4, 0, 0, 0, uint8(15), Buffer.alloc(16, 7))] : []),
      rar5Block(1, 0, isSolid ? 0x04 : 0),
    ]),

  fileHeader: (path, content, packed, index, { isSolid, isCompressed = isSolid, encrypted }) => {
    const name = Buffer.from(path);
    // Encryption: AES, no flags, 2^15 rounds, salt, initialization vector.
    const record = Buffer.concat([vint(1), vint(0), vint(0), uint8(15), Buffer.alloc(32, 7)]);
    const extra = encrypted ? Buffer.concat([vint(record.length), record]) : null;
    const hasData = 0x02;
    const hasCrc = 0x04;
    const method = isCompressed ? 1 << 7 : 0;
    const continues = isSolid && index > 0 ? 0x40 : 0;
    return rar5Block(
      2,
      hasData | (extra ? 0x01 : 0),
      ...(extra ? [extra.length] : []),
      packed.length,
      hasCrc,
      content.length,
      FILE_MODE,
      uint32(crc32(content)),
      method | continues,
      1, // Unix
      name.length,
      name,
      ...(extra ? [extra] : []),
    );
  },

  compress: (tokens) => {
    const alphabet: Alphabet = {
      main: new HuffmanCode(306),
      distance: new HuffmanCode(64),
      lowDistance: new HuffmanCode(16),
      firstMatch: 262,
      minMatch: 2,
      farDistances: [0x100, 0x2000, 0x40000],
    };
    const bits = new BitWriter();
    const { main, distance, lowDistance } = alphabet;
    writeTables(bits, [main, distance, lowDistance, new HuffmanCode(44)]);
    writeTokens(bits, tokens, alphabet);
    const block = bits.toBuffer();
    if (block.length > 0xffff) throw new Error('This writer has only one block per file');

    const hasTables = 0x80;
    const isLast = 0x40;
    const twoSizeBytes = 1 << 3;
    const flags = hasTables | isLast | twoSizeBytes | (bits.bitsInLastByte - 1);
    const size = uint16(block.length);
    const checksum = 0x5a ^ flags ^ size.readUInt8(0) ^ size.readUInt8(1);
    return Buffer.concat([uint8(flags, checksum), size, block]);
  },

  end: rar5Block(5, 0, 0),
};
