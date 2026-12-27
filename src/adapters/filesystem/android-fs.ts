import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { bytesToBase64 } from '@/adapters/base64';
import { KansoNative, orFallback } from '@/adapters/native/kanso-native';
import { normalizeAppPath } from '@/core/app-path';
import type { StorageKind } from '@/core/types';
import { pickFiles } from './file-input';
import type { DirectoryEntry, FileSystemAdapter, PickedFile } from './types';

const APP_FOLDER = 'app-files';
/** Keeps single bridge messages small. A multiple of 3, so base64 chunks join without padding. */
const WRITE_CHUNK_BYTES = 3 * 1024 * 1024;

const locate = (path: string) => ({
  path: `${APP_FOLDER}/${normalizeAppPath(path)}`,
  directory: Directory.Data,
});

/** App-private files on Android. Files elsewhere on the device are not supported yet. */
export class AndroidFileSystem implements FileSystemAdapter {
  async readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array> {
    if (storageKind !== 'internal') {
      throw new Error(`Storage kind "${storageKind}" is not supported on this device yet`);
    }
    // Served by the WebView's local server, which avoids pushing base64 through the bridge.
    const { uri } = await Filesystem.getUri(locate(path));
    const response = await fetch(Capacitor.convertFileSrc(uri));
    if (!response.ok) throw new Error(`File not found: ${path}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async writeAppFile(relativePath: string, data: Uint8Array): Promise<string> {
    const path = normalizeAppPath(relativePath);
    const target = locate(path);

    const firstChunk = await bytesToBase64(data.subarray(0, WRITE_CHUNK_BYTES));
    await Filesystem.writeFile({ ...target, data: firstChunk, recursive: true });
    for (let offset = WRITE_CHUNK_BYTES; offset < data.length; offset += WRITE_CHUNK_BYTES) {
      const chunk = await bytesToBase64(data.subarray(offset, offset + WRITE_CHUNK_BYTES));
      await Filesystem.appendFile({ ...target, data: chunk });
    }
    return path;
  }

  async deleteAppFile(relativePath: string): Promise<void> {
    const target = locate(relativePath);
    const exists = await Filesystem.stat(target).then(
      () => true,
      () => false,
    );
    if (exists) await Filesystem.deleteFile(target);
  }

  // Android knows no MIME type for most comic formats and would grey those files out,
  // so its pickers show every file.

  pickBookFiles(): Promise<PickedFile[]> {
    return pickFiles({ multiple: true });
  }

  async pickFontFile(): Promise<PickedFile | null> {
    const [font] = await pickFiles({ multiple: false });
    return font ?? null;
  }

  async hasAllFilesAccess(): Promise<boolean> {
    return (await orFallback(KansoNative.hasAllFilesAccess(), { granted: false })).granted;
  }

  async requestAllFilesAccess(): Promise<boolean> {
    return (await orFallback(KansoNative.requestAllFilesAccess(), { granted: false })).granted;
  }

  listDirectory(): Promise<DirectoryEntry[]> {
    return Promise.resolve([]);
  }

  getDefaultStorageRoots(): Promise<{ label: string; path: string }[]> {
    return Promise.resolve([]);
  }
}
