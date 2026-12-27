/** What a file really is, no matter what its name says. */
export interface ImageFormat {
  mimeType: string;
  /** The usual one, without a dot. */
  extension: string;
}

/** Bytes at fixed places of a file. Everything between them may be anything. */
type Signature = readonly { offset: number; bytes: readonly number[] }[];

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));

const IMAGE_SIGNATURES: readonly { signature: Signature; format: ImageFormat }[] = [
  {
    signature: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
    format: { mimeType: 'image/jpeg', extension: 'jpg' },
  },
  {
    signature: [{ offset: 0, bytes: [0x89, ...ascii('PNG\r\n\x1a\n')] }],
    format: { mimeType: 'image/png', extension: 'png' },
  },
  {
    // The size of the file is in between.
    signature: [
      { offset: 0, bytes: ascii('RIFF') },
      { offset: 8, bytes: ascii('WEBP') },
    ],
    format: { mimeType: 'image/webp', extension: 'webp' },
  },
  {
    signature: [{ offset: 4, bytes: ascii('ftypavif') }],
    format: { mimeType: 'image/avif', extension: 'avif' },
  },
  {
    signature: [{ offset: 0, bytes: ascii('GIF8') }],
    format: { mimeType: 'image/gif', extension: 'gif' },
  },
];

const matches = (file: Uint8Array, signature: Signature) =>
  signature.every(({ offset, bytes }) =>
    bytes.every((byte, index) => file[offset + index] === byte),
  );

/** Recognizes an image by its first bytes. Null if it is something else. */
export function detectImageFormat(file: Uint8Array): ImageFormat | null {
  return IMAGE_SIGNATURES.find(({ signature }) => matches(file, signature))?.format ?? null;
}

export type ArchiveType = 'zip' | 'rar4' | 'rar5' | '7z';

const ARCHIVE_SIGNATURES: readonly { signature: Signature; type: ArchiveType }[] = [
  // The usual start, an archive without files, and one that was meant to have several parts.
  { signature: [{ offset: 0, bytes: ascii('PK\x03\x04') }], type: 'zip' },
  { signature: [{ offset: 0, bytes: ascii('PK\x05\x06') }], type: 'zip' },
  { signature: [{ offset: 0, bytes: ascii('PK\x07\x08') }], type: 'zip' },
  { signature: [{ offset: 0, bytes: ascii('Rar!\x1a\x07\x00') }], type: 'rar4' },
  { signature: [{ offset: 0, bytes: ascii('Rar!\x1a\x07\x01\x00') }], type: 'rar5' },
  { signature: [{ offset: 0, bytes: [...ascii('7z'), 0xbc, 0xaf, 0x27, 0x1c] }], type: '7z' },
];

/** Recognizes an archive by its first bytes. Null if it is something else. */
export function detectArchiveType(file: Uint8Array): ArchiveType | null {
  return ARCHIVE_SIGNATURES.find(({ signature }) => matches(file, signature))?.type ?? null;
}
