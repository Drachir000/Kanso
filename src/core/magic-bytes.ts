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
