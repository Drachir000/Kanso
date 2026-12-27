import { getAdapters } from '@/adapters';
import type { ImageFile } from '@/core/image-file';

/**
 * Saves an image exactly as it is in the book: into the gallery on Android, as a download in a
 * browser. Resolves to where it is now, for people to read. The name may differ from the original
 * one, if that was already taken.
 */
export async function exportImage({ bytes, filename, mimeType }: ImageFile): Promise<string> {
  const { nativeHooks } = getAdapters();
  return (await nativeHooks.exportImageLossless({ bytes, filename, mimeType })).savedPath;
}
