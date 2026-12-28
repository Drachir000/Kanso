import { inflateSync } from 'fflate';
import type { ZipEntry } from '@/core/zip-directory';

export const STORED = 0;
const DEFLATE = 8;

/** False for the rare compressions that fflate does not know. */
export const canUnpack = ({ method }: ZipEntry): boolean => method === STORED || method === DEFLATE;

/** The original bytes of a file in a ZIP archive. Throws if they are damaged. */
export const unpack = (packed: Uint8Array, { method, size }: ZipEntry): Uint8Array =>
  method === STORED ? packed.slice() : inflateSync(packed, { out: new Uint8Array(size) });
