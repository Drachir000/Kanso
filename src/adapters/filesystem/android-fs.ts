import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { writeInChunks } from '@/adapters/chunked-write';
import { KansoNative, orFallback } from '@/adapters/native/kanso-native';
import { readWithSize } from '@/adapters/read-response';
import { normalizeAppPath } from '@/core/app-path';
import type { StorageKind } from '@/core/types';
import { pickFile, pickFiles } from './file-input';
import type { DirectoryEntry, FileSystemAdapter, PickedBookFile, PickedFile } from './types';

const APP_FOLDER = 'app-files';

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
    const target = locate(path);
    const file = await Filesystem.stat(target).catch(() => null);
    if (!file) throw new Error(`File not found: ${path}`);
    // Served by the WebView's local server, which avoids pushing base64 through the bridge.
    const response = await fetch(Capacitor.convertFileSrc(file.uri));
    if (!response.ok) throw new Error(`File not found: ${path}`);
    return readWithSize(response, file.size);
  }

  async writeAppFile(relativePath: string, data: Uint8Array): Promise<string> {
    const path = normalizeAppPath(relativePath);
    await writeInChunks(locate(path), data);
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

  pickBookFiles(): Promise<PickedBookFile[]> {
    return pickFiles({ multiple: true });
  }

  pickFontFile(): Promise<PickedFile | null> {
    return pickFile({});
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
