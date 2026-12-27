import { Filesystem, type Directory } from '@capacitor/filesystem';
import { bytesToBase64 } from './base64';

/** Keeps single bridge messages small. A multiple of 3, so base64 chunks join without padding. */
export const WRITE_CHUNK_BYTES = 3 * 1024 * 1024;

/** Writes a file of any size on Android, where the bridge only carries text. */
export async function writeInChunks(
  target: { path: string; directory: Directory },
  data: Uint8Array,
): Promise<void> {
  const firstChunk = await bytesToBase64(data.subarray(0, WRITE_CHUNK_BYTES));
  await Filesystem.writeFile({ ...target, data: firstChunk, recursive: true });
  for (let offset = WRITE_CHUNK_BYTES; offset < data.length; offset += WRITE_CHUNK_BYTES) {
    const chunk = await bytesToBase64(data.subarray(offset, offset + WRITE_CHUNK_BYTES));
    await Filesystem.appendFile({ ...target, data: chunk });
  }
}
